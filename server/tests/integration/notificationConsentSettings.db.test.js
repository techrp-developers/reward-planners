// NOTIFICATION_MISSING_PREFERENCES and NOTIFICATION_DEFAULT_QUIET_HOURS,
// default (unset) and the proposed production values, against a DISPOSABLE
// database through the real code paths: delivery policy, inbox, FCM (faked),
// the preference API controller and the RM audience counts.
//
//   npm run test:notifications:db
//
// Creates rp_test_consent_<random> (CREATE TABLE ... LIKE), seeds synthetic
// employees and drops it afterwards. Firebase is faked: nothing is sent.
// The settings are switched per test in this process only (both are read per
// call); nothing outside the disposable database is touched.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const SERVER = path.join(__dirname, "../..");
require("dotenv").config({ path: path.join(SERVER, ".env"), quiet: true });
const mysql = require("mysql2/promise");

const ENABLED = process.env.RP_DISPOSABLE_DB_TESTS === "1" || process.env.npm_lifecycle_event === "test:notifications:db";
const SOURCE_DB = process.env.DB_NAME || "rewardplanners_db";
const TEST_DB = `rp_test_consent_${crypto.randomBytes(4).toString("hex")}`;
const SAFE_NAME = /^rp_test_consent_[0-9a-f]{8}$/;
const TABLES = ["customer", "notifications", "notification_preferences", "notification_push_attempts", "user_push_tokens"];
const KEYS = ["NOTIFICATION_MISSING_PREFERENCES", "NOTIFICATION_DEFAULT_QUIET_HOURS", "NOTIFICATION_EMPLOYEE_TIMEZONE"];
const SAVED_ENV = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

// Synthetic employees:
//  1 no preference row (device)        2 stored ON/ON, no quiet hours (device)
//  3 stored marketing OFF, engagement ON  4 stored ON/ON, own window 22:00-07:00
//  5, 6 no row (used for first saves)  7 deleted, no row
const PROPOSED = { NOTIFICATION_MISSING_PREFERENCES: "blocked", NOTIFICATION_DEFAULT_QUIET_HOURS: "21:00-08:00" };
// IST = UTC+05:30
const ist = (hhmm, day = "2026-12-14") => new Date(`${day}T${hhmm}:00+05:30`);

const stub = (request, exports) => {
  const file = require.resolve(request.startsWith(".") ? path.join(SERVER, request) : request);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

function settings(values) {
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, values);
}

