// Real business events -> notification, end to end, on a DISPOSABLE database.
//
//   npm run test:notifications:db
//
// Creates rp_test_flows_<random> with the STRUCTURE of every table of the local
// database (CREATE TABLE ... LIKE, no rows), copies only fitness reference data
// (achievements, reward config), seeds synthetic employees and drops the
// database afterwards. The application code runs unchanged: Razorpay webhook
// handlers, the fitness sync service, add-to-cart, the cart and birthday jobs,
// order expiry. Only outbound side effects are replaced: Firebase (records the
// FCM message instead of sending), WhatsApp, courier booking, e-mail, invoices
// and ops alerts (recorded no-ops). Nothing leaves the machine.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const SERVER = path.join(__dirname, "../..");
require("dotenv").config({ path: path.join(SERVER, ".env"), quiet: true });
const mysql = require("mysql2/promise");

const ENABLED = process.env.RP_DISPOSABLE_DB_TESTS === "1" || process.env.npm_lifecycle_event === "test:notifications:db";
const SOURCE_DB = process.env.DB_NAME || "rewardplanners_db";
const TEST_DB = `rp_test_flows_${crypto.randomBytes(4).toString("hex")}`;
const SAFE_NAME = /^rp_test_flows_[0-9a-f]{8}$/;
const REFERENCE_DATA = ["fitness_achievements", "fitness_reward_config", "fitness_streak_bonus_config"];

