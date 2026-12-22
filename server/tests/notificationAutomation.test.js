// Automatic push notifications: checkout abandonment, cart nudges, service
// upsell, fitness hooks, delivery policy and the FCM send path.
// No MySQL, no Firebase, no real employees: a scripted fake pool, a mocked
// firebase-admin messaging client and a controlled clock (mock.timers Date).
const test = require("node:test");
const { mock } = test;
const assert = require("node:assert/strict");
const path = require("node:path");

// These tests pin the default (unset) behaviour of the promotional safety
// switches; the configured values are covered by
// tests/integration/notificationConsentSettings.db.test.js.
delete process.env.NOTIFICATION_MISSING_PREFERENCES;
delete process.env.NOTIFICATION_DEFAULT_QUIET_HOURS;

const root = path.join(__dirname, "..");
const stub = (relative, exports) => {
  const file = require.resolve(relative.startsWith(".") ? path.join(root, relative) : relative);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

// ---- fake pool --------------------------------------------------------------
const queries = [];
let dbHandler = async () => [[]];
const fakeDb = {
  query: async (sql, params) => { queries.push({ sql, params }); return dbHandler(sql, params); },
  execute: async (sql, params) => { queries.push({ sql, params }); return dbHandler(sql, params); },
};
stub("./config/database", fakeDb);

// ---- mocked Firebase ----------------------------------------------------------
const sentMessages = [];
let fcmBehaviour = async () => "projects/test/messages/1";
stub("./config/firebase", {
  firebaseStatus: { enabled: true, projectId: "test-project" },
  legacyFirebaseStatus: { enabled: false },
  knownProjectIds: () => ["test-project"],
});
stub("firebase-admin/messaging", {
  getMessaging: () => ({ send: async (message) => { sentMessages.push(message); return fcmBehaviour(message); } }),
});

// ---- captured cron registrations (nothing is ever scheduled) -----------------
const scheduled = [];
stub("node-cron", { schedule: (expression, fn, options) => { scheduled.push({ expression, fn, options }); } });

const checkout = require("../services/Todo/checkoutAbandonment");
const cart = require("../services/Ecommerce/cartRecovery");
const upsell = require("../app/service/v1/utils/bundleUpsell");
const { evaluateDeliveryPolicy, notificationCategory } = require("../app/common/utils/notificationPolicy");
const { deliverNotification } = require("../app/common/utils/notification");
const { buildNotificationPayload } = require("../app/common/utils/notificationPayload");
const { startScheduledJobs } = require("../config/scheduledJobs");

const silent = { log() {}, info() {}, warn() {}, error() {} };
const BOTH = ["ecommerce", "service"];
const collector = () => {
  const sent = [];
  const notify = async (payload) => { sent.push(payload); return { success: true, created: true }; };
  return { sent, notify };
};
const reset = (handler = async () => [[]]) => { queries.length = 0; dbHandler = handler; };
const sqlOf = (pattern) => queries.filter(({ sql }) => pattern.test(sql));

/* ========================================================================== */
/* Checkout abandonment (payment_abandoned)                                    */
/* ========================================================================== */

test("checkout reminders are off unless explicitly enabled", async () => {
  assert.equal(checkout.reminderMode({}), "off");
  assert.equal(checkout.reminderMode({ PAYMENT_ABANDONED_REMINDERS: "ON " }), "on");
  assert.equal(checkout.reminderMode({ PAYMENT_ABANDONED_REMINDERS: "dry-run" }), "dry-run");
  assert.equal(checkout.reminderMode({ PAYMENT_ABANDONED_REMINDERS: "yes" }), "off", "unknown values fail closed");

  reset();
  const { sent, notify } = collector();
  const summary = await checkout.runCheckoutAbandonment({ db: fakeDb, notify, mode: "off", logger: silent });
  assert.equal(summary.candidates, 0);
  assert.equal(queries.length, 0, "off touches nothing");
  assert.equal(sent.length, 0);
});

test("candidates are only recent (5-30 min) open e-commerce and service attempts; BBPS and bus are excluded", async () => {
  reset();
  await checkout.findCandidates(fakeDb);
  assert.equal(queries.length, 2);
  const [ecommerce, service] = queries.map((q) => q.sql);
  for (const sql of [ecommerce, service]) {
    assert.match(sql, /INTERVAL 5 MINUTE/);
    assert.match(sql, /INTERVAL 30 MINUTE/, "never a historical backlog");
    assert.match(sql, /status IN \('created', 'pending'\)/);
  }
  assert.match(ecommerce, /FROM order_payments/);
  assert.match(service, /ro\.module = 'service'/);
  assert.match(service, /razorpay_payment_id IS NULL/);
  assert.doesNotMatch(ecommerce + service, /bbps|bus/i);
});

function checkoutDb({ ecommerce = [], service = [], ecommerceOwner = null, serviceLines = null, servicePaid = false, customer = true }) {
  return async (sql, params) => {
    if (/FROM order_payments op/.test(sql)) return [ecommerce];
    if (/FROM razorpay_orders ro/.test(sql)) return [service];
    if (/FROM eorders o/.test(sql)) return [ecommerceOwner ? [ecommerceOwner] : []];
    if (/FROM service_orders so/.test(sql)) return [serviceLines ? [serviceLines] : []];
    if (/SELECT 1 AS paid FROM razorpay_orders/.test(sql)) return [servicePaid ? [{ paid: 1 }] : []];
    if (/FROM customer WHERE user_id/.test(sql)) return [customer ? [{ user_id: params[0] }] : []];
    throw new Error(`unexpected SQL: ${sql}`);
  };
}

test("dry-run reports who would be reminded and sends nothing", async () => {
  reset(checkoutDb({
    ecommerce: [{ module: "ecommerce", reference: 501, amount: "1299.00" }],
    ecommerceOwner: { user_id: 42 },
  }));
  const { sent, notify } = collector();
  const summary = await checkout.runCheckoutAbandonment({ db: fakeDb, notify, mode: "dry-run", modules: BOTH, logger: silent });
  assert.deepEqual(summary.wouldSend, [{ userId: 42, module: "ecommerce", reference: "501" }]);
  assert.equal(sent.length, 0);
});

test("an e-commerce checkout is re-checked as unpaid and payable right before sending", async () => {
  reset(checkoutDb({
    ecommerce: [{ module: "ecommerce", reference: 501, amount: "1299.5" }],
    ecommerceOwner: { user_id: 42 },
  }));
  const { sent, notify } = collector();
  const summary = await checkout.runCheckoutAbandonment({ db: fakeDb, notify, mode: "on", modules: BOTH, logger: silent });
  assert.equal(summary.sent, 1);
  const [resolver] = sqlOf(/FROM eorders o/);
  assert.deepEqual(resolver.params, ["501"], "reference is bound, never interpolated");
  assert.match(resolver.sql, /o\.status = 'pending_payment'/);
  assert.match(resolver.sql, /expires_at > NOW\(\) \+ INTERVAL 3 MINUTE/);
  assert.match(resolver.sql, /paid\.status IN \('success', 'refunded', 'partially_refunded'\)/);
  assert.match(resolver.sql, /c\.status = 1 AND c\.deleted_at IS NULL/);

  const [payload] = sent;
  assert.equal(payload.userId, 42);
  assert.equal(payload.type, "payment_abandoned");
  assert.equal(payload.idempotency_key, "payment-abandoned:ecommerce:501");
  assert.equal(payload.action_url, "/orders/order-details/501");
  assert.match(payload.message, /Rs\. 1,299\.5/);
  assert.equal(buildNotificationPayload(payload).screen, "OrderDetails");
});

test("a checkout paid (or expired) since the candidate query is never reminded", async () => {
  // The resolver finds no unpaid, payable order: payment succeeded meanwhile.
  reset(checkoutDb({ ecommerce: [{ module: "ecommerce", reference: 501, amount: 100 }], ecommerceOwner: null }));
  const { sent, notify } = collector();
  const summary = await checkout.runCheckoutAbandonment({ db: fakeDb, notify, mode: "on", modules: BOTH, logger: silent });
  assert.equal(summary.skipped, 1);
  assert.equal(sent.length, 0);
});

test("service checkouts need every line pending, one active owner and no successful payment", async () => {
  const candidate = [{ module: "service", reference: "SRV-9", amount: 499 }];
  const run = async (options) => {
    reset(checkoutDb({ service: candidate, ...options }));
    const { sent, notify } = collector();
    await checkout.runCheckoutAbandonment({ db: fakeDb, notify, mode: "on", modules: BOTH, logger: silent });
    return sent;
  };
  const pending = { user_id: 7, line_count: 2, owners: 1, settled: 0 };
  const [ok] = await run({ serviceLines: pending });
  assert.equal(ok.idempotency_key, "payment-abandoned:service:SRV-9");
  assert.equal(ok.action_url, "/service-orders/SRV-9");
  assert.equal(buildNotificationPayload(ok).screen, "ServiceOrderDetails");

  assert.equal((await run({ serviceLines: { ...pending, settled: 1 } })).length, 0, "a paid/cancelled line");
  assert.equal((await run({ serviceLines: { ...pending, owners: 2 } })).length, 0, "mixed owners");
  assert.equal((await run({ serviceLines: pending, servicePaid: true })).length, 0, "payment captured");
  assert.equal((await run({ serviceLines: pending, customer: false })).length, 0, "inactive employee");
});

test("a duplicate or policy-skipped send is counted as skipped; one failure does not stop the rest", async () => {
  reset(checkoutDb({
    ecommerce: [
      { module: "ecommerce", reference: 1, amount: 10 },
      { module: "ecommerce", reference: 2, amount: 10 },
      { module: "ecommerce", reference: 3, amount: 0 },
    ],
    ecommerceOwner: { user_id: 5 },
  }));
  let call = 0;
  const notify = async () => {
    call += 1;
    if (call === 1) throw new Error("boom");
    return { success: false, skipped: true, reason: "duplicate", created: false };
  };
  const summary = await checkout.runCheckoutAbandonment({ db: fakeDb, notify, mode: "on", modules: BOTH, logger: silent });
  assert.equal(summary.errors, 1);
  assert.equal(summary.skipped, 2, "duplicate + zero-amount");
  assert.equal(summary.sent, 0);
});

test("the checkout cron is registered every 5 minutes without overlap and does nothing while off", async () => {
  const saved = process.env.PAYMENT_ABANDONED_REMINDERS;
  delete process.env.PAYMENT_ABANDONED_REMINDERS;
  try {
    const { checkAbandonedPayments } = require("../services/Todo/checkoutAbandonmentCron");
    const job = scheduled.find((s) => s.options?.name === "checkout-payment-abandoned");
    assert.ok(job);
    assert.equal(job.expression, "*/5 * * * *");
    assert.equal(job.options.noOverlap, true);
    reset();
    assert.equal(await checkAbandonedPayments(), null);
    assert.equal(queries.length, 0);
  } finally {
    if (saved === undefined) delete process.env.PAYMENT_ABANDONED_REMINDERS;
    else process.env.PAYMENT_ABANDONED_REMINDERS = saved;
  }
});

test("production loads the checkout job; local development still loads no jobs by default", () => {
  const prod = [];
  startScheduledJobs({ NODE_ENV: "production" }, (job) => prod.push(job), silent);
  assert.ok(prod.includes("../services/Todo/checkoutAbandonmentCron"));
  assert.ok(prod.includes("../services/Ecommerce/cartRecoveryCron"));
  assert.deepEqual(startScheduledJobs({ NODE_ENV: "development" }, () => assert.fail("loaded"), silent), []);
  const qa = startScheduledJobs({ NODE_ENV: "development", ENABLE_LOCAL_CAMPAIGN_WORKER: "true" }, () => {}, silent);
  assert.ok(!qa.includes("../services/Todo/checkoutAbandonmentCron"), "campaign QA mode does not enable reminders");
});

/* ========================================================================== */
/* Cart nudges                                                                 */
/* ========================================================================== */

test("cart abandonment: 2h idle, 24h between reminders, only active employees and recent carts", async () => {
  reset(async () => [[{ user_id: 3, cart_version: "20261211101500" }]]);
  const { sent, notify } = collector();
  assert.equal(await cart.checkCartRecovery({ db: fakeDb, notify }), 1);
  const [{ sql }] = queries;
  assert.match(sql, /last_change <= DATE_SUB\(NOW\(\), INTERVAL 2 HOUR\)/);
  assert.match(sql, /last_sent <= DATE_SUB\(NOW\(\), INTERVAL 24 HOUR\)/);
  assert.match(sql, /cart\.last_change > sent\.last_sent/, "an unchanged cart is never reminded twice");
  assert.match(sql, /last_change >= DATE_SUB\(NOW\(\), INTERVAL 7 DAY\)/, "no historical backlog");
  assert.match(sql, /c\.status = 1 AND c\.deleted_at IS NULL/);
  assert.equal(sent[0].idempotency_key, "cart:abandonment:3:20261211101500");
  assert.equal(buildNotificationPayload(sent[0]).screen, "Cart");
});

test("low stock: visible variants with 1-3 left, once per cart item", async () => {
  reset(async () => [[{ user_id: 3, cart_item_id: 90, product_name: "Mug", stock: 2, variant_id: 11 }]]);
  const { sent, notify } = collector();
  await cart.checkLowStockCarts({ db: fakeDb, notify });
  const [{ sql }] = queries;
  assert.match(sql, /v\.stock <= 3 AND v\.stock > 0/);
  assert.match(sql, /COALESCE\(v\.is_visible, 1\) = 1/);
  assert.match(sql, /n\.created_at >= ci\.created_at/);
  assert.match(sql, /INTERVAL 7 DAY/);
  assert.equal(sent[0].idempotency_key, "cart:low-stock:3:90");
  assert.match(sent[0].message, /Only 2 left/);
});

test("price drop: only below the price recorded at add-to-cart, once per cart item", async () => {
  reset(async () => [[{ user_id: 3, cart_item_id: 91, product_name: "Bag", sale_price: "899.00", price_at_add: "999.00", variant_id: 12 }]]);
  const { sent, notify } = collector();
  await cart.checkPriceDrops({ db: fakeDb, notify, logger: silent });
  const [{ sql }] = queries;
  assert.match(sql, /ci\.price_at_add IS NOT NULL/);
  assert.match(sql, /v\.sale_price < ci\.price_at_add/);
  assert.doesNotMatch(sql, /updated_at\s*>=\s*ci\.created_at|v\.updated_at/, "stock movements cannot trigger it");
  assert.equal(sent[0].idempotency_key, "cart:price-drop:3:91");
  assert.match(sent[0].message, /Rs\. 899 \(was Rs\. 999\)/);
});

test("price drop alerts stay off (warned once) until the snapshot column exists", async () => {
  reset(async () => { throw Object.assign(new Error("Unknown column"), { code: "ER_BAD_FIELD_ERROR" }); });
  const warnings = [];
  const logger = { ...silent, warn: (m) => warnings.push(m) };
  const { sent, notify } = collector();
  assert.equal(await cart.checkPriceDrops({ db: fakeDb, notify, logger }), 0);
  assert.equal(await cart.checkPriceDrops({ db: fakeDb, notify, logger }), 0);
  assert.equal(warnings.length, 1);
  assert.equal(sent.length, 0);
});

/* ========================================================================== */
/* Service bundle upsell                                                      */
/* ========================================================================== */

test("upsell picks a live partner from an active bundle, not already in the cart, deterministically", async () => {
  reset(async (sql) => (/information_schema/.test(sql)
    ? [[]]
    : [[{ bundle_id: 4, bundle_name: "Home Care", related_service_id: 12, related_service_name: "Deep Cleaning" }]]));
  const notified = [];
  const data = await upsell.sendBundleUpsell({ db: fakeDb, notify: (p) => notified.push(p), userId: 9, cartId: 77, serviceId: 3, logger: silent });
  const [find] = sqlOf(/FROM service_bundle_items sbi/);
  assert.deepEqual(find.params, [3, 77]);
  assert.match(find.sql, /sb\.status = 1/);
  assert.match(find.sql, /s2\.status = 1/);
  assert.match(find.sql, /NOT EXISTS \(\s*SELECT 1 FROM service_cart_items ci/);
  assert.match(find.sql, /ORDER BY sbi\.bundle_id, sbi2\.sort_order, sbi2\.id/);
  assert.equal(notified.length, 1, "immediate, at add-to-cart");
  assert.equal(data.idempotency_key, "service-upsell:77:4:12", "re-adding never repeats the same suggestion");
  assert.equal(notificationCategory(data), "marketing");
});

test("no partner, or a lookup error, sends nothing and never fails add-to-cart", async () => {
  reset(async () => [[]]);
  const notified = [];
  assert.equal(await upsell.sendBundleUpsell({ db: fakeDb, notify: (p) => notified.push(p), userId: 9, cartId: 77, serviceId: 3, logger: silent }), null);
  reset(async () => { throw new Error("db down"); });
  assert.equal(await upsell.sendBundleUpsell({ db: fakeDb, notify: (p) => notified.push(p), userId: 9, cartId: 77, serviceId: 3, logger: silent }), null);
  assert.equal(notified.length, 0);
});

/* ========================================================================== */
/* Fitness engagement hooks (controlled clock)                                 */
/* ========================================================================== */

test("fitness hooks use the IST calendar date, active employees and the same idempotency key", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-11T19:00:00Z") }); // 00:30 IST on the 12th
  const fitness = require("../services/Todo/fitnessGoalHookCron");
  assert.equal(fitness.getDateKey(), "2026-12-12");

  reset(async () => [[{ user_id: 8, daily_steps: 10000, steps: 1200 }]]);
  const sentKeys = [];
  dbHandler = async (sql, params) => {
    if (/FROM fitness_goals g/.test(sql)) return [[{ user_id: 8, daily_steps: 10000, steps: 1200 }]];
    if (/INSERT INTO notifications/.test(sql)) { sentKeys.push(params.at(-1)); return [{ insertId: 1, affectedRows: 1 }]; }
    if (/FROM notification_preferences/.test(sql)) return [[{ marketing_enabled: 1, engagement_enabled: 1 }]];
    if (/COUNT\(\*\) AS total/.test(sql)) return [[{ total: 0 }]];
    return [[]];
  };
  await fitness.checkMidDayGoalHook();
  const [select] = sqlOf(/FROM fitness_goals g/);
  assert.deepEqual(select.params, ["2026-12-12", "2026-12-12"]);
  assert.doesNotMatch(select.sql, /CURDATE\(\)/);
  assert.match(select.sql, /c\.status = 1 AND c\.deleted_at IS NULL/);
  assert.match(select.sql, /CONCAT\('fitness:midday:', g\.user_id, ':', \?\)/);
  assert.deepEqual(sentKeys, ["fitness:midday:8:2026-12-12"]);

  const names = scheduled.map((s) => s.options?.name);
  assert.ok(names.includes("fitness-midday-hook") && names.includes("fitness-almost-completed"));
});

/* ========================================================================== */
/* Delivery policy (controlled clock)                                          */
/* ========================================================================== */

const prefsModel = (preferences, sentToday = 0) => ({ getPreferences: async () => preferences, countCategoryToday: async () => sentToday });
const istNoon = new Date("2026-12-11T06:30:00Z");

test("every automatic type is categorised: nudges are promotional, everything else transactional", () => {
  for (const type of ["cart_abandonment", "cart_low_stock", "cart_price_drop", "payment_abandoned", "service_bundle_upsell"]) {
    assert.equal(notificationCategory({ type }), "marketing", type);
  }
  for (const type of ["fitness_midday_hook", "fitness_almost_completed", "coworker_birthday"]) {
    assert.equal(notificationCategory({ type }), "engagement", type);
  }
  for (const type of ["order_placed", "order_delivered", "service_order_confirmed", "bbps_payment_success", "reward_credited", "password_reset", "todo_reminder"]) {
    assert.equal(notificationCategory({ type }), "transactional", type);
  }
});

test("CURRENT BEHAVIOUR (pending compliance review): no preference row is treated as opted in", async () => {
  const missing = { missing: true, marketing_enabled: 1, engagement_enabled: 1 };
  const decision = await evaluateDeliveryPolicy({ userId: 1, type: "payment_abandoned" }, { now: istNoon, model: prefsModel(missing) });
  assert.equal(decision.allowed, true, "pinned so any change is deliberate; this is NOT recorded consent");
  // ...but still capped.
  assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "payment_abandoned" }, { now: istNoon, model: prefsModel(missing, 2) })).reason, "daily_cap_reached");
});

