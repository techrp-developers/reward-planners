# Notification system: gap analysis, changes and staged release

Companion to `notification-deployment-checklist.md` (settings, monitoring, emergency stops) and
`notification-device-qa.md` (trace SQL, Android/iOS device scenarios).

## 1. Gap analysis (2026-12-11)

| Area | Already in place | Gap found | Done here |
|---|---|---|---|
| Mobile bell | Bell with badge in two places (dashboard header, module navbar), one shared cached query, invalidated on push and read | none | verified only |
| Notification Center | Inbox with paging, pull-to-refresh, de-duplication, error and empty states, delete, deep links, open events | no tabs, no CTA label, no screen-reader labels | tabs with unread count per tab, CTA, accessibility (mobile patch); backend `?category` and `by_category` |
| Preferences | Separate Marketing and Engagement switches, quiet hours, always-on transactional section | "no saved choice" shown as ON; no consent audit; no disclosure | `*_state` fields; consent audit table and writes; disclosure version; "Not set" UI (patch) |
| CRM compose | Draft, schedule, send now, rich image, destinations, audience preview, send guard | no expected device sends; "unreachable" missing; "(included)" hard-coded | breakdown from the server, mode-aware wording |
| CRM Send Test | Controller and UI existed | **removed on purpose in commit 58a507c** (routes and UI) | not restored; decision needed |
| CRM analytics | By module, language, day, content; opens per content | no totals, open rate, invalid registrations or category breakdown; text said taps are "not tracked" | summary and category cards, corrected text |
| Campaign lifecycle | draft → scheduled → sending → completed / partially_failed / failed / cancelled / expired, audit logs, retry, locks | none | unchanged |
| Automatic promos | Cart nudges with `price_at_add`, upsell, payment reminders (off) | none new | unchanged |
| Operational events | See the matrix in the previous QA report | shop payment failed, order placed, coin redemption/reversal not implemented | decisions needed; no new triggers added |
| Token migration | Old-project tokens kept and never re-sent through the current project | no visibility | preflight report; `otherProjectOnly` in the CRM preview |
| iOS | Shipped build registers FCM tokens (DB evidence) | native setup not in git; Notification Service Extension unproven | handoff README corrected |

## 2. API and database changes (all additive)

| Change | Old clients |
|---|---|
| `GET /notification/my-notification?category=all\|offers\|orders\|rewards\|activity`; each row gains `inbox_category` | parameter optional; extra field ignored |
| `GET /notification/notification-badge?by_category=1` adds `by_category` | without the flag the response is unchanged |
| `GET /notification/preferences` adds `marketing_state`, `engagement_state` (`on`/`off`/`not_configured`), `missing_preferences`, `quiet_hours_default` | ignored |
| `PUT /notification/preferences` accepts `consent_disclosure_version` (`[A-Za-z0-9._-]{1,30}`) | optional |
| RM `POST /audience/preview` adds `unreachable`, `expectedDeviceAttempts`, `otherProjectOnly`, `missingPreferences` | ignored |
| RM `GET /analytics` adds `summary` and `byCategory` | ignored |
| New table `notification_preference_audit`: migration `20261211_04`, new table only, idempotent | saves work without it (logged warning, unaudited) |

The tabs are derived from existing fields (`module`, `type`, `metadata.category`), so no backfill is needed. Their SQL and JS
definitions are checked for agreement on every local module/type combination by `notificationCenter.db.test.js`.

## 3. Staged release (each stage needs its own authorization)

1. **Backend deploy, settings unchanged.** Deploy the code. Run `npm run verify:notification-readiness` on the
   production host and keep the output. Check that inbox, badge and preferences responses are unchanged for the current app.
2. **Audit migration.** Back up first, e.g. `mysqldump --no-data` of the notification tables. Apply
   `20261211_04_notification_preference_audit.sql`. Re-run the preflight: `notification_preference_audit` must show `OK`.
3. **CRM client deploy.** Check the compose breakdown and analytics summary against one known campaign.
4. **Promotional safety settings** (checklist §4a): `NOTIFICATION_MISSING_PREFERENCES=blocked` and
   `NOTIFICATION_DEFAULT_QUIET_HOURS=21:00-08:00` on every process, then restart.
5. **Mobile app release:**
   - apply the patch;
   - get Hindi/Marathi review;
   - build Android and iOS;
   - complete the device QA in `notification-device-qa.md` on authorized test accounts only;
   - release to a staged rollout percentage first.

## 4. Rollback

| Stage | Rollback | Data |
|---|---|---|
| 1, 3 | redeploy the previous build | none written by the new read paths |
| 2 | leave the table; the old code ignores it. Drop it only if the audit history may be discarded | audit rows only |
| 4 | remove both settings and restart | rows saved while `blocked` was on stay OFF (see checklist §4a) |
| 5 | halt the staged rollout; the new app works with the old backend and the reverse | none |

## 5. Decisions needed (not implemented)

- **CRM Send Test:** removed in `58a507c` (UI and routes). Three backend tests still expect it (`rmAssignments.db.test.js` 20, 23, 34).
  Restore the feature, or delete the stale tests.
- **Shop payment failed, order placed, RP Coin redemption/reversal notifications:** no approved
  requirement was found in the repository docs. Order placed is commented out in `checkoutController`.
- **Quiet hours "Off" vs the server default:** a floor that cannot be disabled, or a real off switch.
- **"Not set" after a first save under `blocked`:** the row then exists, so the state shows `off`. The audit records it as
  `first_save`. Should the UI keep showing "Not set" until the employee toggles?
