# Reward Planners Service cleanup

Applied two index removals to the local `rewardplanners_db` development database and removed 30 files from the active working tree, including one historical database dump moved to a verified archive. The migration and repository edits are ready for review.

## Database changes

| Removed index | Retained unique index | Lookup verified with `EXPLAIN` |
| --- | --- | --- |
| `service_home_sections.section_key` | `uk_section_key (section_key)` | Section key equality kept a `const` lookup |
| `service_related_services.unique_relation` | `uk_related_service (service_id, related_service_id)` | Lookup by service ID kept a `ref` lookup |

Both pairs had identical ascending, full-column BTREE definitions and no foreign key dependencies. The [versioned migration](../server/migrations/20261205_02_service_duplicate_indexes.js) checks the surviving definitions before applying any DDL, previews by default and can be rerun. Both tables passed `CHECK TABLE`. Row counts matched the pre-cleanup inventory. Table and column removals were zero.

## Repository changes

- `server/app/service/v1/controllers/serviceCartController copy.js` had no import or route mount. `server/app/service/v1/utils/_patch.js` applied a one-off edit that already exists in the active Service Master visibility logic.
- `bookings/pages/BookingsPage.tsx`, `serviceListings/pages/ServiceListingsPage.tsx`, `settings/pages/ServiceSettingsPage.tsx` and their only renderer `shared/components/ComingSoon.tsx` were unmounted placeholders under `client/src/modules/service/serviceManager/`. The router loads the active order, catalog and settings implementations.
- The 18 files listed below had references confined to the two unmounted dashboard mock implementations. Their route helpers in `shared/useModuleRoutes.ts` also had no remaining consumers. The same shared module still supplies Vendor Manager and Service Manager order, enquiry and cancellation links.
- `docs/service-home-examples/uat-temporary-promotions-v26.json` captured a temporary layout that was already rolled back. `server/.backend-local-error.log`, `server/.backend-local.log`, `server/.backend-status-error.log` and `server/.backend-status.log` were stale local process output. Future files matching those log names are ignored.
- Archived `server/backup_before_svc.sql` outside the repository with a matching SHA-256. The historical archive is distinct from the new pre-cleanup backup.
- Removed client packages `jsbarcode`, `react-barcode` and `react-to-print`, and server packages `html-pdf-node` and `https`. The application-wide scan found no npm consumers. Node supplies HTTPS as a built-in module and the active invoice generator uses PDFKit. Both lockfiles were updated by npm.
- Removed the unused `ruleText` helper from `master/BookingFormTab.tsx`, four unreferenced URL helpers and an uncalled order-summary calculator. The checkout calculator and centralized pricing paths continue to serve their existing callers. Removed unused imports from Service controllers, models and the bundle router.
- Updated `server/.env.example` with the supported unpaid-order policy variables and kept expiry disabled by default.
- API endpoint, test file and image asset removals total zero. The dashboard and reports stay reachable through the existing routes. Chart.js remains a shared dependency of the Vendor Manager and Service Partner dashboards.

## Validation and storage

| Check | Before | After |
| --- | --- | --- |
| Service server and API contracts | 104 passed, 8 opt-in cases skipped | 104 passed, 8 opt-in cases skipped |
| Service database integration on the restored copy | 69 passed | 69 passed |
| Full server suite | 385 passed, 6 Windows child-process failures, 3 skipped | 391 passed, 3 skipped with normal Windows path access |
| Client TypeScript and production build | Blocked by unused `ruleText` | Passed |
| Client ESLint | 130 errors, 20 warnings | 124 errors, 20 warnings |
| Client Vitest | 122 passed, 5 RM Notifications failures | 127 passed on rerun with a 15-second test timeout |

The database suite covered published Home and legacy fallbacks, draft visibility across catalog endpoints, booking and checkout, simulated payment and retry, applicant-specific documents, document publication and rollback, order details, pricing, wallet concurrency and refunds. A separate empty schema, created from historical DDL without customer rows, upgraded through Service Master, Home, Booking, Readiness and cleanup. The P0 fixture exercised the retained `20261117_*` migrations. The historical MySQL 8 schema fixture used a compatible MariaDB collation for the replay. Native installed-app builds and external consumer telemetry were unavailable. Route-mount and contract tests verify compatibility at the backend boundary.

The first post-cleanup Vitest run with the default timeout had six RM Notifications failures. The slower rerun used two workers and passed all 25 files. One historical-schema inspection command included rows from the existing dump in its tool output. This report and its inventories use schema metadata and aggregate counts.

