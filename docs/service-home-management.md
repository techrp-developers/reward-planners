# Service Home Screen Management — implementation report

Status: built and verified on local `rewardplanners_db` (2026-12-02). Not deployed, not committed. No services were published. The React Native repo was read for compatibility, not changed. Mobile handoff: [service-home-mobile-integration.md](service-home-mobile-integration.md).

## 1. Audit — what existed

| Area | Finding | Decision |
|---|---|---|
| Customer API | `GET /v1/service/home` returns `data`: active `service_home_sections` with items (services: lowest-price variant; banners via `service_banners`). | Kept byte-for-byte; `layout` added beside it. |
| Installed app | `HomeScreen.tsx` hard-codes section order. Components look up sections by key: `home_banners`, `quick_services` (Quick Picks), `popular_services` (Most Booked), `exclusive_offers`; `featured_services` is used on service details. Explore Services reads `/category/all-categories`; Popular Offers reads `/service-bundle/`; promotional/offer banners read the CMS. A static `Banner` component shows images bundled in the app. | Existing keys kept (renaming would break installed apps). New keys only for new sections: `explore_services`, `popular_offers`, CMS placements. |
| `service_home_sections` / `_items` | No activity flag, schedule, category/variant/bundle reference or overrides on items; `item_type` had `bundle` but no `bundle_id`. Banner items were stored with `item_type='service'`. | Additive columns; banner rows keep `item_type='service'` for legacy readers. |
| `service_banners` | No schedule, publication state or CTA; banner section did **not** check `is_active`. Push notifications link to banners by ID. | IDs preserved; schedule/publication added and enforced. |
| CMS | `content_zone_entries` / `_images`, zones `promotional_banner`, `brand_promotional_banner`, `offers_banner` for `module='service'`; resolved by `contentController.getResolvedZones`. All three local service entries expired in October. | Resolver reused as-is; nothing copied. |
| Bundles | Listing shows `bundle_price` (₹2,999 / ₹6,499) but checkout charges the sum of item prices (₹3,800 / ₹12,050). | Home shows the checkout amount; listed price exposed separately. **Blocker below.** |
| Campaigns | No `module='service'` campaigns exist locally. | Campaign targets supported; selector shows service campaigns only. |
| Legacy admin endpoints | `POST/PUT/DELETE /v1/service/home-sections*` (vendor_manager, admin) write tables directly; nothing in the dashboard calls them. | Documented; should be retired (they bypass draft/publish and are overwritten on next publish). |

## 2. Database (migration `server/migrations/20261202_01_service_home_cms.sql`, additive)

| Table | Change |
|---|---|
| `service_home_sections` | `subtitle`, `renderer_key`, `source_type` (manual / auto_ranked / cms / all_active), `max_items`, `show_see_all`, `see_all_target`, `cms_zone`, `start_at`, `end_at`, `layout_config` (ranking), `updated_by`, `updated_at`; `section_type` enum widened |
| `service_home_section_items` | `category_id`, `variant_id`, `bundle_id`, `campaign_id`, `display_name`, `subtitle`, `image_url`, `background_color`, `background_config`, `cta_text`, `is_active`, `start_at`, `end_at`, `updated_at`; `item_type` enum widened |
| `service_banners` | `redirect_ids` (multiple services), `cta_label`, `start_at`, `end_at`, `publication_status` (default `published` so current banners stay live), `text_in_artwork`, `updated_by`; `redirect_type` enum widened (service_category, variant, services, campaign) |
| `service_home_layout_versions` (new) | Draft / published / superseded / discarded snapshots with version number, creator, publisher, timestamps |

All actions are audited in `service_manager_audit_logs` (`home_layout`, `service_banners`). Seeding creates version 1 from the live configuration plus the sections the app already shows from other sources (all active categories, all active bundles, CMS placements), in the app's current order.

## 3. How it works

