# Service module — remaining backend & dashboard corrections: report (2026-12-04)

Branch `sahil-code`, local environment only. Nothing was committed, pushed, deployed or
published. No live payment was created, no order deleted or cancelled, no wallet balance
changed, the 38 imported services were not published and bundle prices were not touched.

## 1. Scope

| § | Item | Status |
|---|---|---|
| 2 | Razorpay configuration & unpaid-order audit | Done (read-only). Live key guard in place. **Blocked**: valid Razorpay test key id |
| 3 | Document mapping audit, root cause, reconciliation, staged drafts | Done; drafts staged, **not published** (need approval + business input) |
| 4 | Document versioning workflow (draft → preview → approval → publish → history → rollback) | Done (API + Service Master Documents tab); direct writes blocked |
| 5 | Centralized customer pricing on every catalogue endpoint | Done (`customer_pricing.v1`); PAN ₹350/₹250 mismatch fixed |
| 6 | Cart/checkout single calculation, reconfirmation | Done (existing `expected_payable` guard kept; ₹0 legacy variants now refused) |
| 7 | Wallet capabilities | Done; settlement stays disabled |
| 8 | Zero-payable settlement | Implemented, **disabled** (`SERVICE_ZERO_PAYABLE_ENABLED=false`) pending approval |
| 9 | Support settings (default/category/service, approval) | Done (API, dashboard, customer endpoint). **Pending**: real contact details + approval |
| 10 | Trust statistics with evidence/approval/expiry | Done. **Pending**: evidenced statistics to enter |
| 11 | Content duplication diagnostic | Done (read-only API + dashboard + Service Master tab); read-time de-duplication |
| 12 | Pricing Consistency Audit page | Done; all 48 local variants match |
| 13 | Slots regression / snapshots unaffected by publishing | Done (booking DB 14/14, document workflow 7/7) |
| 14 | Payment tests (test credentials only) | Done with **simulated** callbacks (9/9); real test-mode calls blocked by the key |
| 15 | Docs | Done: `service-module-api-integration.md` (new), booking-flow and Home guides updated |

## 2. Files

Server — new: `utils/catalogPricing.js`, `utils/serviceDetailEnrichment.js`,
`utils/zeroPayableSettlement.js`, `models/serviceSupportTrustModel.js`,
`models/serviceDiagnosticsModel.js`, tests `serviceReadiness.test.js`,
`servicePayments.db.test.js`, `serviceDocumentVersions.db.test.js`.
Changed: `serviceController.js` (pricing + enrichment + `/support-config`),
`serviceCheckoutController.js` (wallet capabilities, early redemption refusal),
`serviceOrderController.js` (zero-payable), `serviceCampaignController.js`,
`serviceBundleController.js` (no unverified trust stats), `checkoutPricing.js` (₹0 legacy =
enquiry), `serviceHomeResolver.js`, `common/controller/cmsController.js` (CMS service offers),
routes (`serviceRoute`, `serviceOrderRoute`, `serviceManagerRoute`), `.env.example`,
`package.json` scripts, tests `serviceBooking.db`, `serviceHome`, `managerWorkspace.db`.
(Earlier in this work, already in the branch: `utils/razorpayModeGuard.js`,
`middlewares/razorpay.js`, `models/serviceDocumentVersionModel.js`,
`scripts/service-document-audit.js`, migrations, Documents tab.)

Client — new: `master/PricingAuditPage.tsx`, `master/ContentDiagnostics.tsx`,
`master/diagnosticsApi.ts`, `settings/SupportTrustPage.tsx`, test
`__tests__/ServiceReadiness.test.tsx`. Changed: `App.tsx` (routes `/service/pricing-audit`,
`/service/content-check`, `/service/support-trust`), `ServiceSidebar.tsx`,
`ServiceMasterEditor.tsx` (Content check tab).

## 3. Migrations (additive, applied locally)

`server/migrations/20261204_01_service_readiness.sql`,
`20261204_02_service_document_approval.sql`. Local backups:
`server/backups/service-document-approval-pre-20261204.sql`,
`service-document-drafts-pre-20261204.sql`. No migration in this last step.

