# Automatic push notifications: deployment checklist

For whoever deploys the backend (`server/`) and approves the release. Every step marked **[APPROVAL]** must be signed off before it runs. Nothing in this checklist has been run against production yet.

## What this release changes

| Area | Change | Production effect on deploy |
|---|---|---|
| Duplicate prevention | `NotificationModel.create` now detects a repeated idempotency key correctly. Before, the database driver reported a repeat as new, so it was pushed again. | Fewer duplicate pushes (all modules, including RM campaigns and birthdays). |
| Checkout reminder (`payment_abandoned`) | New cron every 5 min, **off** unless `PAYMENT_ABANDONED_REMINDERS=on`. Service orders only, unless `PAYMENT_ABANDONED_MODULES` says otherwise. | None while off. |
| Cart nudges | Only carts changed in the last 7 days. Price-drop alert compares against `cart_items.price_at_add` instead of `updated_at`. | Fewer nudges; no false price-drop alerts. |
| Service upsell | Active bundles and live services only, not already in the cart, once per cart/bundle/service. | Fewer upsells. |
| Fitness hooks | Active employees only; India calendar date. | Deleted/inactive employees stop receiving them. |
| Compliance switches | `NOTIFICATION_MISSING_PREFERENCES`, `NOTIFICATION_DEFAULT_QUIET_HOURS` (both default to current behaviour). | None unless set. |
| Schema | `cart_items.price_at_add DECIMAL(10,2) NULL` (additive). | Instant metadata change. |

The SSO work in the same working tree is a separate release with its own migrations (`20261211_01`, `20261211_02`). It is not covered here.

## 1. Before deploying

1. **[APPROVAL] Read-only preflight on production.** From a production app host, with the production `.env`:
   ```
   npm run verify:notification-readiness
   ```
   It reads `information_schema` and two `COUNT(*)` queries only. Expected:
   - every group `OK`;
   - unique keys on `notifications.idempotency_key` and `user_push_tokens.fcm_token`;
   - `OK Node and database share UTC offset`.

   Record the "without a preference row" count for the compliance decision (step 4).
