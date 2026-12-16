# Notification Center and preferences: mobile patch

`notification-center.patch` was made against the RewardsPlanners mobile repo at
`4fecd94` (branch `sahil-test-`). `git apply --check` passes on that commit. It was built and
tested in a separate clone; the mobile repository itself was not modified.

```
cd <RewardsPlanners>
git apply --check <path>/notification-center.patch
git apply <path>/notification-center.patch
npx tsc --noEmit
npx jest __tests__/push __tests__/languagePreference.test.tsx
```

Results in the clone: `tsc` reports 0 errors, the same as the base commit. Jest: 122 tests pass across the push
suites and the language test, including 6 new tests. No native files are touched, so no `pod install`
or Gradle change is needed. An Android or iOS build was **not** run.

## What it changes

| File | Change |
|---|---|
| `NotificationAPI.ts` | `getMyNotifications({ category })`. New `getNotificationBadgeByCategory()`; the bell keeps `getNotificationBadge()`, because React Query passes its context as the first argument. Preference fields `marketing_state`, `engagement_state` and `quiet_hours_default`, derived from `stored` on older backends. `CONSENT_DISCLOSURE_VERSION` |
| `Notification.tsx` | Tabs **All / Offers / Orders & Services / Rewards / Activity** with unread count per tab. `before_id` paging inside the selected tab. Switching tabs keeps the cards visible under the refresh indicator. A CTA label (Explore offer / View details / View rewards / Open) shows only when the card has a destination. Screen-reader label and hint on every card; tabs use `accessibilityRole="tab"` with a selected state. Empty state per tab. Mark-as-read, mark-all and delete keep the tab counts in step |
| `NotificationSettings.tsx` | A switch with no saved choice shows **"Not set yet"**. Consent disclosure text under the switches. Every toggle sends `consent_disclosure_version`, which the server stores in its consent audit. The server default quiet-hours window is labelled **Default** |
| `locales/{en,hi,mr}/notifications.json` | 19 new strings. **The Hindi and Marathi text is a draft and needs native-speaker review before release** |
| `__tests__/push/*` | Tabs and per-tab paging, the older-backend fallback, the CTA and screen-reader labels, the not-set state, the disclosure, and the default quiet-hours label |

## Compatibility

- **New app, old backend:** `?category` and `by_category` are ignored. Every tab shows every row, unread
  counts per tab are hidden, and the switches use `stored`. Nothing breaks.
- **Old app, new backend:** the new fields are ignored and behaviour is unchanged.
- **Disclosure wording:** if `consentDisclosure` changes, bump `CONSENT_DISCLOSURE_VERSION` so the audit
  records which wording each employee agreed to.

## Already in place (verified, not changed)

- **Dashboard bell** (`HeaderComponent`) and **module navbar bell** (`Navbar`): they appear on different screens
  and share one React Query entry `['notification','badge']` (staleTime 60 s). They refresh by invalidation on push,
  read and delete. There is no polling.
- **Inbox:** pull-to-refresh, cursor paging, de-duplication by `notification_id` (the push carries the same
  id), the error/retry state, deep-link routing and open-event reporting.
