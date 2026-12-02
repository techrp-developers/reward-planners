# In-house Service Master — implementation report

Status: development complete on local `rewardplanners_db` (2026-12-01). Not deployed to staging or production. No services were published.

Source of truth: *RewardPlanners_Final_38_Services_with prices* (Google Sheet, tabs "Service pricing" and "Service information", 38 rows each). After import the database is the source of truth; the sheet is not read at runtime.

## 1. What changed, in one paragraph

The existing In-house Service module now supports two pricing models side by side. **Legacy** services behave exactly as before (the variant price already includes GST). **Fixed-price** services store the professional fee excluding GST plus GST rate, HSN/SAC, government fee and follow-up fee; every customer-facing amount is calculated by one server function (`servicePricing.quoteLine`). **Enquiry-only** services can never reach cart, checkout or Razorpay. Orders capture an immutable pricing snapshot; invoices use the snapshot. Managers import the spreadsheet, review a validated preview, and publish service by service from a new Service Master section of the Service Manager dashboard.

## 2. Audit findings that shaped the design

| Finding | Consequence |
|---|---|
| Razorpay amount and every refund path compute `service_orders.price − reward_coins_used` (~20 call sites). | For fixed-price orders `price` is stored as *payable + redeemed coins*. That keeps every payment, refund and reconciliation path correct without editing them. The full tax breakdown lives in new snapshot columns. |
| Customer apps read `price` as "what I pay". | For fixed-price variants, customer APIs keep `price` = payable before redemption (GST-inclusive), so existing app versions display correct amounts. New structured fields are added alongside. |
| Customer queries hide anything with `status = 0`. | Drafts are stored with `status = 0`; publishing sets `status = 1`. No customer query changed. |
| `customer_wallet.balance` / `wallet_transactions.coins` are integers; 1 coin = ₹1; the manager policy already rejects fractional fixed rewards. | DP009 (₹84.50) and DP012 (₹17.50) cannot be published until a rounding policy is approved. Nothing is truncated silently. |
| Bundle item prices are manager-set, GST-inclusive amounts. Bundles 1 and 2 contain 7 variants that map to sheet codes. | Bundle lines stay legacy and are never re-taxed. When a custom bundle falls back to an individual price, a fixed-price variant uses its GST-inclusive payable. |
| `services`, `service_variants`, `service_documents`, `service_categories`, `service_orders`, `service_invoices` are **latin1**. | New free-text columns are utf8mb4 (migration `_02`). Import text for legacy latin1 columns is normalised (– → `-`, → to `->`, ₹ to `Rs.`); anything else latin1 cannot store is rejected rather than saved as `?`. |
| Existing categories and the 15 matched services have `service_scope = NULL`. | Not auto-classified. Publishing requires explicit classification in Classification Review (the existing workflow). |
| `migrations/20261117_01…04.sql` are missing from the working tree (deleted in a prior commit). `scripts/migrate-service-manager-local.js` and the P0 test suite read them. | Pre-existing breakage, reported not fixed. With those files temporarily restored from git, the full P0 suite passes 18/18 with these changes. |
| There is no customer-facing service purchase UI in the React client (only admin views). | "Client dashboard" work = Service Manager + admin order view. Customer purchase screens exist only in the mobile app (out of scope for this repo). |

## 3. Database changes (additive only)

Migrations: `server/migrations/20261201_01_inhouse_service_master.sql`, `server/migrations/20261201_02_inhouse_service_master_utf8.sql`. Runner: `npm run migrate:service-master` (preview) / `-- --apply` (localhost only, idempotent).