test("opt-out, quiet hours and the daily cap hold back nudges; transactional always passes", async () => {
  const optedOut = { marketing_enabled: 0, engagement_enabled: 0 };
  assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "service_bundle_upsell" }, { now: istNoon, model: prefsModel(optedOut) })).reason, "opted_out");
  assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "coworker_birthday" }, { now: istNoon, model: prefsModel(optedOut) })).reason, "opted_out");
  const quiet = await evaluateDeliveryPolicy({ userId: 1, type: "cart_abandonment" }, {
    now: new Date("2026-12-11T17:30:00Z"), // 23:00 IST
    model: prefsModel({ marketing_enabled: 1, engagement_enabled: 1, quiet_hours_start: "22:00:00", quiet_hours_end: "07:00:00" }),
  });
  assert.equal(quiet.reason, "quiet_hours");
  assert.equal(quiet.resumeAt.toISOString(), "2026-12-12T01:30:00.000Z", "07:00 IST");
  assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "order_placed" }, { now: istNoon, model: prefsModel(optedOut, 99) })).allowed, true);
});

/* ========================================================================== */
/* End to end with mocked Firebase: inbox, idempotency, payload, token cleanup */
/* ========================================================================== */

function deliveryDb({ preferences = { marketing_enabled: 1, engagement_enabled: 1 }, sentToday = 0, devices, duplicate = false } = {}) {
  return async (sql) => {
    if (/FROM notification_preferences/.test(sql)) return [[preferences]];
    if (/COUNT\(\*\) AS total/.test(sql)) return [[{ total: sentToday }]];
    if (/INSERT INTO notifications/.test(sql)) {
      // What MariaDB/MySQL really do for a repeated key (see the model).
      if (duplicate) throw Object.assign(new Error("Duplicate entry 'k' for key 'uq_notifications_idempotency_key'"), { code: "ER_DUP_ENTRY" });
      return [{ insertId: 555, affectedRows: 1 }];
    }
    if (/WHERE idempotency_key = \?/.test(sql)) return [[{ notification_id: 555 }]];
    if (/SELECT fcm_token FROM customer/.test(sql)) return [[{ fcm_token: null }]];
    if (/FROM user_push_tokens(?: upt)?\s+WHERE (?:upt\.)?user_id/.test(sql)) return [devices];
    if (/status = 'accepted'/.test(sql)) return [[{ total: 0 }]];
    return [[]];
  };
}

