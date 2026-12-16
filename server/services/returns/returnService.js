const db = require("../../config/database");
const ekartService = require("../Ekart/ekart_service");
const RefundService = require("../Razorpay/ecommerceRefundService");
const { addWalletAdjustment } = require("../rewards/ecommerceWalletService");
const { sendOpsAlert } = require("../alertService");
const { notifyUser } = require("../../app/common/utils/notification");
const { loadBookingContext } = require("../../app/ecommerce/v1/utils/webhook");
const { shouldSkipCourierBooking } = require("../../app/ecommerce/v1/utils/courierBookingPolicy");
const { BOOKING_UNCONFIRMED, EKART_COURIER_PREFIX } = require("../courier/courierPolicy");
const {
  CLOSED_LEG_STATUSES,
  LEGS,
  buildReturnOrderNumber,
  calculateReturnRefund,
  canPerformReturnAction,
  stageAfterCourierUpdate,
} = require("../../app/ecommerce/v1/utils/returnFlowPolicy");

const MAX_BOOKING_ATTEMPTS = 5;
const ALL_SCOPE = { sql: "1 = 1", params: [] };

function returnError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

const notAllowed = () =>
  returnError("RETURN_ACTION_NOT_ALLOWED", "This action is not available at the current stage");

function returnServiceType() {
  return String(process.env.EKART_RETURN_SERVICE_TYPE || "SURFACE").toUpperCase() === "EXPRESS"
    ? "EXPRESS"
    : "SURFACE";
}

function alertOps(category, message, meta, level = "critical") {
  return sendOpsAlert({ level, category, message, meta }).catch(() => {});
}

function notifyCustomer(request, type, title, message) {
  notifyUser(
    {
      userId: request.user_id,
      module: "ecommerce",
      type,
      title,
      message,
      icon: "rotate-ccw",
      reference_type: "order_item",
      reference_id: request.order_item_id,
      action_url: `/orders/order-details/${request.order_id}`,
    },
    `return ${type} notification`,
  );
}

