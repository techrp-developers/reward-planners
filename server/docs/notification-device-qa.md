# Automatic notifications: event trace SQL and device QA

Companion to `notification-deployment-checklist.md`. Everything here is **read-only** except
the device steps. Those steps send a real push and **need explicit sign-off first**. Use only a
QA employee account that you control. Never use a real employee.

API prefixes: the mobile app calls `/v1/...` locally and `/api/crm/v1/...` in production.

---

## 1. Trace one business event (read-only SQL)

The chain is: source row → `notifications` (inbox) → `notification_push_attempts` (one row per
device FCM call) → `user_push_tokens` (device) → `notification_open_events` (tap).

Set the three variables, then run the queries in order.

```sql
-- Example: shop order 7001 paid by user 11.
-- (module, type) pairs: see the notification matrix in the QA report.
-- metadata.category is set to marketing|engagement by current code (NULL = transactional). Older rows are untagged;
-- support_ticket_created reuses the key for the ticket category.
SET @user_id = 11, @module = 'ecommerce', @type = 'order_paid', @ref = '7001';

-- 1a. Inbox rows for this event. Exactly one is expected for keyed types.
SELECT notification_id, type, idempotency_key, is_read, priority, created_at,
       JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.category'))   AS category,
       JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.screen'))     AS screen,
       JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.resolution')) AS resolution
FROM notifications
WHERE user_id = @user_id AND module = @module AND type = @type AND reference_id = @ref
ORDER BY notification_id;

-- 1b. Duplicate check across the event (must return 0 rows for keyed types)
SELECT user_id, module, type, reference_id, COUNT(*) AS rows_for_event
FROM notifications
WHERE module = @module AND type = @type AND reference_id = @ref
GROUP BY user_id, module, type, reference_id HAVING COUNT(*) > 1;

-- 1c. Push attempts for those inbox rows, one per device.
--     status: accepted | failed (error_code holds the FCM error).
SELECT a.notification_id, a.attempt_no, a.platform, a.status, a.error_code, a.token_preview,
       a.firebase_project_id, a.fcm_message_id, a.created_at,
       t.is_active AS token_active, t.last_seen_at
FROM notification_push_attempts a
LEFT JOIN user_push_tokens t ON t.id = a.push_token_id
WHERE a.notification_id IN (SELECT notification_id FROM notifications
                            WHERE user_id = @user_id AND module = @module AND type = @type AND reference_id = @ref)
ORDER BY a.attempt_id;

-- 1d. Devices registered for the user. No attempt rows plus no active token
--     means the push was skipped with reason missing_fcm_token.
SELECT id, platform, is_active, firebase_project_id, last_seen_at, created_at,
       CONCAT(LEFT(fcm_token, 12), '…') AS token_preview
FROM user_push_tokens WHERE user_id = @user_id ORDER BY is_active DESC, last_seen_at DESC;

-- 1e. Tap / open events: app_state = foreground|background|terminated|inbox
SELECT o.notification_id, o.app_state, o.outcome, o.destination_type, o.opened_at
FROM notification_open_events o
WHERE o.notification_id IN (SELECT notification_id FROM notifications
                            WHERE user_id = @user_id AND module = @module AND type = @type AND reference_id = @ref);

-- 1f. Preference / quiet-hours context (explains policy skips of marketing/engagement)
SELECT * FROM notification_preferences WHERE user_id = @user_id;
SELECT type, COUNT(*) AS promo_today FROM notifications
WHERE user_id = @user_id AND created_at >= CURDATE()
  AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.category')) = 'marketing'
GROUP BY type;
```

### Source-row lookups (pick the one for the module)

```sql
-- Shop order (order_id is the public id used as reference_id)
SELECT id, order_id, user_id, current_status, total_amount, updated_at FROM orders WHERE order_id = @ref;
-- Service order (reference_id = parent order id)
SELECT id, order_ref, parent_order_id, user_id, payment_id, payment_status, status, created_at
FROM service_orders WHERE parent_order_id = @ref OR id = @ref;
-- Checkout reminder (key payment-abandoned:<module>:<ref>), and whether it was resolved
SELECT notification_id, is_read, JSON_EXTRACT(metadata,'$.resolution') resolution, JSON_EXTRACT(metadata,'$.resolved_at') resolved_at
FROM notifications WHERE idempotency_key = CONCAT('payment-abandoned:', @module, ':', @ref);
-- Fitness reward / achievement (reward_type goal|achievement|streak)
SELECT id, reward_date, reward_type, reference_id, coins, created_at
FROM fitness_rewards_log WHERE user_id = @user_id ORDER BY id DESC LIMIT 10;
-- Cart price drop / low stock (price snapshot taken at add time)
SELECT cart_item_id, product_id, variant_id, quantity, price_at_add, created_at, updated_at
FROM cart_items WHERE user_id = @user_id;
```

