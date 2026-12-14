// Abandoned-checkout reminders (type "payment_abandoned", marketing category).
//
// Which checkouts get a reminder, and why:
//   ecommerce  eorders.status = 'pending_payment' with an open order_payments
//              attempt. The order stays payable for 15 minutes (eorders.expires_at,
//              then orderExpiryCron cancels it), so the reminder goes 5+ minutes
//              after the payment attempt and only while 3+ minutes remain.
//   service    every service_orders row of the parent still pending payment, with
//              an open razorpay_orders row (createPaymentOrder reuses it, so the
//              customer can resume).
//   Not reminded: BBPS (an INIT transaction cannot be resumed; paying again
//   creates a new transaction, and a late webhook could lead to a double
//   payment) and bus booking (short seat holds, reconciled separately).
//
// Safety:
//   - Only attempts started 5-30 minutes ago are considered, so enabling the job
//     never processes historical checkouts.
//   - Each candidate is re-checked against its business record immediately
//     before sending; a paid, expired, cancelled or ineligible checkout is skipped.
//   - One reminder per checkout, ever (permanent idempotency key).
//   - Consent, quiet hours and the daily promotional limit are applied by
//     deliverNotification (payment_abandoned is "marketing" in notificationPolicy).
//   - PAYMENT_ABANDONED_REMINDERS=off|dry-run|on (default off). dry-run logs
//     what would be sent and sends nothing.
//   - PAYMENT_ABANDONED_MODULES (default "service"): the app can pay an unpaid
//     service order from its detail screen ("Pay now"), but has no way to pay
//     an existing e-commerce order (payment happens only inside checkout and
//     the cart is cleared when the order is created). E-commerce reminders
//     stay off until the app can resume that payment.
//   - A tap opens that order's detail screen (owner-only destinations).
const { resolveDestination } = require("../../app/common/utils/notificationDestinations");

const MIN_AGE_MINUTES = 5;
const MAX_AGE_MINUTES = 30;
const ECOMMERCE_EXPIRY_MARGIN_MINUTES = 3;
const MODES = ["off", "dry-run", "on"];
const MODULES = ["ecommerce", "service"];
const DESTINATION_BY_MODULE = { ecommerce: "order_details", service: "service_order" };

function reminderModules(env = process.env) {
  const listed = String(env.PAYMENT_ABANDONED_MODULES ?? "service").toLowerCase().split(",").map((m) => m.trim());
  return MODULES.filter((m) => listed.includes(m));
}

function reminderMode(env = process.env) {
  const mode = String(env.PAYMENT_ABANDONED_REMINDERS || "off").trim().toLowerCase();
  return MODES.includes(mode) ? mode : "off";
}