if (!ENABLED) {
  test("disposable-database consent settings tests", { skip: "set RP_DISPOSABLE_DB_TESTS=1 (npm run test:notifications:db)" }, () => {});
} else {
  const fcm = { sent: [] };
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
      dateStrings: true,
    });
    await admin.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4`);
    for (const table of TABLES) {
      await admin.query(`CREATE TABLE \`${TEST_DB}\`.\`${table}\` LIKE \`${SOURCE_DB}\`.\`${table}\``);
    }
    await admin.query(`USE \`${TEST_DB}\``);
    await admin.query(
      `INSERT INTO customer (user_id, name, email, password, status, deleted_at) VALUES
       (1, 'Synthetic One', 'c1@test.invalid', 'x', 1, NULL), (2, 'Synthetic Two', 'c2@test.invalid', 'x', 1, NULL),
       (3, 'Synthetic Three', 'c3@test.invalid', 'x', 1, NULL), (4, 'Synthetic Four', 'c4@test.invalid', 'x', 1, NULL),
       (5, 'Synthetic Five', 'c5@test.invalid', 'x', 1, NULL), (6, 'Synthetic Six', 'c6@test.invalid', 'x', 1, NULL),
       (7, 'Synthetic Deleted', 'c7@test.invalid', 'x', 1, NOW())`,
    );
    await admin.query(
      `INSERT INTO notification_preferences (user_id, language, marketing_enabled, engagement_enabled, quiet_hours_start, quiet_hours_end) VALUES
       (2, 'en', 1, 1, NULL, NULL), (3, 'mr', 0, 1, NULL, NULL), (4, 'hi', 1, 1, '22:00:00', '07:00:00')`,
    );
    await admin.query(
      `INSERT INTO user_push_tokens (user_id, fcm_token, platform, is_active, firebase_project_id) VALUES
       (1, 'synthetic-consent-token-0001', 'android', 1, 'test-project'),
       (2, 'synthetic-consent-token-0002', 'ios', 1, 'test-project'),
       (3, 'synthetic-consent-token-0003', 'android', 1, 'test-project')`,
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
          fcm.sent.push(message);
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
      policy: require(path.join(SERVER, "app/common/utils/notificationPolicy")),
      controller: require(path.join(SERVER, "app/common/controller/notificationController")),
      audience: require(path.join(SERVER, "app/common/models/notificationAudienceModel")),
    };
  });

  test.afterEach(() => settings(SAVED_ENV));

  test.after(async () => {
    settings(SAVED_ENV);
    if (appDb) await appDb.end().catch(() => {});
    if (admin) {
      assert.match(TEST_DB, SAFE_NAME);
      await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
      await admin.end();
    }
  });

  const rows = async (sql, params = []) => (await admin.query(sql, params))[0];
  const prefRows = () => rows("SELECT * FROM notification_preferences ORDER BY user_id");
  let seq = 0;
  const promo = (userId, type = "cart_price_drop") => ({
    userId, module: "ecommerce", type, title: "Price drop", message: "m",
    reference_id: String(++seq), idempotency_key: `qa:consent:${type}:${userId}:${seq}`,
  });

  // Calls a controller method with a fake req/res; returns the JSON body.
  async function api(method, userId, body) {
    let status = 200;
    let payload;
    const res = { status(code) { status = code; return this; }, json(data) { payload = data; return this; } };
    await m.controller[method]({ user: { user_id: userId }, body }, res);
    return { status, body: payload };
  }

  test("default (unset): an employee without a row still gets marketing; no default window applies", async () => {
    settings({});
    assert.equal(m.policy.missingPreferencesMode(), "opted_in");
    assert.deepEqual(await m.policy.evaluateDeliveryPolicy(promo(1), { now: ist("23:30") }), { allowed: true, category: "marketing" });
    fcm.sent.length = 0;
    const sent = await m.notification.deliverNotification(promo(1));
    assert.equal(sent.success, true);
    assert.equal(fcm.sent.length, 1);
  });

  test("blocked: no row = no marketing/engagement inbox row and no push; stored ON still delivered", async () => {
    settings({ NOTIFICATION_MISSING_PREFERENCES: "blocked" });
    fcm.sent.length = 0;
    const before = Number((await rows("SELECT COUNT(*) AS n FROM notifications"))[0].n);

    const marketing = await m.notification.deliverNotification(promo(1, "cart_price_drop"));
    const engagement = await m.notification.deliverNotification(promo(1, "coworker_birthday"));
    assert.deepEqual([marketing.skipped, marketing.reason, marketing.category], [true, "no_stored_consent", "marketing"]);
    assert.deepEqual([engagement.skipped, engagement.reason, engagement.category], [true, "no_stored_consent", "engagement"]);
    assert.equal(fcm.sent.length, 0, "nothing pushed to an employee without a stored choice");
    assert.equal(Number((await rows("SELECT COUNT(*) AS n FROM notifications"))[0].n), before, "and no inbox row");

    const stored = await m.notification.deliverNotification(promo(2, "cart_price_drop"));
    assert.equal(stored.success, true, "stored ON is unaffected");
    const optedOut = await m.notification.deliverNotification(promo(3, "cart_price_drop"));
    assert.equal(optedOut.reason, "opted_out", "stored OFF is unaffected");
    const engagementOn = await m.notification.deliverNotification(promo(3, "coworker_birthday"));
    assert.equal(engagementOn.success, true, "per-category: employee 3 kept engagement ON");
    assert.equal(fcm.sent.length, 2);
  });

  test("both settings: transactional events are delivered at night to employees with no row or OFF", async () => {
    settings(PROPOSED);
    for (const userId of [1, 3]) {
      assert.deepEqual(await m.policy.evaluateDeliveryPolicy({ userId, type: "order_paid" }, { now: ist("23:30") }),
        { allowed: true, category: "transactional" });
    }
    fcm.sent.length = 0;
    const paid = await m.notification.deliverNotification({
      userId: 1, module: "ecommerce", type: "order_paid", title: "Payment received", message: "m",
      reference_type: "order", reference_id: "9001",
    });
    assert.equal(paid.success, true);
    assert.equal(fcm.sent.length, 1, "transactional push sent regardless of the hour (real clock)");
    // A promotional type cannot be relabelled transactional to get through.
    const relabelled = await m.policy.evaluateDeliveryPolicy(
      { userId: 1, type: "cart_price_drop", metadata: { category: "transactional" } }, { now: ist("12:00") });
    assert.deepEqual([relabelled.allowed, relabelled.reason], [false, "no_stored_consent"]);
  });

  test("default quiet hours 21:00-08:00 use Asia/Kolkata and resume exactly at 08:00 IST", async () => {
    settings(PROPOSED);
    const at = (hhmm, userId = 2, type = "cart_price_drop") => m.policy.evaluateDeliveryPolicy(promo(userId, type), { now: ist(hhmm) });
    assert.equal((await at("20:59")).allowed, true);
    const night = await at("21:00");
    assert.deepEqual([night.allowed, night.reason], [false, "quiet_hours"]);
    assert.equal(night.resumeAt.toISOString(), ist("08:00", "2026-12-15").toISOString(), "resume = next 08:00 IST");
    assert.equal((await at("02:30")).reason, "quiet_hours");
    assert.equal((await at("07:59")).reason, "quiet_hours");
    assert.equal((await at("08:00")).allowed, true);
    // 21:00 IST is 15:30 UTC: a UTC reading would still allow it.
    assert.equal(ist("21:00").toISOString(), "2026-12-14T15:30:00.000Z");
    // The employee's own window wins over the default: 22:00-07:00.
    assert.equal((await at("21:30", 4)).allowed, true);
    assert.equal((await at("07:30", 4)).allowed, true);
    assert.equal((await at("06:30", 4)).reason, "quiet_hours");
    // Engagement too; announcements (no consent needed) are not given the default window.
    assert.equal((await at("22:00", 3, "coworker_birthday")).reason, "quiet_hours");
    const announcement = await m.policy.evaluateDeliveryPolicy(
      { userId: 2, type: "campaign_announcement", metadata: { category: "announcement" } }, { now: ist("22:00") });
    assert.equal(announcement.allowed, true);
  });

  test("08:00 release is bounded: a skipped nudge leaves no queue and the daily cap still applies", async () => {
    settings(PROPOSED);
    const before = Number((await rows("SELECT COUNT(*) AS n FROM notifications WHERE user_id = 2")).at(0).n);
    // At night the policy refuses before anything is stored.
    for (let i = 0; i < 5; i += 1) {
      const decision = await m.policy.evaluateDeliveryPolicy(promo(2), { now: ist("23:00") });
      assert.equal(decision.reason, "quiet_hours");
    }
    assert.equal(Number((await rows("SELECT COUNT(*) AS n FROM notifications WHERE user_id = 2")).at(0).n), before, "nothing queued overnight");
    // Two promotional pushes already sent that IST day: the cap (2/day by
    // default) limits what any 08:00 retry can add. created_at is written in
    // the database session zone, so the IST wall-clock time is converted to it.
    const sessionTime = "DATE_ADD(CONVERT_TZ(?, '+05:30', '+00:00'), INTERVAL TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW()) MINUTE)";
    await admin.query(
      `INSERT INTO notifications (user_id, module, type, title, message, metadata, idempotency_key, created_at)
       VALUES (2, 'ecommerce', 'cart_low_stock', 't', 'm', '{"category":"marketing"}', 'qa:consent:cap-1', ${sessionTime}),
              (2, 'ecommerce', 'cart_low_stock', 't', 'm', '{"category":"marketing"}', 'qa:consent:cap-2', ${sessionTime})`,
      ["2026-12-14 08:00:00", "2026-12-14 08:01:00"],
    );
    const morning = await m.policy.evaluateDeliveryPolicy(promo(2), { now: ist("08:05") });
    assert.deepEqual([morning.allowed, morning.reason], [false, "daily_cap_reached"]);
  });

  test("preference API: unset switches and the default window are shown as they apply", async () => {
    settings({});
    let res = await api("getPreferences", 1);
    assert.deepEqual(
      [res.body.data.marketing_enabled, res.body.data.engagement_enabled, res.body.data.stored, res.body.data.quiet_hours_start, res.body.data.quiet_hours_default],
      [true, true, false, null, false], "default: unchanged response for an employee without a row");

    settings(PROPOSED);
    res = await api("getPreferences", 1);
    assert.deepEqual(
      [res.body.data.marketing_enabled, res.body.data.engagement_enabled, res.body.data.stored],
      [false, false, false], "blocked: no row is shown as OFF (what applies), not ON");
    assert.deepEqual([res.body.data.quiet_hours_start, res.body.data.quiet_hours_end, res.body.data.quiet_hours_default], ["21:00", "08:00", true]);
    res = await api("getPreferences", 4);
    assert.deepEqual([res.body.data.quiet_hours_start, res.body.data.quiet_hours_end, res.body.data.quiet_hours_default], ["22:00", "07:00", false]);
    res = await api("getPreferences", 3);
    assert.deepEqual([res.body.data.marketing_enabled, res.body.data.engagement_enabled, res.body.data.stored], [false, true, true]);
    assert.equal((await rows("SELECT COUNT(*) AS n FROM notification_preferences WHERE user_id = 1"))[0].n, 0, "reading never creates a row");
  });

  test("saving language or quiet hours never turns consent ON, and stored choices are untouched", async () => {
    settings(PROPOSED);
    const storedBefore = await prefRows();

    // Employee 5 has no row: a language-only save creates it with consent OFF.
    let res = await api("updatePreferences", 5, { language: "hi" });
    assert.equal(res.status, 200);
    let [row] = await rows("SELECT * FROM notification_preferences WHERE user_id = 5");
    assert.deepEqual([row.language, row.marketing_enabled, row.engagement_enabled, row.quiet_hours_start], ["hi", 0, 0, null]);
    assert.deepEqual([res.body.data.marketing_enabled, res.body.data.stored], [false, true]);
    assert.equal((await m.policy.evaluateDeliveryPolicy(promo(5), { now: ist("12:00") })).reason, "opted_out");
    // A later explicit toggle is the only way ON.
    res = await api("updatePreferences", 5, { marketing_enabled: true });
    [row] = await rows("SELECT * FROM notification_preferences WHERE user_id = 5");
    assert.deepEqual([row.marketing_enabled, row.engagement_enabled, row.language], [1, 0, "hi"]);

    // Language / quiet-hours saves on existing rows change only those fields.
    await api("updatePreferences", 3, { language: "hi" });
    await api("updatePreferences", 2, { quiet_hours_start: "23:00", quiet_hours_end: "06:00" });
    const after = Object.fromEntries((await prefRows()).map((r) => [r.user_id, r]));
    for (const before of storedBefore) {
      const now = after[before.user_id];
      assert.equal(now.marketing_enabled, before.marketing_enabled, `user ${before.user_id} marketing unchanged`);
      assert.equal(now.engagement_enabled, before.engagement_enabled, `user ${before.user_id} engagement unchanged`);
    }
    assert.equal(after[3].language, "hi");
    assert.deepEqual([after[2].quiet_hours_start, after[2].quiet_hours_end], ["23:00:00", "06:00:00"]);

    // Default mode keeps today's opt-out behaviour for a first language save.
    settings({});
    await api("updatePreferences", 6, { language: "mr" });
    [row] = await rows("SELECT * FROM notification_preferences WHERE user_id = 6");
    assert.deepEqual([row.marketing_enabled, row.engagement_enabled], [1, 1]);
  });

  test("RM audience counts follow the mode; deleted employees are never counted", async () => {
    const scope = { global: true };
    settings({});
    // Active employees 1-6 now: rows for 2,3,4,5,6; no row for 1.
    const optedIn = await m.audience.deliveryReadiness("all_companies", {}, scope, "marketing", ["test-project"]);
    settings(PROPOSED);
    const blocked = await m.audience.deliveryReadiness("all_companies", {}, scope, "marketing", ["test-project"]);
    const transactional = await m.audience.deliveryReadiness("all_companies", {}, scope, "transactional", ["test-project"]);
    assert.equal(optedIn.candidates, 6);
    assert.equal(blocked.consented, optedIn.consented - optedIn.noPreferenceRecord, "only the no-row employees move");
    assert.equal(optedIn.noPreferenceRecord, 1);
    // Reachable marketing: optedIn = 1 (no row, device) + 2 (ON, device); blocked = 2 only.
    assert.deepEqual([optedIn.reachable, blocked.reachable], [2, 1]);
    assert.equal(transactional.reachable, 3, "transactional reach unchanged by consent settings");
    const preview = await m.audience.preview("all_companies", {}, scope);
    assert.equal(preview.marketingConsented, blocked.consented);
  });
}
