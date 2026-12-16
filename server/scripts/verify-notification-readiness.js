// READ-ONLY preflight for automatic push notifications.
//
//   npm run verify:notification-readiness
//
// Checks every table, column and unique key the notification code depends on,
// and the scheduler / Firebase / notification flags of THIS process's
// environment. It never writes: only information_schema reads and SELECT
// COUNT(*) on two tables. Secret values are never printed (set / not set only).
// Exit code 1 when a required item is missing.
const db = require("../config/database");

// [table, column] pairs; column null = the table itself.
const REQUIRED = {
  "Inbox and delivery": [
    ["notifications", "idempotency_key"], ["notifications", "metadata"],
    ["user_push_tokens", "fcm_token"], ["user_push_tokens", "is_active"], ["user_push_tokens", "platform"],
    ["user_push_tokens", "firebase_project_id"],
    ["notification_push_attempts", null], ["notification_open_events", null],
    ["notification_preferences", "marketing_enabled"], ["notification_preferences", "engagement_enabled"],
    ["notification_preferences", "quiet_hours_start"], ["notification_preferences", "quiet_hours_end"],
    ["customer", "status"], ["customer", "deleted_at"], ["customer", "fcm_token"],
  ],
  "RM campaigns": [
    ["notification_templates", null], ["notification_campaigns", null], ["notification_campaign_recipients", null],
    ["notification_campaign_audit_logs", null], ["notification_media", null],
  ],
  "Cart nudges": [
    ["cart_items", "updated_at"], ["cart_items", "price_at_add"],
    ["product_variants", "is_visible"], ["product_variants", "sale_price"], ["product_variants", "stock"],
  ],
  "Checkout reminders": [
    ["eorders", "expires_at"], ["order_payments", "status"], ["order_payments", "created_at"],
    ["razorpay_orders", "module"], ["razorpay_orders", "ref_id"], ["razorpay_orders", "razorpay_payment_id"],
    ["service_orders", "parent_order_id"], ["service_orders", "payment_status"],
  ],
  "Upsell and fitness": [
    ["service_bundles", "status"], ["service_bundle_items", "sort_order"],
    ["fitness_goals", "daily_steps"], ["fitness_steps", "step_date"],
  ],
};
// Without these unique keys duplicate prevention silently stops working.
const UNIQUE_KEYS = [
  ["notifications", "idempotency_key", "duplicate pushes would no longer be prevented"],
  ["user_push_tokens", "fcm_token", "one device token could belong to two employees"],
];
// Optional: features degrade gracefully without them.
const OPTIONAL = new Set(["cart_items.price_at_add", "user_push_tokens.firebase_project_id", "notification_open_events"]);

const FLAGS = [
  // [name, secret?, note]
  ["NODE_ENV", false, "development/test = local mode (jobs off unless enabled)"],
  ["RUN_SCHEDULED_JOBS", false, "production: only gates shipment/status/reward/promotion jobs"],
  ["ENABLE_LOCAL_SCHEDULED_JOBS", false, ""],
  ["SCHEDULE_TIMEZONE", false, "default Asia/Kolkata"],
  ["NOTIFICATION_EMPLOYEE_TIMEZONE", false, "quiet hours / daily cap zone; default SCHEDULE_TIMEZONE, then Asia/Kolkata"],
  ["PAYMENT_ABANDONED_REMINDERS", false, "must stay off until approved"],
  ["PAYMENT_ABANDONED_MODULES", false, "default service"],
  ["NOTIFICATION_MISSING_PREFERENCES", false, "opted_in (default) | blocked"],
  ["NOTIFICATION_DEFAULT_QUIET_HOURS", false, "unset = none"],
  ["NOTIFICATION_PROMO_DAILY_CAP", false, "default 2"],
  ["NOTIFICATION_IMAGE_HOSTS", false, "rich images only from these https hosts"],
  ["FIREBASE_PROJECT_ID", false, ""],
  ["FIREBASE_CREDENTIAL_MODE", false, ""],
  ["FIREBASE_SERVICE_ACCOUNT_PATH", true, ""],
  ["FIREBASE_SERVICE_ACCOUNT_JSON", true, ""],
  ["FIREBASE_LEGACY_PROJECT_ID", false, ""],
];

