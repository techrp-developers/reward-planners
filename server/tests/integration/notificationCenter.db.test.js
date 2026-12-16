// Notification Center API (tabs, paging, per-tab unread), consent states and
// the consent audit trail, and the RM analytics summary, against a DISPOSABLE
// database through the real controllers and models.
//
//   npm run test:notifications:db
//
// Creates rp_test_center_<random> (CREATE TABLE ... LIKE the local schema,
// plus migration 20261211_04 applied from its file), seeds synthetic rows and
// drops it afterwards. Firebase is faked; nothing is sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SERVER = path.join(__dirname, "../..");
require("dotenv").config({ path: path.join(SERVER, ".env"), quiet: true });
const mysql = require("mysql2/promise");

const ENABLED = process.env.RP_DISPOSABLE_DB_TESTS === "1" || process.env.npm_lifecycle_event === "test:notifications:db";
const SOURCE_DB = process.env.DB_NAME || "rewardplanners_db";
const TEST_DB = `rp_test_center_${crypto.randomBytes(4).toString("hex")}`;
const SAFE_NAME = /^rp_test_center_[0-9a-f]{8}$/;
const TABLES = [
  "customer", "eusers", "notifications", "notification_preferences", "notification_push_attempts", "user_push_tokens",
  "notification_open_events", "notification_campaigns", "notification_campaign_recipients",
];
const AUDIT_MIGRATION = path.join(SERVER, "migrations/20261211_04_notification_preference_audit.sql");
const SAVED_MODE = process.env.NOTIFICATION_MISSING_PREFERENCES;