2. **If any notification table or unique key is MISSING:** stop. The DDL for these tables is not on this branch. It exists as `server/migrations/20261207_01_push_notification_schema.sql` on the `temporary` branch and needs its own review and merge first. Without the unique key on `notifications.idempotency_key`, duplicate pushes are **not** prevented.
3. **If the clock offsets MISMATCH:** stop. Order expiry (`eorders.expires_at` is written from Node's clock) and checkout reminders would be shifted by the difference. Align `TZ` on the app host with the database time zone first.
4. **[APPROVAL] Compliance decision on employees without a preference row.** Today they receive marketing and engagement pushes (cart, upsell, fitness, birthdays, RM marketing campaigns) with no quiet hours. Choose one:
   - keep current behaviour (no change); or
   - `NOTIFICATION_MISSING_PREFERENCES=blocked` (promotional pushes stop for them; transactional and announcements unaffected); and/or
   - `NOTIFICATION_DEFAULT_QUIET_HOURS=21:00-08:00` (night-time nudges wait until morning).
5. **Confirm exactly one process runs the scheduler.** Every Node process that starts in production mode loads all cron jobs. With several instances (PM2 cluster, several containers) each job runs once per instance. Duplicate pushes are now blocked by idempotency keys, but other jobs (payments, refunds, shipments) would also run several times.
6. **Firebase:**
   - the service account for project `reward-planners-2324d` is present on the host (`FIREBASE_SERVICE_ACCOUNT_PATH`, or the configured credential mode);
   - an APNs key is uploaded to that Firebase project for iOS delivery;
   - the legacy project `rewardplanners-ebbe4` is configured only if old app builds are still in use.
7. **Backup:** a snapshot of `cart_items` and `notifications` (or the usual full backup) taken just before step 2.1.

## 2. Migration and deploy order

| # | Step | Command | Rollback |
|---|---|---|---|
| 1 | Review the SQL | `npm run migrate:cart-price-snapshot -- --print-sql` | n/a |
| 2 | **[APPROVAL]** Add the column (instant, metadata only) | `npm run migrate:cart-price-snapshot` | `ALTER TABLE cart_items DROP COLUMN price_at_add;` (only after a code rollback; the code works with or without the column) |
| 3 | Verify | `npm run migrate:cart-price-snapshot -- --verify-only` (exit 0) | n/a |
| 4 | **[APPROVAL]** Set config (below) | host `.env` / secrets | restore the previous `.env` |
| 5 | **[APPROVAL]** Deploy code, restart the single scheduler process | usual release | redeploy the previous build |
| 6 | Post-deploy checks | section 3 | n/a |

If step 2 prints "Instant add not possible", nothing changed. Re-run with `--allow-inplace` during a quiet period (online rebuild, `LOCK=NONE`), or stop.

### Production configuration for this release

```
PAYMENT_ABANDONED_REMINDERS=off          # or leave unset; must stay off until approved
# PAYMENT_ABANDONED_MODULES               # leave unset (service only)
# NOTIFICATION_MISSING_PREFERENCES        # per the compliance decision in step 1.4
# NOTIFICATION_DEFAULT_QUIET_HOURS        # per the compliance decision in step 1.4
NOTIFICATION_PROMO_DAILY_CAP=2           # unchanged
SCHEDULE_TIMEZONE=Asia/Kolkata           # unchanged
```

## 3. After deploying

1. Startup log shows the scheduler loaded. With reminders off, there is **no** `[Cron] Abandoned checkouts` line.
2. `npm run verify:notification-readiness` again: all OK, `PAYMENT_ABANDONED_REMINDERS (not set)` or `off`.
3. Over the first 24 hours, run the monitoring queries below every few hours.

### Monitoring (read-only SQL)

Push results in the last hour:
```sql
SELECT status, error_code, COUNT(*) FROM notification_push_attempts
WHERE created_at >= NOW() - INTERVAL 1 HOUR GROUP BY status, error_code ORDER BY 3 DESC;
```

Duplicate pushes (should be empty). A notification accepted more often than its user has devices:
```sql
SELECT a.notification_id, COUNT(*) AS accepted, d.devices
FROM notification_push_attempts a
JOIN notifications n ON n.notification_id = a.notification_id
JOIN (SELECT user_id, COUNT(*) AS devices FROM user_push_tokens WHERE is_active = 1 GROUP BY user_id) d ON d.user_id = n.user_id
WHERE a.status = 'accepted' AND a.created_at >= NOW() - INTERVAL 1 DAY
GROUP BY a.notification_id, d.devices HAVING accepted > d.devices;
```

Promotional volume by type and hour (night-time sends show the quiet-hours gap):
```sql
SELECT type, HOUR(created_at) AS hour, COUNT(*) FROM notifications
WHERE type IN ('cart_abandonment','cart_low_stock','cart_price_drop','service_bundle_upsell',
               'fitness_midday_hook','fitness_almost_completed','coworker_birthday','payment_abandoned')
  AND created_at >= NOW() - INTERVAL 1 DAY
GROUP BY type, hour ORDER BY type, hour;
```

Tokens deactivated as invalid, per day:
```sql
SELECT DATE(updated_at), COUNT(*) FROM user_push_tokens WHERE is_active = 0
GROUP BY DATE(updated_at) ORDER BY 1 DESC LIMIT 7;
```

**Alert if:** the duplicate query returns rows; failures exceed about 20% of attempts; promotional volume jumps well above the pre-release daily level.

## 4. Rollback and emergency stops

| Situation | Action | Needs |
|---|---|---|
| Checkout reminders misbehave | `PAYMENT_ABANDONED_REMINDERS=off` | restart |
| Any promotional push must stop now | `NOTIFICATION_PROMO_DAILY_CAP=0` (marketing and engagement held; transactional unaffected; verified) | restart |
| Employees without preferences must stop receiving nudges | `NOTIFICATION_MISSING_PREFERENCES=blocked` | restart |
| Code problem | redeploy the previous build. The `price_at_add` column can stay. | deploy |
| Column must go | after the code rollback: `ALTER TABLE cart_items DROP COLUMN price_at_add;`. Current code also survives the drop (falls back to the old insert). | DB change approval |

No step in this release deletes or rewrites existing rows. Rollback never requires restoring data.
One exception is a forward-only effect of `NOTIFICATION_MISSING_PREFERENCES=blocked`, described in §4a.

## 4a. Promotional safety settings: apply, verify, roll back

Approved in principle: `NOTIFICATION_MISSING_PREFERENCES=blocked` and `NOTIFICATION_DEFAULT_QUIET_HOURS=21:00-08:00`.
Apply them only after final deployment authorization. Both require a code build that contains
`app/common/utils/notificationConsentConfig.js`; older builds ignore or only partly apply them.

**Before (read-only, on the production host, with the production environment loaded)**
1. Run `npm run verify:notification-readiness` and save the output. Record:
   - every `Configuration (this process)` line;
   - the `Consent impact` block;
   - the Node/database UTC offset line.
2. Confirm on every production process (API, scheduler, workers) that `NOTIFICATION_EMPLOYEE_TIMEZONE` and
   `SCHEDULE_TIMEZONE` are unset or `Asia/Kolkata`, and `PAYMENT_ABANDONED_REMINDERS` is unset or `off`.
3. Back up (read-only export):
   - copy the production env file;
   - export the preferences table, e.g. `mysqldump --single-transaction <db> notification_preferences > prefs_<date>.sql`;
   - record the exact switch time (UTC) in the change ticket.

**Apply:** add both lines to the production environment of **every** process that sends
notifications or serves `/notification/preferences`, then restart them. A process left on the old
value keeps the old behaviour.

**Verify after restart (read-only)**
- Re-run the preflight. Both values must show, and the `Consent impact` counts must match the "before" run.
- After a day, check two things in the logs and the monitoring SQL in §3:
  - marketing/engagement volume has dropped to roughly the "blocked" eligible count;
  - transactional volume is unchanged.

**Roll back:** remove both lines and restart. Promotional eligibility returns at once.
The forward-only effect: under `blocked`, an employee with no row who saves a language or quiet hours
gets a row stored with marketing and engagement OFF. After a rollback those employees stay OFF. That is
the conservative direction, and they can turn the switches on themselves. To review them, list rows with
`created_at` after the switch time where both switches are 0. Do not bulk-update consent records
without compliance approval.

## 5. Turning checkout reminders on later (separate approval)

1. **[APPROVAL]** `PAYMENT_ABANDONED_REMINDERS=dry-run` for a few days. The log line `[Cron] Abandoned checkouts (dry-run): N candidate(s) ...` shows who *would* be reminded. Nothing is stored or sent.
2. Check dry-run counts against real abandoned service checkouts. Confirm on an Android and an iOS device that a reminder tap opens the service order with **Pay now**.
3. **[APPROVAL]** `PAYMENT_ABANDONED_REMINDERS=on` (service only).
4. E-commerce stays excluded until the app can pay an existing unpaid order. Today payment is only possible inside checkout, and the cart is cleared when the order is created.

## 6. Device testing still required (not covered by automated tests)

On at least one Android and one iOS device, signed in as a **test** employee (`NOTIFICATION_TEST_USER_IDS`):
- foreground, background and terminated delivery;
- tap navigation (order, service order, cart, fitness);
- Android channel per category (general / updates / offers);
- image shown on Android; iOS images need a Notification Service Extension, which the app does not have;
- inbox entry present and opens the same screen;
- token refresh after reinstall;
- two devices on one account both receive; logout stops delivery to that device.
