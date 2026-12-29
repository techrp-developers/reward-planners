# Reward Planners mobile offers

## Start a campaign

Use the existing Marketing Manager account and its assigned companies. Apply
`server/migrations/marketing_mobile_offers.sql` and then
`server/migrations/marketing_campaign_channels.sql` after the existing marketing manager schema.
Restart the API and workers and deploy the updated CRM build. See the
[campaign integration audit](marketing-integration-audit.md) for linked channels and messaging.

Open **Marketing → Mobile ads & offers → Create campaign**. Choose a format, add the
creative and terms, select placements and assigned companies, then publish or schedule.
There is no approval queue. Choose Offers for the employee web page. Choose Home or a
module separately for native placements. The campaign calendar includes mobile campaigns.

A campaign uses local browser time in the editor and Unix milliseconds in the API.
Daily limits and birthday months use India time. Zero stock limit means unlimited claims.
Use **Preview mobile app** for a simulation of your live campaigns by placement.
It combines companies and does not record views, claims or redemptions.

Enter the employee's 16-character code in **Redeem an employee coupon** only when
providing the benefit. Each code can be used once. Claiming is limited to one code per
employee, company and campaign. Pausing or archiving stops distribution. Existing
coupons remain valid until expiry while the employee and company assignment stay active.
The codes belong to Reward Planners and are not merchant checkout codes.

## Employee app integration

The native project already registers EmployeeOffers and has a src/modules/ads module.
Start with the [native Codex handoff](react-native-marketing-prompt.md) and the
[backend readiness checklist](mobile-backend-readiness.md). For the existing WebView
integration, verify the Offers entry opens the trusted
HTTPS app origin at `/crm/employee-offers`. Serve this route using the CRM SPA fallback.
Before page scripts run, register a listener for the page's `rp:offers-ready` event.
Once ready, the trusted native host can send the existing employee access token in memory.

```js
window.dispatchEvent(new CustomEvent("rp:employee-session", { detail: accessToken }));
```

Use the host's safe JavaScript value serialization. Only inject on the verified first-party
origin and path. Open advertiser destinations outside the authenticated WebView.
Never put the token in a URL, local storage or logs. Send the event again on token
refresh and send an empty string on logout, then close the WebView.
The employee page calls the same API through `/api/crm/v1/employee-offers`.

## Native placements

Use the employee bearer token for all requests. Call
`GET /v1/employee-offers?placement=home` with one of
`home`, `offers`, `shopping`, `services`, `travel`, `recharge`, `payment_success`,
`rewards`, `quiz`, `fitness` or `flea_market`. Never insert a promotion during payment.
The server resolves the employee, active company, current assignments, consent,
optional default-address city and birthday month. Do not send customer or company IDs.

Render the returned `ads` in priority order. Each item includes `id`, `ends`, `creative`,
`saved`, `soldOut`, `claimed` and `redeemed`. Use `creative.src` for the CDN asset,
`creative.url` for the HTTPS destination and label sponsored, product and service
placements as Sponsored. Hide empty sections. Only the offers feed includes wallet
entries with claim codes, including previous redemptions and expired coupons.
Do not cache the feed across users. Refresh when the screen resumes.

Send POST requests to `/v1/employee-offers/{id}/{action}` with no body.

| Action | When |
| --- | --- |
| view | At least half of the card is visible. Repeat views within 30 seconds are ignored. |
| click | Employee opens offer details. |
| save / unsave | Employee changes a bookmark. |
| claim | Employee requests a coupon. Repeated claims return the same code. Refresh the wallet. |

Use the host app's existing login refresh flow on 401, remove unavailable offers on
404, and refresh stock on 409. Link challenges and referrals to the activity that
verifies eligibility and grants rewards. Campaign interactions never mutate points.

## Local verification

Run `node --test server/tests/mobileAds.test.js server/tests/marketingManager.test.js`.
Set `TEST_LOCAL_MOBILE_ADS=1` to include the local MariaDB lifecycle test. It uses
session-only temporary tables and simulated authentication. Run
`npm test -- src/modules/marketing` in the client directory for UI coverage.
