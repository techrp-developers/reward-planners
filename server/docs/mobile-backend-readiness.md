# Reward Planners | Backend readiness for the native Offers release

Use this checklist in the React CRM and Express repository. The [React Native implementation prompt](react-native-marketing-prompt.md) is for the separate mobile project. This is a release checklist. It does not deploy anything or send messages.

## 1. Before connecting a phone

1. Identify the real API host used by the mobile build. Confirm its environment with the backend owner. The React Native folder also contains a server copy. The implementation audited here lives in this repository's server directory. Verify the running server includes the employee route in server/app.js and the matching workers. Do not copy an entire server tree across projects.
2. Use a local or staging database and dedicated test employee accounts. Confirm which database the running service actually uses. Do not display passwords or tokens. On a physical phone localhost points to the phone. Use the team's existing reachable development API configuration or HTTPS staging origin.
3. Run the following read-only checks through the project's database client. The local database was already migrated during implementation. Other environments need separate verification.

```sql
SELECT DATABASE(), VERSION();
SELECT table_name
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_name IN (
    'marketing_company_access', 'marketing_sponsorships',
    'marketing_mobile_ads', 'marketing_mobile_targets', 'marketing_mobile_activity',
    'marketing_ad_channels', 'marketing_ad_audit', 'marketing_ad_events',
    'notification_campaigns', 'notification_campaign_recipients',
    'notification_open_events', 'notification_preferences',
    'rm_promotions', 'rm_promotion_recipients', 'content_zone_entries',
    'cms_splashscreen_placements', 'campaigns', 'eproducts', 'services'
  )
ORDER BY table_name;
SHOW COLUMNS FROM eusers LIKE 'role';
SHOW INDEX FROM marketing_mobile_activity;
```

4. If the manager baseline is missing, review server/scripts/migrate-marketing-manager.js before using the normal migration process. It can alter pre-existing role and CMS enums. If the mobile tables are missing, apply server/migrations/marketing_mobile_offers.sql followed by server/migrations/marketing_campaign_channels.sql through the authorized migration process. Both scripts create missing tables. They do not repair the columns or indexes of pre-existing tables. Compare SHOW CREATE TABLE with the files for schema drift. Never drop or recreate populated tables.
5. Deploy the matching Express API and restart the existing notification and email workers after the schema is ready. Deploy the matching CRM build. Check the reverse proxy forwards /v1/employee-offers and its child paths, preserving Authorization. The CRM alias /api/crm/v1/employee-offers is for the employee web screen. Its authentication also requires an employee token.
6. Confirm media upload and CDN settings, worker heartbeat, Firebase readiness, SMTP availability, current send switch and test-device allow-list. Missing provider credentials should leave messaging unavailable. Do not relax any controls for testing. The native feed can be tested without sending a push or email.

## 2. Code ownership

| Purpose | Authoritative files |
| --- | --- |
| Employee and manager routes | server/app.js, server/routes/marketingRoutes.js, server/routes/mobileAds.js |
| Channel resolution, eligibility and validation | server/utils/marketingChannels.js, server/utils/mobileAds.js, server/app/common/middlewares/auth.js |
| Push | server/app/common/routes/rmNotificationRoute.js, server/services/Notifications/campaignWorker.js |
| Email | server/routes/promotionRoutes.js, server/services/promotions/worker.js |
| Manager editor and results | client/src/modules/marketing/MobileAds.tsx, CampaignChannels.tsx, MarketingHome.tsx |
| Web reference UI | client/src/modules/marketing/EmployeeOffers.tsx and mobileAd.ts |
| Deeper audit | [Existing modules and integration boundaries](marketing-integration-audit.md) |

The mobile app uses only employee-facing APIs. Never ship CRM credentials, approval logic, a redemption endpoint for employees or SQL in the app.

## 3. Make one controlled test campaign

Use a verified Marketing Manager assigned to a test company A. Use employee A1 with marketing consent, another employee A2 for stock tests, and an employee B1 from an unselected company. Both companies and the employee records must be active. Keep sample dates relative to the test clock.