- **Draft → validate → publish.** The dashboard edits one draft (optimistic token against concurrent managers). Publishing re-validates every destination, then in one transaction writes the draft into `service_home_sections` / `_items` (existing IDs updated, new rows inserted, removed items set `is_active=0`, nothing deleted) and records the next version. Customers only ever see published data.
- **Restore.** Restoring copies an old snapshot into the draft; publishing it runs today's validation and today's prices.
- **Resolution** (`utils/serviceHomeResolver.js`). Loads every referenced service, variant, category, bundle, banner and campaign in a fixed number of batch queries. It drops anything that's draft, archived, inactive, out of schedule, expired or invalid, and omits empty sections.
- **Pricing.** Every price comes from `servicePricing.quoteLine` (Service Master) plus the existing live-offer lookup. Bundles use checkout's basis: the sum of bundle item prices, or the live bundle offer. No price is stored in the layout.
- **Most Booked automatic mode.** Counts paid orders in 7/30/90 days with eligible statuses only, with exclusions and manual pins. No synthetic counts.
- **Sections and renderers.** Only registered types (`utils/serviceHomeRegistry.js`) can be added, one per key.
- **CMS.** The existing resolver output is passed through as `content`. Service Manager controls placement, heading, limit and visibility. Vendor Manager keeps ownership of artwork, schedule, targeting and publishing (no write route exists in Home management).
- **Cache.** In-process, 60 s (`SERVICE_HOME_CACHE_SECONDS`). Cleared on layout publish, banner changes and any Service Manager write (catalogue, pricing, Service Master publish). Response is not user-specific, so sharing is safe.

## 4. Files

Server (new): `utils/serviceHomeRegistry.js`, `utils/serviceHomeResolver.js`, `utils/serviceHomeCache.js`, `models/serviceHomeModel.js`, `routes/serviceHomeRoute.js`, `scripts/migrate-service-home-cms.js`, `migrations/20261202_01_service_home_cms.sql`, tests `serviceHome.test.js`, `serviceHome.db.test.js`.
Server (modified): `routes/serviceManagerRoute.js` (mount + cache clearing), `routes/serviceRoute.js` (See All route), `controllers/serviceController.js` (`layout`, See All), `models/serviceModel.js` (legacy query honours item/section activity, schedules, banner publication), `tests/managerRoute.test.js`, `package.json`, `.env.example`.
Client (new): `serviceManager/home/HomeScreenPage.tsx`, `home/homeApi.ts`, `__tests__/HomeScreen.test.tsx`. Modified: `App.tsx`, `ServiceSidebar.tsx` (Home Screen Management group), `serviceManager.css`.

Dashboard routes: `/service/home/layout`, `/banners`, `/explore`, `/quick-picks`, `/most-booked`, `/popular-offers`, `/promotions`.

## 5. Manager API (`/v1/service-manager/home`, roles service_manager + admin)

| Method & path | Purpose |
|---|---|
| `GET /config` | Registry, published and draft snapshots, labels with live state |
| `PUT /draft` `{snapshot, token, reason?}` | Save draft (structure validated; array order = display order) |
| `POST /draft/validate` · `POST /draft/discard` · `POST /publish {reason, token}` | Validate, discard, publish (422 with actionable errors) |
| `GET /preview?state=draft\|published` | Resolved customer view + hidden-item diagnostics |
| `GET /versions` · `POST /versions/:id/restore {reason, replace_draft}` | History and restore-to-draft |
| `GET/POST /banners`, `PATCH /banners/:id` (multipart image), `PATCH /banners/reorder {ids}`, `POST /banners/:id/publish\|unpublish\|archive` | Banner library |
| `POST /media` (image, kind=icon\|artwork\|banner) | Upload item artwork (WebP via existing R2 uploader; size checks) |
| `GET /search/services\|variants\|categories\|bundles\|campaigns` | Searchable selectors with live state |
| `GET /cms` | Read-only Vendor Manager entries and the entry currently resolved per zone |

## 6. Before and after (`GET /v1/service/home`, local)

- **`data`:** same five sections, and each section is identical when matched by key. The array order follows the seeded layout order; installed apps look sections up by key, so nothing visible changes.
- **`layout` (new):** version, published time, and ordered sections:
  - `explore_services` (6 categories)
  - `home_banners` (5)
  - `popular_services` (3)
  - `quick_services` (6)
  - `exclusive_offers` (4)
  - `popular_offers` (2)
  - CMS placements are omitted because no live CMS content exists.

## 7. Tests