## 4. Document reconciliation

Full table: `docs/service-document-mapping-reconciliation.md` / `.json`
(`npm run audit:service-documents`). Result against approved import batch 3: 18 match,
20 mismatch, 10 without an approved source. **Root cause**: `service_documents` was seeded on
2026-01-27 for a service order Tax(1–3), Insurance(4–6), Documents(7–15) while the services
table is Documents(1–9), Insurance(10–12), Tax(13–15), so every block was shifted (Aadhaar got
Property Tax documents, Rent got Learner License, Passport got Medical history, PAN got ITR).
Drafts staged (editing, not live) for services 1–9, 13, 14, 16, 25. Pending business input:
services 10, 11, 12, 15, 18, 19 and uncoded variants 4, 11, 13, 16 (no approved row — e.g.
publishing the Aadhaar draft now would leave *New Aadhaar Card* with no documents). ITR
variants 1 and 4 have the same title (different description/price) — reported, not removed.

## 5. Pricing report

Root cause of PAN ₹350 vs ₹250: listings read the stale `services.price` column (350) while
checkout priced variant 14 (250); `original_price` 350 without an offer drew a false
strike-through. Now every surface uses the engine. Audit of all 48 local variants: Service
Master = Home = category = details = cart = checkout = buy-now for every purchasable variant;
enquiry/zero-priced variants (24, 25 and the imported enquiry rows) show no price and are
refused by cart/buy-now. Legacy fields keep their keys and JSON types.

## 6. Wallet findings

`SERVICE_WALLET_SETTLEMENT_ENABLED` is off: no service redemption or earning. Previously the
previews still quoted coins and Home/listing showed `coins` and strike-throughs that checkout
then refused — fixed: previews apply 0 coins with `redemption_refused_reason`, listings show
`coins: 0`, configured values are only in `configured_*`, Place Order with coins returns 503
before any write. Fractional rewards are reported (`reward_fraction_pending`), not rounded.

## 7. Payment results

`npm run test:service-payments:db` 9/9 (simulated signatures from the test secret; Razorpay
client stubbed to fail if called): app retry reuses the order, cancel/pending unchanged, bad
signature unchanged, interrupted verification rolls back and retries once, concurrent
duplicate callbacks finalise once, invoice total = order amount, zero-payable (isolated)
settles once without a Razorpay order or payment id. Real Razorpay test-mode calls not run:
`RAZORPAY_TEST_API_KEY` starts `razorpay_test_` (not a Razorpay `rzp_test_` key id).

## 8. Unpaid-order reconciliation (read-only; no change made)

| Order | Service | Amount | Razorpay order (LIVE) | Razorpay status | Wallet | Documents |
|---|---|---|---|---|---|---|
| SP-ORD-1160 | Aadhaar (v11) | ₹300 | `order_U7Tw…` | created, amount_paid 0, attempts 0 | no reservation | not requested (unpaid) |
| SP-ORD-1162 | Aadhaar (v13) | ₹300 | `order_U7Xf…` | created, amount_paid 0, attempts 0 | no reservation | not requested (unpaid) |
| SP-ORD-1163 | Passport (v21) | ₹6000 | `order_U7Y0…` | created, amount_paid 0, attempts 0 | no reservation | slots frozen with the wrong mapping (incl. medical history) |

All three: test user, `pending_payment`, nothing paid. They were left untouched: the service
module has no workflow to cancel or expire an unpaid order (customer cancellation requires a
paid order; the expiry cron covers ecommerce only). Decision needed: add an unpaid-order
expiry/cancel workflow, or leave them as abandoned. If SP-ORD-1163 is ever paid, its document
requirements must be corrected by a manager before upload.

## 9. Mobile handoff

