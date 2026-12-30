# Reward Planners marketing integration audit

## Operator workflow

In Marketing → Mobile ads & offers, create an in-house or external advertiser campaign.
Enter the festival name when applicable and pick the campaign dates. No festival calendar
or advertiser content is hardcoded. External advertisers carry a Sponsored label.
Select assigned companies, then add any combination of channels. Each linked channel
has a source, an enabled switch and a time window within the campaign. Visual channels
have a placement selector. Push and email deliver to their respective inboxes.
The main creative and coupon have a separate display window and can be turned off.
A coupon already issued remains valid through the parent expiry. Use Results & history
to see channel activity, storefront bookings and lifecycle changes.

Use the linked editor in a new tab to create a banner, navbar, poster, product collection,
flash sale or splash. Refresh sources in the campaign, select the record, and review
its original visibility. **Publishing the original CMS or storefront record can make it
public independently of the marketing campaign.** Company restrictions apply to the
authenticated copy. Do not publish company-confidential material on the public CMS.
Pausing the parent stops targeted distribution. It leaves independent storefront
schedules intact. The mobile preview simulates live placements across assigned campaigns
and does not submit employee events. Actual availability depends on the employee.

Use the push editor to save a draft before linking. Then use Send now or Schedule there.
Sending still requires the existing explicit action, switch, audience checks and policy.
For email, open the channel's draft editor. It resolves the company's recipients and
stores the draft without dispatch. Select that draft and publish the enabled email
channel to queue it for the channel start. Standalone email retains its original behavior.
A communication belongs to at most one parent and cannot be detached to remove its gate.
The original schedule and channel window must overlap. An already sent message cannot
be recalled. A pause is observed at the next worker batch. CRM delivery records and the
worker cadence may place actual dispatch later than the requested start. City and
birthday filters are unavailable for enabled communication channels.

## Verified inventory and boundaries

| Feature | Existing paths and storage | Integration |
| --- | --- | --- |
| Push | client/src/modules/rm/notifications/NotificationManager.tsx, server/app/common/routes/rmNotificationRoute.js, controller/rmNotificationController.js under the same common tree, server/services/Notifications/campaignWorker.js | /api/crm/v1/rm/notifications supports templates, media, audience preview, test, send, schedule, retry, diagnostics and attempts. notification_campaigns stores destinations and recurrence. notification_campaign_recipients, notification_push_attempts, notification_open_events and notification_campaign_audit_logs retain delivery evidence. The linked gate narrows active company scope at activation and delivery. |
| Policy | server/app/common/utils/campaignRules.js, notificationDestinations.js, notificationConsentConfig.js, server/app/common/models/notificationAudienceModel.js | Marketing Managers can manage pushes with the existing send switch. They cannot manage RM assignments or module settings. Customer targeting covers assigned companies, individuals, groups and recent module users. Existing language, consent, quiet-hour, frequency, test-device, destination and retry checks remain in the notification service. |
| Banners, navbar, offers | client/src/modules/products/content_manager/component/ContentForm.tsx and MobileHomePreview.tsx, server/routes/contentRoutes.js, server/models/contentZoneModel.js, server/app/common/controller/cmsController.js | /api/crm/content/entries, /content/resolved/navbar, /content/resolved/:module, /v1/cms/mobile-content and /v1/cms/content/:id/products or /services. content_zone_entries and content_zone_entry_images retain color, images, schedules and targets. The authenticated projection uses a single lead image. The independent CMS retains full galleries, default navbar fallback and motion. |
| Product and service prices | server/app/ecommerce/v1/utils/activeOffers.js, server/app/service/v1/utils/serviceOffers.js, server/routes/contentRoutes.js | Existing content_product_offers, content_service_offers, content_bundle_offers and effective pricing tables remain authoritative for checkout. A mobile coupon is a one-use benefit code, not a price override. No second coupon or product system was created. |
| Featured, flash and posters | client/src/modules/products/vendorManager/featuredProducts, flashSale and poster, server/routes/campaignRoutes.js, server/models/campaignModel.js | /api/crm/campaign/campaigns, /v1/campaign/home, /v1/campaign/list, /v1/campaigns/home/featured. campaigns, campaign_featured_products, campaign_items and campaign_service_items remain independent. Product and service references use eproducts and services. |
| Splash | client/src/modules/products/content_manager/component/splash/SplashScreens.tsx, server/models/splashscreenModel.js, server/controllers/splashscreenController.js | /content/splashscreens/resolved, cms_splashscreen_placements and cms_splashscreen_defaults. Authenticated links respect enabled state, audience, platform and dates. Native must enforce page, slot, frequency and timing with the existing splash controller. |
| Email | client/src/modules/rm/promotions/Promotions.tsx, server/routes/promotionRoutes.js, server/services/promotions/worker.js | /api/crm/manager/promotions, rm_promotions and rm_promotion_recipients. The existing SMTP worker handles delivery. A draft holds a recipient snapshot. It is not a continuously refreshed company directory. |
| Calendar, billing | client/src/modules/marketing/MarketingHome.tsx, server/routes/marketingRoutes.js | /api/crm/auth/marketing/overview includes mobile campaign and channel schedules. marketing_sponsorships retains fixed-price storefront bookings. Results shows linked fees separately to avoid adding them twice to marketing_mobile_ads. No automatic reconciliation of manually duplicated invoices. |
| Festival workflow | client/src/modules/marketing/MobileAds.tsx, CampaignChannels.tsx, server/utils/marketingChannels.js | The existing seasonal campaign enum did not constitute a festival workflow. Festival and campaign type are now properties of the existing creative JSON. Each campaign supports one source per channel kind, including collections with many products. |

