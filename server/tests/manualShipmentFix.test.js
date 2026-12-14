const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

// Stub the database before the controller loads. Each test sets `rows` and reads `queries`.
const state = { shipment: null, taken: null, queries: [] };
const dbPath = require.resolve("../config/database");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(sql, params) {
      state.queries.push({ sql, params });
      if (/FROM order_shipments os\s+JOIN eorders/.test(sql)) return [[state.shipment]];
      if (/WHERE awb_number = \? AND id <> \?/.test(sql)) return [[state.taken]];
      if (/SELECT status FROM eorders/.test(sql)) return [[{ status: "delivered" }]];
      if (/SELECT shipping_status FROM order_shipments/.test(sql)) return [[{ shipping_status: "booked" }]];
      return [[]];
    },
  },
};

const ekartPath = require.resolve("../services/Ekart/ekart_service");
let ekartKnows = true;
require.cache[ekartPath] = {
  id: ekartPath,
  filename: ekartPath,
  loaded: true,
  exports: { trackShipment: async () => ({ status: ekartKnows }) },
};

const trackingPath = require.resolve("../services/courier/trackingService");
const syncCalls = [];
require.cache[trackingPath] = {
  id: trackingPath,
  filename: trackingPath,
  loaded: true,
  exports: {
    syncVendorOrderStatus: async (...args) => syncCalls.push(["vendor", ...args]),
    syncOrderStatus: async (...args) => syncCalls.push(["order", ...args]),
    updateShipmentTracking: async (...args) => syncCalls.push(["track", ...args]),
  },
};

const controller = require("../controllers/courierToolsController");

function call(handler, { role = "vendor_manager", params = { shipmentId: "1" }, body = {} } = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); },
    };
    handler({ user: { role, id: 9 }, params, body }, res);
  });
}

function shipment(overrides = {}) {
  return {
    id: 1, order_id: 203, vendor_order_id: 235, courier_id: "ekart:SURFACE",
    awb_number: "OLD123456", shipping_status: "cancelled", cancel_sync_status: "not_needed",
    rto_processed: 0, order_status: "processing", ...overrides,
  };
}

test.beforeEach(() => {
  state.shipment = shipment();
  state.taken = undefined;
  state.queries.length = 0;
  syncCalls.length = 0;
  ekartKnows = true;
});

test("only managers can use the manual tools", async () => {
  const res = await call(controller.markDelivered, { role: "vendor", body: { note: "handed over" } });
  assert.equal(res.status, 403);
});

test("mark delivered needs a note", async () => {
  const res = await call(controller.markDelivered, { body: { note: " " } });
  assert.equal(res.status, 400);
});

test("mark delivered rejects a future delivery time", async () => {
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const res = await call(controller.markDelivered, { body: { note: "handed over", deliveredAt: future } });
  assert.equal(res.status, 400);
});

test("mark delivered refuses cancelled orders and our own cancellations", async () => {
  state.shipment = shipment({ order_status: "cancelled" });
  assert.equal((await call(controller.markDelivered, { body: { note: "handed over" } })).status, 409);
  state.shipment = shipment({ cancel_sync_status: "completed" });
  assert.equal((await call(controller.markDelivered, { body: { note: "handed over" } })).status, 409);
});

test("mark delivered refuses delivered and returned shipments", async () => {
  state.shipment = shipment({ shipping_status: "delivered" });
  assert.equal((await call(controller.markDelivered, { body: { note: "handed over" } })).status, 409);
  state.shipment = shipment({ shipping_status: "rto" });
  assert.equal((await call(controller.markDelivered, { body: { note: "handed over" } })).status, 409);
});

test("mark delivered on a courier-cancelled shipment delivers it and syncs the order", async () => {
  const res = await call(controller.markDelivered, { body: { note: "handed over" } });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.shipping_status, "delivered");
  assert.ok(state.queries.some((q) => /SET shipping_status = 'delivered'/.test(q.sql)));
  assert.deepEqual(syncCalls.map((c) => c[0]), ["vendor", "order"]);
});

test("replace tracking validates the number, uniqueness and Ekart", async () => {
  assert.equal((await call(controller.replaceTracking, { body: { awb: "x y" } })).status, 400);
  assert.equal((await call(controller.replaceTracking, { body: { awb: "OLD123456" } })).status, 409);

  state.taken = { id: 77 };
  assert.equal((await call(controller.replaceTracking, { body: { awb: "NEW123456" } })).status, 409);

  state.taken = undefined;
  ekartKnows = false;
  assert.equal((await call(controller.replaceTracking, { body: { awb: "NEW123456" } })).status, 422);
});

test("replace tracking rebooks the shipment and starts tracking it", async () => {
  const res = await call(controller.replaceTracking, { body: { awb: "NEW123456" } });
  assert.equal(res.status, 200);
  const update = state.queries.find((q) => /SET awb_number = \?/.test(q.sql));
  assert.equal(update.params[0], "NEW123456");
  assert.ok(/shipping_status = 'booked'/.test(update.sql));
  const track = syncCalls.find((c) => c[0] === "track");
  assert.equal(track[1].awb_number, "NEW123456");
});

test("replace tracking refuses non-Ekart shipments", async () => {
  state.shipment = shipment({ courier_id: "xpressbees:1" });
  assert.equal((await call(controller.replaceTracking, { body: { awb: "NEW123456" } })).status, 409);
});
