function acceptsFirstPaymentCapture(orderStatus) {
  return orderStatus === "pending_payment";
}

function vendorStatusForShipment(shipmentStatus) {
  if (shipmentStatus === "delivered") return "delivered";
  if (["picked_up", "in_transit", "out_for_delivery"].includes(shipmentStatus)) {
    return "shipped";
  }
  if (["cancelled", "rto"].includes(shipmentStatus)) return "cancelled";
  return "processing";
}

// Parent status of a multi-vendor order. Cancelled shipments are out of the
// order; once every other parcel is delivered or returned, a delivered one
// closes it. Returns null when there is nothing to change.
function deriveParentOrderStatus(shipmentStatuses) {
  const statuses = shipmentStatuses.filter((status) => status !== "cancelled");
  if (!statuses.length) return null;

  const moving = ["picked_up", "in_transit", "out_for_delivery"];
  const waiting = ["pending", "booking_in_progress", "booking_failed", "booked", "pickup_scheduled"];
  const has = (list) => statuses.some((status) => list.includes(status));

  if (statuses.every((status) => status === "delivered")) return "delivered";
  if (statuses.includes("ndr")) return "delivery_failed";
  if (statuses.every((status) => status === "rto")) return "rto";
  if (statuses.every((status) => ["delivered", "rto"].includes(status))) return "delivered";
  if (statuses.every((status) => moving.includes(status))) return "shipped";
  if (has(moving) || has(["delivered", "rto"])) return "partially_shipped";
  if (has(waiting)) return "processing";
  return null;
}

function canRequestCancellation(orderStatus) {
  return ["paid", "processing"].includes(orderStatus);
}

function canCancelShipment(shipmentStatus) {
  return [
    "awaiting_payment",
    "pending",
    "booking_in_progress",
    "booked",
  ].includes(shipmentStatus);
}

module.exports = {
  acceptsFirstPaymentCapture,
  deriveParentOrderStatus,
  vendorStatusForShipment,
  canRequestCancellation,
  canCancelShipment,
};