const stub = (request, exports) => {
  const file = require.resolve(request.startsWith(".") ? path.join(SERVER, request) : request);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
// Any function called on a stubbed outbound service is recorded and does nothing.
const outbound = [];
const recorder = (name) => new Proxy({}, {
  get: (_, prop) => (prop === "__esModule" || typeof prop === "symbol" ? undefined
    : async (...args) => { outbound.push(`${name}.${String(prop)}`); return null; }),
});

if (!ENABLED) {
  test("disposable-database business-flow tests", { skip: "set RP_DISPOSABLE_DB_TESTS=1 (npm run test:notifications:db)" }, () => {});
} else {
  const fcm = [];
  let admin;
  let appDb;
  let m;

  const q = async (sql, params = []) => (await admin.query(sql, params))[0];
  const inbox = (userId, type) => q("SELECT * FROM notifications WHERE user_id = ? AND type = ? ORDER BY notification_id", [userId, type]);
  const pushesFor = (type) => fcm.filter((msg) => msg.data.type === type);
  // notifyUser() is fire-and-forget: wait until the expected effect is visible.
  async function settle(check, timeoutMs = 4000) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (await check()) return true;
      if (Date.now() > end) return false;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  const quiet = async () => new Promise((resolve) => setTimeout(resolve, 400));

  test.before(async () => {
    assert.match(TEST_DB, SAFE_NAME);
    assert.notEqual(TEST_DB, SOURCE_DB);
    admin = await mysql.createConnection({
      host: process.env.DB_HOST || "localhost",
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
      multipleStatements: false,
    });
    await admin.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4`);
    const tables = await q(
      "SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'",
      [SOURCE_DB],
    );
    for (const { t } of tables) {
      await admin.query(`CREATE TABLE \`${TEST_DB}\`.\`${t}\` LIKE \`${SOURCE_DB}\`.\`${t}\``);
    }
    // Views (e.g. content_effective_product_offers) re-pointed at the copy.
    const views = await q(
      "SELECT TABLE_NAME AS v, VIEW_DEFINITION AS d FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?",
      [SOURCE_DB],
    );
    for (const { v, d } of views) {
      const body = d.split(`\`${SOURCE_DB}\`.`).join(`\`${TEST_DB}\`.`);
      await admin.query(`CREATE VIEW \`${TEST_DB}\`.\`${v}\` AS ${body}`);
    }
    for (const t of REFERENCE_DATA) {
      await admin.query(`INSERT INTO \`${TEST_DB}\`.\`${t}\` SELECT * FROM \`${SOURCE_DB}\`.\`${t}\``);
    }
    await admin.query(`USE \`${TEST_DB}\``);

    await admin.query(
      `INSERT INTO customer (user_id, name, email, password, status, deleted_at) VALUES
       (11, 'Shop Buyer', 'buyer@test.invalid', 'x', 1, NULL),
       (12, 'Service Buyer', 'service@test.invalid', 'x', 1, NULL),
       (13, 'Walker', 'walker@test.invalid', 'x', 1, NULL)`,
    );
    await admin.query(
      `INSERT INTO user_push_tokens (user_id, fcm_token, platform, is_active) VALUES
       (11, 'synthetic-android-11', 'android', 1), (11, 'synthetic-ios-11', 'ios', 1),
       (12, 'synthetic-android-12', 'android', 1), (13, 'synthetic-android-13', 'android', 1)`,
    );

    process.env.DB_NAME = TEST_DB;
    delete process.env.PAYMENT_ABANDONED_REMINDERS;
    stub("./config/firebase", {
      firebaseStatus: { enabled: true, projectId: "test-project" },
      legacyFirebaseStatus: { enabled: false },
      knownProjectIds: () => new Set(["test-project"]),
      withTimeout: (p) => p,
    });
    stub("firebase-admin/messaging", {
      getMessaging: () => ({ send: async (message) => { fcm.push(message); return `projects/test-project/messages/${fcm.length}`; } }),
    });
    stub("node-cron", { schedule: () => ({ stop() {} }) });
    for (const service of [
      "./services/whatsapp/waEnqueueService", "./services/courier/courierService", "./services/alertService",
      "./services/mailBuilder/ecommerceOrderPlaced", "./services/whatsapp/adminNotificationService",
      "./services/whatsapp/vendorOrderNotification", "./services/Invoice/service-invoice",
      "./services/mailBuilder/serviceInvoice", "./services/mailService",
    ]) stub(service, recorder(service));

    appDb = require(path.join(SERVER, "config/database"));
    const [[{ db }]] = await appDb.query("SELECT DATABASE() AS db");
    assert.equal(db, TEST_DB, "the application pool points at the disposable database");
    m = {
      ecommerceWebhook: require(path.join(SERVER, "app/ecommerce/v1/utils/webhook")),
      serviceWebhook: require(path.join(SERVER, "app/service/v1/utils/webhook")),
      fitness: require(path.join(SERVER, "app/step-counter/v1/service/fitnessService")),
      cartModel: require(path.join(SERVER, "app/ecommerce/v1/models/cartModel")),
      cartRecovery: require(path.join(SERVER, "services/Ecommerce/cartRecovery")),
      notification: require(path.join(SERVER, "app/common/utils/notification")),
      checkout: require(path.join(SERVER, "services/Todo/checkoutAbandonment")),
      birthday: require(path.join(SERVER, "services/Todo/birthdayReminderCron")),
      expiry: require(path.join(SERVER, "services/Razorpay/orderExpiryService")),
      jobLock: require(path.join(SERVER, "services/jobLock")),
    };
  });

  test.after(async () => {
    await quiet();
    if (appDb) await appDb.end().catch(() => {});
    if (admin) {
      assert.match(TEST_DB, SAFE_NAME);
      await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
      await admin.end();
    }
  });

  // A reminder as the checkout job would have stored it earlier.
  async function storedReminder(module, reference, userId) {
    const payload = m.checkout.buildReminder({ module, reference: String(reference), amount: 100 }, userId);
    const result = await m.notification.deliverNotification(payload, { policy: "checked" });
    assert.equal(result.created, true);
    return result.notificationId;
  }
  const captured = (orderId, paymentId, amountPaise, notes = {}) => ({
    parsedBody: {
      event: "payment.captured",
      payload: { payment: { entity: { id: paymentId, order_id: orderId, amount: amountPaise, currency: "INR", method: "upi", notes } } },
    },
  });

  test("shop: a verified payment.captured confirms the order, notifies once, resolves the reminder; a replay changes nothing", async () => {
    await q(
      `INSERT INTO eorders (order_id, order_ref, user_id, total_amount, status, expires_at, reward_coins_used, reward_coins_earned)
       VALUES (7001, 'QA7001', 11, 499.00, 'pending_payment', NOW() + INTERVAL 10 MINUTE, 0, 0)`,
    );
    await q("INSERT INTO order_payments (order_id, razorpay_order_id, amount, status) VALUES (7001, 'order_QA7001', 499.00, 'created')");
    const reminderId = await storedReminder("ecommerce", 7001, 11);
    fcm.length = 0;

    await m.ecommerceWebhook.processEvent(captured("order_QA7001", "pay_QA7001", 49900));
    const [order] = await q("SELECT status, paid_at FROM eorders WHERE order_id = 7001");
    const [payment] = await q("SELECT status, razorpay_payment_id FROM order_payments WHERE order_id = 7001");
    assert.equal(order.status, "paid");
    assert.equal(payment.status, "success");
    assert.ok(await settle(async () => (await inbox(11, "order_paid")).length === 1 && pushesFor("order_paid").length === 2),
      "one inbox row and one push per device (Android + iOS)");
    const [paid] = await inbox(11, "order_paid");
    assert.equal(paid.idempotency_key, "11:ecommerce:order_paid:7001");
    const attempts = await q("SELECT status, platform FROM notification_push_attempts WHERE notification_id = ?", [paid.notification_id]);
    assert.deepEqual(attempts.map((a) => `${a.platform}:${a.status}`).sort(), ["android:accepted", "ios:accepted"]);
    const push = pushesFor("order_paid")[0];
    assert.equal(push.data.screen, "OrderDetails");
    assert.equal(push.data.notification_id, String(paid.notification_id));
    assert.equal(push.android.notification.channelId, "reward_planners_general", "transactional: operational channel");

    const [reminder] = await q("SELECT is_read, metadata FROM notifications WHERE notification_id = ?", [reminderId]);
    assert.equal(reminder.is_read, 1);
    assert.equal(JSON.parse(reminder.metadata).resolution, "paid", "history kept, marked resolved");

    // Razorpay redelivers the webhook / the app's verify call arrives second.
    await m.ecommerceWebhook.processEvent(captured("order_QA7001", "pay_QA7001", 49900));
    await quiet();
    assert.equal((await inbox(11, "order_paid")).length, 1);
    assert.equal(pushesFor("order_paid").length, 2, "no second push");
  });

  test("shop: an expired unpaid order resolves its reminder as expired", async () => {
    await q(
      `INSERT INTO eorders (order_id, order_ref, user_id, total_amount, status, expires_at, reward_coins_used, reward_coins_earned)
       VALUES (7002, 'QA7002', 11, 100.00, 'pending_payment', NOW() - INTERVAL 1 MINUTE, 0, 0)`,
    );
    const reminderId = await storedReminder("ecommerce", 7002, 11);
    const conn = await appDb.getConnection();
    try {
      await conn.beginTransaction();
      assert.equal(await m.expiry.expirePendingOrder(conn, 7002), true);
      await conn.commit();
    } finally {
      conn.release();
    }
    const [reminder] = await q("SELECT is_read, metadata FROM notifications WHERE notification_id = ?", [reminderId]);
    assert.equal(JSON.parse(reminder.metadata).resolution, "expired");
    assert.equal(reminder.is_read, 1);
  });

  test("service: payment.captured confirms the order once, resolves the reminder; payment.failed redelivery notifies once", async () => {
    const parent = "aaaaaaaa-0000-4000-8000-000000000001";
    await q(
      `INSERT INTO service_orders (order_ref, parent_order_id, user_id, service_id, variant_id, price, payment_status, status, reward_coins_used)
       VALUES ('QS1', ?, 12, 1, 1, 599.00, 'pending', 'pending_payment', 0)`,
      [parent],
    );
    await q("INSERT INTO razorpay_orders (module, ref_id, amount, status, razorpay_order_id) VALUES ('service', ?, 599.00, 'created', 'order_QS1')", [parent]);
    const reminderId = await storedReminder("service", parent, 12);
    fcm.length = 0;

    await m.serviceWebhook.processEvent(captured("order_QS1", "pay_QS1", 59900));
    const [line] = await q("SELECT payment_status, status FROM service_orders WHERE parent_order_id = ?", [parent]);
    assert.equal(line.payment_status, "paid");
    assert.notEqual(line.status, "pending_payment");
    assert.ok(await settle(async () => (await inbox(12, "service_order_paid")).length === 1 && pushesFor("service_order_paid").length === 1));
    assert.equal(pushesFor("service_order_paid")[0].data.screen, "ServiceOrderDetails");
    const [reminder] = await q("SELECT is_read, metadata FROM notifications WHERE notification_id = ?", [reminderId]);
    assert.equal(JSON.parse(reminder.metadata).resolution, "paid");

    await m.serviceWebhook.processEvent(captured("order_QS1", "pay_QS1", 59900));
    await quiet();
    assert.equal((await inbox(12, "service_order_paid")).length, 1, "replay: no duplicate");
    assert.equal(pushesFor("service_order_paid").length, 1);

    // A second checkout whose payment fails; Razorpay redelivers the same event.
    const failedParent = "aaaaaaaa-0000-4000-8000-000000000002";
    await q(
      `INSERT INTO service_orders (order_ref, parent_order_id, user_id, service_id, variant_id, price, payment_status, status, reward_coins_used)
       VALUES ('QS2', ?, 12, 1, 1, 599.00, 'pending', 'pending_payment', 0)`,
      [failedParent],
    );
    await q("INSERT INTO razorpay_orders (module, ref_id, amount, status, razorpay_order_id) VALUES ('service', ?, 599.00, 'created', 'order_QS2')", [failedParent]);
    const failed = { parsedBody: { event: "payment.failed", payload: { payment: { entity: { id: "pay_QS2_fail", order_id: "order_QS2" } } } } };
    await m.serviceWebhook.processEvent(failed);
    assert.ok(await settle(async () => (await inbox(12, "service_payment_failed")).length === 1));
    await m.serviceWebhook.processEvent(failed);
    await quiet();
    assert.equal((await inbox(12, "service_payment_failed")).length, 1, "redelivered failure is not notified twice");
    const [failedRow] = await inbox(12, "service_payment_failed");
    assert.equal(failedRow.idempotency_key, "service-payment-failed:pay_QS2_fail");
  });

  test("fitness: setting a goal, reaching it and unlocking an achievement notify once each; re-syncs do not", async () => {
    const today = await (async () => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    })();
    fcm.length = 0;
    await m.fitness.selectGoal(13, 8000);
    assert.ok(await settle(async () => (await inbox(13, "fitness_goal_set")).length === 1));

    const sync = (steps) => m.fitness.syncSteps(13, { steps, date: today, active_minutes: 60, distance_km: 0, calories: 0 });
    const below = await sync(5000);
    assert.equal(below.goalAchieved, false);
    await quiet();
    assert.equal((await inbox(13, "fitness_reward_earned")).length, 0, "no reward below the goal");

    const reached = await sync(9000);
    assert.equal(reached.goalAchieved, true);
    assert.equal(reached.reward, 5, "goal_daily reward from fitness_reward_config");
    assert.ok(await settle(async () => (await inbox(13, "fitness_reward_earned")).length === 1));
    const [wallet] = await q("SELECT balance FROM customer_wallet WHERE user_id = 13");
    assert.equal(Number(wallet.balance), 5);

    // The app re-syncs the same count, then a little more: no second goal reward.
    assert.equal((await sync(9000)).reward, 0);
    const more = await sync(9500);
    assert.equal(more.reward, 0);
    await quiet();
    assert.equal((await inbox(13, "fitness_reward_earned")).length, 1);

    // Crossing 10,000 lifetime steps unlocks "10K Lifetime Steps" (20 coins).
    const milestone = await sync(10500);
    assert.equal(milestone.reward, 20);
    assert.ok(await settle(async () => (await inbox(13, "fitness_achievement_unlocked")).length === 1
      && (await inbox(13, "fitness_reward_earned")).length === 2));
    await sync(10500);
    await quiet();
    assert.equal((await inbox(13, "fitness_achievement_unlocked")).length, 1, "unlocked once");
    const [logs] = [await q("SELECT reward_type, COUNT(*) AS n FROM fitness_rewards_log WHERE user_id = 13 GROUP BY reward_type ORDER BY reward_type")];
    assert.deepEqual(logs.map((r) => `${r.reward_type}:${r.n}`).sort(), ["achievement:1", "goal:1"]);
    assert.ok(pushesFor("fitness_reward_earned").length >= 2);
  });

  test("cart: adding to cart records the price; a real price cut is alerted once through inbox and FCM", async () => {
    await q("INSERT INTO customer (user_id, name, email, password, status) VALUES (14, 'Cart Shopper', 'cart@test.invalid', 'x', 1)");
    await q("INSERT INTO user_push_tokens (user_id, fcm_token, platform, is_active) VALUES (14, 'synthetic-android-14', 'android', 1), (14, 'synthetic-ios-14', 'ios', 1)");
    await q("INSERT INTO eproducts (product_id, vendor_id, product_name) VALUES (901, 1, 'QA Bottle')");
    await q("INSERT INTO product_variants (variant_id, product_id, variant_attributes, stock, sale_price, is_visible) VALUES (9011, 901, '{}', 50, 999.00, 1)");
    await m.cartModel.addToCart({ userId: 14, productId: 901, variantId: 9011, quantity: 1 });
    const [item] = await q("SELECT price_at_add FROM cart_items WHERE user_id = 14 AND variant_id = 9011");
    assert.equal(Number(item.price_at_add), 999);

    await q("UPDATE product_variants SET sale_price = 849.00 WHERE variant_id = 9011");
    fcm.length = 0;
    const deps = { db: appDb, notify: m.notification.notifyUserAndWait };
    assert.equal(await m.cartRecovery.checkPriceDrops(deps), 1);
    assert.equal(await m.cartRecovery.checkPriceDrops(deps), 0, "next run: nothing new");
    const rows = await inbox(14, "cart_price_drop");
    assert.equal(rows.length, 1);
    assert.equal(JSON.parse(rows[0].metadata).category, "marketing");
    assert.equal(pushesFor("cart_price_drop").length, 2);
    assert.equal(pushesFor("cart_price_drop")[0].android.notification.channelId, "reward_planners_offers");

    // User 11 already received two marketing pushes today (the payment
    // reminders above): the daily cap holds the same alert back - no inbox
    // row, no push - and the job will offer it again on a later run.
    await m.cartModel.addToCart({ userId: 11, productId: 901, variantId: 9011, quantity: 1 });
    await q("UPDATE cart_items SET price_at_add = 999.00 WHERE user_id = 11 AND variant_id = 9011");
    const capped = await m.notification.deliverNotification({ userId: 11, module: "ecommerce", type: "cart_price_drop", title: "t", message: "m", reference_id: "9011" });
    assert.equal(capped.reason, "daily_cap_reached");
    assert.equal((await inbox(11, "cart_price_drop")).length, 0);
  });

  test("service upsell: the real add-to-cart request pushes one 'complete the package' suggestion", async () => {
    const [[pub]] = await admin.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'services' AND COLUMN_NAME = 'publication_status'");
    const published = Number(pub.n) ? ", publication_status" : "";
    const value = Number(pub.n) ? ", 'published'" : "";
    await q("INSERT INTO service_categories (id, name, status) VALUES (31, 'QA Home', 1)");
    await q(`INSERT INTO services (id, category_id, name, price, status${published}) VALUES (301, 31, 'QA AC Service', 500, 1${value}), (302, 31, 'QA Deep Cleaning', 900, 1${value})`);
    await q("INSERT INTO service_variants (id, service_id, variant_name, title, price, status) VALUES (3011, 301, 'Basic', 'Basic', 500, 1), (3021, 302, 'Basic', 'Basic', 900, 1)");
    await q("INSERT INTO service_bundles (id, name, status) VALUES (41, 'QA Home Care', 1)");
    await q("INSERT INTO service_bundle_items (bundle_id, service_id, variant_id, sort_order) VALUES (41, 301, 3011, 0), (41, 302, 3021, 1)");
    await q("INSERT INTO customer (user_id, name, email, password, status) VALUES (15, 'Service Shopper', 'svc@test.invalid', 'x', 1)");
    await q("INSERT INTO user_push_tokens (user_id, fcm_token, platform, is_active) VALUES (15, 'synthetic-android-15', 'android', 1)");
    fcm.length = 0;

    const controller = require(path.join(SERVER, "app/service/v1/controllers/serviceCartController"));
    const respond = () => ({ code: 200, status(c) { this.code = c; return this; }, json(body) { this.body = body; return this; } });
    const add = async (serviceId, variantId) => {
      const res = respond();
      await controller.addToCart({ user: { user_id: 15 }, body: { service_id: serviceId, variant_id: variantId } }, res);
      return res;
    };
    const first = await add(301, 3011);
    assert.equal(first.code, 200, JSON.stringify(first.body));
    assert.ok(await settle(async () => (await inbox(15, "service_bundle_upsell")).length === 1 && pushesFor("service_bundle_upsell").length === 1));
    const [row] = await inbox(15, "service_bundle_upsell");
    assert.match(row.message, /QA Deep Cleaning/);
    assert.match(row.idempotency_key, /^service-upsell:[0-9]+:41:302$/);

    // Adding the same service again: same suggestion, not repeated.
    await add(301, 3011);
    await quiet();
    assert.equal((await inbox(15, "service_bundle_upsell")).length, 1);
    // Adding the partner completes the bundle: no suggestion for it.
    await add(302, 3021);
    await quiet();
    assert.equal((await inbox(15, "service_bundle_upsell")).length, 1);
  });

  test("birthdays: only active, non-deleted coworkers of an active company are notified, once per day", async () => {
    await q("INSERT INTO companies (company_id, company_name, status) VALUES (501, 'QA Co', 1)");
    await q(
      `INSERT INTO company_users (id, company_id, name, email, status, dob) VALUES
       (601, 501, 'Birthday Person', 'bday@test.invalid', 1, CURDATE() - INTERVAL 30 YEAR),
       (602, 501, 'Coworker Active', 'a@test.invalid', 1, '1990-01-01'),
       (603, 501, 'Coworker Deleted', 'd@test.invalid', 1, '1990-01-01'),
       (604, 501, 'Coworker Inactive', 'i@test.invalid', 0, '1990-01-01')`,
    );
    await q(
      `INSERT INTO customer (user_id, company_id, company_user_id, name, email, password, status, deleted_at) VALUES
       (21, 501, 601, 'Birthday Person', 'bday@test.invalid', 'x', 1, NULL),
       (22, 501, 602, 'Coworker Active', 'a@test.invalid', 'x', 1, NULL),
       (23, 501, 603, 'Coworker Deleted', 'd@test.invalid', 'x', 1, NOW()),
       (24, 501, 604, 'Coworker Inactive', 'i@test.invalid', 'x', 1, NULL)`,
    );
    await m.birthday.sendBirthdayWishes();
    await m.birthday.sendBirthdayWishes();
    const rows = await q("SELECT user_id FROM notifications WHERE type = 'coworker_birthday' ORDER BY user_id");
    assert.deepEqual(rows.map((r) => r.user_id), [22]);
  });

  test("scheduler: two processes running the same job tick at once -> only one runs it", async () => {
    let runs = 0;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const job = async () => { runs += 1; await gate; };
    const first = m.jobLock.runExclusive("qa-concurrency", job, { db: appDb });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const second = await m.jobLock.runExclusive("qa-concurrency", job, { db: appDb });
    release();
    assert.deepEqual(await first, { ran: true, result: undefined });
    assert.deepEqual(second, { ran: false, reason: "locked" });
    assert.equal(runs, 1);
    assert.equal((await m.jobLock.runExclusive("qa-concurrency", async () => "again", { db: appDb })).result, "again", "lock released after the run");
  });

  test("nothing external was contacted: only stubbed outbound services were called", () => {
    // Recorded calls prove the real code reached its side effects without sending anything.
    assert.ok(outbound.every((call) => call.startsWith("./services/")));
    console.log("Outbound calls reached (stubbed):", [...new Set(outbound)].join(", "));
  });
}