test("a payment reminder lands in the inbox once, then pushes to Android and iOS on the offers profile", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: istNoon });
  sentMessages.length = 0;
  fcmBehaviour = async () => "projects/test/messages/1";
  reset(deliveryDb({ devices: [
    { id: 1, fcm_token: "android-token-aaaaaaaaaaaa", platform: "android", firebase_project_id: "test-project" },
    { id: 2, fcm_token: "ios-token-bbbbbbbbbbbbbbbb", platform: "ios", firebase_project_id: "test-project" },
  ] }));
  const payload = checkout.buildReminder({ module: "ecommerce", reference: "501", amount: 1299 }, 42);
  const result = await deliverNotification(payload);
  assert.equal(result.sent, 2);
  assert.equal(result.notificationId, 555);

  const [insert] = sqlOf(/INSERT INTO notifications/);
  assert.equal(insert.params.at(-1), "payment-abandoned:ecommerce:501");
  assert.doesNotMatch(insert.sql, /ON DUPLICATE KEY/, "affectedRows cannot tell a repeat apart under CLIENT_FOUND_ROWS");
  assert.equal(JSON.parse(insert.params[9]).category, "marketing", "counted by the daily cap");

  const [message] = sentMessages;
  assert.equal(message.data.screen, "OrderDetails");
  assert.equal(message.data.notification_id, "555");
  assert.equal(message.android.notification.channelId, "reward_planners_offers");
  assert.equal(message.apns.payload.aps["interruption-level"], "passive");
  assert.ok(Object.values(message.data).every((v) => typeof v === "string"), "FCM data values are strings");

  const [attempts] = sqlOf(/INSERT INTO notification_push_attempts/);
  assert.equal(attempts.params[0].length, 2);
  assert.ok(attempts.params[0].every((row) => row[8] === "accepted"));
});

