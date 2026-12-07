// Ekart journeys end to end against a real, DISPOSABLE MariaDB/MySQL database.
//
//   npm run test:ecommerce-returns:db
//
// Creates rp_test_returns_<random>, copies only the STRUCTURE of the tables
// involved, runs the real migration, and drops the database afterwards. Ekart is
// faked at the HTTP layer, refunds use the local payment-bypass ids, and mail,
// WhatsApp and push are stubbed, so nothing leaves the machine.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const SERVER = path.join(__dirname, "../..");
require("dotenv").config({ path: path.join(SERVER, ".env"), quiet: true });
const mysql = require("mysql2/promise");

const ENABLED = process.env.RP_DISPOSABLE_DB_TESTS === "1" || process.env.npm_lifecycle_event === "test:ecommerce-returns:db";
const SOURCE_DB = process.env.DB_NAME || "rewardplanners_db";
const TEST_DB = `rp_test_returns_${crypto.randomBytes(4).toString("hex")}`;
const SAFE_NAME = /^rp_test_returns_[0-9a-f]{8}$/;
const TABLES = ["eorders", "eorder_items", "vendor_orders", "order_shipments", "shipment_events", "shipment_ndr_logs",
  "product_variants", "eproducts", "vendors", "vendor_addresses", "vendor_contacts", "states", "customer_addresses", "customer",
  "invoices", "order_payments", "order_refunds", "wallet_transactions", "customer_wallet", "product_return_requests", "ops_alerts",
  "campaign_items", "ecommerce_item_cancellations", "ecommerce_item_cancellation_timeline", "order_cancellation_requests",
  "order_cancellation_timeline"];