const stub = (request, exports) => {
  const file = require.resolve(request.startsWith(".") ? path.join(SERVER, request) : request);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

// Representative rows: [module, type, metadata, expected tab]
const SAMPLES = [
  ["ecommerce", "order_paid", null, "orders"],
  ["ecommerce", "delivery", null, "orders"],
  ["ecommerce", "cart_price_drop", { category: "marketing" }, "offers"],
  ["ecommerce", "cart_abandonment", null, "offers"],
  ["service", "service_order_paid", null, "orders"],
  ["service", "service_bundle_upsell", { category: "marketing" }, "offers"],
  ["bbps", "bbps_payment_failed", null, "orders"],
  ["busbooking", "bus_booking_confirmed", null, "orders"],
  ["common", "campaign_marketing", { category: "marketing" }, "offers"],
  ["common", "campaign_announcement", { category: "announcement" }, "offers"],
  ["wallet", "first_login_reward", null, "rewards"],
  ["wallet", "order_reward_earned", null, "rewards"],
  ["fitness", "fitness_reward_earned", null, "rewards"],
  ["fitness", "fitness_achievement_unlocked", null, "rewards"],
  ["fitness", "fitness_midday_hook", { category: "engagement" }, "activity"],
  ["birthday", "coworker_birthday", { category: "engagement" }, "activity"],
  ["common", "support_ticket_created", { category: "Order Issue" }, "activity"],
  ["common", "password_changed", null, "activity"],
  ["chat", "chat_message", null, "activity"],
  ["todo", "todo_reminder", null, "activity"],
];

if (!ENABLED) {
  test("disposable-database Notification Center tests", { skip: "set RP_DISPOSABLE_DB_TESTS=1 (npm run test:notifications:db)" }, () => {});
} else {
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
    // The migration file itself, so the test also proves it applies cleanly (twice: idempotent).
    const ddl = fs.readFileSync(AUDIT_MIGRATION, "utf8").split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
    await admin.query(ddl);
    await admin.query(ddl);

    await admin.query(
      `INSERT INTO customer (user_id, name, email, password, status) VALUES
       (1, 'Synthetic One', 'n1@test.invalid', 'x', 1), (2, 'Synthetic Two', 'n2@test.invalid', 'x', 1),
       (3, 'Synthetic Three', 'n3@test.invalid', 'x', 1), (4, 'Synthetic Four', 'n4@test.invalid', 'x', 1)`,
    );
    await admin.query(
      "INSERT INTO notification_preferences (user_id, marketing_enabled, engagement_enabled) VALUES (2, 1, 0)",
    );
    // Inbox for employee 1: SAMPLES in order (ids ascending), all unread.
    for (const [module, type, metadata] of SAMPLES) {
      await admin.query(
        "INSERT INTO notifications (user_id, module, type, title, message, metadata, is_read) VALUES (1, ?, ?, ?, 'm', ?, 0)",
        [module, type, type, metadata ? JSON.stringify(metadata) : null],
      );
    }
    // Every (module, type, category) combination present in the local database,
    // as employee 4's rows: the SQL and JS classifications must agree on all.
    const [combos] = await admin.query(
      `SELECT DISTINCT module, type, JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.category')) AS category
       FROM \`${SOURCE_DB}\`.notifications`,
    );
    for (const combo of combos) {
      await admin.query(
        "INSERT INTO notifications (user_id, module, type, title, message, metadata) VALUES (4, ?, ?, 't', 'm', ?)",
        [combo.module, combo.type, combo.category ? JSON.stringify({ category: combo.category }) : null],
      );
    }

    process.env.DB_NAME = TEST_DB;
    stub("./config/firebase", {
      firebaseStatus: { enabled: true, projectId: "test-project" },
      legacyFirebaseStatus: { enabled: false },
      knownProjectIds: () => new Set(["test-project"]),
      withTimeout: (p) => p,
    });
    stub("firebase-admin/messaging", { getMessaging: () => ({ send: async () => { throw new Error("FCM must not be called"); } }) });
    stub("node-cron", { schedule: () => ({ stop() {} }) });

    appDb = require(path.join(SERVER, "config/database"));
    const [[{ db }]] = await appDb.query("SELECT DATABASE() AS db");
    assert.equal(db, TEST_DB, "the application pool points at the disposable database");
    m = {
      controller: require(path.join(SERVER, "app/common/controller/notificationController")),
      rm: require(path.join(SERVER, "app/common/controller/rmNotificationController")),
      category: require(path.join(SERVER, "app/common/utils/notificationInboxCategory")),
    };
  });

  test.afterEach(() => {
    if (SAVED_MODE === undefined) delete process.env.NOTIFICATION_MISSING_PREFERENCES;
    else process.env.NOTIFICATION_MISSING_PREFERENCES = SAVED_MODE;
  });

  test.after(async () => {
    if (appDb) await appDb.end().catch(() => {});
    if (admin) {
      assert.match(TEST_DB, SAFE_NAME);
      await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
      await admin.end();
    }
  });

  const rows = async (sql, params = []) => (await admin.query(sql, params))[0];
  async function call(controller, method, { userId = 1, user, query = {}, body, params = {} } = {}) {
    let status = 200;
    let payload;
    const res = { status(code) { status = code; return this; }, json(data) { payload = data; return this; } };
    await controller[method]({ user: user || { user_id: userId }, query, body, params }, res);
    return { status, body: payload };
  }

  test("tabs: SQL and JS classify every local module/type identically, and the samples as expected", async () => {
    const all = await rows(
      `SELECT module, type, metadata, ${m.category.inboxCategorySql()} AS sql_category FROM notifications ORDER BY notification_id`,
    );
    assert.ok(all.length > SAMPLES.length);
    for (const row of all) {
      assert.equal(m.category.inboxCategory(row), row.sql_category, `${row.module}/${row.type}`);
    }
    for (const [module, type, metadata, expected] of SAMPLES) {
      assert.equal(m.category.inboxCategory({ module, type, metadata }), expected, `${module}/${type}`);
    }
  });

  test("inbox: ?category filters one tab, pages with before_id inside the tab, and labels every row", async () => {
    const all = await call(m.controller, "getMyNotifications", { query: {} });
    assert.equal(all.body.data.length, SAMPLES.length);
    assert.ok(all.body.data.every((row) => m.category.INBOX_CATEGORIES.includes(row.inbox_category)));
    assert.equal((await call(m.controller, "getMyNotifications", { query: { category: "all" } })).body.data.length, SAMPLES.length);

    const expectedOffers = SAMPLES.filter((s) => s[3] === "offers").map((s) => s[1]).reverse(); // newest first
    const first = await call(m.controller, "getMyNotifications", { query: { category: "offers", limit: "2" } });
    assert.deepEqual(first.body.data.map((r) => r.type), expectedOffers.slice(0, 2));
    const next = await call(m.controller, "getMyNotifications", {
      query: { category: "offers", limit: "50", before_id: String(first.body.data.at(-1).notification_id) },
    });
    assert.deepEqual(next.body.data.map((r) => r.type), expectedOffers.slice(2));
    assert.ok(next.body.data.every((r) => r.inbox_category === "offers"));

    const rewards = await call(m.controller, "getMyNotifications", { query: { category: "rewards" } });
    assert.deepEqual(rewards.body.data.map((r) => r.type).sort(), SAMPLES.filter((s) => s[3] === "rewards").map((s) => s[1]).sort());

    const bad = await call(m.controller, "getMyNotifications", { query: { category: "promotions" } });
    assert.equal(bad.status, 400);
    const other = await call(m.controller, "getMyNotifications", { userId: 3, query: { category: "offers" } });
    assert.deepEqual(other.body.data, [], "account-specific: another employee sees nothing");
  });

  test("badge: total by default; per-tab unread only on request, and it follows mark-as-read", async () => {
    const plain = await call(m.controller, "getUnreadBadge");
    assert.deepEqual(plain.body, { success: true, count: SAMPLES.length });
    const count = (tab) => SAMPLES.filter((s) => s[3] === tab).length;
    let tabs = await call(m.controller, "getUnreadBadge", { query: { by_category: "1" } });
    assert.deepEqual(tabs.body.by_category, { offers: count("offers"), orders: count("orders"), rewards: count("rewards"), activity: count("activity") });

    const [paid] = await rows("SELECT notification_id FROM notifications WHERE user_id = 1 AND type = 'order_paid'");
    await admin.query("UPDATE notifications SET is_read = 1 WHERE notification_id = ?", [paid.notification_id]);
    tabs = await call(m.controller, "getUnreadBadge", { query: { by_category: "1" } });
    assert.equal(tabs.body.count, SAMPLES.length - 1);
    assert.equal(tabs.body.by_category.orders, count("orders") - 1);
  });

  test("preferences: on / off / not_configured states and the configured missing-preference mode", async () => {
    delete process.env.NOTIFICATION_MISSING_PREFERENCES;
    let res = await call(m.controller, "getPreferences", { userId: 1 });
    assert.deepEqual(
      [res.body.data.marketing_state, res.body.data.engagement_state, res.body.data.marketing_enabled, res.body.data.missing_preferences],
      ["not_configured", "not_configured", true, "opted_in"],
    );
    process.env.NOTIFICATION_MISSING_PREFERENCES = "blocked";
    res = await call(m.controller, "getPreferences", { userId: 1 });
    assert.deepEqual([res.body.data.marketing_state, res.body.data.marketing_enabled, res.body.data.missing_preferences], ["not_configured", false, "blocked"]);
    res = await call(m.controller, "getPreferences", { userId: 2 });
    assert.deepEqual([res.body.data.marketing_state, res.body.data.engagement_state], ["on", "off"]);
  });

  test("consent audit: first save, explicit changes with disclosure version, no-op saves, validation", async () => {
    process.env.NOTIFICATION_MISSING_PREFERENCES = "blocked";
    const audit = (userId) => rows(
      "SELECT field, old_value, new_value, source, disclosure_version FROM notification_preference_audit WHERE user_id = ? ORDER BY audit_id",
      [userId],
    );

    // Employee 3 has no row: a language save records both switches as first_save OFF.
    assert.equal((await call(m.controller, "updatePreferences", { userId: 3, body: { language: "mr" } })).status, 200);
    assert.deepEqual(await audit(3), [
      { field: "marketing_enabled", old_value: null, new_value: 0, source: "first_save", disclosure_version: null },
      { field: "engagement_enabled", old_value: null, new_value: 0, source: "first_save", disclosure_version: null },
    ]);
    // Explicit opt-in with the disclosure version the app showed.
    await call(m.controller, "updatePreferences", { userId: 3, body: { marketing_enabled: true, consent_disclosure_version: "mkt-2026-12" } });
    // The same value again, and a language change: no consent audit rows.
    await call(m.controller, "updatePreferences", { userId: 3, body: { marketing_enabled: true } });
    await call(m.controller, "updatePreferences", { userId: 3, body: { language: "hi" } });
    // Opt-out.
    await call(m.controller, "updatePreferences", { userId: 3, body: { marketing_enabled: false, consent_disclosure_version: "mkt-2026-12" } });
    assert.deepEqual((await audit(3)).slice(2), [
      { field: "marketing_enabled", old_value: 0, new_value: 1, source: "app", disclosure_version: "mkt-2026-12" },
      { field: "marketing_enabled", old_value: 1, new_value: 0, source: "app", disclosure_version: "mkt-2026-12" },
    ]);
    const [row] = await rows("SELECT language, marketing_enabled, engagement_enabled FROM notification_preferences WHERE user_id = 3");
    assert.deepEqual(row, { language: "hi", marketing_enabled: 0, engagement_enabled: 0 });

    // Employee 2 (stored ON/OFF): turning engagement on records only that switch.
    await call(m.controller, "updatePreferences", { userId: 2, body: { engagement_enabled: true } });
    assert.deepEqual(await audit(2), [{ field: "engagement_enabled", old_value: 0, new_value: 1, source: "app", disclosure_version: null }]);

    const invalid = await call(m.controller, "updatePreferences", { userId: 2, body: { marketing_enabled: false, consent_disclosure_version: "bad value!" } });
    assert.equal(invalid.status, 400);
    assert.equal((await rows("SELECT marketing_enabled FROM notification_preferences WHERE user_id = 2"))[0].marketing_enabled, 1, "rejected request changed nothing");
  });

  test("consent audit table missing: the save still succeeds (audit skipped with a warning)", async (t) => {
    await admin.query("RENAME TABLE notification_preference_audit TO notification_preference_audit_off");
    t.after(() => admin.query("RENAME TABLE notification_preference_audit_off TO notification_preference_audit"));
    const warn = t.mock.method(console, "warn", () => {});
    const res = await call(m.controller, "updatePreferences", { userId: 2, body: { marketing_enabled: false } });
    assert.equal(res.status, 200);
    assert.equal((await rows("SELECT marketing_enabled FROM notification_preferences WHERE user_id = 2"))[0].marketing_enabled, 0);
    assert.ok(warn.mock.calls.some((c) => /Consent audit skipped/.test(String(c.arguments[0]))));
  });

  test("RM analytics summary: campaign-only totals, device sends, invalid registrations and opens", async () => {
    await admin.query(
      `INSERT INTO notification_campaigns (campaign_id, name, source, module, category, title_en, body_en, created_by, created_by_role, status)
       VALUES (501, 'Diwali', 'manual', 'ecommerce', 'marketing', 'T', 'B', 18, 'rm', 'completed'),
              (502, 'Notice', 'manual', 'common', 'announcement', 'T', 'B', 18, 'rm', 'completed'),
              (503, 'Other RM', 'manual', 'common', 'marketing', 'T', 'B', 19, 'rm', 'completed')`,
    );
    const inbox = async (userId) => (await admin.query(
      "INSERT INTO notifications (user_id, module, type, title, message, metadata) VALUES (?, 'common', 'campaign_marketing', 't', 'm', '{\"category\":\"marketing\"}')",
      [userId],
    ))[0].insertId;
    const n1 = await inbox(1);
    const n2 = await inbox(2);
    const n3 = await inbox(3);
    await admin.query(
      `INSERT INTO notification_campaign_recipients (campaign_id, occurrence_no, user_id, status, notification_id, devices_accepted) VALUES
       (501, 1, 1, 'sent', ?, 2), (501, 1, 2, 'sent', ?, 0), (501, 1, 3, 'skipped', NULL, 0),
       (502, 1, 1, 'failed', NULL, 0), (503, 1, 1, 'sent', ?, 1)`,
      [n1, n2, n3],
    );
    await admin.query(
      `INSERT INTO notification_push_attempts (notification_id, user_id, status, error_code) VALUES
       (?, 1, 'accepted', NULL), (?, 1, 'accepted', NULL), (?, 2, 'failed', 'messaging/registration-token-not-registered'),
       (?, 3, 'accepted', NULL)`,
      [n1, n1, n2, n3],
    );
    await admin.query("INSERT INTO notification_open_events (notification_id, user_id, app_state, outcome) VALUES (?, 1, 'background', 'opened_target')", [n1]);
    // An automatic (non-campaign) notification with an attempt and an open must not count.
    const [[auto]] = await admin.query("SELECT notification_id FROM notifications WHERE user_id = 1 AND type = 'order_paid'");
    await admin.query("INSERT INTO notification_push_attempts (notification_id, user_id, status) VALUES (?, 1, 'accepted')", [auto.notification_id]);
    await admin.query("INSERT INTO notification_open_events (notification_id, user_id, app_state, outcome) VALUES (?, 1, 'foreground', 'opened_target')", [auto.notification_id]);

    const res = await call(m.rm, "analytics", { user: { user_id: 18, role: "rm" }, query: {} });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.summary, {
      campaigns: 2, recipients: 4, inInbox: 2, excluded: 1, queued: 0, firebaseAccepted: 1, failed: 1,
      deviceAttempts: 3, deviceAccepted: 2, deviceRejected: 1, invalidRegistrations: 1,
      opened: 1, openRate: 100,
    });
    assert.deepEqual(
      res.body.data.byCategory.map((r) => [r.category, r.recipients, r.firebase_accepted, r.failed, r.excluded]),
      [["marketing", 3, 1, 0, 1], ["announcement", 1, 0, 1, 0]],
    );
  });
}