test("a duplicate reminder is not pushed again", async () => {
  sentMessages.length = 0;
  reset(deliveryDb({ duplicate: true, devices: [{ id: 1, fcm_token: "android-token-aaaaaaaaaaaa", platform: "android" }] }));
  const result = await deliverNotification(checkout.buildReminder({ module: "ecommerce", reference: "501", amount: 1 }, 42));
  assert.equal(result.reason, "duplicate");
  assert.equal(sentMessages.length, 0);
});

test("a rich image is sent only from an allowed https host", async () => {
  sentMessages.length = 0;
  reset(deliveryDb({ devices: [{ id: 1, fcm_token: "android-token-aaaaaaaaaaaa", platform: "android" }] }));
  await deliverNotification({ userId: 1, module: "ecommerce", type: "order_placed", title: "t", message: "m", image_url: "https://cdn.rewardplanners.com/x.jpg" });
  await deliverNotification({ userId: 1, module: "ecommerce", type: "order_placed", title: "t", message: "m2", image_url: "http://evil.example/x.jpg" });
  assert.equal(sentMessages[0].android.notification.imageUrl, "https://cdn.rewardplanners.com/x.jpg");
  assert.equal(sentMessages[0].android.priority, "high", "transactional: operational profile");
  assert.equal(sentMessages[1].android.notification.imageUrl, undefined);
});

