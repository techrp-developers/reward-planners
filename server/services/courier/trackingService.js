const courierService = require("./courierService");
const db = require("../../config/database");
const { notifyUser } = require("../../app/common/utils/notification");
const RefundService = require("../Razorpay/ecommerceRefundService");
const {
  addWalletAdjustment,
  creditDeliveredOrderRewards,
} = require("../rewards/ecommerceWalletService");
const {
  deriveParentOrderStatus,
  vendorStatusForShipment,
} = require("../../app/ecommerce/v1/utils/lifecyclePolicy");
const {
  sendEcommerceOrderStatusMail,
} = require("../mailBuilder/ecommerceOrderStatus");
const {
  enqueueEcommerceOrderStatusWhatsApp,
} = require("../whatsapp/ecommerceOrderStatusWhatsApp");
const {
  isXpressRtoDelivered,
  mapXpressStatusCode,
} = require("../ExpressBees/xpressbees_policy");
const { sendOpsAlert } = require("../alertService");

// Forward shipment tracking, shared by the polling cron and the courier webhook.

// =====================
// STATUS MAPPING
// =====================
const XPRESS_STATUS_MAP = {
  // Shipment created, but not yet picked up by the courier
  "pending pickup": "booked",
  "out for pickup": "booked",
  "pickup not done": "booked",
  "pickup done": "booked",
  "data received": "booked",

  // Picked up
  "shipment picked up": "picked_up",
  "picked up": "picked_up",
  picked: "picked_up",

  // In transit
  "in transit": "in_transit",
  "out of delivery area": "in_transit",
  "shipment in transit": "in_transit",
  "reached at destination": "in_transit",
  "reached at destination hub": "in_transit",
  "reached at hub": "in_transit",
  dispatched: "in_transit",

  // Out for delivery
  "out for delivery": "out_for_delivery",
  "out for delivery - attempt": "out_for_delivery",

  // Delivered
  delivered: "delivered",
  "shipment delivered": "delivered",

  // NDR - exhaustive list of known XpressBees NDR strings
  "delivery attempted - recipient not available": "ndr",
  "delivery attempted - address not found": "ndr",
  "delivery attempted - customer refused": "ndr",
  "delivery attempted - incorrect address": "ndr",
  "delivery attempted - door locked": "ndr",
  "delivery attempted - requested to call before delivery": "ndr",
  "delivery attempted - out of delivery area": "ndr",
  ndr: "ndr",
  undelivered: "ndr",
  "delivery failed": "ndr",
  "delivery exception": "ndr",

  // RTO
  "rto initiated": "rto",
  "rto in transit": "rto",
  "rto delivered": "rto",
  "rto out for delivery": "rto",
  "return to origin": "rto",
  "returned to origin": "rto",
  "return initiated": "rto",
  "return delivered": "rto",

  // cancelled
  cancelled: "cancelled",
  canceled: "cancelled",
  "shipment cancelled": "cancelled",
  "shipment canceled": "cancelled",
};

// ==========================
// SAFE FALLBACK PATTERNS
// (only for strings too variable for exact match)
// ==========================
const XPRESS_FALLBACK_PATTERNS = [
  // Order matters — most specific first
  { test: (s) => s.startsWith("delivery attempted"), result: "ndr" },
  { test: (s) => s.startsWith("rto"), result: "rto" },
  { test: (s) => s.includes("return to origin"), result: "rto" },
  { test: (s) => s.includes("return delivered"), result: "rto" },
  { test: (s) => s.includes("returned"), result: "rto" },
  { test: (s) => s.includes("out for delivery"), result: "out_for_delivery" },
  { test: (s) => s.includes("in transit"), result: "in_transit" },
  { test: (s) => s.includes("picked"), result: "picked_up" },
  { test: (s) => s.includes("delivered"), result: "delivered" },
  // NDR patterns — intentionally NO generic "failed" match here
  { test: (s) => s.includes("ndr"), result: "ndr" },
  { test: (s) => s.includes("not available"), result: "ndr" },
  { test: (s) => s.includes("address issue"), result: "ndr" },
];

