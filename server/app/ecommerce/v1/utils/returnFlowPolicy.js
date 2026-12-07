// State machine for what happens after a return or replacement is approved.
//
// return:      pickup_pending > pickup_booked > picked_up > in_transit > received
//              > refund_pending > completed
// replacement: ... received > replacement_pending > replacement_booked
//              > replacement_in_transit > completed
// side exits:  pickup_failed, replacement_failed, qc_failed, cancelled

const LEGS = { REVERSE: "reverse_pickup", REPLACEMENT: "replacement_delivery" };

const REVERSE_PROGRESS = ["pickup_pending", "pickup_booked", "picked_up", "in_transit", "received"];
const REPLACEMENT_PROGRESS = ["replacement_pending", "replacement_booked", "replacement_in_transit", "completed"];

// Legs in these states will never change again.
const CLOSED_LEG_STATUSES = ["delivered", "cancelled", "rto_closed", "booking_failed", "booking_unconfirmed"];

const REVERSE_STAGE_BY_LEG = {
  booked: "pickup_booked",
  picked_up: "picked_up",
  in_transit: "in_transit",
  out_for_delivery: "in_transit",
  delivered: "received",
};

const REPLACEMENT_STAGE_BY_LEG = {
  booked: "replacement_booked",
  picked_up: "replacement_in_transit",
  in_transit: "replacement_in_transit",
  out_for_delivery: "replacement_in_transit",
  ndr: "replacement_in_transit",
  delivered: "completed",
};

// Returns the stage a courier update leads to, or null to leave it alone.
// Stages only move forward, so a late or repeated scan changes nothing.
function stageAfterCourierUpdate({ stage, leg, legStatus, rtoDelivered = false }) {
  const reverse = leg === LEGS.REVERSE;
  const progress = reverse ? REVERSE_PROGRESS : REPLACEMENT_PROGRESS;
  const current = progress.indexOf(stage);
  if (current === -1 || current === progress.length - 1) return null;

  const failed = reverse ? "pickup_failed" : "replacement_failed";
  if (legStatus === "cancelled") return failed;
  // A reverse parcel sent back never reaches the seller. A replacement is only
  // lost to the customer once it is back with the seller.
  if (legStatus === "rto") return reverse || rtoDelivered ? failed : null;

  const next = (reverse ? REVERSE_STAGE_BY_LEG : REPLACEMENT_STAGE_BY_LEG)[legStatus];
  return next && progress.indexOf(next) > current ? next : null;
}

function canPerformReturnAction(action, { status, stage = null, requestType, isManager = false }) {
  if (action === "cancel") {
    if (status === "pending") return true;
    return status === "approved" && ["pickup_pending", "pickup_booked", "pickup_failed"].includes(stage);
  }
  if (status !== "approved") return false;

  switch (action) {
    case "rebook":
      // A null stage is an approval from before pickups were automated.
      return [null, "pickup_pending", "pickup_failed", "replacement_pending", "replacement_failed"].includes(stage);
    case "mark_received":
      return [null, "pickup_pending", "pickup_booked", "pickup_failed", "picked_up", "in_transit"].includes(stage);
    case "inspect_pass":
      return stage === "received" || (stage === "qc_failed" && isManager);
    case "inspect_fail":
      return stage === "received";
    case "convert_to_refund":
      return requestType === "replacement" && ["replacement_pending", "replacement_failed"].includes(stage);
    default:
      return false;
  }
}

// Shipping is not refunded on a customer return; coins used on the line are.
function calculateReturnRefund({ finalPrice, rewardCoinsUsed }) {
  return {
    original: Math.max(0, Number(finalPrice || 0)),
    wallet: Math.max(0, Number(rewardCoinsUsed || 0)),
  };
}

// Couriers reject a repeated order number, so every attempt gets its own.
function buildReturnOrderNumber(orderNumber, { requestId, leg, attempt }) {
  const kind = leg === LEGS.REVERSE ? "R" : "X";
  return `${orderNumber}-${kind}${requestId}${attempt > 1 ? `-${attempt}` : ""}`;
}

module.exports = {
  CLOSED_LEG_STATUSES,
  LEGS,
  buildReturnOrderNumber,
  calculateReturnRefund,
  canPerformReturnAction,
  stageAfterCourierUpdate,
};
