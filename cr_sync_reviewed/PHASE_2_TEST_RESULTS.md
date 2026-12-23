# Phase 2 scratch test results

**Passed all ten requested scenarios on MariaDB 10.4.32 for Windows.** No outstanding scratch failures. The instance used a private temporary data directory, a distinct Windows named pipe and disabled TCP. Shutdown completed successfully. No production or live local database was queried. No customer rows from the supplied files were loaded.

## Test fixtures

The harness recreated 15 table structures and used the eight workbook datasets with auto-increment starting at 1000 or higher for catalogue IDs. It seeded the seven migration names for testing only. The populated customer fixture used one synthetic record in each of six protected transaction tables. An independent malformed schema was used for duplicate testing.

| Scenario | Result | Evidence |
|---|---|---|
| First import | Pass | Empty catalogue accepted 151 rows. A second fixture with 16 matching rows accepted 135. |
| Second import | Pass | Captured the first 135 additions in memory before rollback and replayed those exact rows as a fixture. The rerun succeeded. A further rerun with simulated existing staff values inserted 0, updated 0 and skipped 151. All 15 table contents matched before and after. |
| Duplicate code | Pass | In a separate fixture with uniqueness removed, case-equivalent type codes A and a caused rejection. Schema drift alone also stopped the batch. |
| Missing provider | Pass | An unknown provider reference injected into the mapping source raised an unresolved relationship error. |
| Missing category | Pass | An unknown category reference injected into the mapping source raised the same protective error. |
| Price conflict | Pass | Changing SHOE_CLEANING RP price from 300 to 1 blocked the batch. |
| History conflict | Pass | A changed JSON snapshot and a separate repeated price/version each blocked import. All 33 valid snapshots referenced the remapped provider. |
| Customer preservation | Pass | Counts and four checksum words agreed for all seven protected tables before, within and after the test. |
| Rollback | Pass | Both empty and partial imports reported an open transaction. Explicit scratch rollback restored the baseline rows. An already open transaction was rejected. |
| Before and after | Pass | Before verification reported all 18 missing prices. After replay all 56 issue queries returned zero. All six metadata checks matched. |

The first fixture setup omitted required city and pincode fields. The synthetic fixture was corrected. A schema-drift assertion originally expected the index check first, but MariaDB reported the column key change first. The test expectation was corrected. Neither change weakened the import guards.

## Measured row counts

| Suffix | Local | Partial before | Inserted | Skipped | After | Rerun inserted |
|---|---:|---:|---:|---:|---:|---:|
| service_types | 2 | 2 | 0 | 2 | 2 | 0 |
| providers | 1 | 1 | 0 | 1 | 1 | 0 |
| categories | 13 | 13 | 0 | 13 | 13 | 0 |
| category_fields | 39 | 0 | 39 | 0 | 39 | 0 |
| provider_categories | 13 | 0 | 13 | 0 | 13 | 0 |
| service_pricing | 18 | 0 | 18 | 0 | 18 | 0 |
| service_pricing_categories | 32 | 0 | 32 | 0 | 32 | 0 |
| service_pricing_history | 33 | 0 | 33 | 0 | 33 | 0 |
| **Total** | **151** | **16** | **135** | **16** | **151** | **0** |

Updates were zero. All 18 prices were active, 15 published and live, 3 unpublished. The backend catalogue calculator produced matching availability, standard and RP prices, maximum redemption, applicable coins and employee-payment fields for 18 source and scratch price pairs at 0, 20 and 9,999 simulated coins. All 54 comparisons passed. This checks parity using the same calculator, without independently certifying the formulas or testing API responses.

## Untested

Concurrent writes, real server privileges, backup restoration, production schema and history, production API behaviour and the mobile app remain untested. No production results can be inferred from the scratch counts. No commit was performed by the reviewed sync script.

## Reviewed file hashes

SHA-256 digests of the tested SQL files follow.

- 00_schema_check.sql  779B950C0D74FC093291A1F1E73304CF56650274BE280C54948590992962837B
- 02_sync_catalogue_pricing.sql  F655C70FD9358D37240C3235EC6FF1EF812825DCE82A6685B73B7AAE7AB1B8EE
- 03_verify.sql  1563AA66C28428FA4676CAA3E53B83BDC45388D9BED5EFBF58B7DD3C8FADD75A