if (!ENABLED) {
  test("disposable-database Ekart journeys", { skip: "set RP_DISPOSABLE_DB_TESTS=1 (npm run test:ecommerce-returns:db)" }, () => {});
} else {
  let admin;
  let db;
  let returns;
  let tracking;
  let courier;
  let booking;
  let wallet;
  let webhookHandler;
  let reviewController;
  let courierTools;

  // ---------------- fake Ekart ----------------
  const ekart = { created: [], cancelled: [], ndr: [], tracks: new Map(), pincode: {}, createError: null, awb: 0 };
  const respond = (config) => {
    const url = config.url;
    if (url.includes("/auth/token/")) return { access_token: "t", expires_in: 3600 };
    if (url.endsWith("/api/v2/addresses")) return [];
    if (url.endsWith("/api/v2/address")) return { status: true };
    if (url.endsWith("/api/v1/package/create")) {
      if (ekart.createError) throw ekart.createError;
      ekart.created.push(config.data);
      return { status: true, tracking_id: `AWB${++ekart.awb}`, vendor: "EKART", barcodes: {} };
    }
    if (url.endsWith("/generate/manifest")) return { manifestDownloadUrl: "https://example.invalid/m.pdf" };
    if (url.endsWith("/package/cancel")) {
      ekart.cancelled.push(config.params.tracking_id);
      return { data: [{ status: true }] };
    }
    if (url.endsWith("/package/ndr")) {
      ekart.ndr.push(config.data);
      return { status: true };
    }
    if (url.includes("/serviceability/")) return { status: true, details: { reverse_pickup: true, reverse_drop: true, ...ekart.pincode } };
    if (url.includes("/api/v1/track/")) return ekart.tracks.get(url.split("/").pop()) || {};
    if (url.endsWith("/package/label")) return "%PDF";
    throw new Error(`Unexpected Ekart call ${url}`);
  };
  const fakeAxios = async (config) => ({ data: respond(config) });
  fakeAxios.get = async (url) => fakeAxios({ url });
  fakeAxios.post = async (url, data) => fakeAxios({ url, data });
  // the Razorpay SDK builds its own client at import; it is never called here
  fakeAxios.create = () => ({ interceptors: { request: { use() {} }, response: { use() {} } } });
  fakeAxios.default = fakeAxios;

  let clock = Date.now() - 3600000;
  function scan(awb, ...statuses) {
    const details = statuses.map((status) => ({ status, desc: status, ctime: (clock += 2000) }));
    ekart.tracks.set(awb, { track: { status: statuses.at(-1), ctime: clock, desc: statuses.at(-1), details } });
  }

  const rows = async (sql, params = []) => (await admin.query(sql, params))[0];
  const one = async (sql, params = []) => (await rows(sql, params))[0];
  const insert = async (table, data) =>
    (await admin.query(`INSERT INTO \`${table}\` SET ?`, [data]))[0].insertId;

  let sequence = 0;
  // One customer order split across two vendors; vendor A has `linesA` lines.
  async function seedOrder({ linesA = 1, status = "paid", shipmentStatus = "pending", stock = 10 } = {}) {
    const n = ++sequence;
    const userId = 1000 + n;
    await insert("customer", { user_id: userId, name: "Asha", email: `a${n}@test.invalid`, password: "x", status: 1 });
    await insert("customer_wallet", { user_id: userId, balance: 0 });
    const addressId = await insert("customer_addresses", { user_id: userId, state_id: 1, contact_name: "Asha", contact_phone: "9876543210", address1: "12 Road", city: "Pune", zipcode: 411048 });
    const orderId = await insert("eorders", { order_ref: `ORD${n}`, user_id: userId, address_id: addressId, total_amount: 1000, status, shipment_sync_status: "not_started" });
    await insert("order_payments", { order_id: orderId, razorpay_order_id: `bypass_order_${n}`, razorpay_payment_id: `bypass_pay_${n}`, amount: 1000, status: "success" });

    const parcels = [];
    for (const [index, lines] of [[0, linesA], [1, 1]]) {
      const vendorId = n * 10 + index;
      await insert("vendors", { vendor_id: vendorId, user_id: vendorId, company_name: `Vendor ${vendorId}`, gstin: "27ABCDE1234F1Z5" });
      await insert("vendor_addresses", { vendor_id: vendorId, type: "shipping", line1: "Unit 4", city: "Delhi", pincode: "110046", state_id: 1 });
      await insert("vendor_contacts", { vendor_id: vendorId, primary_contact: "9123456780" });
      const vendorOrderId = await insert("vendor_orders", { order_id: orderId, vendor_id: vendorId, vendor_total: 200, shipping_status: "pending" });
      const items = [];
      for (let line = 0; line < lines; line += 1) {
        const productId = await insert("eproducts", { vendor_id: vendorId, product_name: `Item ${vendorId}-${line}`, is_returnable: 1, is_replaceable: 1, return_window_days: 7 });
        const variantId = await insert("product_variants", { product_id: productId, sku: `SKU-${vendorId}-${line}`, stock, weight: 0.5, length: 10, breadth: 8, height: 4 });
        const itemId = await insert("eorder_items", { order_id: orderId, vendor_order_id: vendorOrderId, product_id: productId, variant_id: variantId, quantity: 2, price: 100, final_price: 180, reward_discount: 20, reward_coins_used: 20, reward_coins_earned: 5, fulfillment_status: "active" });
        items.push({ itemId, variantId, productId });
      }
      const courierOptions = JSON.stringify([{ id: "ekart:SURFACE", provider: "ekart", service: "SURFACE", name: "Ekart Surface", total_charges: 50 }]);
      const shipmentId = await insert("order_shipments", { order_id: orderId, vendor_order_id: vendorOrderId, vendor_id: vendorId, courier_id: "ekart:SURFACE", courier_name: "Ekart Surface", shipping_charges: 50, weight: 1000, length: 10, breadth: 8, height: 8, courier_options: courierOptions, shipping_status: shipmentStatus });
      await insert("invoices", { invoice_number: `INV-${orderId}-${vendorId}`, order_id: orderId, vendor_id: vendorId, user_id: userId, grand_total: 230 });
      parcels.push({ vendorId, vendorOrderId, shipmentId, items });
    }
    return { userId, orderId, addressId, a: parcels[0], b: parcels[1] };
  }

  const shipmentRow = (id) => one("SELECT * FROM order_shipments WHERE id = ?", [id]);
  const stockOf = async (variantId) => Number((await one("SELECT stock FROM product_variants WHERE variant_id = ?", [variantId])).stock);
  const balanceOf = async (userId) => Number((await one("SELECT balance FROM customer_wallet WHERE user_id = ?", [userId])).balance);
  const refundsOf = (orderId, method = "original") => rows("SELECT * FROM order_refunds WHERE order_id = ? AND refund_method = ? ORDER BY refund_id", [orderId, method]);
  const requestRow = (id) => one("SELECT * FROM product_return_requests WHERE request_id = ?", [id]);
  const legsOf = (id) => rows("SELECT * FROM ecommerce_return_shipments WHERE request_id = ? ORDER BY id", [id]);
  const alertsFor = (category) => rows("SELECT * FROM ops_alerts WHERE category = ?", [category]);

  async function track(shipmentId) {
    await tracking.updateShipmentTracking(await shipmentRow(shipmentId));
    return shipmentRow(shipmentId);
  }

  async function bookAndDeliver(order) {
    await booking.processShipmentsAfterPayment(order.orderId);
    for (const parcel of [order.a, order.b]) {
      const { awb_number: awb } = await shipmentRow(parcel.shipmentId);
      scan(awb, "Picked Up", "Delivered");
      await track(parcel.shipmentId);
    }
  }

  const fakeResponse = () => ({
    code: 200,
    headers: {},
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
    sendStatus(code) { this.code = code; return this; },
    setHeader(name, value) { this.headers[name] = value; },
  });
  async function call(handler, req) {
    const res = fakeResponse();
    await handler(req, res);
    return res;
  }
  const manager = { role: "vendor_manager", user_id: 1 };
  const vendorUser = (vendorId) => ({ role: "vendor", vendor_id: vendorId, user_id: vendorId });

  async function requestReturn(order, parcel, type = "return") {
    return insert("product_return_requests", { order_item_id: parcel.items[0].itemId, vendor_id: parcel.vendorId, user_id: order.userId, request_type: type, reason: "Damaged", status: "pending" });
  }
  async function approve(requestId, user = manager) {
    const res = await call(reviewController.review, { user, params: { id: requestId }, body: { status: "approved" } });
    assert.equal(res.code, 200, JSON.stringify(res.body));
    // approval books in the background; this is a no-op if that already claimed it
    for (let i = 0; i < 100; i += 1) {
      const [leg] = await legsOf(requestId);
      if (leg.status !== "pending" || leg.booking_attempts > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail("pickup was never attempted");
  }
  async function trackLeg(requestId) {
    await returns.trackLeg((await legsOf(requestId)).at(-1));
    return requestRow(requestId);
  }
  async function receive(requestId) {
    scan((await legsOf(requestId)).at(-1).awb_number, "Picked Up", "Delivered");
    return trackLeg(requestId);
  }
  const inspect = (requestId, passed = true) => returns.inspect({ requestId, scope: { sql: "1 = 1", params: [] }, passed, note: "checked", isManager: true });
  const scope = { sql: "1 = 1", params: [] };

  test.before(async () => {
    assert.match(TEST_DB, SAFE_NAME);
    assert.notEqual(TEST_DB, SOURCE_DB);
    admin = await mysql.createConnection({
      host: process.env.DB_HOST || "localhost",
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
    });
    await admin.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4`);
    for (const table of TABLES) {
      await admin.query(`CREATE TABLE \`${TEST_DB}\`.\`${table}\` LIKE \`${SOURCE_DB}\`.\`${table}\``);
    }
    await admin.query(`USE \`${TEST_DB}\``);
    // synthetic rows only fill the columns these journeys read
    await admin.query("SET SESSION sql_mode = ''");
    await admin.query("INSERT INTO states SET state_id = 1, state_name = 'Maharashtra'");

    const { migrate } = require(path.join(SERVER, "scripts/migrate-ecommerce-returns"));
    await migrate(admin);
    await migrate(admin); // safe to re-run

    Object.assign(process.env, {
      DB_NAME: TEST_DB,
      NODE_ENV: "development",
      EKART_BASE_URL: "https://ekart.invalid",
      EKART_CLIENT_ID: "c",
      EKART_USERNAME: "u",
      EKART_PASSWORD: "p",
      EKART_WEBHOOK_SECRET: "webhook-secret",
      XPRESS_ENABLED: "false",
      ECOMMERCE_SKIP_COURIER_BOOKING: "false",
      ECOMMERCE_CANCELLATION_GRACE_MINUTES: "0",
      RAZOR_API_KEY: "rzp_test_synthetic",
      RAZOR_SECRET_KEY: "synthetic",
    });

    const stub = (request, exports) => {
      const file = require.resolve(request, { paths: [SERVER] });
      require.cache[file] = { id: file, filename: file, loaded: true, exports };
    };
    stub("axios", fakeAxios);
    stub("./app/common/utils/notification", { notifyUser: () => {} });
    stub("./services/mailBuilder/ecommerceOrderStatus", { sendEcommerceOrderStatusMail: async () => {} });
    stub("./services/whatsapp/ecommerceOrderStatusWhatsApp", { enqueueEcommerceOrderStatusWhatsApp: async () => {} });
    stub("./services/whatsapp/waEnqueueService", { enqueueWhatsApp: async () => {} });
    stub("./services/whatsapp/adminNotificationService", { notifyNewEcommerceOrder: async () => {} });
    stub("./services/whatsapp/vendorOrderNotification", { notifyVendorsNewEcommerceOrder: async () => {} });
    stub("./services/mailBuilder/ecommerceOrderPlaced", { sendEcommerceOrderPlacedEmails: async () => {} });
    stub("./utils/r2SignedUrl", { getPrivateFileUrl: async () => null });

    db = require(path.join(SERVER, "config/database"));
    const [[{ name }]] = await db.query("SELECT DATABASE() AS name");
    assert.equal(name, TEST_DB, "application pool must use the disposable database");

    booking = require(path.join(SERVER, "app/ecommerce/v1/utils/webhook"));
    tracking = require(path.join(SERVER, "services/courier/trackingService"));
    courier = require(path.join(SERVER, "services/courier/courierService"));
    wallet = require(path.join(SERVER, "services/rewards/ecommerceWalletService"));
    returns = require(path.join(SERVER, "services/returns/returnService"));
    webhookHandler = require(path.join(SERVER, "utils/ekartWebhook"));
    reviewController = require(path.join(SERVER, "controllers/returnRequestController"));
    courierTools = require(path.join(SERVER, "controllers/courierToolsController"));
  });

  test.after(async () => {
    await db?.end().catch(() => {});
    if (admin) {
      if (SAFE_NAME.test(TEST_DB)) await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
      await admin.end();
    }
  });

  test.beforeEach(() => {
    ekart.created.length = 0;
    ekart.cancelled.length = 0;
    ekart.ndr.length = 0;
    ekart.pincode = {};
    ekart.createError = null;
  });

  // ---------------- purchase, split by vendor ----------------
  test("each vendor gets its own parcel carrying only its own active lines", async () => {
    const order = await seedOrder({ linesA: 2 });
    await admin.query("UPDATE eorder_items SET fulfillment_status = 'cancelled' WHERE order_item_id = ?", [order.a.items[1].itemId]);
    await booking.processShipmentsAfterPayment(order.orderId);

    assert.equal(ekart.created.length, 2);
    const declared = ekart.created.map((payload) => payload.products_desc).sort();
    assert.deepEqual(declared, [`Item ${order.a.vendorId}-0`, `Item ${order.b.vendorId}-0`].sort());
    assert.notEqual(ekart.created[0].pickup_location.name, ekart.created[1].pickup_location.name);
    const awbs = new Set();
    for (const parcel of [order.a, order.b]) {
      const row = await shipmentRow(parcel.shipmentId);
      assert.equal(row.shipping_status, "booked");
      awbs.add(row.awb_number);
    }
    assert.equal(awbs.size, 2);
  });

  test("a vendor can print labels for its own parcels only", async () => {
    const order = await seedOrder();
    await booking.processShipmentsAfterPayment(order.orderId);

    const own = await call(courierTools.labels, { user: vendorUser(order.a.vendorId), body: { shipmentIds: [order.a.shipmentId] } });
    assert.equal(own.code, 200);
    assert.equal(own.headers["Content-Type"], "application/pdf");
    const other = await call(courierTools.labels, { user: vendorUser(order.a.vendorId), body: { shipmentIds: [order.a.shipmentId, order.b.shipmentId] } });
    assert.equal(other.code, 404);
    const outsider = await call(courierTools.labels, { user: { role: "hr" }, body: { shipmentIds: [order.a.shipmentId] } });
    assert.equal(outsider.code, 403);
  });

  test("cancelling one vendor's parcel refunds only that parcel, once", async () => {
    const order = await seedOrder({ shipmentStatus: "pending" });
    await courier.cancelShipment(order.a.shipmentId);

    assert.equal((await shipmentRow(order.a.shipmentId)).shipping_status, "cancelled");
    assert.equal((await shipmentRow(order.b.shipmentId)).shipping_status, "pending");
    assert.equal(await stockOf(order.a.items[0].variantId), 12);
    assert.equal(await stockOf(order.b.items[0].variantId), 10);
    assert.equal(await balanceOf(order.userId), 20);
    const refunds = await refundsOf(order.orderId);
    assert.equal(refunds.length, 1);
    assert.equal(Number(refunds[0].refund_amount), 230);
    assert.equal(refunds[0].status, "completed");
    assert.equal((await one("SELECT status FROM eorders WHERE order_id = ?", [order.orderId])).status, "paid");
    await assert.rejects(courier.cancelShipment(order.a.shipmentId));
    assert.equal(await balanceOf(order.userId), 20);
  });

  // ---------------- failed transit ----------------
  test("failed delivery: retry, a second failure reopens the case, delivery closes it", async () => {
    const order = await seedOrder();
    await booking.processShipmentsAfterPayment(order.orderId);
    const id = order.a.shipmentId;
    const { awb_number: awb } = await shipmentRow(id);

    scan(awb, "Picked Up", "Undelivered");
    let row = await track(id);
    assert.equal(row.shipping_status, "ndr");
    assert.equal(Number(row.is_ndr_active), 1);

    await courier.resolveNDR({ shipmentId: id, action: "retry" });
    assert.equal(ekart.ndr.at(-1).action, "Re-Attempt");
    row = await track(id); // same scan again must not reopen
    assert.equal(Number(row.is_ndr_active), 0);

    await admin.query("UPDATE shipment_ndr_logs SET resolved_at = ? WHERE shipment_id = ?", [new Date(clock + 1000), id]);
    clock += 10000;
    scan(awb, "Picked Up", "Undelivered");
    row = await track(id);
    assert.equal(Number(row.is_ndr_active), 1);
    assert.equal(Number(row.ndr_count), 2);

    scan(awb, "Picked Up", "Undelivered", "Delivered");
    row = await track(id);
    assert.equal(row.shipping_status, "delivered");
    assert.equal(Number(row.is_ndr_active), 0);
    assert.equal((await rows("SELECT * FROM shipment_ndr_logs WHERE shipment_id = ? AND resolved = 0", [id])).length, 0);
  });

  test("a new address in another pincode is refused", async () => {
    const order = await seedOrder();
    await booking.processShipmentsAfterPayment(order.orderId);
    await admin.query("UPDATE order_shipments SET is_ndr_active = 1 WHERE id = ?", [order.a.shipmentId]);
    const elsewhere = await insert("customer_addresses", { user_id: order.userId, state_id: 1, contact_name: "Asha", contact_phone: "9876543210", address1: "Other", city: "Mumbai", zipcode: 400001 });
    await assert.rejects(courier.resolveNDR({ shipmentId: order.a.shipmentId, action: "address_update", new_address_id: elsewhere }), { code: "PINCODE_CHANGE_NOT_ALLOWED" });
    assert.equal(ekart.ndr.length, 0);
  });

  test("RTO restocks and refunds active lines only, exactly once", async () => {
    const order = await seedOrder({ linesA: 2 });
    await admin.query("UPDATE eorder_items SET fulfillment_status = 'cancelled' WHERE order_item_id = ?", [order.a.items[1].itemId]);
    await booking.processShipmentsAfterPayment(order.orderId);
    const { awb_number: awb } = await shipmentRow(order.a.shipmentId);

    scan(awb, "Picked Up", "RTO In Transit");
    await track(order.a.shipmentId);
    assert.equal((await refundsOf(order.orderId)).length, 0);

    scan(awb, "Picked Up", "RTO In Transit", "RTO Delivered");
    await track(order.a.shipmentId);
    await track(order.a.shipmentId);
    const refunds = await refundsOf(order.orderId);
    assert.equal(refunds.length, 1);
    assert.equal(Number(refunds[0].refund_amount), 230);
    assert.equal(await stockOf(order.a.items[0].variantId), 12);
    assert.equal(await stockOf(order.a.items[1].variantId), 10);
    assert.equal(await balanceOf(order.userId), 20);
  });

  test("lost parcels and courier-side cancellations alert ops without refunding", async () => {
    const order = await seedOrder();
    await booking.processShipmentsAfterPayment(order.orderId);
    const before = (await alertsFor("shipment_exception")).length;

    scan((await shipmentRow(order.a.shipmentId)).awb_number, "Picked Up", "Lost");
    await track(order.a.shipmentId);
    await track(order.a.shipmentId);
    assert.equal((await alertsFor("shipment_exception")).length, before + 1);

    scan((await shipmentRow(order.b.shipmentId)).awb_number, "Pickup Cancelled");
    await track(order.b.shipmentId);
    assert.equal((await alertsFor("shipment_exception")).length, before + 2);
    assert.equal((await refundsOf(order.orderId)).length, 0);
  });

  test("delivered plus cancelled closes the order and pays rewards for delivered lines", async () => {
    const order = await seedOrder();
    await courier.cancelShipment(order.b.shipmentId);
    await booking.processShipmentsAfterPayment(order.orderId);
    scan((await shipmentRow(order.a.shipmentId)).awb_number, "Picked Up", "Delivered");
    await track(order.a.shipmentId);

    assert.equal((await one("SELECT status FROM eorders WHERE order_id = ?", [order.orderId])).status, "delivered");
    await wallet.creditDeliveredOrderRewards(order.orderId);
    assert.equal(await balanceOf(order.userId), 25); // 20 refunded + 5 earned
  });

  // ---------------- return ----------------
  test("return: approve, pick up, receive, inspect, refund", async () => {
    const order = await seedOrder();
    await bookAndDeliver(order);
    await wallet.creditDeliveredOrderRewards(order.orderId);
    assert.equal(await balanceOf(order.userId), 10);
    ekart.created.length = 0;

    const requestId = await requestReturn(order, order.a);
    await approve(requestId);
    assert.equal(ekart.created.length, 1);
    assert.equal(ekart.created[0].payment_mode, "Pickup");
    assert.equal(ekart.created[0].weight, 1000);
    assert.equal(ekart.created[0].total_amount, 180);
    assert.equal((await requestRow(requestId)).stage, "pickup_booked");

    await assert.rejects(inspect(requestId), { code: "RETURN_ACTION_NOT_ALLOWED" });
    assert.equal((await receive(requestId)).stage, "received");
    await inspect(requestId);

    const request = await requestRow(requestId);
    assert.equal(request.stage, "completed");
    assert.equal(Number(request.refund_amount), 180);
    const refunds = await refundsOf(order.orderId);
    assert.equal(refunds.length, 1);
    assert.equal(Number(refunds[0].refund_amount), 180);
    assert.equal(await stockOf(order.a.items[0].variantId), 12);
    assert.equal(await stockOf(order.b.items[0].variantId), 10);
    assert.equal(await balanceOf(order.userId), 25); // 10 earned + 20 returned - 5 reversed
    await assert.rejects(inspect(requestId), { code: "RETURN_ACTION_NOT_ALLOWED" });
    await returns.reconcile();
    assert.equal((await refundsOf(order.orderId)).length, 1);
    assert.equal((await rows("SELECT * FROM ecommerce_item_cancellation_timeline WHERE order_item_id = ?", [order.a.items[0].itemId])).length, 0);
  });

  test("another vendor cannot review or act on a return", async () => {
    const order = await seedOrder();
    await bookAndDeliver(order);
    const requestId = await requestReturn(order, order.a);

    const review = await call(reviewController.review, { user: vendorUser(order.b.vendorId), params: { id: requestId }, body: { status: "approved" } });
    assert.equal(review.code, 409);
    assert.equal((await requestRow(requestId)).status, "pending");

    await approve(requestId, vendorUser(order.a.vendorId));
    await receive(requestId);
    const acted = await call(reviewController.inspect, { user: vendorUser(order.b.vendorId), params: { id: requestId }, body: { result: "pass" } });
    assert.equal(acted.code, 404);
    assert.equal((await requestRow(requestId)).stage, "received");
  });

  test("the customer can withdraw before pickup, not after, and not for someone else", async () => {
    const order = await seedOrder();
    await bookAndDeliver(order);
    const first = await requestReturn(order, order.a);
    await approve(first);
    await assert.rejects(returns.cancelRequest({ requestId: first, userId: order.userId + 5000 }), { code: "RETURN_REQUEST_NOT_FOUND" });
    await returns.cancelRequest({ requestId: first, userId: order.userId });
    assert.equal((await requestRow(first)).status, "cancelled");
    assert.equal(ekart.cancelled.at(-1), (await legsOf(first))[0].awb_number);

    const second = await requestReturn(order, order.b);
    await approve(second);
    scan((await legsOf(second))[0].awb_number, "Picked Up");
    await trackLeg(second);
    await assert.rejects(returns.cancelRequest({ requestId: second, userId: order.userId }), { code: "RETURN_ACTION_NOT_ALLOWED" });
  });

  test("unserviceable reverse pincode fails fast and can be received by hand", async () => {
    const order = await seedOrder();
    await bookAndDeliver(order);
    ekart.created.length = 0;
    ekart.pincode = { reverse_pickup: false };
    const requestId = await requestReturn(order, order.a);
    await approve(requestId);

    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal((await requestRow(requestId)).stage, "pickup_failed");
    assert.equal(ekart.created.length, 0);
    await returns.markReceived({ requestId, scope, note: "Self shipped" });
    await inspect(requestId);
    assert.equal((await requestRow(requestId)).stage, "completed");
  });

  test("a booking that times out is never repeated without a courier check", async () => {
    const order = await seedOrder();
    await bookAndDeliver(order);
    ekart.created.length = 0;
    ekart.createError = Object.assign(new Error("timeout"), { request: {}, code: "ECONNABORTED" });
    const requestId = await requestReturn(order, order.a);
    await approve(requestId);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal((await legsOf(requestId))[0].status, "booking_unconfirmed");
    assert.equal((await requestRow(requestId)).stage, "pickup_failed");

    ekart.createError = null;
    await returns.reconcile();
    assert.equal(ekart.created.length, 0);
    await assert.rejects(returns.rebook({ requestId, scope }), { code: "COURIER_CHECK_REQUIRED" });
    await returns.rebook({ requestId, scope, courierChecked: true });
    assert.equal((await requestRow(requestId)).stage, "pickup_booked");
    assert.match(ekart.created.at(-1).order_number, /-R\d+-2$/);
  });

  // ---------------- exchange ----------------
  test("exchange: item comes back, replacement goes out and is delivered", async () => {
    const order = await seedOrder();
    await bookAndDeliver(order);
    const requestId = await requestReturn(order, order.a, "replacement");
    await approve(requestId);
    await receive(requestId);
    ekart.created.length = 0;
    await inspect(requestId);

    assert.equal(ekart.created.length, 1);
    assert.equal(ekart.created[0].payment_mode, "Prepaid");
    assert.equal((await requestRow(requestId)).stage, "replacement_booked");
    assert.equal(await stockOf(order.a.items[0].variantId), 8); // damaged unit not restocked

    assert.equal((await receive(requestId)).stage, "completed");
    assert.equal((await refundsOf(order.orderId)).length, 0);
  });

  test("failed replacement delivery releases stock and can become a refund", async () => {
    const order = await seedOrder();
    await bookAndDeliver(order);
    const requestId = await requestReturn(order, order.a, "replacement");
    await approve(requestId);
    await receive(requestId);
    await inspect(requestId);
    const awb = (await legsOf(requestId)).at(-1).awb_number;

    scan(awb, "Picked Up", "Undelivered");
    assert.equal((await trackLeg(requestId)).stage, "replacement_in_transit");
    await returns.retryAttempt({ requestId, userId: order.userId });
    assert.equal(ekart.ndr.at(-1).wbn, awb);

    scan(awb, "Picked Up", "RTO In Transit");
    assert.equal((await trackLeg(requestId)).stage, "replacement_in_transit");
    scan(awb, "Picked Up", "RTO In Transit", "RTO Delivered");
    assert.equal((await trackLeg(requestId)).stage, "replacement_failed");
    assert.equal(await stockOf(order.a.items[0].variantId), 10);

    await returns.convertToRefund({ requestId, scope });
    assert.equal((await requestRow(requestId)).stage, "completed");
    assert.equal(Number((await refundsOf(order.orderId))[0].refund_amount), 180);
    assert.equal(await stockOf(order.a.items[0].variantId), 10);
  });

  test("out-of-stock replacement waits, then ships when restocked", async () => {
    const order = await seedOrder({ stock: 0 });
    await bookAndDeliver(order);
    const requestId = await requestReturn(order, order.a, "replacement");
    await approve(requestId);
    await receive(requestId);
    ekart.created.length = 0;
    await inspect(requestId);

    let request = await requestRow(requestId);
    assert.equal(request.stage, "replacement_pending");
    assert.match(request.stage_note, /out of stock/);
    assert.equal(ekart.created.length, 0);

    await admin.query("UPDATE product_variants SET stock = 5 WHERE variant_id = ?", [order.a.items[0].variantId]);
    await returns.reconcile();
    request = await requestRow(requestId);
    assert.equal(request.stage, "replacement_booked");
    assert.equal(await stockOf(order.a.items[0].variantId), 3);
  });

  // ---------------- webhook ----------------
  test("a signed webhook refreshes the parcel from the tracking API; unsigned ones are refused", async () => {
    const order = await seedOrder();
    await booking.processShipmentsAfterPayment(order.orderId);
    const { awb_number: awb } = await shipmentRow(order.a.shipmentId);
    scan(awb, "Picked Up", "In Transit");
    // the body claims delivery; only the tracking API is believed
    const body = Buffer.from(JSON.stringify({ id: awb, status: "Delivered" }));
    const signature = crypto.createHmac("sha256", "webhook-secret").update(body).digest("hex");

    const refused = await call(webhookHandler.handleEkartWebhook, { params: { topic: "track_updated" }, headers: { "x-sig": "nope" }, body });
    assert.equal(refused.code, 401);
    await webhookHandler.handleEvent("track_updated", JSON.parse(body));
    assert.equal((await shipmentRow(order.a.shipmentId)).shipping_status, "in_transit");
    const accepted = await call(webhookHandler.handleEkartWebhook, { params: { topic: "track_updated" }, headers: { "x-sig": signature }, body });
    assert.equal(accepted.code, 200);
    await new Promise((resolve) => setTimeout(resolve, 300));
  });

  // ---------------- whole-order cancel after a partial one ----------------
  test("cancelling the rest of an order never restocks or refunds a line twice", async () => {
    const order = await seedOrder();
    await courier.cancelShipment(order.a.shipmentId);
    await admin.query("UPDATE eorders SET cancellation_status = 'requested', reward_coins_used = 40 WHERE order_id = ?", [order.orderId]);
    const orderModel = require(path.join(SERVER, "models/orderModel"));
    const conn = await db.getConnection();
    let result;
    try {
      await conn.beginTransaction();
      result = await orderModel.approveCancellation(order.orderId, conn);
      await conn.commit();
    } finally {
      conn.release();
    }
    assert.equal(Number(result.amount), 770); // 1000 paid - 230 already refunded
    assert.equal(await stockOf(order.a.items[0].variantId), 12);
    assert.equal(await stockOf(order.b.items[0].variantId), 12);
    assert.equal(await balanceOf(order.userId), 40);
  });
}
