# Backend performance review

## Scope and limits

The initial inventory contained 771 JavaScript files. A static pattern scan covered 601 runtime JavaScript files across `app`, `controllers`, `models`, `services`, `middleware`, `config`, `routes`, `utils`, `flea-market`, and `mps-connect`. Tests, migration scripts, maintenance scripts, and Swagger definitions were excluded from the runtime counts. Dependencies, uploaded files, generated assets, and environment secrets were excluded.

This is a repository-wide pattern scan followed by manual inspection of selected hotspots, not a line-by-line correctness audit of every file. Pattern matches include comments and startup-only code and are not themselves proof of a performance problem. No live database, execution plans, production traffic, or endpoint benchmarks were used. Priorities below reflect scaling risks visible in the code, not measured production rankings.

## Implemented changes

Earlier changes already present in the working baseline:

- `app/service/v1/models/mfModel.js`, `getCategoryTree`: batch children and articles, reducing `1 + parent count + child count` queries to at most three.
- `app/service/v1/models/serviceModel.js`, `getHomeSections`: batch items by section type, reducing `1 + supported section count` queries to at most three.
- `app/ecommerce/v1/controllers/reviewController.js`, `getProductReviews`: run three independent reads concurrently after validating product existence. Query count is unchanged; sequential waiting is reduced, subject to database capacity.

This review:

- `app/service/v1/models/serviceVariantModel.js`, `getVariantsWithSections`: batch section reads, reducing `1 + variant count` queries to two, or one when there are no variants. Preserve active-variant filtering, section sort criteria, JSON parsing, response fields, and empty-section arrays.
- Added `app/service/v1/tests/variantSectionQueries.test.js` for grouping, numeric/string identifiers, query count, empty results, and malformed JSON behavior.

The batch changes preserve the existing `ORDER BY` criteria. Rows tied on those criteria had no guaranteed relative order before and still do not. Separate reads also do not provide a transactionally consistent snapshot during concurrent edits; this was already true of the original implementations.

## Prioritized opportunities

| Priority | Location | Observed work | Proposed change and required validation |
| --- | --- | --- | --- |
| High | `app/ecommerce/v1/models/orderModel.js`, `getOrderHistory` | Fetches and aggregates matching order history, derives statuses, then paginates with `slice`. | Move equivalent status derivation and filtering into a grouped query; page order IDs before loading details. Preserve total counts, status aliases, cancellations, shipping totals, and rewards. A simple early `LIMIT` would be incorrect. |
| High | `app/service/v1/models/serviceOrderModel.js`, `getUserOrders` and admin listing | Loads orders, builds parent/bundle groups and summaries, then slices the result. | Page parent orders, then load all children for those parents. Compute summaries separately with the same grouping/status rules. Test mixed-status bundles, date boundaries, totals, and empty pages. |
| High | `utils/vendorReportData.js`, `vendorOrderSummary` | Calls the full vendor report and then slices; item aggregation is expressed over all `eorder_items`. | Separate paginated detail retrieval from summary aggregates. Restrict item aggregation to relevant orders if execution plans confirm this helps. Preserve the latest-shipment and effective-status rules. |
| High | `app/ExternalServices/CleaningResto/services/enquiryService.js`, `listCustomer` / `attachItems` | One item query per enquiry and one photo query per item. | Batch items for the already-authorized page of enquiry IDs, then photos for their item IDs. Preserve customer-only field removal, ordering, JSON parsing, and ownership scope. |
| High | `models/contentZoneModel.js`, `resolveAllZones` / `resolveNavbarModules`; `app/common/controller/cmsController.js` | Resolves each zone/module separately, with default lookups and gallery reads adding queries. | Batch candidate entries and gallery images. Preserve publication windows, priority/creation ordering, splash exclusions, navbar-only fallback, and inactive brand-image behavior. Validate supported MySQL version before choosing window functions. |
| High | `controllers/productController.js`, `controllers/vendorController.js`, `models/productModel.js`, service upload controllers, `mps-connect/common/controller/serviceController.js` | Synchronous reads/deletes occur in request upload paths. | Replace request-time filesystem calls with awaited asynchronous operations; use streams where the upload client accepts them. Keep cleanup on every failure path and bound image/video processing concurrency. Startup-only reads are lower priority. |
| High | `services/Invoice/pdf-service.js`, `flea-market/services/invoicePdfService.js`, `flea-market/services/labelPdfService.js` | Launches a browser per PDF job. | Add bounded PDF job concurrency; consider browser reuse with one isolated page/context per job. Validate cleanup, crash recovery, shutdown, rendering accuracy, peak memory, and isolation. |
| High | `services/Bbps/retryCron.js`, `app/bbps/v1/models/transactionModel.js` | Retry query is unbounded; processing holds a row lock and connection across a provider request. | Design bounded claims and explicit processing leases/idempotency before moving remote work outside the transaction. Preserve crash recovery and exactly-once financial effects. Do not just remove locks or parallelize retries. |
| Medium | Ecommerce/service order models, BBPS transaction history, `controllers/managerReportController.js` | Date filters wrap timestamp columns in `DATE()` / `YEAR()`. | For validated calendar inputs, use inclusive lower/exclusive upper timestamp bounds. Verify legacy input handling, timezone rules, leap days, year boundaries, SQL mode, and query plans first. |
| Medium | `app/service/v1/models/serviceModel.js` | Repeated correlated review counts and minimum-variant derived tables across listings. | Compare current indexed lookups against aggregation restricted to the selected service IDs. Preserve zero counts and all minimum-price ties. A whole-table aggregation is not automatically faster. |
| Medium | `middleware/maintenance.js` | Reads app settings before checking route exemptions, on each request passing this middleware. | Measure its traffic share. Consider coalescing simultaneous reads or an explicitly accepted short cache with invalidation. Preserve `req.appStatus`, drain mode, and immediate maintenance behavior; do not add a stale cache silently. |
| Medium | `config/database.js` | Shared pool has 30 connections and an unlimited wait queue. | Measure pool acquisition delay and DB capacity, then choose pool/queue limits and overload handling. Account for every API/worker process. Increasing connection count is not itself an optimization. |
| Medium | `config/scheduledJobs.js` and worker modules | API startup loads scheduled jobs; multiple application instances can each schedule work. Some workers already use claims or overlap protection. | Audit each job's cross-process claim/idempotency behavior, then separate worker deployment where useful. Keep locks, claims, and bounded concurrency already present in the notification campaign worker. |
| Medium | `controllers/managerReportController.js`, `utils/vendorReportData.js`, spreadsheet export paths | Several reports return or process complete result sets. | Add server-side pagination for interactive reports through a compatible API change; stream or queue large exports. Preserve full-export behavior and matching summary filters. |
| Lower | `app/games/v1/controller/quizController.js` | Random fallback questions use `ORDER BY RAND() LIMIT 5`. | Only replace if the eligible question bank is large enough to matter; validate sampling fairness, scheduled-question exclusion, and no duplicates. |
| Lower | `services/mailBuilder/deviceChangeApproval.js` | Reads the template synchronously for each email. | Use asynchronous reads, or a cache with a defined template-update policy. Verify missing-template errors and deployment updates. |