async function inTransaction(work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

// Locks the request row; every stage change goes through this lock.
async function lockRequest(conn, requestId, scope = ALL_SCOPE) {
  const [[request]] = await conn.query(
    `SELECT r.request_id, r.order_item_id, r.vendor_id, r.user_id, r.request_type,
            r.reason, r.status, r.stage, r.refund_amount, r.replacement_reserved,
            r.stage_note, oi.order_id, oi.vendor_order_id, oi.variant_id, oi.quantity,
            oi.final_price, oi.reward_coins_used, oi.reward_coins_earned
     FROM product_return_requests r
     JOIN eorder_items oi ON oi.order_item_id = r.order_item_id
     WHERE r.request_id = ? AND ${scope.sql} FOR UPDATE`,
    [requestId, ...scope.params],
  );
  if (!request) throw returnError("RETURN_REQUEST_NOT_FOUND", "Request not found");
  return request;
}

function logEvent(conn, requestId, event, detail = null) {
  return conn.query(
    `INSERT INTO ecommerce_return_events (request_id, event, detail) VALUES (?, ?, ?)`,
    [requestId, event, detail ? String(detail).slice(0, 500) : null],
  );
}

async function setStage(conn, request, stage, note = null) {
  await conn.query(
    `UPDATE product_return_requests SET stage = ?, stage_note = ? WHERE request_id = ?`,
    [stage, note ? String(note).slice(0, 1000) : null, request.request_id],
  );
  await logEvent(conn, request.request_id, stage, note);
  request.stage = stage;
}

async function createLeg(conn, request, leg) {
  const [[{ attempt }]] = await conn.query(
    `SELECT COALESCE(MAX(attempt), 0) + 1 AS attempt
     FROM ecommerce_return_shipments WHERE request_id = ? AND leg = ?`,
    [request.request_id, leg],
  );
  const [created] = await conn.query(
    `INSERT INTO ecommerce_return_shipments (request_id, leg, attempt, vendor_id, order_id)
     VALUES (?, ?, ?, ?, ?)`,
    [request.request_id, leg, attempt, request.vendor_id, request.order_id],
  );
  return created.insertId;
}

async function lockOpenLeg(conn, requestId) {
  const [[leg]] = await conn.query(
    `SELECT * FROM ecommerce_return_shipments
     WHERE request_id = ? AND status NOT IN (?)
     ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [requestId, CLOSED_LEG_STATUSES],
  );
  return leg || null;
}

// Stops the open leg. A parcel not yet picked up is cancelled at the courier
// first, so a refusal leaves everything as it was.
async function cancelOpenLeg(conn, requestId, { allowMoving = false } = {}) {
  const leg = await lockOpenLeg(conn, requestId);
  if (!leg) return;
  if (Number(leg.booking_in_progress)) {
    throw returnError("RETURN_BOOKING_IN_PROGRESS", "A courier booking is in progress. Try again in a few minutes");
  }
  if (leg.awb_number) {
    const moving = !["booked", "pending"].includes(leg.status);
    if (moving && !allowMoving) throw notAllowed();
    if (!moving) {
      const result = await ekartService.cancelShipment(leg.awb_number);
      if (!result.status && !/already\s+cancel/i.test(String(result.error))) {
        throw returnError("COURIER_CANCELLATION_FAILED", "Courier cancellation failed. Please try again");
      }
    }
  }
  await conn.query(
    `UPDATE ecommerce_return_shipments SET status = 'cancelled' WHERE id = ?`,
    [leg.id],
  );
}

function restockVariant(conn, request) {
  return conn.query(
    `UPDATE product_variants SET stock = stock + ? WHERE variant_id = ?`,
    [request.quantity, request.variant_id],
  );
}

async function releaseReplacementStock(conn, request) {
  if (!Number(request.replacement_reserved)) return;
  await restockVariant(conn, request);
  await conn.query(
    `UPDATE product_return_requests SET replacement_reserved = 0 WHERE request_id = ?`,
    [request.request_id],
  );
  request.replacement_reserved = 0;
}

// Coins and the refund amount are fixed here; the money leaves after commit.
async function settleReturnedLine(conn, request) {
  const refund = calculateReturnRefund({
    finalPrice: request.final_price,
    rewardCoinsUsed: request.reward_coins_used,
  });

  const credited = await addWalletAdjustment(conn, {
    userId: request.user_id,
    coins: refund.wallet,
    orderId: request.order_id,
    referenceId: request.order_item_id,
    transactionType: "credit",
    reasonCode: "RETURN_COIN_REFUND",
    title: "Coins refunded for returned item",
  });
  if (credited) {
    await conn.query(
      `INSERT INTO order_refunds
        (order_id, order_item_id, vendor_order_id, refund_amount, refund_method, status, refund_key)
       VALUES (?, ?, ?, ?, 'wallet', 'completed', ?)`,
      [request.order_id, request.order_item_id, request.vendor_order_id, refund.wallet, `return_${request.request_id}_wallet_refund`],
    );
  }

  // Earned coins are taken back only if the order already paid them out.
  const [[rewarded]] = await conn.query(
    `SELECT 1 AS found FROM wallet_transactions
     WHERE user_id = ? AND reference_id = ? AND transaction_type = 'credit'
       AND reason_code = 'ORDER_REWARD' LIMIT 1`,
    [request.user_id, request.order_id],
  );
  if (rewarded) {
    await addWalletAdjustment(conn, {
      userId: request.user_id,
      coins: request.reward_coins_earned,
      orderId: request.order_id,
      referenceId: request.order_item_id,
      transactionType: "debit",
      reasonCode: "RETURN_REWARD_REVERSAL",
      title: "Returned item reward reversed",
    });
  }

  await conn.query(
    `UPDATE product_return_requests SET refund_amount = ?, refunded_at = NOW() WHERE request_id = ?`,
    [refund.original, request.request_id],
  );
  request.refund_amount = refund.original;
  await setStage(conn, request, refund.original > 0 ? "refund_pending" : "completed");
}

// Safe to repeat: the refund key makes the gateway call idempotent.
async function payRefund(requestId) {
  const [[request]] = await db.query(
    `SELECT r.request_id, r.order_item_id, r.user_id, r.stage, r.stage_note, r.refund_amount,
            oi.order_id, oi.vendor_order_id
     FROM product_return_requests r
     JOIN eorder_items oi ON oi.order_item_id = r.order_item_id
     WHERE r.request_id = ?`,
    [requestId],
  );
  if (request?.stage !== "refund_pending") return false;

  try {
    await RefundService.processRefund({
      orderId: request.order_id,
      orderItemId: request.order_item_id,
      vendorOrderId: request.vendor_order_id,
      amount: Number(request.refund_amount),
      refundKey: `return_${requestId}_refund`,
    });
  } catch (error) {
    // Alert once; later retries stay quiet.
    if (!request.stage_note) {
      await db.query(
        `UPDATE product_return_requests SET stage_note = ? WHERE request_id = ?`,
        [`Refund failed: ${error.message}`.slice(0, 1000), requestId],
      );
      await alertOps("refund", `Return refund of Rs. ${request.refund_amount} failed for request ${requestId}`, { requestId, orderId: request.order_id, error: error.message });
    }
    return false;
  }

  await inTransaction(async (conn) => {
    const locked = await lockRequest(conn, requestId);
    if (locked.stage === "refund_pending") await setStage(conn, locked, "completed");
  });
  notifyCustomer(request, "return_refund", "Return refund started", `Your refund of Rs. ${Number(request.refund_amount).toFixed(2)} is being processed.`);
  return true;
}

// Holds a unit for the exchange and queues and books its delivery.
async function queueReplacement(requestId) {
  const outcome = await inTransaction(async (conn) => {
    const request = await lockRequest(conn, requestId);
    if (request.stage !== "replacement_pending" || (await lockOpenLeg(conn, requestId))) return {};

    if (!Number(request.replacement_reserved)) {
      const [reserved] = await conn.query(
        `UPDATE product_variants SET stock = stock - ? WHERE variant_id = ? AND stock >= ?`,
        [request.quantity, request.variant_id, request.quantity],
      );
      if (!reserved.affectedRows) {
        if (request.stage_note) return {};
        await setStage(conn, request, "replacement_pending", "Replacement is out of stock");
        return { outOfStock: true };
      }
      await conn.query(
        `UPDATE product_return_requests SET replacement_reserved = 1, stage_note = NULL WHERE request_id = ?`,
        [requestId],
      );
    }
    return { legId: await createLeg(conn, request, LEGS.REPLACEMENT) };
  });

  if (outcome.outOfStock) {
    await alertOps("return_replacement", `Replacement out of stock for request ${requestId}. Restock or convert it to a refund`, { requestId }, "warning");
  }
  if (outcome.legId) await bookLeg(outcome.legId);
}

// ==========================
// BOOKING
// ==========================
async function loadLegContext(leg, request) {
  const base = await loadBookingContext(request.order_id, request.vendor_id);
  const item = base.items.find((row) => Number(row.order_item_id) === Number(request.order_item_id));
  if (!item || !base.vendorAddress) throw new Error("Pickup details are incomplete");

  return {
    ...base,
    items: [item],
    orderNumber: buildReturnOrderNumber(base.orderNumber, { requestId: request.request_id, leg: leg.leg, attempt: leg.attempt }),
    // Product weight is stored in kilograms, couriers expect grams.
    shipment: {
      weight: Math.round(Number(item.weight) * Number(item.quantity) * 1000),
      length: item.length,
      breadth: item.breadth,
      height: Number(item.height) * Number(item.quantity),
    },
  };
}

async function assertReverseServiceable(context) {
  const [customer, seller] = await Promise.all([
    ekartService.checkPincode(context.order.zipcode),
    ekartService.checkPincode(context.vendorAddress.pincode),
  ]);
  if (customer?.details?.reverse_pickup === false || seller?.details?.reverse_drop === false) {
    const error = new Error("Reverse pickup is not serviceable for these pincodes");
    error.permanent = true;
    throw error;
  }
}

// Gives up on a leg and moves the request to the matching failed stage.
async function failLegBooking(leg, status, message) {
  await inTransaction(async (conn) => {
    const request = await lockRequest(conn, leg.request_id);
    await conn.query(
      `UPDATE ecommerce_return_shipments
       SET status = ?, booking_in_progress = 0, last_booking_error = ? WHERE id = ?`,
      [status, message, leg.id],
    );
    const reverse = leg.leg === LEGS.REVERSE;
    if (request.stage !== (reverse ? "pickup_pending" : "replacement_pending")) return;
    // An unconfirmed booking may exist at the courier, so its unit stays held.
    if (!reverse && status === "booking_failed") await releaseReplacementStock(conn, request);
    await setStage(conn, request, reverse ? "pickup_failed" : "replacement_failed", message);
  });
  await alertOps(
    "return_booking",
    status === "booking_unconfirmed"
      ? `Check the courier panel before rebooking return request ${leg.request_id}: ${message}`
      : `Courier booking failed for return request ${leg.request_id}: ${message}`,
    { requestId: leg.request_id, legId: leg.id },
  );
}

async function bookLeg(legId) {
  const [[leg]] = await db.query(`SELECT * FROM ecommerce_return_shipments WHERE id = ?`, [legId]);
  if (!leg || leg.status !== "pending") return;

  const [[request]] = await db.query(
    `SELECT r.request_id, r.order_item_id, r.vendor_id, r.user_id, r.reason, r.status, oi.order_id
     FROM product_return_requests r
     JOIN eorder_items oi ON oi.order_item_id = r.order_item_id
     WHERE r.request_id = ?`,
    [leg.request_id],
  );
  if (request?.status !== "approved" || shouldSkipCourierBooking({ userId: request.user_id })) return;

  const [claim] = await db.query(
    `UPDATE ecommerce_return_shipments
     SET booking_in_progress = 1, booking_last_attempt_at = NOW()
     WHERE id = ? AND status = 'pending' AND booking_in_progress = 0`,
    [legId],
  );
  if (!claim.affectedRows) return;

  let booked;
  const serviceType = returnServiceType();
  try {
    if (!ekartService.isEkartConfigured()) throw new Error("Ekart is not configured");
    const context = await loadLegContext(leg, request);
    if (leg.leg === LEGS.REVERSE) {
      await assertReverseServiceable(context);
      booked = await ekartService.bookReverseShipment(context, serviceType, {
        reason: request.reason,
        qcEnabled: String(process.env.EKART_QC_ENABLED).toLowerCase() === "true",
      });
    } else {
      booked = await ekartService.bookShipment(context, serviceType);
    }
    if (!booked.status) throw new Error(booked.message || "Courier booking failed");
  } catch (error) {
    if (error.code === BOOKING_UNCONFIRMED) {
      return failLegBooking(leg, "booking_unconfirmed", error.message);
    }
    if (error.permanent || Number(leg.booking_attempts) + 1 >= MAX_BOOKING_ATTEMPTS) {
      return failLegBooking(leg, "booking_failed", error.message);
    }
    await db.query(
      `UPDATE ecommerce_return_shipments
       SET booking_in_progress = 0, booking_attempts = booking_attempts + 1, last_booking_error = ?
       WHERE id = ?`,
      [error.message, legId],
    );
    return;
  }

  await inTransaction(async (conn) => {
    const locked = await lockRequest(conn, leg.request_id);
    await conn.query(
      `UPDATE ecommerce_return_shipments
       SET status = 'booked', courier_id = ?, courier_name = ?, awb_number = ?, manifest_url = ?,
           booking_in_progress = 0, booking_attempts = booking_attempts + 1, last_booking_error = NULL
       WHERE id = ?`,
      [`${EKART_COURIER_PREFIX}${serviceType}`, "Ekart", booked.data.awb_number, booked.data.manifest, legId],
    );
    const next = stageAfterCourierUpdate({ stage: locked.stage, leg: leg.leg, legStatus: "booked" });
    if (next) await setStage(conn, locked, next);
  });
  const reverse = leg.leg === LEGS.REVERSE;
  notifyCustomer(
    request,
    reverse ? "return_pickup_booked" : "replacement_booked",
    reverse ? "Pickup scheduled" : "Replacement booked",
    reverse ? "Your return pickup has been scheduled." : "Your replacement has been booked for delivery.",
  );
}

// ==========================
// TRACKING
// ==========================
async function trackLeg(leg) {
  if (!leg.awb_number || CLOSED_LEG_STATUSES.includes(leg.status)) return;

  const response = await ekartService.trackShipment(leg.awb_number);
  if (!response?.status) return;
  const { mapped_status: mapped, rto_delivered: rtoDelivered, exception, current_status: raw } = response.data;

  const changes = await inTransaction(async (conn) => {
    const request = await lockRequest(conn, leg.request_id);
    const [[current]] = await conn.query(
      `SELECT status, raw_status FROM ecommerce_return_shipments WHERE id = ? FOR UPDATE`,
      [leg.id],
    );
    if (CLOSED_LEG_STATUSES.includes(current.status)) return {};

    const newException = Boolean(exception) && current.raw_status !== raw;
    if (newException) await logEvent(conn, leg.request_id, "exception", exception);

    if (!mapped) {
      await conn.query(
        `UPDATE ecommerce_return_shipments SET raw_status = ?, last_tracked_at = NOW() WHERE id = ?`,
        [raw, leg.id],
      );
      return { request, newException };
    }

    const reverse = leg.leg === LEGS.REVERSE;
    const closedByRto = mapped === "rto" && (reverse || rtoDelivered);
    await conn.query(
      `UPDATE ecommerce_return_shipments SET status = ?, raw_status = ?, last_tracked_at = NOW() WHERE id = ?`,
      [closedByRto ? "rto_closed" : mapped, raw, leg.id],
    );

    const next = stageAfterCourierUpdate({ stage: request.stage, leg: leg.leg, legStatus: mapped, rtoDelivered });
    if (next) {
      if (next === "replacement_failed") await releaseReplacementStock(conn, request);
      await setStage(conn, request, next, next.endsWith("_failed") ? `Courier reported "${raw}"` : null);
      if (next === "received") {
        await conn.query(`UPDATE product_return_requests SET received_at = NOW() WHERE request_id = ?`, [leg.request_id]);
      }
    }
    return { request, next, newException, newNdr: mapped === "ndr" && current.status !== "ndr" };
  });

  const { request, next, newException, newNdr } = changes;
  if (!request) return;
  if (newException || next?.endsWith("_failed")) {
    await alertOps("return_exception", `Return request ${leg.request_id} (${leg.leg}) reported "${raw}" on AWB ${leg.awb_number}`, { requestId: leg.request_id, legId: leg.id });
  }
  if (newNdr) {
    notifyCustomer(request, "return_attempt_failed", leg.leg === LEGS.REVERSE ? "Pickup attempt failed" : "Delivery attempt failed", "The courier could not complete the attempt. Open your request to retry.");
  }
  if (next === "received") notifyCustomer(request, "return_received", "Return received", "The seller has received your item and will inspect it.");
  if (next === "completed") notifyCustomer(request, "replacement_delivered", "Replacement delivered", "Your replacement has been delivered.");
}

// ==========================
// ACTIONS
// ==========================
// Runs inside the approval transaction. Book the returned leg id after commit.
async function startPickup(conn, requestId) {
  const request = await lockRequest(conn, requestId);
  await setStage(conn, request, "pickup_pending");
  return createLeg(conn, request, LEGS.REVERSE);
}

function assertAction(action, request, isManager) {
  const allowed = canPerformReturnAction(action, {
    status: request.status,
    stage: request.stage,
    requestType: request.request_type,
    isManager,
  });
  if (!allowed) throw notAllowed();
}

async function cancelRequest({ requestId, userId }) {
  await inTransaction(async (conn) => {
    const request = await lockRequest(conn, requestId, { sql: "r.user_id = ?", params: [userId] });
    assertAction("cancel", request);
    await cancelOpenLeg(conn, requestId);
    await conn.query(`UPDATE product_return_requests SET status = 'cancelled' WHERE request_id = ?`, [requestId]);
    await setStage(conn, request, "cancelled");
  });
}

async function rebook({ requestId, scope, courierChecked = false }) {
  const outcome = await inTransaction(async (conn) => {
    const request = await lockRequest(conn, requestId, scope);
    assertAction("rebook", request);
    const replacement = String(request.stage).startsWith("replacement_");
    const leg = replacement ? LEGS.REPLACEMENT : LEGS.REVERSE;

    const [[last]] = await conn.query(
      `SELECT status FROM ecommerce_return_shipments WHERE request_id = ? AND leg = ? ORDER BY id DESC LIMIT 1`,
      [requestId, leg],
    );
    if (last?.status === "booking_unconfirmed" && !courierChecked) {
      throw returnError("COURIER_CHECK_REQUIRED", "Confirm in the courier panel that no shipment was created, then rebook");
    }
    const open = await lockOpenLeg(conn, requestId);
    if (open && open.status !== "pending") throw notAllowed();
    if (open) return replacement ? { replacement } : { legId: open.id };

    await setStage(conn, request, replacement ? "replacement_pending" : "pickup_pending");
    return replacement ? { replacement } : { legId: await createLeg(conn, request, leg) };
  });

  if (!outcome.replacement) return bookLeg(outcome.legId);

  await queueReplacement(requestId);
  const [[pending]] = await db.query(
    `SELECT id FROM ecommerce_return_shipments WHERE request_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`,
    [requestId],
  );
  if (pending) await bookLeg(pending.id);
}

// For self-shipped items and pincodes without reverse pickup.
async function markReceived({ requestId, scope, note }) {
  await inTransaction(async (conn) => {
    const request = await lockRequest(conn, requestId, scope);
    assertAction("mark_received", request);
    await cancelOpenLeg(conn, requestId, { allowMoving: true });
    await setStage(conn, request, "received", note || "Marked received manually");
    await conn.query(`UPDATE product_return_requests SET received_at = NOW() WHERE request_id = ?`, [requestId]);
  });
}

async function inspect({ requestId, scope, passed, restock, note, isManager }) {
  const request = await inTransaction(async (conn) => {
    const locked = await lockRequest(conn, requestId, scope);
    assertAction(passed ? "inspect_pass" : "inspect_fail", locked, isManager);

    if (!passed) {
      await setStage(conn, locked, "qc_failed", note);
      return locked;
    }
    // A damaged unit sent for replacement is not sellable unless stated.
    if (restock ?? locked.request_type === "return") await restockVariant(conn, locked);
    if (locked.request_type === "return") await settleReturnedLine(conn, locked);
    else await setStage(conn, locked, "replacement_pending");
    return locked;
  });

  if (!passed) {
    notifyCustomer(request, "return_rejected", "Return inspection failed", "Your returned item did not pass inspection. Our team will contact you.");
    await alertOps("return_qc", `Return request ${requestId} failed inspection: ${note}`, { requestId }, "warning");
  } else if (request.stage === "refund_pending") {
    await payRefund(requestId);
  } else if (request.stage === "replacement_pending") {
    await queueReplacement(requestId);
  }
}

async function convertToRefund({ requestId, scope }) {
  await inTransaction(async (conn) => {
    const request = await lockRequest(conn, requestId, scope);
    assertAction("convert_to_refund", request);
    const [[last]] = await conn.query(
      `SELECT status FROM ecommerce_return_shipments WHERE request_id = ? AND leg = ? ORDER BY id DESC LIMIT 1`,
      [requestId, LEGS.REPLACEMENT],
    );
    if (last?.status === "booking_unconfirmed") {
      throw returnError("COURIER_CHECK_REQUIRED", "A replacement may exist at the courier. Rebook or resolve it first");
    }
    await cancelOpenLeg(conn, requestId);
    await releaseReplacementStock(conn, request);
    await conn.query(`UPDATE product_return_requests SET request_type = 'return' WHERE request_id = ?`, [requestId]);
    await logEvent(conn, requestId, "converted_to_refund");
    await settleReturnedLine(conn, request);
  });
  await payRefund(requestId);
}

// The customer asks the courier to try a failed pickup or delivery again.
async function retryAttempt({ requestId, userId }) {
  const [[leg]] = await db.query(
    `SELECT s.awb_number FROM ecommerce_return_shipments s
     JOIN product_return_requests r ON r.request_id = s.request_id
     WHERE s.request_id = ? AND r.user_id = ? AND s.status = 'ndr'
     ORDER BY s.id DESC LIMIT 1`,
    [requestId, userId],
  );
  if (!leg) throw notAllowed();
  await ekartService.applyNdrAction({ action: "retry", trackingId: leg.awb_number });
}

async function history(requestId) {
  const [shipments] = await db.query(
    `SELECT id, leg, attempt, courier_name, awb_number, status, raw_status, created_at, updated_at
     FROM ecommerce_return_shipments WHERE request_id = ? ORDER BY id`,
    [requestId],
  );
  const [events] = await db.query(
    `SELECT event, detail, created_at FROM ecommerce_return_events WHERE request_id = ? ORDER BY id`,
    [requestId],
  );
  return { shipments, events };
}

// ==========================
// RECONCILIATION (cron)
// ==========================
async function eachSafely(rows, label, work) {
  for (const row of rows) {
    try {
      await work(row);
    } catch (error) {
      console.error(`[RETURNS] ${label} failed for ${row.id ?? row.request_id}:`, error.message);
    }
  }
}

async function reconcile() {
  // A process that died mid-booking may have created the shipment.
  const [stale] = await db.query(
    `SELECT * FROM ecommerce_return_shipments
     WHERE status = 'pending' AND booking_in_progress = 1
       AND booking_last_attempt_at < NOW() - INTERVAL 15 MINUTE`,
  );
  await eachSafely(stale, "stale booking", (leg) => failLegBooking(leg, "booking_unconfirmed", "Booking was interrupted"));

  const [pending] = await db.query(
    `SELECT id FROM ecommerce_return_shipments
     WHERE status = 'pending' AND booking_in_progress = 0
       AND (booking_last_attempt_at IS NULL OR booking_last_attempt_at < NOW() - INTERVAL 5 MINUTE)
     LIMIT 50`,
  );
  await eachSafely(pending, "booking", (leg) => bookLeg(leg.id));

  const [moving] = await db.query(
    `SELECT * FROM ecommerce_return_shipments WHERE awb_number IS NOT NULL AND status NOT IN (?)
     ORDER BY last_tracked_at LIMIT 200`,
    [CLOSED_LEG_STATUSES],
  );
  await eachSafely(moving, "tracking", trackLeg);

  const [refunds] = await db.query(`SELECT request_id FROM product_return_requests WHERE stage = 'refund_pending' LIMIT 50`);
  await eachSafely(refunds, "refund", (row) => payRefund(row.request_id));

  const [replacements] = await db.query(`SELECT request_id FROM product_return_requests WHERE stage = 'replacement_pending' LIMIT 50`);
  await eachSafely(replacements, "replacement", (row) => queueReplacement(row.request_id));
}

module.exports = {
  bookLeg,
  cancelRequest,
  convertToRefund,
  history,
  inspect,
  markReceived,
  payRefund,
  queueReplacement,
  rebook,
  reconcile,
  retryAttempt,
  startPickup,
  trackLeg,
};