| Size or count | Before | After |
| --- | ---: | ---: |
| Working tree on disk, excluding `.git` | About 1.20 GB, reconstructed from the baseline inventory | About 758 MB |
| Tracked files and cleanup migration, excluding this report | 1,299 | 1,270 |
| Tracked client tree | 7.01 MB | 6.94 MB |
| Tracked server tree and cleanup migration | 31.36 MB | 6.76 MB |
| Server dependencies | 762.28 MB | 343.63 MB |
| Client dependencies | 327.35 MB | 326.53 MB |
| Removed temporary logs and UAT capture | 218,689 bytes | 0 |
| Entire database | 249 tables, 2 views, 2,655 columns, 727 indexes | 249 tables, 2 views, 2,655 columns, 725 indexes |
| MariaDB reported data and index allocation | 32.46 MB data, 15.94 MB indexes | 32.46 MB data, 15.94 MB indexes |
| Allocated data and indexes for the Service inventory below | 6.16 MB data, 2.15 MB indexes | 6.16 MB data, 2.15 MB indexes |
| Client production output | Baseline blocked. Existing local `dist` measured 6.84 MB with 3.39 MB JS/CSS | Fresh build measured 7.08 MB with 3.63 MB JS/CSS |

Most of the working-tree reduction came from dependency pruning. The archived historical dump accounted for 24.40 MB of the reduction inside the repository. The existing `dist` was built earlier and lacks a comparable source baseline. Remaining large directories include both dependency trees, `server/uploads` at about 46.6 MB and `server/files` at about 20.8 MB. MariaDB reported the same allocated bytes after dropping the two indexes. No table rebuild ran.

## Retention and recovery

The active pricing engine, pricing contract and history, support and trust data, booking and document snapshots, `slot_ref`, Home layout and legacy responses, wallets, payments, refunds, order history, campaigns, worker registrations and applied migrations are retained. Empty tables with current or configured feature references, shared Vendor Manager integration, historical audit evidence, externally visible fields and endpoints, scheduled jobs and database-addressed assets are retained. The parked financial-services dashboard file was outside the Insurance and Investment cleanup scope. Broader removals need installed-client and external-consumer evidence, confirmed data retention, or a verified asset ownership and URL inventory. See the [Service API contract](service-module-api-integration.md), [Booking Details contract](service-booking-flow-integration.md) and [Service Home contract](service-home-mobile-integration.md).

The access-restricted archive is `%LOCALAPPDATA%\RewardPlanners\ServiceCleanup-20261204\`. `schema-before.sql` captures pre-change DDL. `database-before.sql` was restored into a disposable schema and checked against the pre-change inventory. `backup_before_svc.sql` is the preserved historical copy.

To restore the two index definitions in the local schema if needed, apply these statements after checking the index names with `SHOW INDEX`. Each table already has the equivalent unique key.

```sql
ALTER TABLE service_home_sections ADD UNIQUE INDEX section_key (section_key);
ALTER TABLE service_related_services
  ADD UNIQUE INDEX unique_relation (service_id, related_service_id);