// Read-only impact of NOTIFICATION_MISSING_PREFERENCES=blocked and
// NOTIFICATION_DEFAULT_QUIET_HOURS on marketing/engagement eligibility, for
// active employees. Counts only. `dbOffset` = database UTC offset in minutes,
// used to read notifications.created_at in IST (+330).
async function printConsentImpact(dbOffset, tables) {
  const { PROMOTIONAL_EVENT_CATEGORY } = require("../app/common/utils/notificationPolicy");
  const device = tables.has("user_push_tokens")
    ? "EXISTS (SELECT 1 FROM user_push_tokens t WHERE t.user_id = c.user_id AND t.is_active = 1)"
    : "0";
  const [[r]] = await db.query(
    `SELECT COUNT(*) AS active,
            SUM(${device}) AS with_device,
            SUM(p.user_id IS NULL) AS no_row,
            SUM(p.user_id IS NULL AND ${device}) AS no_row_device,
            SUM(p.marketing_enabled = 1) AS mkt_on, SUM(p.marketing_enabled = 0) AS mkt_off,
            SUM(p.engagement_enabled = 1) AS eng_on, SUM(p.engagement_enabled = 0) AS eng_off,
            SUM(p.marketing_enabled = 1 AND ${device}) AS mkt_on_device,
            SUM(p.engagement_enabled = 1 AND ${device}) AS eng_on_device,
            SUM(p.user_id IS NOT NULL AND p.quiet_hours_start IS NOT NULL AND p.quiet_hours_end IS NOT NULL) AS own_quiet,
            SUM(p.user_id IS NOT NULL AND (p.marketing_enabled = 1 OR p.engagement_enabled = 1)
                AND (p.quiet_hours_start IS NULL OR p.quiet_hours_end IS NULL)) AS on_without_quiet
     FROM customer c LEFT JOIN notification_preferences p ON p.user_id = c.user_id
     WHERE c.status = 1 AND c.deleted_at IS NULL`,
  );
  const n = (v) => Number(v || 0);
  console.log(`\nConsent impact (active employees: ${n(r.active)}, ${n(r.with_device)} with an active device)`);
  console.log(`  Stored rows: marketing ON ${n(r.mkt_on)} / OFF ${n(r.mkt_off)}; engagement ON ${n(r.eng_on)} / OFF ${n(r.eng_off)}; no row ${n(r.no_row)} (${n(r.no_row_device)} with a device)`);
  console.log(`  Marketing eligible:  opted_in ${n(r.mkt_on) + n(r.no_row)} (${n(r.mkt_on_device) + n(r.no_row_device)} reachable) -> blocked ${n(r.mkt_on)} (${n(r.mkt_on_device)} reachable)`);
  console.log(`  Engagement eligible: opted_in ${n(r.eng_on) + n(r.no_row)} (${n(r.eng_on_device) + n(r.no_row_device)} reachable) -> blocked ${n(r.eng_on)} (${n(r.eng_on_device)} reachable)`);
  console.log(`  Quiet hours: ${n(r.own_quiet)} stored their own window (unchanged); ${n(r.on_without_quiet)} consenting employees with a row but no window would get the default window` +
    ` (plus the ${n(r.no_row)} without a row if the mode stays opted_in)`);

  // Last 30 days of promotional pushes: how many went to employees without a
  // row (stop under blocked) and how many were created 21:00-08:00 IST (would
  // be deferred by the default window). Transactional rows are not counted.
  const types = Object.keys(PROMOTIONAL_EVENT_CATEGORY);
  const istHour = `HOUR(DATE_ADD(n.created_at, INTERVAL ${330 - Number(dbOffset)} MINUTE))`;
  const [[h]] = await db.query(
    `SELECT COUNT(*) AS promo,
            SUM(p.user_id IS NULL) AS to_no_row,
            SUM(${istHour} >= 21 OR ${istHour} < 8) AS night,
            SUM((${istHour} >= 21 OR ${istHour} < 8) AND p.user_id IS NOT NULL
                AND (p.quiet_hours_start IS NULL OR p.quiet_hours_end IS NULL)) AS night_default_affected
     FROM notifications n LEFT JOIN notification_preferences p ON p.user_id = n.user_id
     WHERE n.created_at >= NOW() - INTERVAL 30 DAY
       AND (n.type IN (?) OR JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.category')) IN ('marketing', 'engagement'))`,
    [types],
  );
  console.log(`  Last 30 days: ${n(h.promo)} marketing/engagement notifications; ${n(h.to_no_row)} went to employees without a row (would stop under blocked);` +
    ` ${n(h.night)} created 21:00-08:00 IST, ${n(h.night_default_affected)} of them to consenting employees without their own window (would move to 08:00 or later)`);
}

