/**
 * Mutual fund notifications: allotments, payments, mandates, plans, account activation,
 * SIP due reminders and expiring mandates.
 *
 * Design: instead of hooking every place a status can change (API refresh, the settle job,
 * payment callbacks, admin release), this reads the saved state and emits one event per
 * item and state. Each event has a stable `idempotency_key` (for example "mf:order:12:allotted"),
 * and the app's notification inbox ignores a key it has already stored, so scanning often is
 * safe and nothing is sent twice. It works whichever code path changed the status.
 *
 * `notify` is injected. In production it is the app's existing notifyUser (FCM push plus the
 * in-app inbox, which also applies its own consent and quiet-hours rules); tests pass a
 * recorder. A failed or slow notification never affects an order, payment or plan.
 *
 * Only changes inside a recent window are scanned (MF_NOTIFY_WINDOW_HOURS, default 24), so
 * run it at least once within that window, normally right after every mf:settle.
 */
const { todayIso, addDays } = require("../utils/dates");

const MODULE = "mutual_fund";
const DEFAULT_WINDOW_HOURS = 24;
const SCAN_LIMIT = 500;
const MANDATE_WARNING_DAYS = 15;
const MAX_DUE_STEPS = 2000;

const rupees = (value) => `₹${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const unitsText = (value) => String(Number(Number(value).toFixed(3)));
const sqlDateTime = (date) => date.toISOString().slice(0, 19).replace("T", " ");

/** Adds whole months to an ISO date, keeping the day of the month where the month is long enough. */
function addMonths(iso, months) {
  const [year, month, day] = iso.split("-").map(Number);
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total % 12;
  const last = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

const MONTH_STEPS = { MONTHLY: 1, QUARTERLY: 3, "SEMI-ANNUAL": 6, "SEMI-ANNUALLY": 6, ANNUAL: 12, ANNUALLY: 12 };
const DAY_STEPS = { WEEKLY: 7, FORTNIGHTLY: 14 };

/**
 * The first instalment date on or after `from`, or null (finished, daily, or unknown).
 * Daily plans get no reminder: one a day would be noise.
 */
function nextDueDate(plan, from) {
  const frequency = String(plan.frequency || "").toUpperCase();
  const start = String(plan.start_date || "").slice(0, 10);
  if (!start || !(frequency in MONTH_STEPS || frequency in DAY_STEPS)) return null;
  const count = Number(plan.installments) > 0 ? Number(plan.installments) : MAX_DUE_STEPS;
  const end = plan.end_date ? String(plan.end_date).slice(0, 10) : null;
  for (let step = 0; step < Math.min(count, MAX_DUE_STEPS); step += 1) {
    const date = frequency in MONTH_STEPS ? addMonths(start, step * MONTH_STEPS[frequency]) : addDays(start, step * DAY_STEPS[frequency]);
    if (end && date > end) return null;
    if (date >= from) return date;
  }
  return null;
}

function createNotificationService({ repo, notify = () => {}, now = () => new Date(), windowHours = DEFAULT_WINDOW_HOURS }) {
  // Sends may return promises (the real notifier does). They are awaited together at the end of
  // each run so a script does not exit before pushes and inbox rows are written.
  let pending = [];
  const flush = async () => {
    const waiting = pending;
    pending = [];
    await Promise.allSettled(waiting);
  };

  const send = (userId, event) => {
    try {
      const result = notify({
        userId,
        module: MODULE,
        type: `mf_${event.kind}`,
        title: event.title,
        message: event.message,
        icon: event.icon || "chart",
        reference_type: event.referenceType,
        reference_id: event.referenceId,
        action_url: event.actionUrl,
        screen: event.screen,
        priority: event.priority || "normal",
        idempotency_key: `mf:${event.key}`,
        metadata: { event: event.key },
      });
      if (result && typeof result.then === "function") {
        pending.push(result.catch((error) => console.error(`[mf] notification ${event.key} failed: ${error.code || error.name}`)));
      }
      return 1;
    } catch (error) {
      // Never let a notification problem reach an order or a payment.
      console.error(`[mf] notification ${event.key} failed: ${error.code || error.name}`);
      return 0;
    }
  };

  async function schemeNames(rows) {
    const codes = [...new Set(rows.flatMap((row) => [row.scheme_code, row.to_scheme_code]).filter(Boolean))];
    return new Map((await repo.schemesByCode(codes)).map((row) => [row.scheme_code, row.scheme_name]));
  }

  /** Events for everything that changed recently. Safe to run as often as you like. */
  async function scan() {
    const since = sqlDateTime(new Date(now().getTime() - windowHours * 3600 * 1000));
    const [orders, payments, mandates, plans, investors] = await Promise.all(
      ["orders", "payments", "mandates", "plans", "investors"].map((table) => repo.changedSince(table, since, SCAN_LIMIT)),
    );
    const names = await schemeNames([...orders, ...plans]);
    const nameOf = (code) => names.get(code) || code;
    let sent = 0;

    for (const order of orders) {
      const units = Number(order.allotted_units);
      const common = { referenceType: "mf_order", referenceId: order.id, actionUrl: `/mutual-funds/orders/${order.id}`, screen: "MfOrderDetails" };
      if (units > 0 && order.order_type === "PURCHASE") {
        sent += send(order.user_id, {
          ...common, kind: "order_allotted", key: `order:${order.id}:allotted`, priority: "high", icon: "check-circle",
          title: "Units allotted",
          message: `${unitsText(units)} units of ${nameOf(order.scheme_code)} were allotted${Number(order.allotted_amount) > 0 ? ` for ${rupees(order.allotted_amount)}` : ""}.`,
        });
      } else if (units > 0 && order.order_type === "REDEMPTION") {
        sent += send(order.user_id, {
          ...common, kind: "redemption_processed", key: `order:${order.id}:allotted`, priority: "high", icon: "check-circle",
          title: "Redemption processed",
          message: `Your redemption of ${unitsText(units)} units of ${nameOf(order.scheme_code)} has been processed.`,
        });
      } else if (units > 0 && order.order_type === "SWITCH") {
        sent += send(order.user_id, {
          ...common, kind: "switch_completed", key: `order:${order.id}:allotted`, icon: "check-circle",
          title: "Switch completed",
          message: `Your switch from ${nameOf(order.scheme_code)} into ${nameOf(order.to_scheme_code)} is complete.`,
        });
      } else if (order.status === "CANCELLED") {
        sent += send(order.user_id, {
          ...common, kind: "order_cancelled", key: `order:${order.id}:cancelled`, icon: "x-circle",
          title: "Order cancelled", message: `Your order for ${nameOf(order.scheme_code)} was cancelled.`,
        });
      }
    }

    for (const payment of payments) {
      const common = { referenceType: "mf_payment", referenceId: payment.id, actionUrl: `/mutual-funds/payments/${payment.id}`, screen: "MfPaymentDetails" };
      // A payment that failed before NSE ever started it was shown to the user at once.
      const started = Boolean(payment.nse_ref_no || payment.basket_id || payment.short_url);
      if (payment.status === "SUCCESS") {
        sent += send(payment.user_id, {
          ...common, kind: "payment_success", key: `payment:${payment.id}:success`, priority: "high", icon: "check-circle",
          title: "Payment received", message: `We received your payment of ${rupees(payment.amount)}. Your order is being processed.`,
        });
      } else if (payment.status === "FAILED" && started) {
        sent += send(payment.user_id, {
          ...common, kind: "payment_failed", key: `payment:${payment.id}:failed`, priority: "high", icon: "alert-circle",
          title: "Payment did not go through",
          message: `Your payment of ${rupees(payment.amount)} was not completed. You can try again from your orders.`,
        });
      }
    }

    for (const mandate of mandates) {
      const common = { referenceType: "mf_mandate", referenceId: mandate.id, actionUrl: `/mutual-funds/mandates/${mandate.id}`, screen: "MfMandateDetails" };
      if (mandate.status === "APPROVED") {
        sent += send(mandate.user_id, {
          ...common, kind: "mandate_approved", key: `mandate:${mandate.id}:approved`, icon: "check-circle",
          title: "Autopay approved", message: `Your autopay mandate of ${rupees(mandate.amount)} is approved. You can now start a SIP.`,
        });
      } else if (mandate.status === "FAILED" && mandate.nse_mandate_id) {
        sent += send(mandate.user_id, {
          ...common, kind: "mandate_failed", key: `mandate:${mandate.id}:failed`, priority: "high", icon: "alert-circle",
          title: "Autopay setup failed", message: mandate.remark ? `Your autopay mandate was not approved: ${mandate.remark}` : "Your autopay mandate was not approved. Please try again.",
        });
      }
    }

    for (const plan of plans) {
      const common = { referenceType: "mf_plan", referenceId: plan.id, actionUrl: `/mutual-funds/plans/${plan.id}`, screen: "MfPlanDetails" };
      const label = `${plan.plan_type} in ${nameOf(plan.scheme_code)}`;
      if (plan.status === "REGISTERED" && plan.nse_reg_no) {
        sent += send(plan.user_id, {
          ...common, kind: "plan_registered", key: `plan:${plan.id}:registered`, icon: "repeat",
          title: `${plan.plan_type} registered`, message: `Your ${label}${Number(plan.amount) > 0 ? ` of ${rupees(plan.amount)}` : ""} is registered.`,
        });
      } else if (plan.status === "CANCELLED") {
        sent += send(plan.user_id, {
          ...common, kind: "plan_cancelled", key: `plan:${plan.id}:cancelled`, icon: "x-circle",
          title: `${plan.plan_type} cancelled`, message: `Your ${label} has been cancelled.`,
        });
      } else if (plan.status === "PAUSED") {
        sent += send(plan.user_id, {
          ...common, kind: "plan_paused", key: `plan:${plan.id}:paused:${String(plan.updated_at || "").slice(0, 10)}`, icon: "pause-circle",
          title: `${plan.plan_type} paused`, message: `Your ${label} is paused.`,
        });
      }
    }

    for (const investor of investors) {
      if (investor.status === "ACTIVE") {
        sent += send(investor.user_id, {
          kind: "account_active", key: `investor:${investor.id}:active`, priority: "high", icon: "check-circle",
          referenceType: "mf_account", referenceId: investor.id, actionUrl: "/mutual-funds", screen: "MfHome",
          title: "Your investment account is ready", message: "You can now invest in mutual funds.",
        });
      }
    }
    await flush();
    return { scanned: orders.length + payments.length + mandates.length + plans.length + investors.length, sent };
  }

  /** SIPs due tomorrow and mandates about to expire. Run once a day, in the morning. */
  async function remind() {
    const today = todayIso(now());
    const tomorrow = addDays(today, 1);
    let sent = 0;

    const plans = (await repo.findMany("plans", { status: "REGISTERED" }, { limit: 5000 })).filter((plan) => ["SIP", "XSIP"].includes(plan.plan_type));
    const names = await schemeNames(plans);
    for (const plan of plans) {
      if (nextDueDate(plan, tomorrow) !== tomorrow) continue;
      sent += send(plan.user_id, {
        kind: "sip_due", key: `plan:${plan.id}:due:${tomorrow}`, icon: "calendar",
        referenceType: "mf_plan", referenceId: plan.id, actionUrl: `/mutual-funds/plans/${plan.id}`, screen: "MfPlanDetails",
        title: "SIP due tomorrow",
        message: `Your ${plan.plan_type} of ${rupees(plan.amount)} in ${names.get(plan.scheme_code) || plan.scheme_code} is due tomorrow. Keep enough balance in your bank account.`,
      });
    }

    const horizon = addDays(today, MANDATE_WARNING_DAYS);
    for (const mandate of await repo.findMany("mandates", { status: "APPROVED" }, { limit: 5000 })) {
      const end = String(mandate.end_date || "").slice(0, 10);
      if (!end || end < today || end > horizon) continue;
      sent += send(mandate.user_id, {
        kind: "mandate_expiring", key: `mandate:${mandate.id}:expiring:${end}`, icon: "clock",
        referenceType: "mf_mandate", referenceId: mandate.id, actionUrl: `/mutual-funds/mandates/${mandate.id}`, screen: "MfMandateDetails",
        title: "Autopay mandate expiring soon",
        message: `Your autopay mandate of ${rupees(mandate.amount)} ends on ${end}. Set up a new one to keep your SIPs running.`,
      });
    }
    await flush();
    return { sent };
  }

  return { scan, remind };
}

module.exports = { createNotificationService, nextDueDate, addMonths };