function formatRupees(amount) {
  return Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

/** Open payment attempts started 5-30 minutes ago, one per checkout. */
async function findCandidates(db, modules = MODULES) {
  const [ecommerce] = !modules.includes("ecommerce") ? [[]] : await db.query(
    `SELECT 'ecommerce' AS module, op.order_id AS reference, MAX(op.amount) AS amount
     FROM order_payments op
     WHERE op.status IN ('created', 'pending')
       AND op.created_at <= NOW() - INTERVAL ${MIN_AGE_MINUTES} MINUTE
       AND op.created_at >= NOW() - INTERVAL ${MAX_AGE_MINUTES} MINUTE
     GROUP BY op.order_id`,
  );
  const [service] = !modules.includes("service") ? [[]] : await db.query(
    `SELECT 'service' AS module, ro.ref_id AS reference, MAX(ro.amount) AS amount
     FROM razorpay_orders ro
     WHERE ro.module = 'service'
       AND ro.status IN ('created', 'pending')
       AND ro.razorpay_payment_id IS NULL
       AND ro.ref_id IS NOT NULL
       AND ro.created_at <= NOW() - INTERVAL ${MIN_AGE_MINUTES} MINUTE
       AND ro.created_at >= NOW() - INTERVAL ${MAX_AGE_MINUTES} MINUTE
     GROUP BY ro.ref_id`,
  );
  return [...ecommerce, ...service].map((row) => ({ ...row, reference: String(row.reference) }));
}

/**
 * Re-reads the business record. Returns { userId } while the checkout is still
 * unpaid, payable and owned by one active employee; otherwise null.
 * References are bound as parameters, so mixed column collations never matter.
 */
const RESOLVERS = {
  async ecommerce(db, orderId) {
    const [[row]] = await db.query(
      `SELECT o.user_id
       FROM eorders o
       INNER JOIN customer c ON c.user_id = o.user_id AND c.status = 1 AND c.deleted_at IS NULL
       WHERE o.order_id = ?
         AND o.status = 'pending_payment'
         AND o.expires_at IS NOT NULL
         AND o.expires_at > NOW() + INTERVAL ${ECOMMERCE_EXPIRY_MARGIN_MINUTES} MINUTE
         AND NOT EXISTS (
           SELECT 1 FROM order_payments paid
           WHERE paid.order_id = o.order_id
             AND paid.status IN ('success', 'refunded', 'partially_refunded')
         )
       LIMIT 1`,
      [orderId],
    );
    return row ? { userId: Number(row.user_id) } : null;
  },

  async service(db, parentOrderId) {
    const [[row]] = await db.query(
      `SELECT MIN(so.user_id) AS user_id,
              COUNT(*) AS line_count,
              COUNT(DISTINCT so.user_id) AS owners,
              SUM(so.payment_status <> 'pending' OR so.status <> 'pending_payment') AS settled
       FROM service_orders so
       WHERE so.parent_order_id = ?`,
      [parentOrderId],
    );
    if (!row || Number(row.line_count) === 0 || Number(row.owners) !== 1 || Number(row.settled) !== 0) return null;
    const [[paid]] = await db.query(
      `SELECT 1 AS paid FROM razorpay_orders
       WHERE module = 'service' AND ref_id = ? AND (status = 'success' OR razorpay_payment_id IS NOT NULL)
       LIMIT 1`,
      [parentOrderId],
    );
    if (paid) return null;
    const [[customer]] = await db.query(
      "SELECT user_id FROM customer WHERE user_id = ? AND status = 1 AND deleted_at IS NULL LIMIT 1",
      [row.user_id],
    );
    return customer ? { userId: Number(customer.user_id) } : null;
  },
};

// Opens this order's own detail screen in app builds that read target_route;
// older builds keep using the legacy `screen` name derived from action_url.
function destinationFields(module, reference) {
  const target = resolveDestination({ module, destinationType: DESTINATION_BY_MODULE[module], destinationId: reference });
  if (!target) return {};
  return {
    destination_type: target.destination_type,
    target_id: target.target_id,
    target_params: target.target_params,
    target_route: target.target_route,
    fallback_route: target.fallback_route,
    deep_link: target.deep_link,
  };
}

const reminderKey = (module, reference) => `payment-abandoned:${module}:${reference}`;

/**
 * Called inside the business transaction when a checkout stops needing
 * payment (resolution: "paid" | "expired" | "cancelled"). The reminder stays
 * in the inbox as history, marked read, with metadata.resolution set.
 */
async function resolvePaymentReminder(conn, module, reference, resolution) {
  const NotificationModel = require("../../app/common/models/notificationModel");
  return NotificationModel.resolveByIdempotencyKey(reminderKey(module, String(reference)), resolution, conn);
}

function buildReminder({ module, reference, amount }, userId) {
  const rupees = formatRupees(amount);
  const base = {
    userId,
    module,
    type: "payment_abandoned",
    icon: "credit-card",
    reference_id: reference,
    // One reminder per checkout, ever: overlapping runs and restarts never resend.
    idempotency_key: reminderKey(module, reference),
    ...destinationFields(module, reference),
  };
  if (module === "ecommerce") {
    return {
      ...base,
      title: "Payment incomplete 🛍️",
      message: `Your order is reserved for a few more minutes. Complete your payment of Rs. ${rupees} to confirm it.`,
      reference_type: "ecommerce_order",
      action_url: `/orders/order-details/${reference}`,
    };
  }
  return {
    ...base,
    title: "Service order pending 💼",
    message: `Complete your payment of Rs. ${rupees} so our experts can start on your service order.`,
    reference_type: "service_order",
    action_url: `/service-orders/${reference}`,
  };
}

/**
 * One pass. Returns a summary; never throws for a single bad checkout.
 * deps: { db, notify (notifyUserAndWait), mode, logger }
 */
async function runCheckoutAbandonment({ db, notify, mode = reminderMode(), modules = reminderModules(), logger = console }) {
  const summary = { mode, modules, candidates: 0, sent: 0, skipped: 0, wouldSend: [], errors: 0 };
  if (mode === "off" || !modules.length) return summary;

  const candidates = await findCandidates(db, modules);
  summary.candidates = candidates.length;

  for (const candidate of candidates) {
    try {
      const resolver = RESOLVERS[candidate.module];
      // Re-checked immediately before sending: a checkout paid since the
      // candidate query is never reminded.
      const owner = resolver && Number(candidate.amount) > 0 ? await resolver(db, candidate.reference) : null;
      if (!owner) {
        summary.skipped += 1;
        continue;
      }
      const payload = buildReminder(candidate, owner.userId);
      if (mode === "dry-run") {
        summary.wouldSend.push({ userId: owner.userId, module: candidate.module, reference: candidate.reference });
        continue;
      }
      const result = await notify(payload, "checkout payment abandonment");
      if (result?.created === false || result?.skipped) summary.skipped += 1;
      else summary.sent += 1;
    } catch (error) {
      summary.errors += 1;
      logger.error(`[Cron] Abandoned checkout ${candidate.module}:${candidate.reference} failed:`, error.code || error.message);
    }
  }
  return summary;
}

module.exports = {
  ECOMMERCE_EXPIRY_MARGIN_MINUTES,
  MAX_AGE_MINUTES,
  MIN_AGE_MINUTES,
  RESOLVERS,
  buildReminder,
  findCandidates,
  reminderMode,
  reminderModules,
  resolvePaymentReminder,
  runCheckoutAbandonment,
};