const STATUS_TIME_COLUMNS = {
  picked_up: "picked_up_at",
  in_transit: "in_transit_at",
  out_for_delivery: "out_for_delivery_at",
  delivered: "delivered_at",
  rto: "rto_at",
};

// Ekart tracking arrives already mapped, including null for unknown statuses.
function resolveEventStatus(event) {
  return event?.mapped_status !== undefined
    ? event.mapped_status
    : mapXpressStatus(event?.message, event?.status_code);
}

function mapXpressStatus(status, statusCode) {
  const codeStatus = mapXpressStatusCode(statusCode);
  if (codeStatus) return codeStatus;

  if (!status || typeof status !== "string") return null;

  const s = status.toLowerCase().trim();

  // 1. Exact match — fastest, most reliable
  if (XPRESS_STATUS_MAP[s]) {
    return XPRESS_STATUS_MAP[s];
  }

  // 2. Fallback patterns — for variable-suffix strings like
  //    "delivery attempted - <courier-specific reason>"
  for (const { test, result } of XPRESS_FALLBACK_PATTERNS) {
    if (test(s)) return result;
  }

  // 3. Unknown status — log it so you can add it to the map
  console.warn(`[mapXpressStatus] Unrecognised XpressBees status: "${status}"`);
  return null;
}

// =====================
// SYNC ORDER STATUS
// =====================
async function syncOrderStatus(orderId) {
  const [shipments] = await db.query(
    `SELECT os.shipping_status, eo.user_id
   FROM order_shipments os
   JOIN eorders eo ON os.order_id = eo.order_id
   WHERE os.order_id = ?`,
    [orderId],
  );

  if (!shipments.length) return;

  const userId = shipments[0].user_id;
  const finalStatus = deriveParentOrderStatus(
    shipments.map((s) => s.shipping_status),
  );

  if (!finalStatus) return;

  // =====================
  // UPDATE ONLY IF CHANGED
  // =====================
  const [result] = await db.query(
    `
    UPDATE eorders
    SET status = ?
    WHERE order_id = ?
    AND status != ?
    `,
    [finalStatus, orderId, finalStatus],
  );

  // =====================
  // CUSTOMER NOTIFICATIONS (ONLY WHEN THE PARENT STATUS CHANGES)
  // =====================
  if (result.affectedRows > 0 && finalStatus === "shipped") {
    notifyUser({
      userId,
      module: "ecommerce",
      type: "order_shipped",
      title: "Order shipped",
      message: "Your order is on its way.",
      icon: "truck",
      reference_type: "order",
      reference_id: orderId,
      action_url: `/orders/order-details/${orderId}`,
      screen: "OrderDetails",
    }, "order shipped notification");
    sendEcommerceOrderStatusMail({ orderId, status: "shipped" }).catch(
      (err) => console.error("Order shipped mail failed:", err),
    );
  }

  if (finalStatus === "delivered" && result.affectedRows > 0) {
    notifyUser({
      userId,
      module: "ecommerce",
      type: "delivery",
      title: "Order delivered",
      message: "Your package has been delivered successfully.",
      icon: "package-check",
      reference_type: "order",
      reference_id: orderId,
      action_url: `/orders/order-details/${orderId}`,
      screen: "OrderDetails",
    }, "order delivered notification");

    sendEcommerceOrderStatusMail({ orderId, status: "delivered" }).catch(
      (err) => console.error("Order delivered mail failed:", err),
    );
    enqueueEcommerceOrderStatusWhatsApp({
      orderId,
      status: "delivered",
    }).catch((err) => console.error("Order delivered WhatsApp failed:", err));

    creditDeliveredOrderRewards(orderId).catch((err) =>
      console.error("Delivered-order reward credit failed:", err),
    );
  }  
}