test("an unregistered token is deactivated; a transient failure is retried and keeps the token", async () => {
  sentMessages.length = 0;
  fcmBehaviour = async () => { throw Object.assign(new Error("gone"), { code: "messaging/registration-token-not-registered" }); };
  reset(deliveryDb({ devices: [{ id: 1, fcm_token: "dead-token-cccccccccccccc", platform: "android" }] }));
  const dead = await deliverNotification({ userId: 1, module: "ecommerce", type: "order_placed", title: "t", message: "dead" });
  assert.equal(dead.sent, 0);
  const [deactivate] = sqlOf(/UPDATE user_push_tokens\s+SET is_active = 0/);
  assert.deepEqual(deactivate.params, [1, "dead-token-cccccccccccccc"]);

  let calls = 0;
  fcmBehaviour = async () => { calls += 1; if (calls === 1) throw Object.assign(new Error("busy"), { code: "messaging/server-unavailable" }); return "ok"; };
  reset(deliveryDb({ devices: [{ id: 1, fcm_token: "live-token-dddddddddddddd", platform: "android" }] }));
  const retried = await deliverNotification({ userId: 1, module: "ecommerce", type: "order_placed", title: "t", message: "retry" });
  assert.equal(retried.sent, 1);
  assert.equal(sqlOf(/SET is_active = 0/).length, 0);
  fcmBehaviour = async () => "projects/test/messages/1";
});