[service-module-api-integration.md §11](service-module-api-integration.md#11-mobile-handoff-checklist):
read `customer_pricing`, hide coins while capabilities are off, replace `supportConfig.ts` with
`/service/support-config`, hide empty trust sections, show `effective_documents`, handle
`SERVICE_ENQUIRY_ONLY` / `SERVICE_SETTLEMENT_DISABLED` / `RAZORPAY_LIVE_BLOCKED` /
`SERVICE_PRICE_CHANGED`. The mobile repository was not modified.

## 10. Deploy / rollback

Deploy: back up → apply `20261204_01`, `20261204_02` → deploy server → restart PM2 → deploy
dashboard. Env: `SERVICE_WALLET_SETTLEMENT_ENABLED=false`, `SERVICE_ZERO_PAYABLE_ENABLED=false`,
`RAZORPAY_ALLOW_LIVE_OUTSIDE_PRODUCTION` unset, production `NODE_ENV=production` with live
keys, all other environments real `rzp_test_` keys. Then: approve & publish document drafts
service by service; enter and approve support contacts and trust statistics.
Rollback: redeploy the previous build (new tables/columns are ignored); retired documents are
kept with `is_active=0`; never delete `service_document_versions`.

## 11. Decisions / inputs needed

1. A valid Razorpay **test** key id (`rzp_test_…`) for local/staging.
2. Approval of each staged document draft; documents for services 10, 11, 12, 15, 18, 19 and
   variants 4, 11, 13, 16; whether ITR variants 1 and 4 are both needed.
3. Support phone/WhatsApp/e-mail/hours to publish; evidenced trust statistics.
4. Wallet settlement and zero-payable activation (compatibility approval).
5. Unpaid service-order expiry/cancellation policy (SP-ORD-1160/1162/1163).
6. Prices for the zero-priced legacy variants 24 (Super Top-up) and 25 (Personal Accident), or
   confirmation that they stay enquiry-only.

Dashboard screenshots were not captured (no browser automation in this environment); the
pages are covered by `tsc` and vitest (`ServiceReadiness.test.tsx`).

## 12. Follow-up: MRP / Service Price / RP Price alignment with the Product module

**What changed (no new tables, no second calculation):**
- `utils/catalogPricing.js`: every `customer_pricing` now carries `price_display`, with fields
  `mrp`, `service_price`, `discount_percent`, `has_strike_through`, `rp_available`, `rp_price`,
  `rp_redeem_coins`, `rp_benefit`, `earn_coins` and `configured.*`. These map to the Product
  fields `originalPrice`, `price`, `discount`, `rp_price`, `redeem_coins` and `rewardCoins`.
  Category rows gain `representative_variant` and `purchasable_variant_count`.
- `utils/customerCheckoutPricing.js` (new): re-runs the Place Order quote functions to produce
  the customer-specific RP total. It is returned as cart `data.pricing` and preview
  `summary.rp`; cart lines also get `customer_pricing` and `price_matches_catalogue`.
- The Pricing Consistency Audit (server and dashboard) now compares MRP, RP price and RP coins
  as well as the payable amount.
- **P0 wallet fix:** `utils/webhook.js` `payment.failed` no longer releases reserved coins.
  The Razorpay order stays payable, so a retry used to capture the discounted amount and then
  fail to consume the released coins (`SERVICE_WALLET_RESERVATION_RELEASED`). This was
  reproduced in a test before the fix.
- Docs: `service-module-api-integration.md` §1.5 and §3.1 (real examples, field mapping), the
  §11 checklist, the Home guide §11 and the booking-flow guide §5.1.

**MRP decision:** services have no approved MRP, so `mrp` is the regular payable
(`mrp_source: "regular_price"`) and a strike-through appears only with a live offer. The
legacy `original_price` and the imported listed-price reference (which includes government
fees) are not used.

**RP price while settlement is disabled (current state):** `rp_available=false` and
`rp_price=null` on every surface. Configured values appear only under `configured.*`.

**Verification:**
- Audit of all 48 local variants: 0 mismatches (payable, MRP, RP price, RP coins) with
  settlement disabled, and 0 with it enabled inside the test process only.
- Server tests:

  | Suite | Result |
  |---|---|
  | Unit | 391 pass, 3 skipped |
  | API contract | 17/17 |
  | Master | 25/25 |
  | Home | 23/23 |
  | Booking | 9/9 |
  | Readiness | 12/12 |
  | Manager (DB) | 38/38 |

- Database suites in each mode (wallet off / wallet on in the test process):

  | Suite | Wallet off | Wallet on |
  |---|---|---|
  | P0 | 18/18 | 18/18 |
  | Home DB | 16/16 | 16/16 |
  | Booking DB | 14/14 | 13 pass, 1 skipped by design |
  | Readiness DB | 7/7 | 7/7 |
  | Payments | 10/10 | 10/10 |
  | Customer pricing | 3/3 | 3/3 |

- Dashboard: `tsc` clean; vitest 23/23.
- Note: P0 needs `RUN_SERVICE_P0_SQL_TESTS=1`. Run it with `--test-force-exit`, because an
  open DB handle can keep the process alive after the tests pass.

**Wallet settlement activation: not recommended yet.** The P0 checks pass, but these remain:
1. Unpaid service orders never expire, so coins reserved at Place Order stay reserved
   indefinitely if the customer abandons payment. An expiry or cancel job must release them
   first.
2. Fractional reward policy: for example, variant 42 is configured with 17.50 coins and earns
   17; `reward_fraction_pending` is flagged.
3. A business decision on whether legacy `original_price` becomes an approved MRP.
4. A valid `rzp_test_` key for real test-mode payment runs.
5. Compatibility approval.

## 13. Follow-up (2026-12-05): approved MRP, RP Price, GST bill, reward earning and unpaid-order expiry

### 13.1 What changed

| Area | Change |
|---|---|
| Migration `20261205_01_service_pricing_mrp_payment_closure.sql` (additive, applied locally) | `service_variants.approved_mrp`, `mrp_approved_by`, `mrp_approved_at`, `price_includes_gst`; table `service_payment_closures` (closure history, one row per parent order) |
| Pricing engine (`servicePricing.js`) | GST-inclusive fixed prices (`price_includes_gst`): GST back-calculated, never added twice; 1 coin = ₹1 off the payable |
| Display (`catalogPricing.js`) | approved MRP (used only when ≥ regular payable on the same basis); `mrp_basis`, `regular_price`, `price_comparison`, `rp_comparison` (`is_promotion: false`), `coin_value` — all additive |
| Bill (`checkoutPricing.js`, cart, previews) | `bill` with regular price, promotion, service price, RP coins/benefit, taxable value, GST and CGST/SGST/IGST, government and follow-up fees, final payable, earn coins; legacy/bundle lines listed in `missing_tax_configuration` instead of invented GST |
| Service Master editor | approved MRP (explicit approval checkbox; historical `original_price` never used), GST inclusive/exclusive, live server preview of every step with warnings |
| Unpaid orders (`paymentClosure.js`, `serviceUnpaidExpiryCron.js`) | claim → Razorpay reconciliation → paid / stay open / review / cancel + release coins once; late payments reopen or go to review; create-order blocked while closing/closed; no deletes; cron inert until policy is configured |
| Dashboard | Service Master pricing fields and preview; Pricing Audit MRP row, fractional-reward and GST-configuration checks; new **Unpaid Orders** page |
| Tests | new `test:service-pricing-model` (11), `test:service-payment-closure:db` (12), `test:service-rp-example:db` (7); P0 teardown closes the shared pool — P0 and the new suites no longer need `--test-force-exit` |

**Finding fixed:** managers had no way to cancel an unpaid service order — every role's
status route refuses unpaid orders, so coins reserved at Place Order stayed reserved. The
Unpaid Orders page (`POST /service-manager/unpaid-orders/:id/close`) is now that path, and it
always reconciles with Razorpay first.

### 13.2 The approved example — verified end to end (temporary fixture, settlement on in-process only)

MRP ₹300 → regular ₹300 → 50 coins → **RP Price ₹250** → earn 15 coins, credited once at
completion. Details, category row, cart, preview, Place Order, signed verify and the audit all
agree. 20 coins → ₹280; 0 coins → reason shown; two services with a 70-coin wallet → ₹530 (wallet
counted once). GST-exclusive variant with ₹107 government fee: 407.00 / taxable 204.24 / GST 36.76
/ final 348.00 with 50 coins (₹59 benefit under the `discount` treatment).

### 13.3 Wallet compatibility

- Redemption: allocation across lines never exceeds the wallet or the sum of eligibility;
  `rp_available` is computed (never hardcoded). Earning: credited only at manager completion,
  idempotent ledger entry; completed orders cannot be refunded, so no reversal path is needed
  under current rules. Refund/cancel of paid, uncompleted orders returns redeemed coins once.
- Fractional rewards: the wallet holds whole coins. Fixed fractional values are refused by the
  editor and block publishing; percentage results are rounded down (same as the Product module)
  and listed in Pricing Audit → Reward fractions (variant 42, draft: 17.50 → 17).
- Settlement remains **disabled** (`SERVICE_WALLET_SETTLEMENT_ENABLED=false`).

### 13.4 Test results (local, 2026-12-04)

| Suite | Wallet off | Wallet on (test process) |
|---|---|---|
| Unit (`npm test`) | 391 pass, 3 skipped | — |
| API contract / Master / Home / Booking / Readiness | 17 / 25 / 23 / 9 / 12 | — |
| Pricing model (new) | 11/11 | — |
| P0 (`RUN_SERVICE_P0_SQL_TESTS=1`, no force-exit) | 18/18 | 18/18 |
| Manager DB | 38/38 | 38/38 |
| Home DB | 16/16 | 16/16 |
| Booking DB | 14/14 | 13 + 1 skipped by design |
| Readiness DB | 7/7 | 7/7 |
| Payments DB | 10/10 | 10/10 |
| Customer pricing DB | 3/3 | 3/3 |
| Payment closure DB (new) | 12/12 | 12/12 |
| RP example DB (new) | 7/7 | 7/7 |
| Dashboard | `tsc` clean; vitest 25/25 | |

Razorpay callbacks are still **simulated** with locally computed signatures: the configured
test key id is not a valid `rzp_test_` key, and the `.env` key is live (blocked locally).

### 13.5 Unpaid orders now (read-only; nothing was changed)

70 unpaid parent orders locally; 5 hold reserved coins (1,370 coins in total). All were
placed before any expiry policy, so none will be closed automatically. SP-ORD-1160, 1162 and
1163 remain `pending_payment` / `pending`, untouched. SP-ORD-1338–1340 (placed 2026-12-04 by a
local user, apparently manual testing) are also untouched. Each should be reviewed on
**Unpaid Orders** ("Check Razorpay", then "Close…" with a reason).

### 13.6 Deploy and rollback

1. Back up `service_variants`; apply migration `20261205_01` (`npm run migrate:service-readiness -- --apply` locally; the reviewed SQL file elsewhere).
2. Deploy the server (restart PM2), then the dashboard.
3. Leave `SERVICE_UNPAID_EXPIRY_ENABLED=false` until the policy below is approved; the job does nothing until then.

Rollback: redeploy the previous build. The new columns and table are ignored by old code. Keep
`service_payment_closures` (closure history); never delete orders.

### 13.7 Approvals / inputs needed

1. Approved MRP per variant (entered in Service Master; none set — the 38 imported drafts were not published and no prices were changed).
2. Redemption tax treatment with finance/CA: `discount` (coins reduce taxable value) vs `payment`; and whether fixed prices are entered GST-inclusive.
3. GST rate and SAC for the legacy variants listed under Pricing Audit → GST configuration.
4. Unpaid expiry: minutes, start date (`SERVICE_UNPAID_EXPIRY_FROM`), grace period, late-payment policy (`reopen` vs `review`).
5. Fractional reward policy (currently round down; fixed fractions refused).
6. A real `rzp_test_` key pair for an end-to-end test-mode payment.
7. Wallet settlement and zero-payable activation — not recommended until 1–6 are done.
8. Decision on the historical unpaid orders above, including SP-ORD-1160/1162/1163.
