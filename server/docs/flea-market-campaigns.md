# Flea Market campaigns

## Publish an event

1. In Flea Market operations, schedule the event for each participating company. Assign vendors and stock there if you want to promote event inventory.
2. Open **Marketing Manager → Flea Market → Create campaign**. Set the title, promotion dates and default banner. The promotion can begin before the event.
3. Select companies and at least one current or upcoming schedule for each. **All assigned companies** selects the manager's current list. Adding another company later requires editing the campaign.
4. Choose placements. Home, Shopping, Services and Offers are preselected. A placement with no custom image uses the default banner.
5. Add and reorder sections. Set **Visible to** for company-specific posters, local sellers and products. For local products, enter the exact local seller name to include the product under that seller. Upload logos in the brand or seller details.
6. Preview each company before publishing. Check the location, time, banners and product selection. A cancelled or expired schedule drops out of the employee feed even when the promotion is still active.
7. Open **Analytics** for company and placement counts. Use **Pause** to stop delivery without losing the layout.

## Deployment

The CRM and API use the existing mobile ads schema, marketing company assignments, media storage and employee authentication. The layout is stored in the ad creative JSON. Use the existing marketing mobile offers and campaign channels migrations and the event vendor and product tables defined in `server/flea-market/migrations/20261016_01_event_assignments.sql`. No new campaign table is needed.

Deploy the CRM and API together and release the corresponding React Native changes from the RewardsPlanners repository. The mobile app uses its existing employee ad placements and authenticated Offers WebView. Older clients may open ordinary banner details. The URL carries the ad ID and placement only. The server derives the employee company from the session and rechecks eligibility on each page fetch.

## Release checks

- Sign in with two employees from different targeted companies. Check the appropriate event and company-specific sections on each device.
- Open the same campaign ID with an untargeted employee. The detail API should return 404.
- Tap an onboarded product to open native product details. Tap a local item to check the stall information.
- Pause the campaign or cancel the schedule and refresh the feed. Confirm the banner disappears and a fresh detail request fails.
- Run the marketing Vitest suite, the React Native ads Jest suite and the server mobile ads test. The database integration case runs with `TEST_LOCAL_MOBILE_ADS=1` against localhost using temporary tables.