| Table | Change |
|---|---|
| `services` | `service_code` (unique), `sub_category`, `hsn_sac`, `gst_rate`, `customer_segment`, `fee_basis`, `tat_text`, `provider_type`, `provider_name`, `pricing_mode` (default `legacy`), `pricing_version`, `publication_status` (default `published`), `master_meta` (source row, internal fields) |
| `service_variants` | `variant_code` (unique), `pricing_mode` override, `gst_rate` override, `govt_fee` + `govt_fee_type` (none/fixed/at_actual/enquiry) + `govt_fee_gst_applicable`, `follow_up_fee` + `follow_up_fee_type`, `mps_*_reference`, `pricing_input_status`, `sheet_payable_reference`, `pricing_version`, `updated_at` |
| `service_documents` | `requirement_type` (mandatory/conditional/optional), `condition_note`, `sort_order`; existing `is_mandatory=0` rows backfilled to `optional` |
| `service_orders` | Snapshot: mode, version, codes, professional/effective fee, promo discount, redemption, taxable, GST rate/amount, CGST/SGST/IGST, govt and follow-up fee type/amount, HSN/SAC, final payable, reward gain, `has_additional_fees`, `pricing_snapshot` JSON. NULL on all historical orders. |
| `service_invoices` | taxable, GST, CGST/SGST/IGST, govt/follow-up fees, supplier/customer GSTIN, place of supply, `tax_breakdown` JSON |
| `service_pricing_history` (new) | Every pricing change: old/new, version, actor, reason, source (manager/import/publish) |
| `service_import_batches` (new) | Uploaded file hash, mode, validation summary and rows; makes re-imports detectable |
| `service_master_staging` (new) | Imported pricing for live services, applied only on publish |

All admin create/edit/import/publish/status changes also write `service_manager_audit_logs`.

## 4. Pricing engine

`server/app/service/v1/utils/servicePricing.js` — integer paise (BigInt), half-up rounding to the paisa.

```
taxable  = effective fee − redeemed coins            (SERVICE_REDEMPTION_TAX_TREATMENT=discount, default — the sheet model)
GST      = round(taxable × rate / 100)
payable  = taxable + GST + fixed govt fee (+GST only if flagged) + fixed follow-up fee (already GST-inclusive)
At Actual / On enquiry fees: disclosed via additional_fee_notice, never charged.
```

`payment` treatment (GST on the full fee, coins pay part of the total) is implemented behind the same setting for the finance decision.

Precedence: live offer (banner or flash sale; offer price is a fee excl. GST for fixed-price variants) → offer disables redemption (existing rule) → redemption capped by variant max, wallet balance and fee → GST → fees. Bundles: legacy inclusive pricing, never stacked with redemption beyond existing bundle rules.

Validated: all 31 priced rows reproduce the sheet's Amount Payable exactly. Spec checkpoints: IT002 ₹708.00 (₹1,062.00 without redemption), IT0021 ₹2,124.00, DP001 ₹250.60, DP009 ₹2,997.10, DP011 ₹252.00, DP013 ₹6,180.00, JP028 ₹14,160.00 + At Actual fees.

## 5. Service and variant mapping (all 38 rows, as imported locally)

Existing records were matched by service name + variant title (not database IDs), so the same mapping resolves on staging and production. Mapping file: `server/app/service/v1/utils/serviceMasterMapping.js`.