test("a nudge held back by quiet hours writes no inbox row and sends no push", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-11T17:30:00Z") }); // 23:00 IST
  sentMessages.length = 0;
  reset(deliveryDb({
    preferences: { marketing_enabled: 1, engagement_enabled: 1, quiet_hours_start: "22:00:00", quiet_hours_end: "07:00:00" },
    devices: [{ id: 1, fcm_token: "android-token-aaaaaaaaaaaa", platform: "android" }],
  }));
  const result = await deliverNotification(checkout.buildReminder({ module: "service", reference: "SRV-1", amount: 10 }, 42));
  assert.equal(result.reason, "quiet_hours");
  assert.equal(sqlOf(/INSERT INTO notifications/).length, 0);
  assert.equal(sentMessages.length, 0);
});

/* ========================================================================== */
/* price_at_add: add-to-cart with and without the column                       */
/* ========================================================================== */

test("add-to-cart records the snapshot, and survives the column being dropped on rollback", async () => {
  let columnPresent = true;
  let dropped = false;
  const writes = [];
  const conn = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {},
    query: async (sql, params) => fakeDb.execute(sql, params),
    execute: async (sql, params) => fakeDb.execute(sql, params),
  };
  fakeDb.getConnection = async () => conn;
  reset(async (sql, params) => {
    if (/COLUMN_NAME = 'price_at_add'/.test(sql)) return [columnPresent ? [{ ok: 1 }] : []];
    if (/SELECT pv\.stock, pv\.sale_price/.test(sql)) return [[{ stock: 10, sale_price: "450.00" }]];
    if (/INSERT INTO cart_items/.test(sql)) {
      if (dropped && /price_at_add/.test(sql)) throw Object.assign(new Error("Unknown column 'price_at_add'"), { code: "ER_BAD_FIELD_ERROR" });
      writes.push({ sql, params });
      return [{ affectedRows: 1 }];
    }
    return [[]];
  });
  const cartModel = require("../app/ecommerce/v1/models/cartModel");

  await cartModel.addToCart({ userId: 1, productId: 2, variantId: 3, quantity: 1 });
  assert.match(writes[0].sql, /price_at_add = COALESCE\(price_at_add, VALUES\(price_at_add\)\)/, "first price seen is kept");
  assert.equal(writes[0].params[4], "450.00");

  // Rolled back: the column disappears while the "present" answer is cached.
  dropped = true;
  columnPresent = false;
  await cartModel.addToCart({ userId: 1, productId: 2, variantId: 3, quantity: 1 });
  assert.doesNotMatch(writes[1].sql, /price_at_add/);
  assert.deepEqual(writes[1].params, [1, 2, 3, 1, 1]);
  delete fakeDb.getConnection;
});

