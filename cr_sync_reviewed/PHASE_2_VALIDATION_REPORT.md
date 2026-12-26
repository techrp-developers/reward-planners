# Cleaning & Restoration | Phase 2 validation

**Ready for technical review only. Production execution is blocked pending evidence and approval.** No production connection, live application database connection, backup, API call or mobile test was made. The original Desktop files were preserved. This package contains internal pricing and supplier costs. Keep it private.

## Evidence and scope

The SQL export, workbook Schema and data sheets, saved local schema and verification output, backend models and original scripts were examined. The scratch server reconstructed the 15 module tables from individual schema definitions only. The workbook supplied the eight catalogue datasets. All 151 rows matched the corresponding export tuples, including JSON and decimals. The original export and sync script were never executed. All 151 original DML statements were individually matched to their expected table, columns, lookup expressions, payload and update or existence logic.

The local catalogueModel and pricingModel query the prefix `essential_clean_restoration_`. Index and constraint names containing `svc` do not provide an alternative table mapping. The local customer routes are mounted under `/v1/essential/clean-and-restoration` and `/v1/external-services`. The deployed version is unknown.

All 153 columns matched the workbook after accounting for quotes on five enum defaults. The saved schema confirms column order. Six metadata comparisons passed against the reconstructed schema. All module tables use InnoDB and utf8mb4_general_ci, with utf8mb4_bin on JSON text. [Exact column, index, constraint and dependency definitions](LOCAL_SCHEMA_REFERENCE.md) are included for review.

| Table suffix | Columns | Local rows | Identity or matching rule |
|---|---:|---:|---|
| service_types | 5 | 2 | code |
| providers | 4 | 1 | code |
| categories | 9 | 13 | type code and category code |
| category_fields | 11 | 39 | category within type and field_key |
| provider_categories | 2 | 13 | provider and category within type |
| service_pricing | 33 | 18 | provider code and service_code |
| service_pricing_categories | 6 | 32 | resolved price and category, with provider checked on both composite foreign keys |
| service_pricing_history | 7 | 33 | candidate by resolved price and version, with additional checks below |

These keys are backed by unique indexes or primary keys except for history. The two LEATHER_SHOE categories illustrate why the type must be included. UNITED_SHINE serves all 13 categories.

## Pricing and audit integrity

All 18 prices are active. The 15 published rows have 32 mappings. LEATHER_JOB_WORK, PICKUP_DELIVERY and SHOE_RESTORATION remain unpublished and unmapped. Effective dates, treatment, default flags, display order, pricing role, unit, price ranges, vendor terms, discount mode, redemption eligibility, percentage or fixed value, caps, remarks, publication and version are compared. No extra records are silently retired. A category without a live base option can be enquiry-only.

The calculator derives discounted amounts from the percentage and rounds percentage coins half up. Applicable coins depend on the wallet. Equal prices do not guarantee identical personal payables for different balances. No balances are read or copied by the sync. The model requires all three pricing tables plus enquiries.pricing_summary_snapshot and enquiry_items.pricing_snapshot for schema readiness.

History has an auto-increment id and a **non-unique** (pricing_id, version) index. The source contains 18 version-1 SEED and 15 version-2 PUBLISH events. No repeated service/version pairs were found. All have the same timestamp, so time cannot identify them. All source staff references are null. These seed snapshots have a single embedded provider_id string and business-code mapping arrays. The reviewed SQL reconstructs that string using the resolved provider ID. It compares the complete resulting snapshot byte for byte, action and changed_at. Existing changed_by is retained. Other snapshot layouts, different representations, repeated versions, extra events and mismatches require human review. The rule applies only to this specific dataset. It is not a general history merge. Confirm shared history provenance before accepting a backfill.

## Protected dependencies

| Suffix | Columns | Dependency |
|---|---:|---|
| enquiries | 28 | Type and nullable provider, pricing summary and final billing |
| enquiry_items | 12 | Composite enquiry/type and category/type, pricing snapshot |
| enquiry_activities | 8 | Enquiry |
| enquiry_photos | 5 | Enquiry item |
| enquiry_photo_uploads | 6 | Nullable claimed item |
| payments | 15 | Enquiry, unique gateway order and payment references, amount check |
| schema_migrations | 2 | Seven expected names, local application dates excluded from matching |

All seven are read-only in the reviewed SQL. A different customer population is expected. Compare protected counts and checksums within the same environment. The checksum uses four XOR words from SHA-256 of ordered JSON column values plus a row count. It is a transaction-visible change detector, not proof of backup restorability. No customer payloads are printed.

## Operational limits

The batch accepts only a compatible subset of the reviewed baseline. It inserts missing rows and preserves existing IDs, staff fields and creation/update timestamps. It refuses to update divergent rows. Any real difference needs a separately reviewed resolution. Published timestamps and history timestamps must match. New rows omit staff columns because every source attribution is null.

The batch requires a dedicated MariaDB 10.4 session supporting DELIMITER and anonymous compound statements, strict mode, utf8mb4_general_ci, default repeatable-read isolation, enabled checks and no open transaction. It starts a serializable transaction and uses locking reads over all 15 tables. This can block enquiries and payments during review. A quiescent maintenance window and measured lock impact are necessary. An error may leave earlier changes and locks pending. Stop on any warning or error and discard the failed transaction. No automatic transaction decision is embedded. Rollback can consume auto-increment values.

Metadata fingerprints are intentionally strict. Server differences, insufficient metadata privileges or different schema renderings require review. External references, triggers and additional migrations are blockers. Visibility of triggers and cross-schema dependencies must be confirmed independently. Standalone verification across multiple statements needs a stable snapshot or quiet database.

## Outstanding production evidence

- Sanitized server version, SQL mode, time zone, session settings, schema inventory and migration names, including deployed backend revision and customer route configuration.
- Complete metadata visibility, all foreign keys and triggers, relevant eusers and customer_wallet column availability, and any server-specific dependencies.
- Protected baseline counts and checksums, catalogue and price differences, history overlap and provenance, staff attribution policy and mapping findings. Keep supplier data and customer details private.
- Independently verified full backup and isolated restore comparison, approved maintenance controls and explicit authorization before any production work. A separate decision is required for commit.
- Later production API tests, comparable wallet scenarios and mobile verification remain outstanding. Production counts, inserts, updates, skips and differences are unknown.
