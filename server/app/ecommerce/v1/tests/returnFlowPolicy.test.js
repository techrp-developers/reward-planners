const test = require("node:test");
const assert = require("node:assert/strict");
const {
  LEGS,
  buildReturnOrderNumber,
  calculateReturnRefund,
  canPerformReturnAction,
  stageAfterCourierUpdate,
} = require("../utils/returnFlowPolicy");
const { deriveParentOrderStatus } = require("../utils/lifecyclePolicy");

const after = (stage, leg, legStatus, rtoDelivered) =>
  stageAfterCourierUpdate({ stage, leg, legStatus, rtoDelivered });

test("a reverse pickup moves forward only", () => {
  assert.equal(after("pickup_pending", LEGS.REVERSE, "booked"), "pickup_booked");
  assert.equal(after("pickup_booked", LEGS.REVERSE, "picked_up"), "picked_up");
  assert.equal(after("picked_up", LEGS.REVERSE, "out_for_delivery"), "in_transit");
  assert.equal(after("in_transit", LEGS.REVERSE, "delivered"), "received");
  // late or repeated scans
  assert.equal(after("in_transit", LEGS.REVERSE, "picked_up"), null);
  assert.equal(after("received", LEGS.REVERSE, "cancelled"), null);
  assert.equal(after("refund_pending", LEGS.REVERSE, "delivered"), null);
});

test("failed courier legs are surfaced", () => {
  assert.equal(after("pickup_booked", LEGS.REVERSE, "cancelled"), "pickup_failed");
  assert.equal(after("in_transit", LEGS.REVERSE, "rto"), "pickup_failed");
  assert.equal(after("pickup_booked", LEGS.REVERSE, "ndr"), null);
  assert.equal(after("replacement_in_transit", LEGS.REPLACEMENT, "rto", false), null);
  assert.equal(after("replacement_in_transit", LEGS.REPLACEMENT, "rto", true), "replacement_failed");
  assert.equal(after("replacement_booked", LEGS.REPLACEMENT, "ndr"), "replacement_in_transit");
  assert.equal(after("replacement_in_transit", LEGS.REPLACEMENT, "delivered"), "completed");
});

test("actions are limited to the stages where they are safe", () => {
  const can = (action, status, stage, extra = {}) =>
    canPerformReturnAction(action, { status, stage, requestType: "return", ...extra });

  assert.equal(can("cancel", "pending", null), true);
  assert.equal(can("cancel", "approved", "pickup_booked"), true);
  assert.equal(can("cancel", "approved", "picked_up"), false);
  assert.equal(can("cancel", "rejected", null), false);
  assert.equal(can("inspect_pass", "approved", "in_transit"), false);
  assert.equal(can("inspect_pass", "approved", "received"), true);
  assert.equal(can("inspect_pass", "approved", "qc_failed"), false);
  assert.equal(can("inspect_pass", "approved", "qc_failed", { isManager: true }), true);
  assert.equal(can("inspect_pass", "approved", "refund_pending"), false);
  assert.equal(can("rebook", "approved", null), true);
  assert.equal(can("rebook", "approved", "completed"), false);
  assert.equal(can("mark_received", "approved", "pickup_failed"), true);
  assert.equal(can("convert_to_refund", "approved", "replacement_failed"), false);
  assert.equal(can("convert_to_refund", "approved", "replacement_failed", { requestType: "replacement" }), true);
});

test("a return refunds the line and its coins, never shipping", () => {
  assert.deepEqual(
    calculateReturnRefund({ finalPrice: "420.00", rewardCoinsUsed: 30 }),
    { original: 420, wallet: 30 },
  );
});

test("every courier attempt has its own order number", () => {
  const base = { requestId: 12, leg: LEGS.REVERSE, attempt: 1 };
  assert.equal(buildReturnOrderNumber("ORD-1-V7", base), "ORD-1-V7-R12");
  assert.equal(buildReturnOrderNumber("ORD-1-V7", { ...base, attempt: 2 }), "ORD-1-V7-R12-2");
  assert.equal(buildReturnOrderNumber("ORD-1-V7", { ...base, leg: LEGS.REPLACEMENT }), "ORD-1-V7-X12");
});

test("a multi-vendor order status ignores cancelled parcels", () => {
  const cases = [
    [["delivered", "cancelled"], "delivered"],
    [["delivered", "rto"], "delivered"],
    [["delivered", "booked"], "partially_shipped"],
    [["in_transit", "out_for_delivery"], "shipped"],
    [["in_transit", "pending"], "partially_shipped"],
    [["delivered", "ndr"], "delivery_failed"],
    [["rto", "cancelled"], "rto"],
    [["booked", "pending"], "processing"],
    [["cancelled", "cancelled"], null],
  ];
  for (const [statuses, expected] of cases) {
    assert.equal(deriveParentOrderStatus(statuses), expected, statuses.join());
  }
});