async function syncTrackingHistory(shipment, history) {
  if (!Array.isArray(history)) return;

  for (const event of [...history].reverse()) {
    const status = resolveEventStatus(event);
    if (!status || !event?.event_time) continue;

    const timeColumn = STATUS_TIME_COLUMNS[status];
    if (timeColumn) {
      await db.query(
        `UPDATE order_shipments
         SET ${timeColumn} = COALESCE(${timeColumn}, ?)
         WHERE id = ?`,
        [event.event_time, shipment.id],
      );
    }

    await db.query(
      `INSERT INTO shipment_events
        (shipment_id, status, raw_status, description, created_at)
       SELECT ?, ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM shipment_events
         WHERE shipment_id = ? AND status = ? AND raw_status = ?
           AND created_at = ?
       )`,
      [
        shipment.id,
        status,
        event.message,
        event.message,
        event.event_time,
        shipment.id,
        status,
        event.message,
        event.event_time,
      ],
    );
  }
}

async function syncVendorOrderStatus(vendorOrderId, shipmentStatus) {
  const vendorStatus = vendorStatusForShipment(shipmentStatus);

  await db.query(
    `UPDATE vendor_orders SET shipping_status = ? WHERE vendor_order_id = ?`,
    [vendorStatus, vendorOrderId],
  );
}

// =====================
// TRACKING UPDATE
// =====================
// Opens one NDR case per failed attempt. `eventTime` is required to reopen a case
// while the shipment still reads "ndr", otherwise every poll would reopen it.
async function recordNdr(shipment, reason, eventTime = null) {
  const [[open]] = await db.query(
    `SELECT id FROM shipment_ndr_logs WHERE shipment_id = ? AND resolved = 0 LIMIT 1`,
    [shipment.id],
  );
  if (open) return false;

  if (eventTime) {
    const [[handled]] = await db.query(
      `SELECT id FROM shipment_ndr_logs
       WHERE shipment_id = ? AND resolved_at >= ? LIMIT 1`,
      [shipment.id, eventTime],
    );
    if (handled) return false;
  }

  await db.query(
    `UPDATE order_shipments
     SET is_ndr_active = 1, ndr_reason = ?, ndr_count = ndr_count + 1
     WHERE id = ?`,
    [reason, shipment.id],
  );
  await db.query(
    `INSERT INTO shipment_ndr_logs (shipment_id, reason, courier_status)
     VALUES (?, ?, ?)`,
    [shipment.id, String(reason).slice(0, 255), String(reason).slice(0, 255)],
  );

  const [[order]] = await db.query(
    `SELECT user_id FROM eorders WHERE order_id = ?`,
    [shipment.order_id],
  );
  if (order?.user_id) {
    notifyUser({
      userId: order.user_id,
      module: "ecommerce",
      type: "ndr",
      title: "Delivery failed",
      message: "We couldn't deliver your order. Please update your details.",
      icon: "alert-circle",
      reference_type: "order",
      reference_id: shipment.order_id,
      action_url: `/orders/order-details/${shipment.order_id}`,
      priority: "high",
    }, "NDR notification");
    sendEcommerceOrderStatusMail({
      orderId: shipment.order_id,
      status: "ndr",
      awb: shipment.awb_number,
    }).catch((err) => console.error("NDR mail failed:", err));
  }
  return true;
}

// A parcel that moved on has no failed delivery left to act on.
async function closeNdr(shipmentId, status) {
  await db.query(
    `UPDATE order_shipments SET is_ndr_active = 0 WHERE id = ? AND is_ndr_active = 1`,
    [shipmentId],
  );
  await db.query(
    `UPDATE shipment_ndr_logs
     SET resolved = 1, resolved_at = NOW(), resolution_type = ?
     WHERE shipment_id = ? AND resolved = 0`,
    [status === "rto" ? "rto" : null, shipmentId],
  );
}

