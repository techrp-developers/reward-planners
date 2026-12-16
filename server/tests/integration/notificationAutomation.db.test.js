// Automatic-notification SQL against a real, DISPOSABLE MariaDB/MySQL database.
//
//   npm run test:notifications:db
//
// Creates rp_test_notify_<random>, copies only table STRUCTURE (CREATE TABLE
// ... LIKE, no rows), seeds synthetic employees/orders/carts and drops the
// database afterwards. The clock is controlled with the session timestamp
// (SET timestamp), so NOW() is fixed. Nothing is pushed: "notify" only writes
// the inbox row the way NotificationModel does (idempotency key, ON DUPLICATE).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const SERVER = path.join(__dirname, "../..");
require("dotenv").config({ path: path.join(SERVER, ".env"), quiet: true });
const mysql = require("mysql2/promise");

const ENABLED = process.env.RP_DISPOSABLE_DB_TESTS === "1" || process.env.npm_lifecycle_event === "test:notifications:db";
const SOURCE_DB = process.env.DB_NAME || "rewardplanners_db";
const TEST_DB = `rp_test_notify_${crypto.randomBytes(4).toString("hex")}`;
const SAFE_NAME = /^rp_test_notify_[0-9a-f]{8}$/;
const TABLES = [
  "customer", "notifications", "order_payments", "razorpay_orders", "eorders", "service_orders",
  "cart_items", "eproducts", "product_variants",
  "services", "service_categories", "service_bundles", "service_bundle_items", "service_cart_items",
];