Before running these, check the table and column names against the local schema
(`SHOW COLUMNS FROM <table>`). Source tables vary by module.

---

## 2. Preconditions for any device test

1. Get written sign-off naming the QA account, the device(s) and the time window.
2. Run `npm run verify:notification-readiness`. Firebase must be configured, the schema
   present, and the scheduler flags as expected.
3. Keep `ENABLE_LOCAL_SCHEDULED_JOBS=false` and `PAYMENT_ABANDONED_REMINDERS=off` unless the
   test case says otherwise.
4. Trigger events **through the app or the real API on the QA account**, not with SQL inserts. For example:
   - place an order and pay with Razorpay test mode;
   - set a step goal, then sync steps.
5. After each case, run §1 to record: inbox row id, attempt rows, the token used, and the open event.

---

## 3. Android device scenarios (physical device, release-like build)

| # | Scenario | Steps | Expected |
|---|---|---|---|
| A1 | Permission + token | Fresh install, log in, accept the POST_NOTIFICATIONS prompt (Android 13+) | `user_push_tokens` row `platform='android'`, `is_active=1`, current `firebase_project_id` |
| A2 | Permission denied | Fresh install, deny | No crash; inbox still lists rows; attempts may be `accepted` by FCM but nothing displays. Record this |
| A3 | Token refresh | Clear app data, log in again | Old token deactivated or replaced; one active row per device |
| A4 | Logout | Log out | Token deactivated (`is_active=0`); events for this user afterwards create inbox rows only |
| A5 | Foreground | App open on Home; trigger `order_paid` | Notifee banner on channel `reward_planners_general`; inbox badge +1 |
| A6 | Background | App backgrounded; trigger `service_order_paid` | System tray notification; tap → ServiceOrderDetail for that parent order; open event `app_state=background` |
| A7 | Terminated | Swipe app away; trigger `fitness_reward_earned` | Tray notification; tap cold-starts → fitness screen; open event `app_state=terminated` |
| A8 | Marketing channel | Trigger a cart price drop (QA cart, item price lowered, job run once by hand, with approval) | Channel `reward_planners_offers`, silent; respects quiet hours and the daily cap |
| A9 | Image | RM test send with an image *to the QA account only* (campaign path, separate approval) | Big-picture style; falls back to text if the image fails |
| A10 | Inbox sync / read | Open the inbox after A5–A7 | Rows present newest first; tapping sets `is_read=1`; badge decrements; read-all clears |
| A11 | Duplicate guard | Replay the same Razorpay webhook (test mode) | Still one inbox row and one tray notification |
| A12 | Deep-link validation | Tap a notification whose order belongs to another user (forged `destination_id`) | App shows not-found or redirects; no data leak |

---

## 4. iOS device scenarios (blocked: iOS push is not integrated)

Before any of these can run, complete `mobile-handoff/ios-push/README.md` on macOS. Then use a
physical iPhone (the Simulator cannot receive FCM/APNs) with a development build signed with the Push capability.

| # | Scenario | Steps | Expected |
|---|---|---|---|
| I1 | Permission + APNs token | Fresh install, log in, Allow | `user_push_tokens` row `platform='ios'`; Xcode console shows the APNs token was received |
| I2 | Provisional / denied | Deny the prompt | No crash; inbox works; record the attempt status |
| I3 | Foreground | Trigger `order_paid` | Banner shown (Notifee / `willPresent`); badge +1 |
| I4 | Background | Trigger `service_order_paid` | Banner; tap → ServiceOrderDetail; open event `background` |
| I5 | Terminated | Force-quit; trigger `fitness_reward_earned` | Banner; tap cold-starts → correct screen; open event `terminated` |
| I6 | Rich image (NSE) | Image push to the QA account only | Thumbnail/expanded image shown (Notification Service Extension); text-only on slow network after ~30 s |
| I7 | Passive marketing | Cart price drop | `interruption-level: passive`, no sound |
| I8 | Inbox / read | Same as A10 | Same as A10 |
| I9 | Production APNs | TestFlight build | Same as I1/I3. The `aps-environment=production` entitlement is used automatically for the archive |

---

## 5. Recording results

Do not record a row as "Real-device verified" unless all of these are captured:
- device model and OS;
- build number;
- the §1 output: inbox id, attempt `accepted` with `fcm_message_id`, and the open event;
- a screenshot of the tray notification and of the screen the tap opened.

A mocked Firebase test or an `accepted` attempt alone is **not** device verification.