// Alerts ops once per exception; shipment_events is the durable "already told".
async function recordException(shipment, exception) {
  const [inserted] = await db.query(
    `INSERT INTO shipment_events (shipment_id, status, raw_status, description)
     SELECT ?, 'exception', ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM shipment_events
       WHERE shipment_id = ? AND status = 'exception' AND raw_status = ?
     )`,
    [shipment.id, exception, exception, shipment.id, exception],
  );
  if (!inserted.affectedRows) return;

  await sendOpsAlert({
    level: "critical",
    category: "shipment_exception",
    message: `Shipment ${shipment.id} of order ${shipment.order_id} reported "${exception}" (AWB ${shipment.awb_number})`,
    meta: { orderId: shipment.order_id, shipmentId: shipment.id, exception },
  });
}

const NDR_CLOSING_STATUSES = [
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "rto",
  "cancelled",
];

const inFlight = new Set();

// The cron and the webhook can ask about the same parcel at once.
async function updateShipmentTracking(shipment) {
  if (inFlight.has(shipment.id)) return;
  inFlight.add(shipment.id);
  try {
    await applyTracking(shipment);
  } finally {
    inFlight.delete(shipment.id);
  }
}

async function applyTracking(shipment) {
  try {
    const response = await courierService.trackShipment(shipment);

    if (!response || !response.status) {
      return;
    }

    if (!response.data) {
      return;
    }

    // Persist every successful response, including statuses we do not yet map.
    await db.query(
      `UPDATE order_shipments SET last_tracking_payload = ? WHERE id = ?`,
      [JSON.stringify(response.data), shipment.id],
    );

    const history = Array.isArray(response.data.history)
      ? response.data.history
      : [];
    const latestHistoryEvent = history.reduce((latest, event) => {
      if (!latest) return event;
      return new Date(event.event_time) > new Date(latest.event_time)
        ? event
        : latest;
    }, null);
    // Prefer provider summary fields, then the chronologically latest event.
    const rawStatus =
      response.data.current_status ||
      response.data.status ||
      latestHistoryEvent?.message;

    if (!rawStatus) {
      console.warn(
        `[tracking] Courier response has no status for AWB ${shipment.awb_number}`,
      );
      return;
    }

    const providerStatusCode =
      response.data.status_code || latestHistoryEvent?.status_code;
    const newStatus =
      response.data.mapped_status !== undefined
        ? response.data.mapped_status
        : mapXpressStatus(rawStatus, providerStatusCode);
    const rtoDelivered =
      response.data.rto_delivered ??
      isXpressRtoDelivered(
        providerStatusCode,
        response.data.rto_status === "delivered" ? "rto delivered" : rawStatus,
      );

    if (response.data.exception) {
      await recordException(shipment, response.data.exception);
    }

    // An unmapped status would otherwise freeze the order silently. Alert ops
    // once per distinct status text so the map can be extended.
    if (!newStatus) {
      if (!response.data.exception) {
        await recordException(shipment, `Unmapped courier status: ${rawStatus}`);
      }
      return;
    }

    const statusEvent = history.find(
      (event) => resolveEventStatus(event) === newStatus,
    );

    if (NDR_CLOSING_STATUSES.includes(newStatus)) {
      await closeNdr(shipment.id, newStatus);
    }

    await syncTrackingHistory(shipment, response.data.history);

    if (
      newStatus === shipment.shipping_status &&
      !(newStatus === "rto" && !shipment.rto_processed && rtoDelivered)
    ) {
      // A second failed attempt keeps the status at "ndr".
      if (newStatus === "ndr" && statusEvent?.event_time) {
        await recordNdr(shipment, statusEvent.message || rawStatus, statusEvent.event_time);
      }
      await syncVendorOrderStatus(shipment.vendor_order_id, newStatus);
      await syncOrderStatus(shipment.order_id);
      return;
    }

    // =====================
    // FETCH USER
    // =====================
    const [[orderRow]] = await db.query(
      `
      SELECT user_id FROM eorders WHERE order_id = ?
    `,
      [shipment.order_id],
    );

    const userId = orderRow?.user_id;

    // =====================
    // TIMESTAMP MAPPING
    // =====================
    const timeColumn = STATUS_TIME_COLUMNS[newStatus];
    const statusEventTime = response.data.history?.find(
      (event) => resolveEventStatus(event) === newStatus,
    )?.event_time;

    // =====================
    // UPDATE SHIPMENT FIRST
    // =====================
    const updateFields = ["shipping_status = ?"];

    if (timeColumn) {
      updateFields.splice(1, 0, `${timeColumn} = COALESCE(${timeColumn}, ?)`);
    }

    await db.query(
      `
      UPDATE order_shipments
      SET ${updateFields.join(", ")}
      WHERE id = ?
    `,
      timeColumn
        ? [newStatus, statusEventTime || new Date(), shipment.id]
        : [newStatus, shipment.id],
    );
    await syncVendorOrderStatus(shipment.vendor_order_id, newStatus);

    // =====================
    // INSERT EVENT AFTER UPDATE
    // =====================
    await db.query(
      `
      INSERT INTO shipment_events (shipment_id, status, raw_status, description)
      VALUES (?, ?, ?, ?)
    `,
      [shipment.id, newStatus, rawStatus, rawStatus],
    );

    if (newStatus === "out_for_delivery" && userId) {
      notifyUser({
        userId,
        module: "ecommerce",
        type: "order_out_for_delivery",
        title: "Out for delivery",
        message: "Your package is out for delivery today.",
        icon: "truck",
        reference_type: "order",
        reference_id: shipment.order_id,
        action_url: `/orders/order-details/${shipment.order_id}`,
        screen: "OrderDetails",
        priority: "high",
      }, "order out-for-delivery notification");
      sendEcommerceOrderStatusMail({
        orderId: shipment.order_id,
        status: "out_for_delivery",
        awb: shipment.awb_number,
      }).catch((err) => console.error("Out-for-delivery mail failed:", err));
      enqueueEcommerceOrderStatusWhatsApp({
        orderId: shipment.order_id,
        status: "out_for_delivery",
      }).catch((err) =>
        console.error("Out-for-delivery WhatsApp failed:", err),
      );
    }

    // =====================
    // SLA TRACKING
    // =====================
    if (newStatus === "delivered") {
      const [[row]] = await db.query(
        `
          SELECT delivered_at, expected_delivery_date
          FROM order_shipments
          WHERE id = ?
        `,
        [shipment.id],
      );

      const deliveredAt = new Date(row.delivered_at);
      const expectedDate = row.expected_delivery_date;

      if (expectedDate) {
        const expected = new Date(expectedDate);

        const isBreached = deliveredAt > expected;

        const delayHours = Math.max(
          0,
          Math.floor((deliveredAt - expected) / (1000 * 60 * 60)),
        );

        await db.query(
          `
            UPDATE order_shipments
            SET sla_status = ?,
                delivery_delay_hours = ?
            WHERE id = ?
          `,
          [isBreached ? "breached" : "met", delayHours, shipment.id],
        );
      }
    }

    if (newStatus === "ndr") {
      await recordNdr(shipment, rawStatus);
    }

    // Our own cancellations leave the polling set first, so this one came from
    // the courier. Nothing is refunded until a person decides what happened.
    if (newStatus === "cancelled") {
      await sendOpsAlert({
        level: "critical",
        category: "shipment_exception",
        message: `Courier cancelled shipment ${shipment.id} of order ${shipment.order_id}: "${rawStatus}". Rebook or refund it.`,
        meta: { orderId: shipment.order_id, shipmentId: shipment.id },
      });
    }

    // =====================
    // RTO Logic
    // =====================
    if (newStatus === "rto" && !shipment.rto_processed && rtoDelivered) {
      const conn = await db.getConnection();

      try {
        await conn.beginTransaction();

        const [[lockedShipment]] = await conn.query(
          `SELECT rto_processed, shipping_charges
           FROM order_shipments WHERE id = ? FOR UPDATE`,
          [shipment.id],
        );

        if (!lockedShipment?.rto_processed) {
          // Restore all stock in one query — no loop needed
          await conn.query(
            `UPDATE product_variants pv
         JOIN eorder_items oi ON pv.variant_id = oi.variant_id
         SET pv.stock = pv.stock + oi.quantity
         WHERE oi.vendor_order_id = ? AND oi.fulfillment_status <> 'cancelled'`,
            [shipment.vendor_order_id],
          );

          const [[amountRow]] = await conn.query(
            `SELECT COALESCE(SUM(final_price), 0) AS amount,
                    COALESCE(SUM(reward_coins_used), 0) AS used_coins,
                    COALESCE(SUM(reward_coins_earned), 0) AS earned_coins
             FROM eorder_items
             WHERE vendor_order_id = ? AND fulfillment_status <> 'cancelled'`,
            [shipment.vendor_order_id],
          );

          await addWalletAdjustment(conn, {
            userId,
            coins: amountRow.used_coins,
            orderId: shipment.order_id,
            referenceId: shipment.id,
            transactionType: "credit",
            reasonCode: "SHIPMENT_REWARD_REFUND",
            title: "Coins refunded for returned shipment",
          });

          const [[legacyReward]] = await conn.query(
            `SELECT 1 FROM wallet_transactions
             WHERE user_id = ? AND reference_id = ?
               AND transaction_type = 'credit' AND reason_code = 'ORDER_REWARD'
             LIMIT 1`,
            [userId, shipment.order_id],
          );
          if (legacyReward) {
            await addWalletAdjustment(conn, {
              userId,
              coins: amountRow.earned_coins,
              orderId: shipment.order_id,
              referenceId: shipment.id,
              transactionType: "debit",
              reasonCode: "SHIPMENT_REWARD_REVERSAL",
              title: "Returned shipment reward reversed",
            });
          }

          await conn.query(
            `UPDATE order_shipments SET rto_processed = 1 WHERE id = ?`,
            [shipment.id],
          );

          await conn.query(
            `INSERT INTO shipment_events (shipment_id, status, description)
         VALUES (?, 'rto_processed', 'Stock restored + refund triggered')`,
            [shipment.id],
          );

          await conn.commit();

          // Refund and notification outside transaction (external calls)
          const refundAmount =
            Number(amountRow.amount || 0) +
            Number(lockedShipment.shipping_charges || 0);

          if (refundAmount > 0) {
            try {
              await RefundService.processRefund({
                orderId: shipment.order_id,
                shipmentId: shipment.id,
                vendorOrderId: shipment.vendor_order_id,
                amount: refundAmount,
                refundKey: `shipment_${shipment.id}_rto_refund`,
              });
            } catch (error) {
              await sendOpsAlert({
                level: "critical",
                category: "refund",
                message: `RTO refund of Rs. ${refundAmount} failed for shipment ${shipment.id} of order ${shipment.order_id}`,
                meta: { orderId: shipment.order_id, shipmentId: shipment.id, error: error.message },
              });
            }
          }

          // ==========================
          // NOTIFY USER (ONCE)
          // ==========================
          const [existingNotif] = await db.query(
            `
          SELECT notification_id FROM notifications
          WHERE reference_type = 'order'
          AND reference_id = ?
          AND type = 'rto'
          LIMIT 1
        `,
            [shipment.order_id],
          );

          if (!existingNotif.length && userId) {
            notifyUser({
              userId,
              module: "ecommerce",
              type: "rto",
              title: "Order returned",
              message:
                "Your order could not be delivered and is being returned.",
              icon: "rotate-ccw",
              reference_type: "order",
              reference_id: shipment.order_id,
              action_url: `/orders/order-details/${shipment.order_id}`,
            }, "RTO notification");
            sendEcommerceOrderStatusMail({
              orderId: shipment.order_id,
              status: "rto",
              awb: shipment.awb_number,
            }).catch((err) => console.error("RTO mail failed:", err));
          }
        } else {
          await conn.rollback();
        }
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }

    await syncOrderStatus(shipment.order_id);
  } catch (err) {
    console.error("Tracking update failed:", err);
  }
}

module.exports = {
  mapXpressStatus,
  syncOrderStatus,
  syncVendorOrderStatus,
  updateShipmentTracking,
};
