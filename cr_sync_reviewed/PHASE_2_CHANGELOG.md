# Phase 2 changes

Reviewed copies are in this folder. The originals in Desktop/cr_sync remain unchanged.

## 00_schema_check.sql

The original listed available columns by name and unique index members. It omitted missing tables, type detail, defaults, non-unique indexes, storage and foreign keys. Its prefix pattern used wildcard underscores and its ledger query assumed the table existed.

The revision inventories an explicit table list, related wallet and staff columns, both naming families, server settings, ordered column and index metadata, primary and unique keys, checks, incoming and outgoing references, FK actions, triggers and migrations. Six comparison flags use the local schema as a baseline. Review raw rows when a flag differs.

## 02_sync_catalogue_pricing.sql

The original had two session statements and 151 row statements. Its 13 provider mappings used INSERT IGNORE. Upserts could silently change content, versions, dates, published_by and updated_by. Category lookups could select zero rows. History skipped matches by price/version/action without validating the payload or remapping the provider inside JSON. The commented commit did not supply a review gate.

The revision uses eight explicit insert-select statements. It resolves parents by scoped business keys, checks source references, rejects duplicate, empty, extra, divergent or orphaned rows, and checks schema, ledger, transaction state, triggers and effective periods. It preserves existing attribution and reports inserted, updated and skipped counts separately. Updates are deliberately zero. It verifies counts, content and protected checksums before returning an open review transaction. No DDL, transaction finalization, customer writes, wallet writes or migration writes are included.

## 03_verify.sql

The original count list omitted three protected tables. Its pricing fingerprint omitted important fields and its joined results could hide orphaned rows. It did not compare the full dynamic field definitions, audit payloads or date rules.

The revision reports all 15 counts, pricing states, per-service history totals, resolved mappings, missing business keys and 56 issue counts. It compares complete business payloads and checks all 16 declared foreign keys. Cost fields are represented by a digest in the price report. Logical row checksums cover the seven protected tables, including the ledger, without issuing table maintenance statements.

## Supporting material

The local schema appendix is documentation only. The scratch harness in build.cjs pins the source files, requires a dedicated named pipe and checks that TCP is disabled and the scratch directory matches. It creates simulated test schemas and intentionally injects conflicts. It is local test tooling only and must stay out of any production package.