| Suite | Result |
|---|---|
| `serviceHome.test.js`: legacy keys, renderer allowlist, item/target rules, limits, colours, schedules, ranking config, banner destination revalidation (draft service, inactive category/bundle, expired campaign), external URL allowlist, cache sharing/invalidation, additive migration | 8/8 |
| `serviceHome.db.test.js` (local DB, `SERVICE_HOME_DB_TEST=true`): draft doesn't change customers; invalid target blocks publish; reorder/hide/exclude draft service and inactive bundle; no duplicates; engine pricing parity and no internal references; banner create → publish gate → expiry suppressed in both responses → reorder; ranking equals real paid-order counts; restore returns the original layout | 7/7 |
| `managerRoute.test.js` (+2): anonymous 401 and vendor-manager 403 on every home route; no CMS write route | 9/9 |
| Full service regression including P0 cart/checkout/wallet suite (with the deleted `20261117_*` files temporarily restored) | 103/103 |
| Client: type check, ESLint, Service Manager vitest including `HomeScreen.test.tsx` (reorder saves order; enquiry-only preview never shows ₹0) | 16/16 |

Each run of the DB test publishes and then restores, adding about 4 versions to local history (local layout is at version 15).

## 8. Deploy

1. Back up `service_home_sections`, `service_home_section_items`, `service_banners`, `service_categories`.
2. Apply `20261202_01_service_home_cms.sql`. It requires Service Master migrations `20261201_01/_02`.
3. Seed version 1 from the live configuration (`npm run migrate:service-home -- --apply --actor <admin user_id>` locally; on staging/production run the seed through the same model after the reviewed SQL).
4. Deploy server and dashboard. Set `SERVICE_HOME_ALLOWED_URL_HOSTS` if external banner links are needed.
5. Compare `GET /v1/service/home` `data` with the pre-deploy capture by key.

## 9. Rollback

- **Content:** History → restore a previous version → publish, or unpublish or archive individual banners.
- **Code:** old code ignores the new columns. Legacy `data` keeps working because all existing rows stay active, and seeding doesn't change item activity.
- **Schema:** drop the new table and columns only after code rollback. Re-check banner `publication_status` (default `published`) before dropping.
- **Local backup:** `server/backups/service-home-pre-20261202-124415.sql`.

## 10. Final corrections (2026-12-02, second pass)

| # | Correction | Where |
|---|---|---|
| Layout | Figma order: Main Banners → Explore Services → Quick Picks → Most Booked Services → Popular Offers. Exclusive Offers and the three CMS placements are kept but switched off, for managers to enable and position. Keys unchanged. Titles: "Quick Picks", "Most Booked Services". See All on both, pointing to their own sections. 3 columns on Explore Services and Quick Picks. Most Booked uses manual selection. Loans (category 7) removed from Explore Services only; the category and its records are untouched. Published **locally** to produce the real responses (local version 24; earlier versions are in History). | data (local) |
| Columns | `layout_config.columns`, validated per renderer (`column_options: [3]`), returned as `section.columns`; selectable in Section settings | `serviceHomeRegistry.js`, `serviceHomeModel.js`, `serviceHomeResolver.js`, `HomeScreenPage.tsx` |
| See All | The section must exist in the layout; other destinations are checked as live at publish, re-checked at resolve time, and switched off when invalid | same |
| Preview | Rectangular Explore tiles, circular Quick Picks, coupon-style Most Booked cards (tear line with notches, price strip, CTA), horizontal bundle cards with label pill and From price | `HomeScreenPage.tsx`, `serviceManager.css` |
| Bundle pricing | New **Service Manager → Bundle Pricing** page and API (`GET /v1/service-manager/bundles/pricing`, `PATCH /bundles/:id/pricing`). For each bundle it shows the listed price, the checkout charge and the individual total, and flags mismatches. Reconcile modes: use the checkout amount, split an approved total across the items, or set item prices. Each change needs a reason, an approval reference and confirmation for live bundles, and is audited. **No price was changed.** | `serviceBundlePricingModel.js`, `BundlePricingPage.tsx` |
| Legacy duplicates | The legacy query picks exactly one variant per item: the manager's chosen `variant_id`, else the lowest-priced active variant (ties → lowest id). Quick Picks went from 11 rows to 6, Featured from 4 to 3; item fields unchanged | `serviceModel.js` |
| Legacy endpoints | Audit found no callers of the `/v1/service/home-sections*` writes in this repo, the mobile app or `rewardApp`. POST/PUT/DELETE now return `409 HOME_LAYOUT_MANAGED` after authentication and log each attempt. GET is unchanged; original handlers are kept, so the change is reversible | `serviceRoute.js` |
| Migrations | The four `20261117_*` files are restored permanently from `33615bd^`. The old runner reports 0 pending, and the P0 suite runs without workarounds | `server/migrations/` |
| Cache scope | The CMS resolver isn't audience-specific (module, zone, publication, schedule, priority only), so one public cache is correct. The code notes that personalised CMS content would need a separate authenticated response | `serviceHomeCache.js` |
| Cache freshness | Cleared after successful writes on Service Manager, Vendor Manager CMS (`/content`), campaigns (`/campaign`) and the service catalogue routes (category, service, variant, bundle, banner, service-campaign; cart and orders excluded). Each entry expires at the next campaign, CMS, banner, section or item start/end, so scheduled changes happen on time; otherwise after 60 s | `routes/indexRoute.js`, `app/service/v1/routes/indexRoute.js`, `serviceController.js` |