| Code | Sheet title | Catalogue record | Category | Pricing | Sheet payable | Import result | Existing orders |
|---|---|---|---|---|---|---|---|
| IT002 | Salary and / or House Rent Income | Income Tax Return Filing (#13) / variant #1 | Tax Filing | Fixed + GST | ₹708.00 | Existing — pricing staged | 7 |
| IT0021 | Salary + Capital Gain | Income Tax Return Filing (#13) / variant #3 | Tax Filing | Fixed + GST | ₹2,124.00 | Existing — pricing staged | 0 |
| IT0022 | Salary + Future Option Income | Income Tax Return Filing (#13) / variant #2 | Tax Filing | Fixed + GST | ₹2,124.00 | Existing — pricing staged | 0 |
| IT003 | ITR - Individual Business/ Profession | Income Tax Return Filing (#13) / variant #44 | Tax Filing | Fixed + GST | ₹4,130.00 | New variant in live service — hidden, staged | 0 |
| JP001 | MOU | MOU (#20) / variant #26 | Legal Agreements & Property / Labour Services | Fixed + GST | ₹8,260.00 | New — draft | 0 |
| JP021 | Succession Certificate | Succession Certificate (#21) / variant #27 | Legal Agreements & Property / Labour Services | Enquiry only | Enquiry | New — draft | 0 |
| JP025 | Property Search Report | Property Search Report (#22) / variant #28 | Legal Agreements & Property / Labour Services | Enquiry only | Enquiry | New — draft | 0 |
| JP026 | Valuation of Property | Valuation of Property (#23) / variant #29 | Legal Agreements & Property / Labour Services | Enquiry only | Enquiry | New — draft | 0 |
| JP028 | Will Registered | Will Drafting & Registration (#24) / variant #30 | Legal Agreements & Property / Labour Services | Fixed + GST | ₹14,160.00 | New — draft | 0 |
| JP029 | Will Non Registered | Will Drafting & Registration (#24) / variant #45 | Legal Agreements & Property / Labour Services | Fixed + GST | ₹5,900.00 | New — draft | 0 |
| JP030 | Power of Attorney Registered | Power of Attorney (#25) / variant #31 | Legal Agreements & Property / Labour Services | Fixed + GST | ₹14,160.00 | New — draft | 0 |
| JP031 | Power of Attorney Non registered | Power of Attorney (#25) / variant #46 | Legal Agreements & Property / Labour Services | Fixed + GST | ₹5,900.00 | New — draft | 0 |
| JP032 | Agreement to sale + Sale deed | Agreement to sale + Sale deed (#26) / variant #32 | Legal Agreements & Property / Labour Services | Fixed + GST | ₹20,650.00 | New — draft | 0 |
| FP002 | Home Loan - Assistance | Home Loan - Assistance (#27) / variant #33 | Loans, Funding & Financial Advisory | Enquiry only | Enquiry | New — draft | 0 |
| FP013 | Car loans - Assistance | Car loans - Assistance (#28) / variant #34 | Loans, Funding & Financial Advisory | Enquiry only | Enquiry | New — draft | 0 |
| FP014 | Personal Loan - Assistance | Personal Loan - Assistance (#29) / variant #35 | Loans, Funding & Financial Advisory | Enquiry only | Enquiry | New — draft | 0 |
| FP015 | Education Loan - Assistance | Education Loan - Assistance (#30) / variant #36 | Loans, Funding & Financial Advisory | Enquiry only | Enquiry | New — draft | 0 |
| FP018 | Net worth Certificate | Net worth Certificate (#31) / variant #37 | Loans, Funding & Financial Advisory | Fixed + GST | ₹2,596.00 | New — draft | 0 |
| DP001 | New PAN Card | PAN Card Services (#1) / variant #14 | Government Documents | Fixed + GST | ₹250.60 | Existing — pricing staged | 12 |
| DP002 | PAN Card Correction | PAN Card Services (#1) / variant #15 | Government Documents | Fixed + GST | ₹250.60 | Existing — pricing staged | 10 |
| DP003 | Consultancy For Passport Application | Passport (#6) / variant #21 | Government Documents | Fixed + GST | ₹3,444.00 | Existing — pricing staged | 12 |
| DP004 | Ration Card Application / Assistance | Ration Card Application / Assistance (#32) / variant #38 | Government Documents | Fixed + GST | ₹2,714.00 | New — draft | 0 |
| DP005 | Domicile Certificate | Domicile Certificate (#7) / variant #20 | Government Documents | Fixed + GST | ₹759.00 | Existing — pricing staged | 10 |
| DP006 | Income Certificate Assistance | Income Certificate Assistance (#33) / variant #39 | Government Documents | Fixed + GST | ₹759.00 | New — draft | 0 |
| DP007 | Gazette Name Change Assistance | Gazette Name Change Assistance (#34) / variant #40 | Government Documents | Fixed + GST | ₹1,385.00 | New — draft | 0 |
| DP008 | Marriage Certificate | Marriage Certificate (#8) / variant #22 | Government Documents | Fixed + GST | ₹3,467.00 | Existing — pricing staged | 32 |
| DP009 | Two-Wheeler Driving License | Two-Wheeler Driving License (#3) / variant #17 | Government Documents | Fixed + GST | ₹2,997.10 | Existing — pricing staged | 0 |
| DP010 | Driving Licence Renewal Assistance | Driving Licence Renewal Assistance (#35) / variant #41 | Government Documents | Fixed + GST | ₹1,512.00 | New — draft | 0 |
| DP011 | Aadhaar Correction | Aadhaar Update & Correction (#2) / variant #12 | Government Documents | Fixed + GST | ₹252.00 | Existing — pricing staged | 9 |
| DP012 | Voter ID / Electoral Roll Updation Assistance | Voter ID / Electoral Roll Updation Assistance (#36) / variant #42 | Government Documents | Fixed + GST | ₹206.50 | New — draft | 0 |
| DP013 | Tatkaal Passport Application Assistance | Passport (#6) / variant #47 | Government Documents | Fixed + GST | ₹6,180.00 | New variant in live service — hidden, staged | 0 |
| DP014 | Four-Wheeler Driving License | Four-Wheeler Driving License (#4) / variant #18 | Government Documents | Fixed + GST | ₹3,180.00 | Existing — pricing staged | 0 |
| DP015 | Two+ Four Wheeler Combined License | Two & Four-Wheeler License (#5) / variant #19 | Government Documents | Fixed + GST | ₹5,034.00 | Existing — pricing staged | 1 |
| DP016 | Rent Agreement Services | Rent Agreement (#9) / variant #23 | Government Documents | Fixed + GST | ₹885.00 | Existing — pricing staged | 8 |
| DP017 | Police Verification / Character Certificate Assistance | Police Verification / Character Certificate Assistance (#37) / variant #43 | Government Documents | Fixed + GST | ₹572.00 | New — draft | 0 |
| DP018 | Domicile Certificate Assistance - By Choice / Residence Basis | Domicile Certificate (#7) / variant #48 | Government Documents | Fixed + GST | ₹5,894.00 | New variant in live service — hidden, staged | 0 |
| DP019 | MSEB Electricity Name Change | MSEB Name Change (#16) / variant #7 | MSEB Name Change | Fixed + GST | ₹1,793.00 | Existing — pricing staged | 13 |
| DP020 | Property Tax Name Change | Property Tax Name Change (#14) / variant #5 | Tax Filing | Fixed + GST | ₹2,183.00 | Existing — pricing staged | 2 |

Groupings applied: IT003 → ITR plans; DP013 → Passport; DP018 → Domicile; JP029 with JP028 ("Will Drafting & Registration"); JP031 with JP030 ("Power of Attorney"). Driving-licence services stay as separate services (that is how the live app already structures them), so DP010 is a new service. Unmapped live variants are untouched: PAN Reprint (#16), Aadhaar New (#11) and Lost (#13), ITR Plan D (#4, a duplicate title of Plan A), Reply to IT Notice, all Insurance services.

## 6. Backend

New: `utils/servicePricing.js`, `utils/checkoutPricing.js`, `utils/customerPricing.js`, `utils/serviceMasterSheet.js`, `utils/serviceMasterMapping.js`, `utils/serviceMasterSchema.js`, `models/serviceMasterModel.js`, `routes/serviceMasterRoute.js`, `scripts/migrate-inhouse-service-master.js`, `scripts/import-service-master.js`.

Modified: `routes/serviceManagerRoute.js` (mounts `/master`), `controllers/serviceCheckoutController.js`, `controllers/serviceCartController.js`, `controllers/serviceOrderController.js` (admin order breakdown), `models/serviceCartModel.js`, `models/serviceOrderModel.js` (snapshot write), `models/serviceModel.js` + `models/serviceVariantModel.js` (customer pricing wrappers), `utils/checkoutGuards.js` (enquiry-only guard), `services/Invoice/service-invoice.js`, `.env.example`, `package.json`.

Every new code path checks `masterSchemaReady()`; without the migration the system behaves exactly as before.

### Manager API (`/v1/service-manager/master`, roles `service_manager` + `admin`)

| Method & path | Purpose |
|---|---|
| `GET /services?search&category_id&pricing_mode&publication_status&staged=1&sort&page` | Listing with server-calculated pricing per code |
| `GET /services/:id` | Service, variants (with pricing and staged changes), sections, documents, enquiry fields |
| `PATCH /services/:id` | Basic info, tax defaults, visibility. Body needs `version` and `reason`; changing the pricing type of a live service needs `confirm_live_change: true` |
| `PATCH /variants/:id/pricing` | Fee, GST, fees, rewards, references. Live variants need `confirm_live_change`; enabling rewards needs `reward_policy_acknowledged` |
| `POST /pricing/preview` | Server preview with and without redemption (`variant_id` and/or unsaved fields, optional `wallet_balance`, `offer_price`) |
| `POST /services/:id/publish` · `/unpublish` · `/archive` · `/discard-staged` | Publication; publish applies staged pricing after validation |
| `GET /pricing-history?service_id&variant_id` | Pricing versions |
| `GET /import/template` · `POST /import/validate` (multipart `file`, `mode`=full/pricing_only) · `POST /import/:batch/commit` (`reason`, `skip_invalid`) · `GET /import/:batch/report` · `GET /import/batches` | Bulk import |

Preview response (IT002, wallet unrestricted):

```json
{ "without_redemption": { "mrp_excl_gst": "900.00", "taxable_amount": "900.00", "gst_amount": "162.00", "final_payable_amount": "1062.00", "reward_gain": "60.00" },
  "with_redemption":    { "applied_reward_redemption": "300.00", "taxable_amount": "600.00", "gst_amount": "108.00", "final_payable_amount": "708.00" },
  "applied_coins": 300 }
```

### Customer API changes (backward compatible)

- Listing and variant endpoints: for fixed-price variants `price` = payable before redemption. New fields: `pricing_mode`, `service_code`, `variant_code`, `hsn_sac`, `mrp_excl_gst`, `effective_professional_fee`, `gst_rate`, `gst_amount`, `govt_fee_type`, `govt_fee`, `follow_up_fee_type`, `follow_up_fee`, `max_reward_redemption`, `reward_gain`, `payable_without_redemption`, `payable_with_max_redemption`, `final_payable_amount`, `has_additional_fees`, `additional_fee_notice`, `show_enquiry`, `pricing_version`.
- Cart lines: `pricing` breakdown, `price_changed` (current price differs from the price when added), `unavailable` + reason for enquiry-only.
- Checkout previews: `summary.final_payable_amount`, `summary.tax_breakdown`, `has_additional_fees`, `additional_fee_notices`; each item carries `pricing` with the coins applied.
- Checkout / buy now: optional `expected_payable`. If sent and the server total differs, the response is `409 SERVICE_PRICE_CHANGED` with `data.payable`, and the customer must confirm the new amount. Older apps that do not send it are unaffected.
- Enquiry-only: add to cart, buy now, previews and checkout return `409 SERVICE_ENQUIRY_ONLY`.

## 7. Dashboard

Service Manager → In-House Services: **Service Master** (listing with all requested columns, filters, sort, pagination, publish/unpublish/archive), service editor (basic info, pricing/GST/rewards per variant with live server preview, service information view, documents, enquiry fields, visibility), **Bulk Import & Update**, **Pricing History**. Admin order view shows the order-time GST breakdown.

Files: `client/src/modules/service/serviceManager/master/*`, `ServiceSidebar.tsx`, `shared/WorkspaceUI.tsx`, `serviceManager.css`, `App.tsx`, `modules/products/inHouseServices/ServiceOrderView.tsx`.

## 8. Tests

| Suite | Result |
|---|---|
| New `servicePricing.test.js` (16) + `serviceMasterSheet.test.js` (9): spec examples, partial/insufficient redemption, rounding, fees, enquiry, fractional rewards, offers, GST split, mixed-cart invariant, 38-row reconciliation, duplicates, parsing | 25/25 pass |
| Existing service manager, routes, rewards, offers, payment state, workspace DB | 43/43 pass (68 total with new) |
| P0 MariaDB suite (disposable schema: wallet concurrency, ledger, refunds, webhook races, checkout) | 18/18 pass with the deleted `20261117_*` files restored; 3/18 without them (pre-existing) |
| Client: type check, ESLint, Service Manager vitest incl. new `ServiceMaster.test.tsx` | Pass (1 lint warning matching existing pattern) |
| Local end-to-end: import 38 rows, re-import (38 unchanged), publish JP001, customer variant API, buy-now preview with 500 coins = ₹8,260, enquiry-only 409, publish refused for DP012/DP009/missing reward confirmation, JP001 returned to draft | Pass |

Not covered: real Razorpay payment, Android/iOS, staging.

## 9. Deployment

1. Back up the service tables (`mysqldump … services service_variants service_documents service_orders service_invoices …`).
2. Apply `20261201_01` then `20261201_02` through the reviewed release process. Expect existing services to remain `legacy` + `published` with unchanged prices.
3. Deploy server and client. Set `SERVICE_REDEMPTION_TAX_TREATMENT`, `SERVICE_SUPPLIER_STATE`, `SERVICE_SUPPLIER_GSTIN` once approved.
4. Service Manager → Bulk Import: upload the sheet, review the preview, confirm. Then classify the 15 existing services (Classification Review) and publish service by service.

Local development: `npm run migrate:service-master -- --apply`, then `npm run import:service-master -- <file.xlsx> --actor <user_id> [--commit]`.

## 10. Rollback

- Unpublish or archive any published service (immediate, audited). Discard staged pricing per service.
- Code rollback is safe while the schema stays: older code ignores the new columns. Orders created under the new model keep `price − coins = amount paid`, so legacy payment/refund code still settles them correctly.
- Schema rollback (only if required): drop the three new tables and the added columns. Do this only after confirming no order has `pricing_mode = 'fixed_price'`, otherwise their tax breakdown is lost.
- Local dev backup taken before migrating: `server/backups/service-master-pre-20261201-174703.sql` (git-ignored; contains customer data).

## 11. Pending decisions and blockers (production)

1. **Redemption tax treatment** — discount (sheet, default) or payment instrument. Confirm with the CA.
2. **Government fees** — confirm they are pure pass-through without GST (`govt_fee_gst_applicable` defaults to off), and their refundability on cancellation. Refunds currently return the full paid amount, including fees.
3. **Supplier state and GSTIN** for CGST/SGST vs IGST and the invoice header. Until set, invoices show total GST without a split. Invoice numbering, credit notes and rounding need CA sign-off before production.
4. **Fractional rewards** — DP009 (₹84.50), DP012 (₹17.50): approve a rounding rule or whole values.
5. **Classification** — confirm the 15 existing services are In-House. DP018–DP020 list "MPS Connect Partner" as provider.
6. **Data quality in the sheet** — IT002/IT0021 "Process / Workflow" cells contain document lists; DP005 display names differ between tabs; FP/JP enquiry rows have no fees.
7. **latin1 tables** — approve converting the core service tables to utf8mb4 if managers need ₹ or non-Latin text in names and descriptions.
8. **Deleted `20261117_*` migrations** — restore them to the repo (the P0 suite and the old runner depend on them).
9. **Mobile app** (separate repo, not changed): should show `pricing_mode`, Enquire Now for enquiry-only, the additional-fee notice, and send `expected_payable` at checkout. Existing app versions keep working with correct amounts.
10. Local `.env` runs Razorpay in **live** credential mode; switch to test keys before any local checkout testing.

## 12. Known limits of this delivery

- Section content (scope, workflow, FAQs) and enquiry fields are imported and shown in the editor, but are edited with the existing content tools, not inline in the Service Master editor.
- Home-section placement uses the existing home-section tools.
- A listing that mixes legacy and fixed variants still selects its "from" variant by raw variant price; after publish `services.price` holds the true lowest customer price.