## Deployment and API contract

Apply marketing_mobile_offers.sql if missing, then marketing_campaign_channels.sql from
server/migrations before restarting the API and workers. The second script adds only
marketing_ad_channels, marketing_ad_audit and marketing_ad_events. The first stores links,
the second records authenticated owner, action, revision, scheduling and company details,
and the third records linked view and click events. No existing tables are dropped or
rebuilt. Existing mobile campaigns lacking channel metadata remain single-card campaigns.

All manager paths below are relative to /api/crm/auth/marketing/mobile-ads and require
the authenticated Marketing Manager. Existing POST / accepts creative.campaignType
(IN_HOUSE or EXTERNAL_ADVERTISER), creative.festival, creative.cardEnabled,
creative.cardStarts, creative.cardEnds and a channels array. Each row includes kind,
source_id, placement, enabled, starts and ends in Unix milliseconds. A saved campaign's
revision is required for edits.

| Method and route | Result |
| --- | --- |
| GET /sources/:kind?search= | Source picker for banner, navbar, offer, splash, poster, flash, featured, product, service, push or email. Push and email must be owned by the current manager. |
| GET /preview?placement=home&platform=ios | Live linked creative preview for the signed-in manager. No analytics writes. |
| GET /:id/history | Last 100 audit entries for a campaign owned by the caller. |
| GET /:id/results | Linked views, clicks, provider acceptances, recorded opens, failures, email counts, bookings and paid order attribution. |

GET /v1/employee-offers?placement=home&platform=android returns the existing ads and
wallet plus channels. The /api/crm/v1/employee-offers alias serves the mobile web page.
Use employee bearer auth. Each linked item carries ad_id, kind, source_id, placement,
ends, src and applicable navigation or destination information. Never treat a feed read
as an impression. POST /v1/employee-offers/{ad_id}/view or /click for a linked item
with its kind, source_id, placement and platform in JSON. Send a view only when visible.
An empty body retains the original main-card event behavior. Repeated linked events
are suppressed for 30 seconds for views and one second for clicks per user and source.
The reports distinguish provider acceptance from device display. Product conversion
counts distinct paid, non-cancelled orders after the last matching direct product click
by that employee and company within seven days. This is attribution, not causal proof.
It excludes generic brand, service, flash and collection clicks.

## React Native handoff

The separate project at C:\Projects\RewardsPlanners already calls /content/resolved/navbar
and /content/resolved/:module in src/modules/common/cms/cmsContentApi.ts, and
/content/splashscreens/resolved in src/modules/common/cms/splash/splashApi.ts.
src/modules/dashboard/notification/NotificationAPI.ts reports notification opens to
/v1/notification/:notification_id/opened. A later mobile handoff inspection confirmed an
existing src/modules/ads implementation, the EmployeeOffers route in RootNavigator,
and dashboard and shopping imports. Inspect the current implementation before changing
it. No files were changed in that project as part of this CRM audit.

Follow the [native Codex handoff](react-native-marketing-prompt.md) to verify and extend
the authenticated feed on relevant screens. Apply the highest priority
eligible navbar as background only, retain accessible controls and readable text, and
restore the normal CMS design on expiry, logout or error. Reuse splash frequency and
page/slot checks, deduplicate shared creatives, and route validated targets through
the existing navigator with a safe fallback. Record visibility and taps on device.
Test Android and iOS with consent revoked, cross-company accounts, expired sessions,
background/resume, offline fallback and an actual configured push device. See
mobile-offers.md for the optional employee WebView bridge.

## Verification

The database test in server/tests/mobileAds.test.js starts an HTTP router with
simulated identities and session-private MariaDB tables. It verifies filtering,
ownership, schedules, platform, disabled links, audit history, view/click writes,
purchase attribution, email queueing, pause, archive, stock and one-time redemption.
Set TEST_LOCAL_MOBILE_ADS=1 to run it against local MariaDB. No production campaign
or live employee send is required. Worker tests use simulated providers. No real
Firebase, SMTP, CDN upload or device delivery is implied by these checks.

### Local verification results

- 245 selected backend tests passed with external Firebase delivery disabled. The suite
  includes the MariaDB router lifecycle, campaign permissions, send policies, recipient
  revalidation, CMS, featured products, splash, destination and email tests.
- 125 frontend tests across 21 files passed with a 20-second test timeout. The first
  run exposed a dialog initialization error, a stale case-sensitive sidebar assertion
  and a send confirmation test that exceeded the default timeout.
- All eleven source lookup queries executed against the local schema. The three
  existing mobile tables and three new integration tables were present.
- ESLint passed on the checked marketing, email, entry point and splash test files.

### Operational limitations

Channel start and end times constrain delivery. They do not publish a draft CMS
entry or authorize a notification send. The calendar displays these windows alongside
the original records, so the calendar row count is not a unique campaign count.
An advertiser name is still a campaign field. No advertiser directory, payment
gateway, automatic points payout or native checkout discount was added.
Recheck a held email's recipient list before publication if employment changes
have occurred since drafting. The worker checks company access at dispatch.
