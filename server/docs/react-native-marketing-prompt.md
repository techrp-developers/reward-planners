# Codex task | Finish and verify Reward Planners mobile marketing

Work in the React Native project at C:\Projects\RewardsPlanners. Inspect the current implementation, fix confirmed gaps, implement the remaining mobile placements and run tests. Continue through implementation. Give me a final report with actual evidence and remaining blockers. Preserve unrelated work, existing routes, checkout behavior, user sessions and application design.

The canonical CRM and Express project is at C:\Users\dell\Desktop\Backup\react app\reward-react-app. Read server/docs/mobile-backend-readiness.md, server/docs/mobile-offers.md, server/docs/marketing-integration-audit.md, server/routes/mobileAds.js, server/utils/mobileAds.js and server/utils/marketingChannels.js there. Use those files to verify the contract. Do not treat a server copy under the mobile project's src folder as the deployed backend. If the canonical project cannot be read, use the contract below and report any discrepancies. Keep native changes in the mobile repository. If backend work is necessary, document the exact patch required for the canonical repo. Do not run production migrations, publish campaigns or send real messages.

## A. Establish the baseline

Read project instructions and package scripts. Inspect git status where available. Run the existing ads tests before editing. Record existing failures. Confirm whether each item below is already present, working, partial or missing. Extend the current implementation in place.

- src/modules/ads/employeeOffersApi.ts, useEmployeeOffers.ts, queryKeys.ts, useImpressions.ts
- src/modules/ads/AdCard.tsx, AdDetailSheet.tsx, EmployeeAds.tsx, ShoppingAds.tsx
- src/modules/ads/EmployeeOffersScreen.tsx, offersBridge.ts, adNavigation.ts
- src/modules/common/auth/api/axios.ts, auth context and logout paths, src/config/apiConfig.ts
- src/navigation/RootNavigator.tsx, MainLayout.tsx, types.ts, navigationRef.ts and src/bottombar/BottomTabs.tsx
- src/modules/dashboard/dashboard/dashbord.tsx already renders EmployeeAds with the home placement.
- src/modules/ecommerce/screens/homescreen.tsx already renders ShoppingAds. Check the actual placement, list keys, CMS deduplication and visibility.
- src/modules/ecommerce/profile/ProfileScreen.tsx already opens App → EmployeeOffers. RootNavigator registers EmployeeOffers. Retain these paths. Preserve the current bottom navigation. Add a clear Offers shortcut on the dashboard only if an equivalent persistent entry is absent.
- src/modules/common/cms/cmsContentApi.ts, src/modules/common/cms/splash, src/navbar/Navbar.tsx, Navbar_Background.tsx and src/modules/dashboard/header/HeaderComponent.tsx
- src/modules/common/notifications/notificationRouting.ts, pushNavigation.ts, pushPayload.ts and src/modules/dashboard/notification/NotificationAPI.ts
- __tests__/ads/employeeAds.test.tsx, offersScreen.test.tsx and adNavigation.test.ts

Inspect existing feature flags, API origin selection, localization, theme, responsive sizes, query cache, permission and offline behavior. Keep one session and one API client. Use existing components and assets. Avoid adding packages unless the installed stack cannot solve the task.

## B. Verify the backend contract first

Use the employee Axios instance and its authentication refresh. Resolve the existing base URL and avoid duplicating /v1. Requests use employee bearer authentication. Never send CRM role, user ID or company ID to select an audience. GET /v1/employee-offers?placement=home&platform=android uses the same contract for iOS with platform=ios. Query only when the authenticated screen is relevant. Do not request all placements at startup.

The response is a top-level object with ads, channels and wallet. Fields below are illustrative shapes. Use the live contract, without inventing fallback campaign data.

- ads[] has id, creative, ends in Unix milliseconds, saved, soldOut, claimed, redeemed. Claimed and redeemed can be timestamps or null. Preserve the timestamps when dates are needed. The creative carries format, brand, title, description, category, terms, src, media, button, url, sponsored, coupon, festival, campaignType and display controls.
- channels[] has ad_id, kind, source_id, placement, title, src, module, brand, sponsored, festival, ends, url, destination and navigation. Some records also include contentId. Navbar sends color and textColor. Splash sends page, slot, platform, frequency and seconds. A valid color-only navbar may have no title or image.
- wallet[] is populated on the offers placement. It includes code, claimed, redeemed, ends and the original creative. The employee WebView currently renders the wallet. Do not persist codes or duplicate the wallet UI. If native rendering needs wallet data, parse the response explicitly and clear it on session change. Preserve expired and redeemed entries in wallet history only.
- An empty array is a valid result. Ignore individual malformed entries without losing the rest. Display only eligible, in-date records. Server-side company, consent, assignment, birthday, city and stock checks remain authoritative. A paused campaign can leave an issued coupon usable through its original expiry.

Known issues to check and fix with tests:

