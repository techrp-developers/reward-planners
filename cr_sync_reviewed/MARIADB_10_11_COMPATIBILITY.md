# Cleaning & Restoration | MariaDB 10.11 review

**Local validation passed. Production deployment remains blocked.** The operator reported empty results for all eight target tables in rewardpl_main. Counts cannot establish schema equivalence. No current production definitions, verified backup comparison, authenticated responses or browser session were available.

## Failure analysis

The workspace file 02_sync_catalogue_pricing.sql matches the selected SQL and original tested SHA-256. A separate file named 02_sync_catalogue_pricing (1).sql was unavailable. The original file was left unchanged. Use the two versioned files together. Running the earlier build.cjs produces the old 10.4 files.

Line 8 of the original combines session checks into one SIGNAL. The required version pattern excludes 10.11.20 and the connection equality excludes utf8mb4_unicode_ci. Either predicate raises 1644 / 45000 before START TRANSACTION. The original failed with that exact message on the isolated 10.11.20 instance. The new checks identify each failed requirement. They also check the selected database and read-only session state. A fresh preflight reports all failures together.

The supplied connection collation and the source tables' collation serve different purposes. Both utf8mb4_unicode_ci and utf8mb4_general_ci connections passed the complete batch. An experimental change inside the compound statement reproduced error 1267 when already parsed literals met expressions using the new collation. The final script keeps the connection stable throughout. The runbook selects the intended collation for this session before parsing. No database, table, global or persistent configuration is changed.

Error 2014 is a client result-processing problem. A pending result or error can prevent the next command. The old batch emitted many result sets. The exact phpMyAdmin driver sequence could not be observed. Each revised file returns one tabular result. A dedicated MariaDB client consumed both files and then ran the verification queries on the same connection. This is a tested alternative to phpMyAdmin. See [client protocol error 2014](https://dev.mysql.com/doc/refman/8.4/en/commands-out-of-sync.html).

## Schema evidence

The local reference was reconstructed from the 15 module definitions in the supplied SQL export. No export data statements were executed. The two local instances used the same DDL, deliberately different starting IDs from the source and the seven source migration names. They used different pipe names and data directories with TCP disabled. The test database was named rewardpl_main solely inside the isolated instances. The [source definitions](LOCAL_SCHEMA_REFERENCE.md) describe the baseline.

| Metadata section | Compared rows | 10.4.32 versus 10.11.20 | Actual server |
|---|---:|---|---|
| Tables, types, engines and collations | 15 | Equal | Pending |
| Column order, types, defaults, nullability, charset, collation, extras and generation expressions | 153 | Equal | Pending |
| Index components including primary keys, uniqueness, prefix length and ordering | 75 | Equal | Pending |
| Key columns including composite FK positions and referenced columns | 55 | Equal | Pending |
| Referenced tables and FK actions | 16 | Equal | Pending |
| Named check constraints and expressions | 16 | Equal | Pending |

All 330 serialized rows matched byte for byte. All six original SHA-256 fingerprints matched independently in both servers. No hashes were replaced. The preflight shows a server-only and expected-only row for changed definitions, and flags missing and additional definitions. It also checks ignored indexes, external incoming references, triggers, migration membership and row counts. Full metadata visibility must be confirmed by the database administrator. An account may be unable to see other schemas or triggers. Any difference requires reviewing the affected SHOW CREATE TABLE output, including table options. Do not change expected hashes to force a match.

## Transaction and data guarantees

All eight INSERT statements are unchanged from the tested 10.4 file. Existing IDs and staff attribution remain untouched. Conflicting identities, pricing or ambiguous history stop the batch. Embedded historical provider IDs are resolved from the provider code. Confirm the intended audit provenance before accepting the 33 local events. There are 18 active prices and 15 published. Shoe Restoration, Leather Job Work and Pickup & Delivery remain unpublished. No customer or wallet DML is included.

The old script assigned initial_state again at the end. The new batch keeps the original digest and compares a separate final_state over the seven protected counts and checksums. Review the independent per-table outputs as well. The error handler rolls back only a transaction this batch started and uses [RESIGNAL](https://mariadb.com/docs/server/reference/sql-statements/programmatic-compound-statements/resignal) to retain the original exception. Warnings and missing-data conditions are promoted to blocking errors. Success leaves the transaction open. Manual verification errors after the batch require an explicit rollback.

## Actual local validation

Windows MariaDB 10.11.20 was obtained from the [MariaDB archive](https://archive.mariadb.org/mariadb-10.11.20/winx64-packages/) and verified against the published SHA-256. The test used an utf8mb4 database, utf8mb4_unicode_ci connection, group_concat_max_len 1048576, strict mode, REPEATABLE-READ on entry and enabled foreign key checks. SERIALIZABLE applies to the review transaction. The local environment does not reproduce live privileges, concurrency, phpMyAdmin or unknown production DDL.

| Test | Observed result |
|---|---|
| Original guard | Reproduced error 1644 |
| Versioned preflight, empty baseline | 80 PASS, 7 INFO, zero FAIL, BLOCKED or REVIEW |
| Restoration | 2 types, 1 provider, 13 categories, 39 fields, 13 provider links, 18 prices, 32 price links, 33 history rows |
| First import | 151 inserted, 0 updated, 0 skipped, equal protected digests |
| Same-session 03_verify.sql | All 56 issue counts zero. Transaction still open |
| Explicit rollback | All eight targets returned to zero |
| Populated fixture in a separate scratch database | Only test database guard name adjusted. 151 skipped, 0 inserted or updated |
| Existing transaction | Rejected and left the caller's transaction open |
| Small group concat limit | Rejected with a specific diagnostic |
| Changed column width and table collation | Reported expected-only and server-only rows and failed fingerprints |
| Missing history table | Reported missing table and blocked dependent checks |
| Error injected after final insert | Original error 30999 / 45000 and message survived. No transaction or inserted rows remained |
| Warning and simulated protected digest mismatch | Each separately stopped and rolled back |
| CLI SOURCE of final files, followed by verification and rollback | Exit 0, transaction open before rollback, no 2014 |

The 10.11 protected tables contained the migration ledger and empty customer tables. A digest mismatch was simulated without writing customer records. The production restore rehearsal must check the real protected baseline. No production query, login, backup, import, authenticated API call or web UI test was performed in this phase.

## Release file integrity

- 01_preflight_schema_check_mariadb_10_11.sql — C9107099CD31B55CB14CE4B3765DAC2E5762B74BF3E70AE3C3EDB2A2D9B4B5BB
- 02_sync_catalogue_pricing_mariadb_10_11.sql — 42BA84C94226A552E9F2BE234F89C30180CB1C5C17BDEA52C80E34BB089824BA
- 03_verify.sql — 1563AA66C28428FA4676CAA3E53B83BDC45388D9BED5EFBF58B7DD3C8FADD75A