The 38 imported services are unchanged: 20 draft variants, 18 staged price changes pending, and 15 matched variants still on legacy prices.

## 11. Remaining blockers and decisions

1. **Bundle prices: business decision needed.** Each bundle item is priced at its normal individual price, so checkout gives **no bundle discount**: customers pay ₹3,800 / ₹12,050 while the listings advertise ₹2,999 / ₹6,499. Approve the intended prices, then apply them on the Bundle Pricing page.
2. **Publishing this layout in production hides Exclusive Offers** in installed apps (the section is off, so `data` omits it). Turn it back on first if it should stay visible.
3. **Figma screenshots** weren't attached. The preview follows the written description; check it against Figma.
4. **The mobile app must adopt `layout`** for manager-controlled order and visibility (see the handoff).
5. **No live service CMS content** exists (all entries ended in October), so the promotional placements are empty.
6. **Loans launch:** if approved, add category 7 back to Explore Services and publish.
7. **FP015 and FP018** are switched on (`status=1`) from an earlier manual test while still marked draft. The home layout excludes them, but the older category and service listing endpoints, which check only `status`, still show them. Switch them off, or publish them properly.
8. **Unrelated test failures:** 5 dashboard tests in `rm/notifications` (ComposeTab, sendButtons) and `content_manager/splashManager` time out. They fail when run alone, and nothing they import was changed in this work. 6 pre-existing ESLint errors exist in partner-manager, report and partner-list pages.
9. **Image cropping** is guidance plus server-side checks; there's no in-browser crop tool.
10. **Audience targeting** for service banners doesn't exist; CMS targeting is passed through unchanged.

## 12. Tests (second pass)

| Suite | Result |
|---|---|
| Server `npm test` (full list) | 391 pass, 3 env-gated skips, 0 fail |
| All service suites incl. P0 (cart/checkout/wallet), Service Master, Home unit (12) and Home DB (9 steps: draft isolation, invalid targets, publish rules, pricing parity, banners, distinct variants kept, legacy writes blocked, ranking, restore) | 109/109 |
| Dashboard vitest | 114/120. The 6 failures: my Home preview test (fixed; Service Manager suite now 16/16) and the 5 unrelated failures in item 8 |
| Dashboard type check | clean |

## 13. Final corrections (2026-12-02, third pass)