/* ========================================================================== */
/* Compliance switches: NOTIFICATION_MISSING_PREFERENCES / DEFAULT_QUIET_HOURS */
/* ========================================================================== */

function withEnv(values, fn) {
  const saved = {};
  for (const key of Object.keys(values)) { saved[key] = process.env[key]; if (values[key] === undefined) delete process.env[key]; else process.env[key] = values[key]; }
  const restore = () => { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } };
  return Promise.resolve().then(fn).finally(restore);
}
const missingRow = { missing: true, marketing_enabled: 1, engagement_enabled: 1 };

test("switches unset: current behaviour (missing row opted in, no quiet hours)", () => withEnv(
  { NOTIFICATION_MISSING_PREFERENCES: undefined, NOTIFICATION_DEFAULT_QUIET_HOURS: undefined },
  async () => {
    const lateNight = new Date("2026-12-11T21:30:00Z"); // 03:00 IST
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "cart_abandonment" }, { now: lateNight, model: prefsModel(missingRow) })).allowed, true);
  },
));

test("NOTIFICATION_MISSING_PREFERENCES=blocked holds promotional nudges without a stored row, nothing else", () => withEnv(
  { NOTIFICATION_MISSING_PREFERENCES: "blocked", NOTIFICATION_DEFAULT_QUIET_HOURS: undefined },
  async () => {
    for (const type of ["cart_abandonment", "payment_abandoned", "service_bundle_upsell", "fitness_midday_hook", "coworker_birthday"]) {
      assert.equal((await evaluateDeliveryPolicy({ userId: 1, type }, { now: istNoon, model: prefsModel(missingRow) })).reason, "no_stored_consent", type);
    }
    // A stored opt-in still receives them; transactional and announcements are unaffected.
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "cart_abandonment" }, { now: istNoon, model: prefsModel({ marketing_enabled: 1, engagement_enabled: 1 }) })).allowed, true);
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "order_placed" }, { now: istNoon, model: prefsModel(missingRow) })).allowed, true);
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "campaign_x", metadata: { category: "announcement" } }, { now: istNoon, model: prefsModel(missingRow) })).allowed, true);

    // Same rule for RM marketing campaigns.
    const { processRecipient } = require("../services/Notifications/campaignWorker");
    const decision = await processRecipient({ user_id: 1, notification_id: null }, { id: 1, category: "marketing", status: "sending" }, null, istNoon, { countToday: async () => 0 });
    assert.deepEqual(decision, { status: "skipped", skip_reason: "no_stored_consent" });

    // A missing preferences TABLE still fails closed (unchanged).
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "cart_abandonment" }, { now: istNoon, model: prefsModel(null) })).reason, "preferences_unavailable");
  },
));