1. The inspected parseChannel drops navbar colors and splash page, slot, platform, frequency and seconds. Extend LinkedChannel and parsing. Validate the values with the existing CMS types and helpers. Preserve destination and navigation metadata.
2. The inspected in-flight mutation map uses path and body alone. Scope request deduplication and late responses to a stable signed-in account plus a session generation. Never include the bearer token in keys. A pending claim for A must never deliver A's code to B after account switching, even on the same ad. Clear old subscriptions, in-memory results and detail sheets on logout. Cancel stale reads and ignore late writes. Respect existing queryKeys and purge rules.
3. Confirm sponsor labeling. Always mark EXTERNAL_ADVERTISER and explicitly sponsored content. Resolve the older product and service format convention against the current server and CRM. An in-house linked catalogue item alone does not imply sponsorship. Preserve clear labels on paid creatives.
4. Verify that schedule expiry is applied while a screen stays open. Hide expired promotions and restore normal styling immediately using a timer for the earliest applicable end. Revalidate on focus, pull-to-refresh, app resume and session change. Use the existing polling policy for new schedules and pauses. Avoid overlapping timers or repeated requests for the same key.
5. Disambiguate display keys, source deduplication and analytics keys. Two campaigns can reference the same source. Choose the highest-priority eligible copy for a shared slot, preserve the parent ad_id for reporting, and avoid double-rendering an existing CMS item. Do not report clicks on a public CMS item as a targeted ad unless it was actually rendered as the linked campaign.

## C. Implement placements in this order

Keep the original dashboard usable even if marketing fails. Follow the existing theme, language, spacing, accessible touch sizes, safe areas and reduced-motion settings. Provide dark mode and screen reader labels. Never overlay a payment button, route control or mandatory flow.

| Placement | Where to show | Behavior |
| --- | --- | --- |
| home | Existing dashboard EmployeeAds | Preserve points, birthday, navigation, module shortcuts and fitness. Reuse the existing row. Add a compact offer entry, premium banner and prioritized card rail only where needed. |
| offers | Existing EmployeeOffers screen | Verify Discover, search, brands, Saved, My coupons, claim, copy, expiry, redemption and back navigation. |
| shopping | Existing ShoppingAds | Coordinate with promotional banners, featured products, posters and flash sales. Use existing product and campaign landing pages. |
| services | src/modules/services/component/screens/HomeScreen.tsx | Add a service promotion rail near discovery. Preserve booking and existing catalogue offers. |
| travel | src/modules/busbooking/components/screens/BookingHomeScreen.tsx | Use a compact placement below the search area. Avoid seat selection, passenger details and checkout. |
| recharge | src/modules/bbps/component/recharge/ReachargeHomeScreen.tsx | Show deals away from amount entry and payment confirmation. Verify the active screen path first. |
| payment_success | Existing verified success screens | Render below the receipt only after confirmed success. Never show on pending, failure, OTP, processing or retry paths. Preserve receipt actions. |
| rewards | Actual employee rewards landing | Promote eligible redemption opportunities. The wallet and authoritative price remain unchanged. |
| quiz | Existing quiz landing | Offer sponsored quizzes outside timed questions and results submission. |
| fitness | src/modules/step_counter/component/fitness/Dashboard.tsx | Link to supported challenges. Do not change step counts, points or permissions. |
| flea_market | Actual marketplace landing | Show a clearly marked sponsored listing without displacing user listings. |

Trace missing screen locations through the actual navigator. If a placement has no existing surface or an unsupported destination, document it and leave it hidden. Do not invent a fake screen. Build shared placement components rather than separate network stacks. Keep vertically scrolling pages virtualized. Give nested horizontal lists an accurate parent viewport. Avoid empty cards, reserved blank space and duplicate section headers.

Support the existing banner, offer, brand, deal, story, video, product, service, popup, challenge and referral formats. Preserve campaign order. Provide a clear close action for popups and respect the server's caps. Never display a popup over login, permissions, checkout, an active splash or another modal. Pause video offscreen, when unfocused or in background. Start muted, provide controls, and handle broken media gracefully. No automatic rewards for views, taps or completed videos.

## D. Navbar, splash and source precedence

- Pick the highest-priority eligible navbar for the current placement and appropriate module. Use the existing navbar's background layer. Keep original navigation, icons, safe areas and hit targets. Validate colors and image URLs, maintain readable contrast, and apply a protective overlay when needed. Retain the existing navbar until an image loads. Fall back to the independently resolved CMS navbar, then the app default on expiry, screen change, logout, missing assets or error. Never let a home promotion leak onto another module.
- Route kind=splash through the existing splash resolver and display coordinator. Match page, slot, platform, authenticated audience, frequency, duration and expiry. Use stable IDs for frequency and deduplication. Allow one winner per slot. Never render a splash or navbar as an ordinary card. Never block app startup waiting for an optional advertisement.
- Distinguish original public CMS content from targeted copies. Preserve normal CMS behavior if no eligible targeted content is returned. Do not globally suppress a public source because one employee lacks eligibility. For a linked offer, use existing CMS product/service pricing and cart APIs. Never compute a purchase discount locally from a displayed offer.

## E. Navigation, WebView and coupons