## Existing optimizations to retain

- `models/rewardModel.js` already batches reward lookups made in the same tick. A call inside `Promise.all` is not necessarily a separate SQL query.
- Ecommerce review media is already fetched for a list of review IDs.
- `services/Notifications/campaignWorker.js` already has bounded concurrency and database-backed delivery state.
- Mutual-fund scheme synchronization already writes in batches.
- Support-ticket schema discovery already has a five-minute cache; it is not a schema query on every request.
- Chat company-user lookup already has a limit, and membership checks enforce tenant scope.
- Fitness and quiz mutations deliberately use locks. Those sequential operations should not be treated as redundant reads without concurrency tests.
- Many provider calls already set timeouts. Check uncovered call sites individually rather than assuming all HTTP calls are unbounded.

## Database validation before index changes

No indexes or database settings were changed. Inspect existing indexes and representative execution plans before proposing migrations. Candidate access paths to compare include:

- Variant sections: `(variant_id, sort_order)`.
- Service homepage items: `(section_id, sort_order)`.
- Service variants: `(service_id, status, price)`.
- Service review counts: `service_orders(service_id, id)` and `service_feedback(service_order_id)`.
- Customer order histories: user ID followed by the applicable date/order columns; include parent grouping requirements for service orders.
- External enquiries: item lookup by enquiry ID and photo lookup by item ID, including existing ordering columns.

These are candidate access paths, not claims that indexes are missing. Avoid duplicating existing indexes or adding wide indexes without measuring write overhead.

## Recommended execution sequence

1. Measure representative endpoints under concurrent load: request p50/p95, query count/time, rows examined, connection wait, event-loop delay, and memory. The repository already has opt-in event-loop diagnostics in `services/schedulerDiagnostics.js`.
2. Batch remaining read-only enquiry and CMS lookups, with response-equivalence tests.
3. Replace full-history pagination with database pagination that preserves derived statuses, bundles, and summaries.
4. Address upload/PDF resource usage and exports with bounded concurrency or worker jobs.
5. Tune verified query/index bottlenecks, then repeat the same load scenarios and compare correctness as well as latency.

No production speedup percentage is claimed by this static review.