| # | Item | Result |
|---|---|---|
| 1 | Published layout and responses | A manager (user 23) published local v25 at 16:29. It schedules Most Booked for 16:28–17:28 with max 1 item and a gradient card, so after 17:28 the section correctly drops out of `layout` and `data`. The UAT run below published v26 and then v27 (= v25 content). Example responses are refreshed in `docs/service-home-examples/`. |
| 2 | Draft services FP015/FP018 | One shared filter, `liveServiceSql()` in `serviceMasterSchema.js`, requires active + `publication_status='published'` + active category. It's applied to `all-services`, `by-category` (list and direct), `find/:id`, `details/:id` (new `findLiveById`; admin edit keeps `findById`), search suggestions, top picks, related, value-added, legacy home items, cart add, buy-now preview, the checkout lock (`checkoutGuards.js`, used by cart checkout, buy-now and bundle checkout), customer campaign service lists and CMS service lists. Existing services were migrated as `published`, so legacy behaviour is unchanged. Orders are untouched. Locally FP015/FP018 now return 404 / are absent everywhere; service 9 still works. |
| 3 | Loans | Still not placed in Explore Services (v27). |
| 4 | Exclusive Offers and CMS placements | Kept in the layout and switched off. Shown working in the UAT run. |
| 5 | Status checks | The home resolver, legacy home, listings, details, cart and checkout now use the same rule (service active + published + category active; variant active). Bundle detail lists its items without the filter, but no bundle contains a non-live service and checkout refuses one. |
| 6 | Feature flag | `SERVICE_HOME_DYNAMIC_LAYOUT` (default on). `false` returns exactly `{ success, data }` and See All returns 404. Toggling it needs a restart and no deploy. |
| 7 | Figma | No screenshots were supplied in this conversation, so the preview wasn't compared against Figma. It is still pending. |
| 8 | Most Booked cards | Managers can already edit the subtitle, artwork upload, solid or gradient background and CTA label (now covered by a dashboard test). New rule: enquiry-only services always show "Enquire Now". |
| 9 | Bundle prices | Unchanged. Listed ₹2,999 / ₹6,499; checkout ₹3,800 / ₹12,050. Waiting for business approval. |
| 10 | Price consistency | For all six Quick Picks services, home `payable` = details = buy-now preview (checkout pricing): 300, 250, 3000, 3000, 850, 6000. For bundles, home `from_price` = bundle detail `bundle_price` = checkout sum (3800 / 12050); only the unused `listed_bundle_price` differs (item 9). |
| 11 | Multiple processes | No PM2 or Redis configuration is in the repo, so cluster mode couldn't be confirmed. The cache is per process: other workers refresh within `SERVICE_HOME_CACHE_SECONDS` (60 s), and schedule boundaries are exact in every worker. Documented in `serviceHomeCache.js` and `.env.example`. |
| 12 | Local UAT promotions | Used existing, previously published CMS artwork (content 15 "Festivals Navratri" → promotional_banner, 16 "Navratri Festival" → offers_banner) with a 2-hour window. Published v26 with Exclusive Offers, Most Booked and both placements on, captured the responses, then restored the CMS windows and the v25 layout (as v27). A check after restore found the legacy data, layout sections and CMS windows identical to before. Brand promotional had no content and was correctly omitted. |
| 13 | Unrelated failures and lint | See §14. |
| 14 | 38 imported services | Still unpublished: 14 draft and off, 2 draft and on (FP015/FP018, now blocked), 18 staged changes pending. The 7 "published" rows with codes are pre-existing legacy services that the import matched; their staged changes are still pending. |

Also fixed: See All returned `200` with an empty list for a section that was off or outside its schedule. It now returns `404`, matching the home response.

## 14. Tests and review (third pass)

| Suite | Result |
|---|---|
| Server `npm test` (full list) | 391 pass, 3 env-gated skips, 0 fail |
| `test:service-p0` (cart, checkout, wallet, refunds; MariaDB) | 18/18. The test sandbox now allows `serviceMasterSchema`. |
| `test:service-manager` | 38/38 |
| `test:service-master` | 25/25 |
| `test:service-home` (unit + route guard; adds the visibility filter and enquiry CTA tests) | 23/23 |
| `test:service-api-contract` | 17/17 |
| `test:service-home:db` (new script: Home DB + new `serviceVisibility.db.test.js` for draft visibility across listings, details, home, cart, buy-now preview, checkout lock and the feature flag); needs `SERVICE_HOME_DB_TEST=true` | 16/16 |
| Dashboard, service module | 17/17 (adds the Most Booked card editor test) |
| Dashboard type check | clean |

**Five unrelated dashboard failures (reviewed separately).** `splashManager` passes when run alone (15/15). The four `rm/notifications` failures (ComposeTab ×2, sendButtons ×2) are 5-second timeouts on this machine; neighbouring tests already take 4–5 s. With `--testTimeout=30000` all 20 pass. The "clears the subtype" assertion failure is a knock-on from the timed-out test before it. These are speed problems, not code defects. Fix: raise `testTimeout` for those suites, or speed up their fixtures.

**ESLint (whole dashboard, reviewed separately).** 129 errors and 20 warnings in 42 files, all in modules this work didn't touch: `no-explicit-any` (most), `react-hooks/set-state-in-effect`, `static-components`, `immutability`, `refs`, `purity`, `no-unused-vars`, `no-empty`, `no-irregular-whitespace` and one `ban-ts-comment`. This corrects §11 item 8, which counted only the service-manager pages. The files changed here (App, ServiceSidebar, BundlePricingPage, HomeScreenPage, homeApi) have 0 errors and 0 warnings.