1. Extend adNavigation.ts and the app's existing validated navigation helpers. Test product details, service details, featured and flash collections, CMS offers and poster targets against live route names and parameter types. Handle destination.target_route, destination.deep_link and source navigation safely. Support approved routes such as rp://product/{id}, rp://service/{id}, rp://promotion/{id} and rp://offers/{id} only when supported by the installed navigator. Validate positive IDs. Use an appropriate safe fallback for stale or unsupported links. Never pass arbitrary server strings directly to navigation.navigate.
2. For an advertiser HTTPS URL, validate scheme and host and open in the external browser. Reject unsafe schemes, credentials, malformed URLs and unapproved application routes. Never attach employee credentials to an external destination. Preserve notification cold-start, foreground and background handlers. Record notification opens through the existing notification API only for real notification opens.
3. Keep EmployeeOffersScreen and offersBridge. Verify OFFERS_WEB_URL resolves to the same environment as the employee API and the trusted /crm/employee-offers page. The web page emits rp:offers-ready. Use the existing ready listener before page scripts and inject rp:employee-session only after validating the actual first-party origin, exact path, top frame and current session. Reject untrusted navigation and readiness messages. Clear readiness on reload or redirect. Refresh the session after token rotation, clear on logout, and never put tokens or coupon codes in URLs, logs, persisted cache or analytics. Test timeout, retry, offline state, Android hardware back and iOS dismissal. A direct CRM page opened without the employee bridge is not a logged-in employee session.
4. Main card actions use POST /v1/employee-offers/{id}/{action} with no body. Actions are view, click, save, unsave and claim. Disable repeated taps during a request. A successful claim returns code. Refresh relevant feeds and the wallet. Repeat claims return the same code. Show a clear stock or expiry message for conflicts. Employees cannot redeem by calling manager APIs. The manager verifies the code once through Mobile ads & offers.
5. Handle 401 with the existing refresh flow, 403 by clearing restricted content, 404 by removing the unavailable item and 409 by refreshing stock or state. Keep network failures local to the placement. Do not replay claims blindly. No personal data in crash logs or screenshots.

## F. Analytics

- A GET, prefetch, render, preview or list mount is never an impression. Report a view only when at least 50% is visible in the real viewport while focused and active. Account for horizontal clipping, parent scrolling and hidden tabs. Deduplicate re-renders and rapid scrolls. A genuinely visible popup may count once. Do not double-count the Offers WebView's own views.
- For main cards use existing sendOfferAction. For linked cards send POST /v1/employee-offers/{ad_id}/view or /click with JSON containing kind, source_id, placement and platform. Never substitute the catalogue ID for ad_id. Report clicks only for intentional actions. Ignore tracking failures without blocking navigation. Respect the server's 30-second view suppression and linked click suppression. Do not manufacture events for skipped or deduplicated content.
- Server-side paid-order attribution uses the last matching direct linked product click for the employee and company within seven days. The app never sends a conversion, price override or points credit. Push acceptance is not proof of display. Claims and redemptions are server-recorded.

## G. Verification and delivery

Add automated tests before declaring any fix complete. Mock the API boundary and navigation for fixtures. Never fake success in shipping code. Use the project's actual tooling. Suggested PowerShell commands from the native root are below. Check package scripts first and avoid automatic dependency downloads.

```powershell
npm.cmd test -- --runInBand __tests__/ads
node_modules\.bin\tsc.cmd --noEmit --pretty false
node_modules\.bin\eslint.cmd src/modules/ads __tests__/ads
npm.cmd run i18n:check
```

Also run focused tests for changed screens, auth, CMS, notifications and navigation, and lint all other changed files. Run the supported Android debug build if the SDK is available. Verify iOS with a suitable host when available. Clearly separate tests actually run from device checks still pending.

Required acceptance checks:

- Home and shopping render one copy of each eligible creative. An empty, malformed, slow or offline feed leaves the base app functional.
- Two test employees from different companies see the expected difference. Opt-out removes marketing. A late A request after switching to B cannot display A's ad, wallet or claim code.
- A linked channel can expire while the parent stays live. A paused or archived parent stops new distribution. Existing wallet entries follow server validity. Shared CMS fallbacks remain usable.
- Correct Android and iOS platform parameters, accessible navbar fallback, splash frequency, broken image handling, story dismissal and video pause.
- Save, unsave, double claim, sold-out, expired, redeemed and wallet refresh. Test account changes during WebView readiness and token refresh.
- Product and service navigation works from dashboard and module screens. Invalid deep links and external redirects cannot leak the app session.
- A fetch or offscreen card produces zero views. Visible cards, intentional taps and linked channel payloads match the API. Tracking failures do not block the UI.
- No advertisement appears during OTP, login, active checkout or pending payment. No client-side points or price changes.
- Preserve existing tests and diagnose failures. Do not delete tests, suppress type errors or weaken permission checks to obtain a passing run.

Finish with a concise report of the baseline, files changed, placement-by-placement status, backend mismatches, tests and counts, device evidence, unresolved risks and exact remaining work. Include one anonymized example flow from CRM publication through employee visibility and manager redemption if a staging test is available. Do not claim live testing if only fixtures ran.