```

Recover tracked files from this branch's pre-cleanup Git revision `1409e5d`. Restoring package manifests and lockfiles and running `npm ci` in each workspace restores the old dependency sets. For full database recovery, import `database-before.sql` into a fresh isolated local schema and verify counts before replacing any working schema.

## Reference inventory


<details>
<summary>Unmounted dashboard mock files removed</summary>

- `partnerManagers/api/partnerManagersApi.ts`
- `partnerManagers/components/PartnerManagerTable.tsx`
- `partnerManagers/mock/partnerManagers.mock.ts`
- `partnerManagers/pages/PartnerManagerList.tsx`
- `partnerManagers/pages/PartnerManagerOnboard.tsx`
- `partnerManagers/store/usePartnerManagers.ts`
- `partnerManagers/types.ts`
- `servicePartners/api/servicePartnersApi.ts`
- `servicePartners/components/ServicePartnerFilters.tsx`
- `servicePartners/components/ServicePartnerTable.tsx`
- `servicePartners/components/StatusChip.tsx`
- `servicePartners/mock/servicePartners.mock.ts`
- `servicePartners/pages/ServicePartnerList.tsx`
- `servicePartners/pages/ServicePartnerOnboard.tsx`
- `servicePartners/pages/ServicePartnerProfile.tsx`
- `servicePartners/store/useServicePartners.ts`
- `servicePartners/types.ts`
- `servicePartners/validation/servicePartnerValidation.ts`

</details>

<details>
<summary>Mounted API inventory - 179 core method/path definitions and 14 External Services definitions</summary>

Core paths are relative to both `/v1` and `/api/crm/v1`. The consumer descriptions come from repo call sites, route authorization and the retained integration guides. App release telemetry, customer-web callers and third-party usage were unavailable. Manager-only and legacy routes are both retained. Insurance and mutual-fund routers are outside this cleanup scope.

**`/service-manager`**  
Service Manager and Admin workspace. See workspaceApi, ServiceDashboard, ServiceCatalogPage, CommercialPage, ServiceReportsPage and readiness pages.

- `GET /bundles/pricing`
- `PATCH /bundles/:id/pricing`
- `GET /support-contacts`
- `PUT /support-contacts`
- `POST /support-contacts/:id/approve`
- `GET /trust-claims`
- `POST /trust-claims`
- `PATCH /trust-claims/:id`
- `POST /trust-claims/:id/:decision(approve|reject|retire)`
- `GET /diagnostics/content-duplicates`
- `GET /diagnostics/pricing`
- `GET /dashboard/summary`
- `GET /in-house/summary`
- `GET /audit-logs`
- `PATCH /classification/:kind/:id`
- `GET /catalog/:kind`
- `GET /services/:id/documents`
- `POST /services/:id/documents`
- `PATCH /services/:id/documents/:documentId`
- `POST /catalog/:kind`
- `PATCH /catalog/:kind/:id`
- `PATCH /pricing/:id`
- `PATCH /reward-rules/:id`
- `POST /reward-rules/preview`

**`/service-manager/master`**  
Service Manager and Admin Master editor, pricing history, import, booking forms and document publication. See masterApi and diagnosticsApi.

- `GET /categories`
- `GET /services`
- `GET /services/:id`
- `PATCH /services/:id`
- `PATCH /variants/:id/pricing`
- `POST /pricing/preview`
- `POST /services/:id/publish`
- `POST /services/:id/unpublish`
- `POST /services/:id/archive`
- `POST /services/:id/discard-staged`
- `GET /pricing-history`
- `GET /services/:id/booking-form`
- `PUT /services/:id/booking-form/draft`
- `POST /services/:id/booking-form/publish`
- `POST /services/:id/booking-form/discard`
- `GET /services/:id/booking-form/versions`
- `POST /services/:id/booking-form/versions/:versionId/restore`
- `GET /services/:id/documents`
- `PUT /services/:id/documents/draft`
- `POST /services/:id/documents/preview`
- `POST /services/:id/documents/submit`
- `POST /services/:id/documents/approve`
- `POST /services/:id/documents/send-back`
- `POST /services/:id/documents/publish`
- `POST /services/:id/documents/discard`
- `GET /services/:id/documents/versions`
- `POST /services/:id/documents/versions/:versionId/rollback`
- `PATCH /documents/:id/booking-rules`
- `GET /import/template`
- `GET /import/batches`
- `POST /import/validate`
- `POST /import/:batchId/commit`
- `GET /import/:batchId/report`

**`/service-manager/home`**  
Service Manager and Admin Home Screen Management through homeApi.

- `GET /config`
- `PUT /draft`
- `POST /draft/validate`
- `POST /draft/discard`
- `POST /publish`
- `GET /preview`
- `GET /versions`
- `POST /versions/:id/restore`
- `GET /banners`
- `POST /banners`
- `PATCH /banners/reorder`
- `PATCH /banners/:id`
- `POST /banners/:id/:action(publish|unpublish|archive)`
- `POST /media`
- `GET /search/:kind(services|variants|categories|bundles|campaigns)`
- `GET /cms`

**`/service`**  
Mobile catalog and legacy Home readers, plus legacy back-office catalog and Home editors. Retained for older installs and legacy dashboard links.

- `GET /all-services`
- `GET /search/suggestions`
- `POST /search/history`
- `GET /search/history`
- `DELETE /search/history`
- `GET /find/:id`
- `GET /by-category/:categoryId`
- `GET /details/:id`
- `POST /create-service`
- `PUT /update/:id`
- `DELETE /remove/:id`
- `POST /feedback`
- `GET /home`
- `GET /home/sections/:sectionKey`
- `GET /related/:serviceId`
- `GET /support-config`
- `POST /home-sections`
- `GET /home-sections`
- `PUT /home-sections/:id`
- `DELETE /home-sections/:id`
- `POST /home-sections/:sectionId/items`
- `GET /home-sections/:sectionId/items`
- `DELETE /home-section-items/:id`
- `POST /related-services`
- `GET /related-services/:serviceId`
- `PUT /related-services/:id`
- `DELETE /related-services/:id`
- `GET /top-picks`
- `GET /value-added/:serviceId`

**`/category`**  
Mobile category discovery and back-office catalog management.

- `GET /all-categories`
- `POST /create-category`
- `GET /find/:id`
- `PUT /update/:id`
- `DELETE /remove/:id`

**`/service-variant`**  
Mobile variant discovery and back-office variant and section management.

- `POST /create-variant`
- `PUT /update-variant/:id`
- `GET /find/:serviceId`
- `DELETE /remove/:id`
- `GET /variant-section/:variantId`
- `POST /variant-section`
- `DELETE /variant-section/:id`

**`/service-banner`**  
Mobile Home banner readers and back-office banner management.

- `POST /create`
- `PUT /update/:id`
- `GET /`
- `DELETE /:id`
- `GET /admin-banners`

**`/service-bundle`**  
Mobile bundle catalog and back-office bundle management.

- `GET /`
- `GET /bundle-detail/:id`
- `POST /create-bundle`
- `PUT /update-bundle/:id`
- `DELETE /delete-bundle/:id`

**`/service-campaign`**  
Mobile campaign and offer discovery.

- `GET /home`
- `GET /list`
- `GET /details/:id`
- `GET /:id/services`

**`/service-cart`**  
Authenticated mobile customer cart and bundle flow.

- `POST /add`
- `POST /add-bundle/:bundleId`
- `GET /cart-items`
- `DELETE /item/:id`
- `DELETE /bundle/:bundleId`
- `DELETE /clear`

**`/service-checkout`**  
Authenticated mobile Review & Pay, cart and Buy Now.

- `GET /checkout-preview`
- `POST /cart`
- `GET /buy-now-preview`
- `POST /buy-now`
- `GET /buy-now-bundle-preview`
- `POST /buy-now-bundle`

**`/service-booking`**  
Authenticated mobile Booking Details, drafts and booking summary.

- `GET /form`
- `POST /details`
- `PUT /details/:ref`
- `GET /details/:ref`
- `DELETE /details/:ref`
- `POST /details/:ref/validate`
- `GET /summary`

**`/service-document`**  
Legacy back-office document rules and customer document contract.

- `POST /create-document`
- `GET /find/:serviceId`
- `DELETE /remove/:id`

**`/service-enquiry`**  
Mobile enquiry creation and shared Service Manager/Vendor Manager enquiry operations.

- `POST /`
- `GET /`
- `GET /:id`
- `PUT /:id/status`
- `POST /send-enquiry-notification`

**`/service-form`**  
Mobile enquiry-only form discovery.

- `GET /form/:serviceId`

**`/service-orders`**  
Authenticated mobile payment, history, cancellation, invoice and documents, plus shared manager order and staff operations.

- `POST /create-order`
- `POST /verify-payment`
- `POST /settle-zero-payable`
- `GET /payment-status/:parentOrderId`
- `GET /my-orders`
- `GET /order-details/:parentOrderId`
- `GET /invoice-details/:parentId`
- `POST /submit-documents/:parentOrderId`
- `GET /admin-orders`
- `GET /admin-order-details/:parentOrderId`
- `PUT /status/:id`
- `GET /cancellation-reasons`
- `POST /cancel-order-request`
- `GET /cancellation-details/:serviceOrderId`
- `GET /issue-types`
- `POST /order-help`
- `GET /order-help/:serviceOrderId`
- `GET /admin-orders/assignable-staff`
- `POST /admin-orders/:parentOrderId/documents/:documentKey/verify`
- `POST /admin-orders/:parentOrderId/notes`
- `PUT /admin-orders/item/:id/assignee`

**`/service-order-documents`**  
Order document views used by customer and back-office order operations.

- `GET /documents/:orderId`
- `GET /parent-documents/:parentOrderId`

**`/v1/external-services`**  
External Services customer contract. Installed-client usage was inferred from the route contract.

- `GET /providers`
- `GET /providers/:providerId/types`
- `GET /providers/:providerId/types/:typeId/categories`
- `GET /types`
- `GET /types/:typeId/categories`
- `GET /categories/:categoryId/form`
- `POST /photos`
- `POST /enquiries`
- `GET /enquiries`
- `GET /enquiries/:enquiryId`

**`/api/crm/admin/external-services`**  
Service Manager and Admin External Services enquiry workspace. See CleaningRestoEnquiries.

- `GET /enquiries`
- `GET /enquiries/:enquiryId`
- `PATCH /enquiries/:enquiryId/status`
- `POST /enquiries/:enquiryId/activities`

</details>

<details>
<summary>Local database inventory - exact row counts before the index migration</summary>

Allocated sizes are reported by MariaDB in KiB. The API areas link each table to the route inventory above and the dashboard consumers described there. Backend files are static SQL matches in the application and operational scripts, shown by basename. Read and write labels describe visible SQL access. * marks a scheduled worker. Booking, order, document, invoice, cancellation, wallet and refund tables also retain historical transaction or snapshot dependencies. Tables whose name did not match a static source reference require runtime or external usage evidence before removal.

| Table | Rows | Data KiB | Index KiB | API and dashboard area | SQL access and backend references | Foreign key dependencies |
| --- | ---: | ---: | ---: | --- | --- | --- |
| `campaign_service_items` | 0 | 16 | 48 | Catalog, campaigns, CMS | Read and write (`campaignModel.js`, `serviceOffers.js`) | `campaigns`, `service_variants`, `services` |
| `content_effective_service_offers` | View | ? | ? | Catalog, campaigns, CMS | Read (`serviceOffers.js`) | None recorded |
| `content_service_offers` | 0 | 16 | 32 | Catalog, campaigns, CMS | Read and write (`contentZoneModel.js`) | `content_zone_entries`, `service_variants`, `services` |
| `customer_wallet` | 306 | 16 | 32 | Orders, checkout, Finance | Read and write (`authModel.js`, `cartModel.js`, `checkoutModel.js`, `checkoutService.js`, `companyWalletModel.js`, `ecommerceWalletService.js`, `fitnessModel.js`, `fitnessService.js`, `globalModel.js`, `otpService.js`, `paymentClosure.js`, `report-service-manager-p0.js`, `rewardModel.js`, `serviceLedger.js`, `serviceWalletService.js`, `transactionRewardService.js`, `walletModel.js`) | `customer` |
| `external_parent_order_documents` | 23 | 16 | 0 | External Services | Read and write (`serviceController.js`, `serviceModel.js`) | None recorded |
| `external_service_cart` | 2 | 16 | 48 | External Services | Read and write (`serviceModel.js`) | `api_clients`, `external_service_cart_items` |
| `external_service_cart_items` | 3 | 16 | 64 | External Services | Read and write (`serviceModel.js`) | `external_service_cart`, `service_variants`, `services` |
| `external_service_enquiries` | 5 | 16 | 96 | External Services | Write (`serviceModel.js`) | `api_clients` |
| `external_service_feedback` | 0 | 16 | 64 | External Services | Read and write (`serviceController.js`) | `api_clients`, `external_service_orders` |
| `external_service_order_cancellation_timeline` | 6 | 16 | 16 | External Services | Read and write (`serviceController.js`, `serviceModel.js`, `serviceOrderModel.js`) | `external_service_orders` |
| `external_service_order_cancellations` | 6 | 16 | 64 | External Services | Read and write (`serviceController.js`, `serviceModel.js`, `serviceOrderModel.js`) | `api_clients`, `external_service_orders` |
| `external_service_order_refunds` | 0 | 16 | 48 | External Services | Read and write (`retryCron.js *`, `serviceController.js`, `serviceModel.js`, `serviceOrderModel.js`) | `api_clients`, `external_service_orders` |
| `external_service_orders` | 16 | 16 | 112 | External Services | Read and write (`retryCron.js *`, `serviceController.js`, `serviceModel.js`, `serviceOrderModel.js`, `webhook.js`) | `api_clients`, `external_service_feedback`, `external_service_order_cancellation_timeline`, `external_service_order_cancellations`, `external_service_order_refunds` |
| `invoices` | 37 | 16 | 96 | Orders, checkout, Finance | Read and write (`checkoutModel.js`, `dashboardService.js`, `ecommerceOrderPlaced.js`, `migrate-invoices-add-flea-market-schedule.js`, `orderController.js`, `orderModel.js`, `reportService.js`, `vendorFleaMarketPurchasesService.js`, `verify-vendor-flea-market-purchases-isolation.js`, `webhook.js`) | `flea_market_locations`, `flea_market_schedules`, `flea_market_sessions` |
| `parent_order_documents` | 59 | 16 | 0 | Orders, documents, Master | Read and write (`serviceOrderController.js`, `serviceOrderDocumentModel.js`, `serviceOrderManagerController.js`) | None recorded |
| `payments` | 6 | 16 | 16 | Orders, checkout, Finance | Unverified | None recorded |
| `service_banners` | 26 | 16 | 0 | Home, catalog | Read and write (`notificationMediaModel.js`, `serviceBannerModel.js`, `serviceHomeModel.js`, `serviceHomeResolver.js`, `serviceModel.js`) | None recorded |
| `service_booking_drafts` | 13 | 16 | 48 | Booking, checkout, Master | Read and write (`serviceBookingModel.js`) | None recorded |
| `service_booking_form_versions` | 0 | 16 | 32 | Booking, checkout, Master | Read and write (`serviceBookingModel.js`, `serviceDocumentVersionModel.js`) | None recorded |
| `service_bundle_items` | 10 | 16 | 48 | Bundles, Home, checkout | Read and write (`contentZoneModel.js`, `managerWorkspaceModel.js`, `serviceBookingModel.js`, `serviceBundleModel.js`, `serviceBundlePricingModel.js`, `serviceCartController.js`, `serviceCartModel.js`, `serviceCheckoutController.js`, `serviceClassificationModel.js`, `serviceHomeResolver.js`) | `service_bundles`, `service_variants`, `services` |
| `service_bundle_sections` | 4 | 16 | 16 | Bundles, Home, checkout | Read (`serviceBundleModel.js`) | None recorded |
| `service_bundles` | 3 | 16 | 0 | Bundles, Home, checkout | Read and write (`campaignModel.js`, `checkoutGuards.js`, `contentZoneModel.js`, `enquiryNotification.js`, `serviceBannerController.js`, `serviceBookingModel.js`, `serviceBundleController.js`, `serviceBundlePricingModel.js`, `serviceCartController.js`, `serviceCartModel.js`, `serviceCheckoutController.js`, `serviceEnquiryController.js`, `serviceEnquiryModel.js`, `serviceHomeModel.js`, `serviceHomeResolver.js`) | `content_bundle_offers`, `service_bundle_items` |
| `service_cart` | 187 | 16 | 16 | Cart, checkout | Read and write (`serviceBookingModel.js`, `serviceCartModel.js`, `serviceCheckoutController.js`) | `customer`, `service_cart_items` |
| `service_cart_items` | 11 | 16 | 48 | Cart, checkout | Read and write (`serviceBookingModel.js`, `serviceCartController.js`, `serviceCartModel.js`) | `service_cart`, `service_variants`, `services` |
| `service_categories` | 7 | 16 | 32 | Catalog, Master | Read and write (`campaignModel.js`, `catalogPricing.js`, `checkoutGuards.js`, `contentZoneModel.js`, `managerWorkspaceModel.js`, `migrate-service-manager-local.js`, `notificationMediaModel.js`, `report-service-manager-p0.js`, `serviceCategoryModel.js`, `serviceClassificationModel.js`, `serviceHomeModel.js`, `serviceHomeResolver.js`, `serviceMasterModel.js`, `serviceMasterSchema.js`, `serviceModel.js`, `serviceSupportTrustModel.js`) | None recorded |
| `service_document_versions` | 13 | 80 | 16 | Orders, documents, Master | Read and write (`service-document-audit.js`, `serviceDocumentVersionModel.js`) | None recorded |
| `service_documents` | 213 | 48 | 16 | Orders, documents, Master | Read and write (`managerWorkspaceModel.js`, `service-document-audit.js`, `serviceBookingModel.js`, `serviceCartModel.js`, `serviceCheckoutController.js`, `serviceController.js`, `serviceDetailEnrichment.js`, `serviceDiagnosticsModel.js`, `serviceDocumentModel.js`, `serviceDocumentVersionModel.js`, `serviceMasterModel.js`, `serviceModel.js`, `serviceOrderDocumentModel.js`, `serviceOrderRequirements.js`) | None recorded |
| `service_enquiries` | 33 | 16 | 80 | Enquiries, forms | Read and write (`enquiryNotification.js`, `managerScope.js`, `managerWorkspaceModel.js`, `serviceEnquiryController.js`, `serviceEnquiryModel.js`) | `customer` |
| `service_enquiry_fields` | 143 | 16 | 32 | Enquiries, forms | Read and write (`serviceFormModel.js`, `serviceMasterModel.js`) | None recorded |
| `service_feedback` | 2 | 16 | 32 | Catalog, Master | Read and write (`serviceBundleModel.js`, `serviceController.js`, `serviceModel.js`, `serviceOrderController.js`) | None recorded |
| `service_home_layout_versions` | 84 | 1552 | 48 | Home, catalog | Read and write (`serviceController.js`, `serviceHomeModel.js`) | `eusers` |
| `service_home_section_items` | 135 | 16 | 0 | Home, catalog | Read and write (`serviceDiagnosticsModel.js`, `serviceHomeModel.js`, `serviceModel.js`) | None recorded |
| `service_home_sections` | 10 | 16 | 32 | Home, catalog | Read and write (`serviceDiagnosticsModel.js`, `serviceHomeModel.js`, `serviceModel.js`) | None recorded |
| `service_import_batches` | 4 | 1552 | 32 | Master, Manager workspace | Read and write (`service-document-audit.js`, `serviceMasterModel.js`) | `eusers`, `service_master_staging` |
| `service_invoices` | 22 | 16 | 16 | Orders, checkout, Finance | Read and write (`generate-dummy-invoices.js`, `paymentFinalizer.js`, `service-invoice.js`, `serviceOrderController.js`) | None recorded |
| `service_manager_audit_logs` | 367 | 1552 | 48 | Master, Manager workspace | Read and write (`managerOrderStatus.js`, `managerWorkspaceModel.js`, `migrate-service-manager-local.js`, `serviceBookingModel.js`, `serviceBundlePricingModel.js`, `serviceClassificationModel.js`, `serviceDocumentVersionModel.js`, `serviceHomeModel.js`, `serviceMasterModel.js`, `serviceOrderManagerController.js`, `serviceOrderModel.js`, `serviceSupportTrustModel.js`) | `eusers` |
| `service_master_staging` | 18 | 48 | 48 | Master, Manager workspace | Read and write (`serviceMasterModel.js`) | `service_import_batches`, `service_variants`, `services` |
| `service_order_booking_details` | 6 | 16 | 32 | Booking, checkout, Master | Read and write (`paymentFinalizer.js`, `service-document-audit.js`, `serviceBookingModel.js`, `serviceDocumentSlots.js`, `serviceDocumentVersionModel.js`, `serviceOrderController.js`, `serviceOrderRequirements.js`) | None recorded |
| `service_order_cancellation_timeline` | 15 | 16 | 0 | Orders, checkout, Finance | Read and write (`orderController.js`, `serviceOrderController.js`, `serviceOrderModel.js`) | None recorded |
| `service_order_cancellations` | 9 | 16 | 32 | Orders, checkout, Finance | Read and write (`managerOrderStatus.js`, `managerWorkspaceModel.js`, `orderController.js`, `serviceOrderController.js`, `serviceOrderModel.js`) | None recorded |
| `service_order_document_requirements` | 28 | 16 | 48 | Orders, documents, Master | Read and write (`serviceDocumentSlots.js`) | None recorded |
| `service_order_document_slots` | 28 | 16 | 32 | Orders, documents, Master | Read and write (`serviceDocumentSlots.js`, `serviceOrderController.js`, `serviceOrderManagerController.js`) | None recorded |
| `service_order_events` | 6 | 16 | 16 | Orders, checkout, management | Read and write (`managerOrderStatus.js`, `paymentClosure.js`, `paymentFinalizer.js`, `serviceBookingModel.js`, `serviceOrderController.js`, `serviceOrderManagerController.js`, `zeroPayableSettlement.js`) | None recorded |
| `service_order_issue_type` | 5 | 16 | 0 | Orders, checkout, management | Read (`serviceOrderController.js`) | None recorded |
| `service_order_refunds` | 3 | 16 | 48 | Orders, checkout, Finance | Read and write (`retryCron.js *`, `serviceOrderController.js`, `serviceOrderModel.js`, `serviceRefundClaims.js`) | None recorded |
| `service_orders` | 136 | 48 | 96 | Orders, checkout, management | Read and write (`accountPurgeCron.js *`, `adminNotificationService.js`, `generate-dummy-invoices.js`, `managerOrderStatus.js`, `managerScope.js`, `managerWorkspaceModel.js`, `orderController.js`, `paymentClosure.js`, `paymentFinalizer.js`, `report-service-manager-p0.js`, `retryCron.js *`, `service-document-audit.js`, `service-invoice.js`, `serviceBookingModel.js`, `serviceBundleModel.js`, `serviceController.js`, `serviceDocumentSlots.js`, `serviceDocumentVersionModel.js`, `serviceHomeResolver.js`, `serviceMasterModel.js`, `serviceModel.js`, `serviceOrderController.js`, `serviceOrderDocumentController.js`, `serviceOrderDocumentModel.js`, `serviceOrderManagerController.js`, `serviceOrderModel.js`, `serviceOrderNotification.js`, `serviceOrderRequirements.js`, `serviceRefundClaims.js`, `serviceRewards.js`, `serviceWalletService.js`, `supportController.js`, `webhook.js`, `zeroPayableSettlement.js`) | None recorded |
| `service_payment_closures` | 0 | 16 | 32 | Orders, checkout, Finance | Read and write (`paymentClosure.js`) | None recorded |
| `service_pricing_history` | 23 | 16 | 48 | Master, Manager workspace | Read and write (`serviceMasterModel.js`) | `eusers`, `services` |
| `service_related_services` | 0 | 16 | 32 | Home, catalog | Read and write (`serviceDiagnosticsModel.js`, `serviceModel.js`) | None recorded |
| `service_search_history` | 12 | 16 | 32 | Home, catalog | Read and write (`serviceController.js`) | `customer` |
| `service_sections` | 36 | 64 | 16 | Catalog, Master | Read and write (`serviceDiagnosticsModel.js`, `serviceMasterModel.js`, `serviceSectionModel.js`) | `services` |
| `service_support_contacts` | 0 | 16 | 16 | Catalog, Manager settings | Read and write (`serviceSupportTrustModel.js`) | None recorded |
| `service_trust_claims` | 0 | 16 | 16 | Catalog, Manager settings | Read and write (`serviceSupportTrustModel.js`) | None recorded |
| `service_variant_sections` | 267 | 96 | 16 | Catalog, Master | Read and write (`managerScope.js`, `serviceDiagnosticsModel.js`, `serviceMasterModel.js`, `serviceVariantModel.js`) | None recorded |
| `service_variants` | 48 | 16 | 32 | Catalog, Master | Read and write (`campaignModel.js`, `catalogPricing.js`, `checkoutGuards.js`, `contentZoneModel.js`, `customerPricing.js`, `managerScope.js`, `managerWorkspaceModel.js`, `service-document-audit.js`, `serviceBookingModel.js`, `serviceBundleModel.js`, `serviceBundlePricingModel.js`, `serviceCartController.js`, `serviceCartModel.js`, `serviceCheckoutController.js`, `serviceController.js`, `serviceDiagnosticsModel.js`, `serviceDocumentSlots.js`, `serviceDocumentVersionModel.js`, `serviceEnquiryModel.js`, `serviceHomeModel.js`, `serviceHomeResolver.js`, `serviceManagerRoute.js`, `serviceMasterModel.js`, `serviceModel.js`, `serviceOffers.js`, `serviceOrderController.js`, `serviceOrderModel.js`, `serviceOrderNotification.js`, `serviceVariantModel.js`, `supportController.js`, `zeroPayableSettlement.js`) | `campaign_service_items`, `content_service_offers`, `external_service_cart_items`, `service_bundle_items`, `service_cart_items`, `service_master_staging` |
| `service_wallet_reservations` | 7 | 16 | 32 | Orders, checkout, Finance | Read and write (`paymentClosure.js`, `serviceWalletService.js`) | None recorded |
| `services` | 36 | 160 | 48 | Catalog, Master | Read and write (`adminNotificationService.js`, `campaignModel.js`, `catalogPricing.js`, `checkoutGuards.js`, `contentZoneModel.js`, `customerPricing.js`, `enquiryNotification.js`, `managerOrderStatus.js`, `managerScope.js`, `managerWorkspaceModel.js`, `migrate-service-manager-local.js`, `notificationMediaModel.js`, `report-service-manager-p0.js`, `service-document-audit.js`, `service-invoice.js`, `serviceBannerController.js`, `serviceBookingModel.js`, `serviceBundleModel.js`, `serviceBundlePricingModel.js`, `serviceCartController.js`, `serviceCartModel.js`, `serviceCheckoutController.js`, `serviceClassificationModel.js`, `serviceController.js`, `serviceDiagnosticsModel.js`, `serviceDocumentSlots.js`, `serviceDocumentVersionModel.js`, `serviceEnquiryController.js`, `serviceEnquiryModel.js`, `serviceHomeModel.js`, `serviceHomeResolver.js`, `serviceManagerRoute.js`, `serviceMasterModel.js`, `serviceModel.js`, `serviceOrderController.js`, `serviceOrderModel.js`, `serviceOrderNotification.js`, `serviceOrderRequirements.js`, `serviceSupportTrustModel.js`, `supportController.js`, `zeroPayableSettlement.js`) | `campaign_service_items`, `content_service_offers`, `external_service_cart_items`, `service_bundle_items`, `service_cart_items`, `service_master_staging`, `service_pricing_history`, `service_sections` |
| `wallet_reservations` | 75 | 16 | 32 | Orders, checkout, Finance | Read and write (`ecommerceWalletService.js`) | None recorded |
| `wallet_transactions` | 427 | 64 | 64 | Orders, checkout, Finance | Read and write (`companyWalletModel.js`, `ecommerceWalletService.js`, `employeeModel.js`, `fitnessModel.js`, `fitnessService.js`, `globalModel.js`, `managerWorkspaceModel.js`, `orderModel.js`, `report-service-manager-p0.js`, `rewardModel.js`, `serviceLedger.js`, `serviceOrderModel.js`, `shipmentCron.js *`, `transactionRewardService.js`, `walletModel.js`) | `customer` |

</details>