// Read-only: active device registrations per Firebase project, and active
// employees whose only active devices belong to another (older) project. Those
// need the updated app to register a current-project token; old tokens are
// never re-sent through the current project.
async function printTokenMigration() {
  const current = process.env.FIREBASE_PROJECT_ID || "";
  const [byProject] = await db.query(
    `SELECT COALESCE(t.firebase_project_id, '(unknown)') AS project, t.platform, COUNT(*) AS tokens, COUNT(DISTINCT t.user_id) AS employees
     FROM user_push_tokens t JOIN customer c ON c.user_id = t.user_id AND c.status = 1 AND c.deleted_at IS NULL
     WHERE t.is_active = 1 GROUP BY project, t.platform ORDER BY employees DESC`,
  );
  const [[stranded]] = await db.query(
    `SELECT COUNT(*) AS employees FROM customer c
     WHERE c.status = 1 AND c.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM user_push_tokens t WHERE t.user_id = c.user_id AND t.is_active = 1)
       AND NOT EXISTS (SELECT 1 FROM user_push_tokens t WHERE t.user_id = c.user_id AND t.is_active = 1 AND t.firebase_project_id = ?)`,
    [current],
  );
  console.log(`\nDevice registrations (active employees, current project ${current || "(FIREBASE_PROJECT_ID not set)"}):`);
  for (const row of byProject) {
    const tag = row.project === current ? "current" : row.project === "(unknown)" ? "unknown" : "other";
    console.log(`  ${String(row.project).padEnd(28)} ${String(row.platform || "?").padEnd(8)} ${String(row.employees).padStart(5)} employees, ${row.tokens} tokens  [${tag}]`);
  }
  console.log(`  ${Number(stranded.employees)} active employee(s) have devices only on another/unknown project (need the updated app).`);
}

async function main() {
  let failures = 0;
  const [[server]] = await db.query("SELECT VERSION() AS version, DATABASE() AS name, @@time_zone AS tz, @@system_time_zone AS systz");
  console.log(`Database ${server.name} on ${server.version} (time_zone=${server.tz}, system=${server.systz})`);
  // eorders.expires_at is written from Node's clock (mysql2 local time) but
  // compared with the database NOW(): both must use the same UTC offset.
  const [[offset]] = await db.query("SELECT TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW()) AS minutes");
  const nodeOffset = -new Date().getTimezoneOffset();
  const dbOffset = Number(offset.minutes);
  if (Math.abs(nodeOffset - dbOffset) > 1) {
    failures += 1;
    console.log(`MISMATCH clock offsets: Node UTC${nodeOffset >= 0 ? "+" : ""}${nodeOffset / 60}h, database UTC${dbOffset >= 0 ? "+" : ""}${dbOffset / 60}h (order expiry and checkout reminders would be shifted)\n`);
  } else {
    console.log(`OK       Node and database share UTC offset ${nodeOffset / 60}h\n`);
  }

  const [columns] = await db.query(
    "SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()",
  );
  const tables = new Set(columns.map((r) => r.t));
  const cols = new Set(columns.map((r) => `${r.t}.${r.c}`));

  for (const [group, items] of Object.entries(REQUIRED)) {
    const missing = items
      .map(([t, c]) => (c ? `${t}.${c}` : t))
      .filter((name) => (name.includes(".") ? !cols.has(name) : !tables.has(name)));
    const required = missing.filter((name) => !OPTIONAL.has(name));
    const optional = missing.filter((name) => OPTIONAL.has(name));
    failures += required.length;
    console.log(`${required.length ? "MISSING " : "OK      "} ${group}${required.length ? `: ${required.join(", ")}` : ""}`);
    if (optional.length) console.log(`  optional, degraded without: ${optional.join(", ")}`);
  }

  const [uniques] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND NON_UNIQUE = 0 AND SEQ_IN_INDEX = 1`,
  );
  const uniqueSet = new Set(uniques.map((r) => `${r.t}.${r.c}`));
  for (const [t, c, why] of UNIQUE_KEYS) {
    const ok = uniqueSet.has(`${t}.${c}`);
    if (!ok) failures += 1;
    console.log(`${ok ? "OK      " : "MISSING "} unique key on ${t}.${c}${ok ? "" : ` (${why})`}`);
  }

  if (tables.has("notification_preferences") && tables.has("customer")) {
    await printConsentImpact(dbOffset, tables);
  }
  if (tables.has("user_push_tokens") && cols.has("user_push_tokens.firebase_project_id")) {
    await printTokenMigration();
  }
  for (const name of ["notification_preference_audit"]) {
    console.log(`${tables.has(name) ? "OK      " : "PENDING "} ${name}${tables.has(name) ? "" : " (migration 20261211_04; consent saves work without it, unaudited)"}`);
  }

  console.log("\nConfiguration (this process):");
  for (const [name, secret, note] of FLAGS) {
    const value = process.env[name];
    const shown = value === undefined || value === "" ? "(not set)" : secret ? "(set)" : value;
    console.log(`  ${name.padEnd(34)} ${shown}${note ? `  - ${note}` : ""}`);
  }
  const mode = String(process.env.PAYMENT_ABANDONED_REMINDERS || "off").trim().toLowerCase();
  if (mode === "on") console.log("\nWARNING: PAYMENT_ABANDONED_REMINDERS=on - checkout reminders will be SENT.");

  console.log(failures ? `\n${failures} problem(s) found (see MISSING / MISMATCH above).` : "\nAll required schema present.");
  if (failures) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error("Readiness check failed:", error.code || error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end && db.end());