1. Open /crm/marketing/mobile-ads. Create an in-house campaign with a unique test name, a short description, clear redemption instructions, and coupon stock 1. Set the parent start five minutes in the past and end tomorrow. Set the main card to Home and Offers. Choose company A only. Leave city and birthday empty. Save a draft first.
2. Verify absence in the authenticated feed. Publish directly, without an approval step. Verify A1 sees the card, B1 does not, and no impression has been recorded merely by requesting the feed.
3. Link an approved visible product and an existing staging navbar. Set their placement to Home. Pick a start and end inside the parent dates. Verify these appear in channels, separate from the main card. Disable one channel, expire another and verify each disappears independently. The manager preview aggregates across companies and cannot prove employee eligibility.
4. Test an external advertiser with a Sponsored label. For a festival campaign, enter a name and dates, select existing banner, poster, offer and splash records, and verify their own published windows overlap. Use non-confidential test artwork. Public CMS publication has a separate audience. Disabling a link never unpublishes the original.
5. Only for authorized provider tests, use a test push device and a controlled test mailbox. Save a push draft, link it, then use the existing test action. A live send or schedule requires its own explicit authorization. The linked email editor holds its draft until the enabled parent is published. Publishing that parent can queue mail. Do not link live recipients to a test. Recheck the email recipient snapshot before activating.
6. Pause, resume and archive the fixture. Confirm the audit history. Do not delete existing campaigns. A claimed coupon retains its original parent expiry while eligibility and company access remain valid. Treat marketing opt-out separately from wallet access.

## 4. Probe the employee API

Use an existing test session or an API client with secret masking enabled. The following PowerShell example assumes the process already has a trusted staging origin and a short-lived employee access token. Do not paste secrets into a prompt, source file or shell history. It prints only counts.

```powershell
$origin = $env:RP_STAGING_ORIGIN
if (!$origin -or !$env:RP_TEST_EMPLOYEE_TOKEN) { throw 'Set the staging origin and test employee token securely.' }
$headers = @{Authorization = "Bearer $env:RP_TEST_EMPLOYEE_TOKEN"}
$root = "$($origin.TrimEnd('/'))/v1/employee-offers"
$feed = Invoke-RestMethod -Method Get -Uri "$($root)?placement=home&platform=android" -Headers $headers
[pscustomobject]@{Cards = $feed.ads.Count; Linked = $feed.channels.Count; Wallet = $feed.wallet.Count}
```

Repeat with placement=offers for wallet checks, platform=ios for platform-specific links and a fresh session for B1. Never put a bearer token in a URL. Claim only the dedicated stock fixture via the UI. Verify its code is returned again on duplicate claim and stock is unavailable to A2. Redeem once from the manager dashboard and verify a second attempt is rejected. Inspect results without printing the code.

| Observation | Check first |
| --- | --- |
| 404 on the entire route | Running server version, proxy path and duplicate /v1 prefixes |
| 401 or 403 | Employee session, active employment, selected environment and refresh behavior |
| 200 with empty arrays | Assignment, consent, parent and source windows, module placement, device platform, daily cap, city, birthday, source visibility |
| Card present, linked content absent | Channel enabled flag, source publication, channel dates and exact placement. Splash also checks platform and audience. |
| Link works in preview only | The preview uses manager identity and bypasses employee-specific filtering |
| 409 on claim or save | Re-fetch stock or the latest campaign revision. Do not retry indefinitely. |
| Banner visible after ad pause | Check whether the independent public CMS is rendering the original record |
| Push accepted but not opened | Provider acceptance, device receipt and recorded opens are distinct events |
| Missing product conversion | A direct linked product click must precede a matching qualifying paid order by at most seven days |

## 5. Before release

From the repository root in PowerShell, run the existing focused tests. The local database test uses temporary tables, simulated identities and a local-only database guard. Inspect any local environment overrides before enabling it.

```powershell
$env:TEST_LOCAL_MOBILE_ADS = "1"
try {
  node --test server/tests/mobileAds.test.js server/tests/marketingManager.test.js server/tests/rmPromotions.test.js server/app/common/tests/rmAssignments.test.js
} finally {
  Remove-Item Env:TEST_LOCAL_MOBILE_ADS -ErrorAction SilentlyContinue
}
Set-Location client
npm.cmd test -- src/modules/marketing --testTimeout=20000
node_modules\.bin\tsc.cmd --noEmit -p tsconfig.app.json
```

Keep staging evidence separate from unit tests. Record the build, environment, anonymous fixture labels, dates, observed status codes and aggregate counts. Never log personal addresses, identifiers, coupons or tokens. Roll out the mobile UI behind an existing feature flag if available. If a regression occurs, disable the new placement or pause its campaign, leave the original CMS intact, and revert the release through the normal deployment process. Preserve coupon history and audit records.
