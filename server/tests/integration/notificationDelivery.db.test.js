// The real delivery path (deliverNotification -> NotificationModel -> FCM) and
// the real checkout-reminder cron entry, against a DISPOSABLE database.
//
//   npm run test:notifications:db
//
// Creates rp_test_notify_<random> (structure only, CREATE TABLE ... LIKE),
// points the application pool at it, seeds synthetic employees and drops it
// afterwards. Firebase is replaced by an in-process fake: nothing is sent.
// node-cron is replaced so importing a cron module schedules nothing.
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
  "customer", "notifications", "notification_preferences", "notification_push_attempts", "user_push_tokens",
  "order_payments", "razorpay_orders", "eorders", "service_orders",
];

const stub = (request, exports) => {
  const file = require.resolve(request.startsWith(".") ? path.join(SERVER, request) : request);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

if (!ENABLED) {
  test("disposable-database delivery tests", { skip: "set RP_DISPOSABLE_DB_TESTS=1 (npm run test:notifications:db)" }, () => {});
} else {
  const fcm = { sent: [], allow: true };
  let admin;
  let appDb;
  let m;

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
    for (const table of TABLES) {
      await admin.query(`CREATE TABLE \`${TEST_DB}\`.\`${table}\` LIKE \`${SOURCE_DB}\`.\`${table}\``);
    }
    await admin.query(`USE \`${TEST_DB}\``);
    await admin.query(
      `INSERT INTO customer (user_id, name, email, password, status) VALUES
       (1, 'Synthetic One', 'one@test.invalid', 'x', 1),
       (2, 'Synthetic Two', 'two@test.invalid', 'x', 1)`,
    );
    await admin.query(
      `INSERT INTO user_push_tokens (user_id, fcm_token, platform, is_active, firebase_project_id) VALUES
       (1, 'synthetic-android-token-0001', 'android', 1, 'test-project'),
       (1, 'synthetic-ios-token-0000000002', 'ios', 1, 'test-project'),
       (2, 'synthetic-android-token-0003', 'android', 1, 'test-project')`,
    );

    process.env.DB_NAME = TEST_DB;
    stub("./config/firebase", {
      firebaseStatus: { enabled: true, projectId: "test-project" },
      legacyFirebaseStatus: { enabled: false },
      knownProjectIds: () => new Set(["test-project"]),
      withTimeout: (p) => p,
    });
    stub("firebase-admin/messaging", {
      getMessaging: () => ({
        send: async (message) => {
          if (!fcm.allow) throw new Error("FCM must not be called in this test");
          fcm.sent.push(message);
          // A little latency so concurrent calls genuinely overlap.
          await new Promise((resolve) => setTimeout(resolve, 5));
          return `projects/test-project/messages/${fcm.sent.length}`;
        },
      }),
    });
    stub("node-cron", { schedule: () => ({ stop() {} }) });

    appDb = require(path.join(SERVER, "config/database"));
    const [[{ db }]] = await appDb.query("SELECT DATABASE() AS db");
    assert.equal(db, TEST_DB, "the application pool points at the disposable database");
    m = {
      notification: require(path.join(SERVER, "app/common/utils/notification")),
      model: require(path.join(SERVER, "app/common/models/notificationModel")),
      cron: require(path.join(SERVER, "services/Todo/checkoutAbandonmentCron")),
    };
  });

  test.after(async () => {
    if (appDb) await appDb.end().catch(() => {});
    if (admin) {
      assert.match(TEST_DB, SAFE_NAME);
      await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
      await admin.end();
    }
  });

  const count = async (sql, params = []) => Number((await admin.query(sql, params))[0][0].n);

  test("20 concurrent creates with one key: one inbox row, one 'created', the same id for all", async () => {
    const data = { userId: 1, module: "ecommerce", type: "order_placed", title: "t", message: "m", idempotency_key: "qa:concurrent-create" };
    const results = await Promise.all(Array.from({ length: 20 }, () => m.model.create(data)));
    assert.equal(results.filter((r) => r.created).length, 1);
    assert.equal(new Set(results.map((r) => r.notificationId)).size, 1);
    assert.ok(results[0].notificationId);
    assert.equal(await count("SELECT COUNT(*) AS n FROM notifications WHERE idempotency_key = 'qa:concurrent-create'"), 1);
  });

  test("20 concurrent deliveries with one key: one inbox row and one push per device (2 devices)", async () => {
    fcm.sent.length = 0;
    const payload = { userId: 1, module: "ecommerce", type: "order_placed", title: "Order placed", message: "m", reference_id: "77", idempotency_key: "qa:concurrent-deliver" };
    const results = await Promise.all(Array.from({ length: 20 }, () => m.notification.deliverNotification(payload)));
    assert.equal(results.filter((r) => r.created === true).length, 1);
    assert.equal(results.filter((r) => r.reason === "duplicate").length, 19);
    assert.equal(fcm.sent.length, 2, "one logical push = one message per active device");
    assert.deepEqual(fcm.sent.map((msg) => msg.token).sort(), ["synthetic-android-token-0001", "synthetic-ios-token-0000000002"]);
    assert.equal(await count("SELECT COUNT(*) AS n FROM notifications WHERE idempotency_key = 'qa:concurrent-deliver'"), 1);
    assert.equal(await count("SELECT COUNT(*) AS n FROM notification_push_attempts WHERE status = 'accepted' AND notification_id = (SELECT notification_id FROM notifications WHERE idempotency_key = 'qa:concurrent-deliver')"), 2);
  });

  test("concurrent promotional deliveries (policy path) and windowed keys behave the same", async () => {
    fcm.sent.length = 0;
    const reminder = { userId: 2, module: "ecommerce", type: "payment_abandoned", title: "Payment incomplete", message: "m", reference_id: "9", idempotency_key: "payment-abandoned:ecommerce:9" };
    await Promise.all(Array.from({ length: 10 }, () => m.notification.deliverNotification(reminder)));
    assert.equal(fcm.sent.length, 1);

    // No explicit key: buildNotificationPayload derives a 5-minute windowed key.
    fcm.sent.length = 0;
    const windowed = { userId: 2, module: "ecommerce", type: "order_shipped", title: "Shipped", message: "same", reference_id: "10" };
    await Promise.all(Array.from({ length: 10 }, () => m.notification.deliverNotification(windowed)));
    assert.equal(fcm.sent.length, 1);
    assert.equal(await count("SELECT COUNT(*) AS n FROM notifications WHERE user_id = 2 AND type = 'order_shipped'"), 1);
  });

  test("a retried campaign recipient whose push was already accepted is not pushed again", async () => {
    fcm.sent.length = 0;
    const payload = { userId: 2, module: "common", type: "campaign_announcement", title: "t", message: "m", idempotency_key: "campaign:qa:1:2" };
    const first = await m.notification.deliverNotification(payload, { pushIfDuplicate: true, policy: "checked" });
    const retry = await m.notification.deliverNotification(payload, { pushIfDuplicate: true, policy: "checked" });
    assert.equal(first.sent, 1);
    assert.equal(retry.alreadyAccepted, true);
    assert.equal(fcm.sent.length, 1);
  });

  test("checkout cron entry in dry-run: synthetic checkouts only, no inbox row, no push", async () => {
    fcm.allow = false;
    fcm.sent.length = 0;
    const saved = process.env.PAYMENT_ABANDONED_REMINDERS;
    try {
      // Real clock: seeds are relative to the database NOW().
      await admin.query(
        `INSERT INTO eorders (order_id, order_ref, user_id, total_amount, status, expires_at) VALUES
         (801, 'Q801', 1, 500, 'pending_payment', NOW() + INTERVAL 8 MINUTE),
         (802, 'Q802', 1, 500, 'cancelled',       NOW() + INTERVAL 8 MINUTE),
         (803, 'Q803', 2, 500, 'pending_payment', NOW() - INTERVAL 1 MINUTE),
         (804, 'Q804', 2, 500, 'paid',            NOW() + INTERVAL 8 MINUTE)`,
      );
      await admin.query(
        `INSERT INTO order_payments (order_id, amount, status, created_at) VALUES
         (801, 500, 'created', NOW() - INTERVAL 7 MINUTE),
         (802, 500, 'created', NOW() - INTERVAL 7 MINUTE),
         (803, 500, 'created', NOW() - INTERVAL 7 MINUTE),
         (804, 500, 'success', NOW() - INTERVAL 7 MINUTE),
         (804, 500, 'created', NOW() - INTERVAL 8 MINUTE)`,
      );
      const before = await count("SELECT COUNT(*) AS n FROM notifications");

      delete process.env.PAYMENT_ABANDONED_REMINDERS;
      assert.equal(await m.cron.checkAbandonedPayments(), null, "unset = off: nothing is even queried");

      process.env.PAYMENT_ABANDONED_REMINDERS = "dry-run";
      delete process.env.PAYMENT_ABANDONED_MODULES;
      const byDefault = await m.cron.checkAbandonedPayments();
      assert.deepEqual(byDefault.modules, ["service"]);
      assert.deepEqual(byDefault.wouldSend, [], "e-commerce checkouts are not reminded by default");

      process.env.PAYMENT_ABANDONED_MODULES = "ecommerce,service";
      const summary = await m.cron.checkAbandonedPayments();
      assert.equal(summary.mode, "dry-run");
      assert.equal(summary.errors, 0);
      assert.deepEqual(summary.wouldSend, [{ userId: 1, module: "ecommerce", reference: "801" }],
        "cancelled, expired and paid checkouts are excluded");
      assert.equal(await count("SELECT COUNT(*) AS n FROM notifications"), before, "dry-run writes nothing");
      assert.equal(fcm.sent.length, 0);
    } finally {
      fcm.allow = true;
      delete process.env.PAYMENT_ABANDONED_MODULES;
      if (saved === undefined) delete process.env.PAYMENT_ABANDONED_REMINDERS;
      else process.env.PAYMENT_ABANDONED_REMINDERS = saved;
    }
  });
}