if (!ENABLED) {
  test("disposable-database notification tests", { skip: "set RP_DISPOSABLE_DB_TESTS=1 (npm run test:notifications:db)" }, () => {});
} else {
  const checkout = require(path.join(SERVER, "services/Todo/checkoutAbandonment"));
  const cart = require(path.join(SERVER, "services/Ecommerce/cartRecovery"));
  const upsell = require(path.join(SERVER, "app/service/v1/utils/bundleUpsell"));
  const silent = { log() {}, info() {}, warn() {}, error() {} };
  const BOTH = ["ecommerce", "service"];
  let admin;
  let conn;

  // Fixed clock: 2026-12-11 12:00:00 in the session time zone.
  const setClock = (expr) => conn.query(`SET timestamp = UNIX_TIMESTAMP(${expr})`);
  const at = (minutes) => `NOW() + INTERVAL ${minutes} MINUTE`;

  // Writes the inbox row the way NotificationModel.create does with a key, on
  // the clock-controlled connection (the real model is checked separately).
  const inbox = [];
  async function notify(payload) {
    try {
      await conn.query(
        `INSERT INTO notifications (user_id, module, type, title, message, reference_type, reference_id, action_url, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [payload.userId, payload.module, payload.type, payload.title, payload.message,
          payload.reference_type, payload.reference_id, payload.action_url, payload.idempotency_key],
      );
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error;
      return { success: false, created: false, skipped: true, reason: "duplicate" };
    }
    inbox.push(payload);
    return { success: true, created: true };
  }

  test.before(async () => {
    assert.match(TEST_DB, SAFE_NAME);
    assert.notEqual(TEST_DB, SOURCE_DB);
    const options = {
      host: process.env.DB_HOST || "localhost",
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
      multipleStatements: false,
    };
    admin = await mysql.createConnection(options);
    await admin.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4`);
    for (const table of TABLES) {
      await admin.query(`CREATE TABLE \`${TEST_DB}\`.\`${table}\` LIKE \`${SOURCE_DB}\`.\`${table}\``);
    }
    conn = await mysql.createConnection({ ...options, database: TEST_DB });
    const [[column]] = await conn.query(
      "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cart_items' AND COLUMN_NAME = 'price_at_add'",
    );
    if (!Number(column.n)) {
      await conn.query("ALTER TABLE cart_items ADD COLUMN price_at_add DECIMAL(10,2) NULL DEFAULT NULL AFTER quantity");
    }
    await setClock("'2026-12-11 12:00:00'");
    await conn.query(
      `INSERT INTO customer (user_id, name, email, password, status, deleted_at) VALUES
       (1, 'Active One', 'one@test.invalid', 'x', 1, NULL),
       (2, 'Inactive', 'two@test.invalid', 'x', 0, NULL),
       (3, 'Active Three', 'three@test.invalid', 'x', 1, NULL),
       (4, 'Active Four', 'four@test.invalid', 'x', 1, NULL),
       (5, 'Deleted', 'five@test.invalid', 'x', 1, NOW())`,
    );
  });

  test.after(async () => {
    if (conn) await conn.end();
    if (admin) {
      assert.match(TEST_DB, SAFE_NAME);
      await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
      await admin.end();
    }
  });

  test("checkout: only recent, unpaid, payable checkouts of active employees, once each", async () => {
    await setClock("'2026-12-11 12:00:00'");
    await conn.query(
      `INSERT INTO eorders (order_id, order_ref, user_id, total_amount, status, expires_at) VALUES
       (501, 'R501', 1, 1299, 'pending_payment', ${at(7)}),
       (502, 'R502', 3, 500,  'pending_payment', ${at(7)}),
       (503, 'R503', 1, 500,  'pending_payment', ${at(7)}),
       (504, 'R504', 2, 500,  'pending_payment', ${at(7)}),
       (505, 'R505', 1, 500,  'pending_payment', ${at(2)}),
       (506, 'R506', 5, 500,  'pending_payment', ${at(7)}),
       (507, 'R507', 1, 500,  'cancelled',       ${at(7)}),
       (508, 'R508', 1, 500,  'pending_payment', ${at(7)}),
       (509, 'R509', 1, 500,  'pending_payment', ${at(-1)}),
       (510, 'R510', 1, 500,  'pending_payment', NULL)`,
    );
    // 505 expires inside the 3-minute margin, 506 deleted employee, 507
    // cancelled, 508 only a failed attempt, 509 already expired, 510 no expiry.
    await conn.query(
      `INSERT INTO order_payments (order_id, amount, status, created_at) VALUES
       (501, 1299, 'created', ${at(-8)}),
       (502, 500, 'created', ${at(-8)}),
       (502, 500, 'success', ${at(-6)}),
       (503, 500, 'created', ${at(-180)}),
       (504, 500, 'created', ${at(-8)}),
       (505, 500, 'created', ${at(-8)}),
       (506, 500, 'created', ${at(-8)}),
       (507, 500, 'created', ${at(-8)}),
       (508, 500, 'failed',  ${at(-8)}),
       (509, 500, 'created', ${at(-8)}),
       (510, 500, 'created', ${at(-8)})`,
    );
    const parent = "11111111-1111-1111-1111-111111111111";
    const settled = "22222222-2222-2222-2222-222222222222";
    const failed = "33333333-3333-3333-3333-333333333333";
    const cancelled = "44444444-4444-4444-4444-444444444444";
    const captured = "55555555-5555-5555-5555-555555555555";
    await conn.query(
      `INSERT INTO service_orders (order_ref, parent_order_id, user_id, service_id, variant_id, price, payment_status, status) VALUES
       ('S1', ?, 3, 1, 1, 499, 'pending', 'pending_payment'),
       ('S2', ?, 3, 2, 2, 100, 'pending', 'pending_payment'),
       ('S3', ?, 4, 1, 1, 499, 'pending', 'pending_payment'),
       ('S4', ?, 4, 2, 2, 100, 'paid', 'payment_done'),
       ('S5', ?, 4, 1, 1, 499, 'pending', 'pending_payment'),
       ('S6', ?, 4, 1, 1, 499, 'pending', 'cancelled'),
       ('S7', ?, 4, 1, 1, 499, 'pending', 'pending_payment')`,
      [parent, parent, settled, settled, failed, cancelled, captured],
    );
    await conn.query(
      `INSERT INTO razorpay_orders (module, ref_id, amount, status, razorpay_order_id, razorpay_payment_id, created_at) VALUES
       ('service', ?, 599, 'created', 'order_svc_1', NULL, ${at(-10)}),
       ('service', ?, 599, 'created', 'order_svc_2', NULL, ${at(-10)}),
       ('service', ?, 499, 'failed',  'order_svc_3', NULL, ${at(-10)}),
       ('service', ?, 499, 'created', 'order_svc_4', NULL, ${at(-10)}),
       ('service', ?, 499, 'created', 'order_svc_5', NULL, ${at(-10)}),
       ('service', ?, 499, 'success', 'order_svc_6', 'pay_6', ${at(-9)}),
       ('bbps', 'BBPS-1', 250, 'created', 'order_bbps_1', NULL, ${at(-10)}),
       ('busbooking', 'BUS-1', 900, 'created', 'order_bus_1', NULL, ${at(-10)})`,
      [parent, settled, failed, cancelled, captured, captured],
    );
    // settled: a line already paid; failed: only a failed attempt; cancelled:
    // a cancelled line; captured: a successful payment on another attempt.

    const dry = await checkout.runCheckoutAbandonment({ db: conn, notify, mode: "dry-run", modules: BOTH, logger: silent });
    assert.equal(inbox.length, 0, "dry-run writes nothing");
    assert.deepEqual(dry.wouldSend.map((w) => `${w.module}:${w.reference}:${w.userId}`).sort(),
      [`ecommerce:501:1`, `service:${parent}:3`]);

    assert.equal(dry.errors, 0, "every resolver query is valid SQL");
    const first = await checkout.runCheckoutAbandonment({ db: conn, notify, mode: "on", modules: BOTH, logger: silent });
    assert.equal(first.errors, 0);
    assert.equal(first.sent, 2);
    assert.deepEqual(inbox.map((p) => p.idempotency_key).sort(),
      ["payment-abandoned:ecommerce:501", `payment-abandoned:service:${parent}`]);

    // Five minutes later, still unpaid: the next run sends nothing new.
    await setClock("'2026-12-11 12:05:00'");
    const second = await checkout.runCheckoutAbandonment({ db: conn, notify, mode: "on", modules: BOTH, logger: silent });
    assert.equal(second.sent, 0);
    assert.equal(inbox.length, 2);
  });

  test("checkout: a payment that succeeds before the run is never reminded", async () => {
    await setClock("'2026-12-11 13:00:00'");
    await conn.query(`INSERT INTO eorders (order_id, order_ref, user_id, total_amount, status, expires_at) VALUES (601, 'R601', 1, 800, 'pending_payment', ${at(8)})`);
    await conn.query(`INSERT INTO order_payments (order_id, amount, status, created_at) VALUES (601, 800, 'created', ${at(-7)})`);
    // Payment captured: the webhook marks the attempt and the order.
    await conn.query("UPDATE order_payments SET status = 'success' WHERE order_id = 601");
    await conn.query("UPDATE eorders SET status = 'confirmed' WHERE order_id = 601").catch(() =>
      conn.query("UPDATE eorders SET status = 'processing' WHERE order_id = 601"));
    const before = inbox.length;
    await checkout.runCheckoutAbandonment({ db: conn, notify, mode: "on", modules: BOTH, logger: silent });
    assert.equal(inbox.length, before);

    // Order still pending, but a success payment row exists (webhook raced the order update).
    await conn.query(`INSERT INTO eorders (order_id, order_ref, user_id, total_amount, status, expires_at) VALUES (602, 'R602', 1, 800, 'pending_payment', ${at(8)})`);
    await conn.query(`INSERT INTO order_payments (order_id, amount, status, created_at) VALUES (602, 800, 'created', ${at(-7)}), (602, 800, 'success', ${at(-1)})`);
    await checkout.runCheckoutAbandonment({ db: conn, notify, mode: "on", modules: BOTH, logger: silent });
    assert.equal(inbox.length, before);
  });

  test("cart nudges: 2h idle, recent carts only, active employees, no repeats", async () => {
    await setClock("'2026-12-11 12:00:00'");
    await conn.query("INSERT INTO eproducts (product_id, vendor_id, product_name) VALUES (1, 1, 'Steel Bottle'), (2, 1, 'Desk Lamp')");
    await conn.query(
      `INSERT INTO product_variants (variant_id, product_id, variant_attributes, stock, sale_price, is_visible) VALUES
       (11, 1, '{}', 2, 899, 1),
       (12, 2, '{}', 50, 1500, 1),
       (13, 2, '{}', 1, 1500, 0)`,
    );
    await conn.query(
      `INSERT INTO cart_items (user_id, product_id, variant_id, quantity, price_at_add, created_at, updated_at) VALUES
       (1, 1, 11, 1, 999,  ${at(-180)}, ${at(-180)}),
       (1, 2, 12, 1, NULL, ${at(-180)}, ${at(-180)}),
       (3, 2, 12, 1, 1500, ${at(-30)},  ${at(-30)}),
       (2, 1, 11, 1, 999,  ${at(-180)}, ${at(-180)}),
       (4, 1, 11, 1, 999,  ${at(-30 * 24 * 60)}, ${at(-30 * 24 * 60)}),
       (5, 2, 13, 1, 1500, ${at(-180)}, ${at(-180)})`,
    );
    inbox.length = 0;
    assert.equal(await cart.checkCartRecovery({ db: conn, notify }), 1);
    assert.equal(await cart.checkLowStockCarts({ db: conn, notify }), 1);
    assert.equal(await cart.checkPriceDrops({ db: conn, notify, logger: silent }), 1);
    assert.deepEqual(inbox.map((p) => `${p.type}:${p.userId}`).sort(),
      ["cart_abandonment:1", "cart_low_stock:1", "cart_price_drop:1"]);
    assert.match(inbox.find((p) => p.type === "cart_price_drop").message, /Rs\. 899 \(was Rs\. 999\)/);

    // Thirty minutes later nothing repeats (the queries themselves exclude them).
    await setClock("'2026-12-11 12:30:00'");
    assert.equal(await cart.checkCartRecovery({ db: conn, notify }), 0);
    assert.equal(await cart.checkLowStockCarts({ db: conn, notify }), 0);
    assert.equal(await cart.checkPriceDrops({ db: conn, notify, logger: silent }), 0);

    // Existing cart rows (added before the migration) have no snapshot: even a
    // real price cut cannot be proven against what the customer saw, so no alert.
    await conn.query("UPDATE product_variants SET sale_price = 1000 WHERE variant_id = 12");
    const [[nullRows]] = await conn.query("SELECT COUNT(*) AS n FROM cart_items WHERE variant_id = 12 AND price_at_add IS NULL");
    assert.equal(Number(nullRows.n), 1);
    assert.equal(await cart.checkPriceDrops({ db: conn, notify, logger: silent }), 1, "only user 3, whose snapshot is 1500");
    assert.equal(inbox.filter((p) => p.type === "cart_price_drop" && p.userId === 1).length, 1, "user 1 still only the 999 -> 899 item");
    await conn.query("UPDATE product_variants SET sale_price = 1500 WHERE variant_id = 12");

    // 10h later: user 3's cart (idle since 11:30) gets its first reminder;
    // user 1 changed their cart but is not reminded until 24h after the first.
    await setClock("'2026-12-11 22:00:00'");
    await conn.query(`UPDATE cart_items SET quantity = 2, updated_at = ${at(-150)} WHERE user_id = 1 AND variant_id = 12`);
    inbox.length = 0;
    assert.equal(await cart.checkCartRecovery({ db: conn, notify }), 1);
    assert.deepEqual(inbox.map((p) => p.userId), [3]);
    // Next day: user 1's changed cart is due again; user 3's unchanged cart is not.
    await setClock("'2026-12-12 12:30:00'");
    inbox.length = 0;
    assert.equal(await cart.checkCartRecovery({ db: conn, notify }), 1);
    assert.deepEqual(inbox.map((p) => p.userId), [1]);
    assert.equal(await cart.checkCartRecovery({ db: conn, notify }), 0);
  });

  test("the real NotificationModel reports a repeated idempotency key as not created", async () => {
    // The application pool (mysql2 default flags, CLIENT_FOUND_ROWS on),
    // pointed at the disposable database.
    const saved = process.env.DB_NAME;
    process.env.DB_NAME = TEST_DB;
    const appDb = require(path.join(SERVER, "config/database"));
    const NotificationModel = require(path.join(SERVER, "app/common/models/notificationModel"));
    try {
      const data = { userId: 1, module: "ecommerce", type: "payment_abandoned", title: "t", message: "m", idempotency_key: "payment-abandoned:ecommerce:9001" };
      const first = await NotificationModel.create(data);
      const repeat = await NotificationModel.create(data);
      assert.equal(first.created, true);
      assert.equal(repeat.created, false, "a repeat must not be pushed again");
      assert.equal(repeat.notificationId, first.notificationId);
      const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM notifications WHERE idempotency_key = 'payment-abandoned:ecommerce:9001'");
      assert.equal(Number(n), 1);
    } finally {
      process.env.DB_NAME = saved;
      await appDb.end().catch(() => {});
    }
  });

  test("service upsell: active bundle, live partner, not already in the cart", async () => {
    await conn.query("INSERT INTO service_categories (id, name, status) VALUES (1, 'Home', 1), (2, 'Hidden', 0)");
    await conn.query(
      `INSERT INTO services (id, category_id, name, price, status) VALUES
       (3, 1, 'AC Service', 500, 1), (12, 1, 'Deep Cleaning', 900, 1),
       (13, 1, 'Retired Service', 100, 0), (14, 2, 'Hidden Category', 100, 1), (15, 1, 'Pest Control', 700, 1)`,
    );
    await conn.query("INSERT INTO service_bundles (id, name, status) VALUES (4, 'Home Care', 1), (5, 'Old Pack', 0)");
    await conn.query(
      `INSERT INTO service_bundle_items (bundle_id, service_id, variant_id, sort_order) VALUES
       (4, 3, 1, 0), (4, 13, 1, 1), (4, 14, 1, 2), (4, 12, 1, 3),
       (5, 3, 1, 0), (5, 15, 1, 1)`,
    );
    await conn.query("INSERT INTO service_cart_items (cart_id, service_id, variant_id, price) VALUES (77, 3, 1, 500)");

    const found = await upsell.findUpsell(conn, { cartId: 77, serviceId: 3 });
    assert.equal(found.bundle_id, 4);
    assert.equal(found.related_service_id, 12, "inactive service, hidden category and inactive bundle are skipped");

    await conn.query("INSERT INTO service_cart_items (cart_id, service_id, variant_id, price) VALUES (77, 12, 1, 900)");
    assert.equal(await upsell.findUpsell(conn, { cartId: 77, serviceId: 3 }), null, "partner already in the cart");
  });
}