test("NOTIFICATION_DEFAULT_QUIET_HOURS covers employees without their own; their own window wins", () => withEnv(
  { NOTIFICATION_MISSING_PREFERENCES: undefined, NOTIFICATION_DEFAULT_QUIET_HOURS: "21:00-08:00" },
  async () => {
    const lateNight = new Date("2026-12-11T21:30:00Z"); // 03:00 IST
    const held = await evaluateDeliveryPolicy({ userId: 1, type: "cart_abandonment" }, { now: lateNight, model: prefsModel(missingRow) });
    assert.equal(held.reason, "quiet_hours");
    assert.equal(held.resumeAt.toISOString(), "2026-12-12T02:30:00.000Z", "08:00 IST");
    const rowWithout = { marketing_enabled: 1, engagement_enabled: 1, quiet_hours_start: null, quiet_hours_end: null };
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "fitness_midday_hook" }, { now: lateNight, model: prefsModel(rowWithout) })).reason, "quiet_hours");
    const own = { marketing_enabled: 1, engagement_enabled: 1, quiet_hours_start: "01:00:00", quiet_hours_end: "02:00:00" };
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "cart_abandonment" }, { now: lateNight, model: prefsModel(own) })).allowed, true);
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "order_placed" }, { now: lateNight, model: prefsModel(missingRow) })).allowed, true, "transactional never waits");
    assert.equal((await evaluateDeliveryPolicy({ userId: 1, type: "cart_abandonment" }, { now: istNoon, model: prefsModel(missingRow) })).allowed, true);

    const { processRecipient } = require("../services/Notifications/campaignWorker");
    const deferred = await processRecipient({ user_id: 1, notification_id: null }, { id: 1, category: "marketing", status: "sending" }, null, lateNight, { countToday: async () => 0 });
    assert.equal(deferred.skip_reason, "deferred_quiet_hours");
  },
));

test("malformed switch values fall back to current behaviour", () => {
  const { defaultQuietHours, missingPreferencesMode } = require("../app/common/utils/notificationPolicy");
  assert.equal(missingPreferencesMode({ NOTIFICATION_MISSING_PREFERENCES: "yes" }), "opted_in");
  assert.equal(missingPreferencesMode({ NOTIFICATION_MISSING_PREFERENCES: " BLOCKED " }), "blocked");
  assert.equal(defaultQuietHours({ NOTIFICATION_DEFAULT_QUIET_HOURS: "9pm-8am" }), null);
  assert.deepEqual(defaultQuietHours({ NOTIFICATION_DEFAULT_QUIET_HOURS: "21:00-08:00" }), { start: "21:00:00", end: "08:00:00" });
});

/* ========================================================================== */
/* Checkout reminders: module scope and the screen a tap opens                 */
/* ========================================================================== */

test("by default only service checkouts are reminded (the app cannot resume an e-commerce payment)", async () => {
  assert.deepEqual(checkout.reminderModules({}), ["service"]);
  assert.deepEqual(checkout.reminderModules({ PAYMENT_ABANDONED_MODULES: "ecommerce,service" }), ["ecommerce", "service"]);
  assert.deepEqual(checkout.reminderModules({ PAYMENT_ABANDONED_MODULES: "bbps,busbooking" }), [], "never BBPS or bus");

  reset(checkoutDb({ ecommerce: [{ module: "ecommerce", reference: 501, amount: 10 }], ecommerceOwner: { user_id: 42 } }));
  const { sent, notify } = collector();
  const summary = await checkout.runCheckoutAbandonment({ db: fakeDb, notify, mode: "on", modules: checkout.reminderModules({}), logger: silent });
  assert.equal(sqlOf(/FROM order_payments/).length, 0, "e-commerce attempts are not even queried");
  assert.equal(summary.candidates, 0);
  assert.equal(sent.length, 0);
});

test("a reminder tap opens that order's own screen; old app builds keep the legacy screen", () => {
  const service = buildNotificationPayload(checkout.buildReminder({ module: "service", reference: "abc-123", amount: 10 }, 1));
  assert.deepEqual(service.target_route, { path: ["App", "Home", "ServicesModule", "ServiceOrderDetail"], params: { parent_order_id: "abc-123" } });
  assert.equal(service.screen, "ServiceOrderDetails", "legacy key unchanged");
  assert.equal(service.metadata.destination.type, "service_order", "the inbox opens the same screen");
  const message = require("../app/common/utils/notificationPayload").buildPushMessage(service, "tok");
  assert.equal(JSON.parse(message.data.target_route).params.parent_order_id, "abc-123");

  const shop = buildNotificationPayload(checkout.buildReminder({ module: "ecommerce", reference: "501", amount: 10 }, 1));
  assert.deepEqual(shop.target_route, { path: ["App", "OrderConfirmedScreen"], params: { order_id: 501 } });
});
