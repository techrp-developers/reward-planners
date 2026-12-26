# United Shine restoration | Operator procedure

**Production is on hold.** These steps describe later authorized work. Keep all SQL and output private because the files include supplier pricing. Never share login links, connection strings, passwords, cookies, access tokens or customer data. Keep files outside public web directories.

## 1. Read-only comparison

After authorization for production checks, use the hosting provider's terminal or a DBA-controlled MariaDB 10.11 client on a trusted server. Use an approved login and prompt for the password. Start in the private directory containing the three files from the [compatibility report](MARIADB_10_11_COMPATIBILITY.md). Verify their checksums. Replace DB_HOST and DB_USER with the confirmed server and account. Do not use a login URL, phpMyAdmin tabs, a pooled application connection, forced error continuation or automatic reconnect.

```sh
umask 077
sha256sum 01_preflight_schema_check_mariadb_10_11.sql 02_sync_catalogue_pricing_mariadb_10_11.sql 03_verify.sql
mariadb --skip-reconnect --default-character-set=utf8mb4 --host=DB_HOST --user=DB_USER --password rewardpl_main
```

At the MariaDB prompt, use each client command on its own line. The session setting is local to this connection. The preflight file itself only reads data.

```sql
SELECT DATABASE(), VERSION(), CONNECTION_ID(), @@in_transaction;
SET SESSION collation_connection='utf8mb4_unicode_ci';
SOURCE 01_preflight_schema_check_mariadb_10_11.sql
```

Confirm the application uses this host and database without sharing its credentials. Require 80 PASS and 7 INFO for the expected empty baseline. Stop for any SQL error, warning, FAIL, BLOCKED or REVIEW. The seven informational rows are the protected counts. Confirm metadata visibility and inspect any unmatched definition against [the reference](LOCAL_SCHEMA_REFERENCE.md). The first JSON field in each definition identifies the table. Request sanitized schema results and any relevant SHOW CREATE TABLE output only. If the host only offers phpMyAdmin, have its DBA use a persistent client. A separate request may lose the transaction.

## 2. Verified backup and rehearsal

Arrange a quiet maintenance window. Pause catalogue edits, customer writes, scheduled jobs and schema changes using the operator's approved process. Establish a new baseline after writes stop. If metadata is compatible, capture the output of the following query set in a new protected file using the terminal's secure transcript feature.

```sql
SOURCE 03_verify.sql
```

Missing catalogue rows and unresolved parents are expected in this **before** report. Investigate existing conflicts, duplicate keys, orphans and invalid periods. Keep customer counts and all four checksum words per table. Do not compare production customers with development customers.

1. Have the hosting provider or authorized DBA create a complete, consistent backup of rewardpl_main with all tables, records, views, routines, events, triggers and necessary recovery metadata. On shared hosting use the provider's database-level backup facility. For a dedicated instance an authorized DBA can follow the [MariaDB full backup and restore procedure](https://mariadb.com/docs/server/server-usage/backup-and-restore/mariadb-backup/full-backup-and-restore-with-mariadb-backup). Confirm engine coverage and record recovery coordinates where applicable.
2. Use a unique backup name. Record timestamp, byte size, backup ID and checksum. Retain the original unchanged and prepare a separate working copy. Stop on any backup warning or incomplete coverage.
3. Restore the copy to a separate isolated 10.11.20 instance with no outbound integrations, event execution or application traffic. Keep the database name rewardpl_main on that isolated instance to preserve the target guard. Independently confirm host identity before connecting. Never restore over production.
4. Compare the complete database object inventory, exact table counts and integrity checks with the frozen baseline. Run both read-only SQL files on the restored instance. Require matching module metadata, all counts and protected checksums. The module scripts alone cannot verify the rest of the database.
5. Rehearse section 3 on the isolated copy and explicitly roll back. Repeat verification to confirm the original baseline. Record results, duration and acceptable lock time. Require explicit production import approval after reviewing the evidence. Recheck the backup and baseline if any writes resumed.

## 3. Controlled transaction after approval only

Open a fresh dedicated session as in section 1 and repeat both baseline checks. The script locks all 15 module tables through locking reads. This may block customer and payment operations. Keep the review window short. Have the reviewer present. Keep a second operator available for lock monitoring.

```sql
SOURCE 02_sync_catalogue_pricing_mariadb_10_11.sql
```

Stop on any warning, disconnect, error or missing result. The handler rolls back failures inside its own transaction. If there was already a transaction, it leaves it alone. Check the connection ID and transaction state before taking any further action. Never issue a blind rollback on somebody else's session.

On success expect one result with eight rows. Require every before count to be zero, inserted counts of 2, 1, 13, 39, 13, 18, 32 and 33 respectively, zero updates and skips, matching protected digests, and transaction_open equal to 1. Keep this exact client open.

```sql
SELECT CONNECTION_ID(), @@in_transaction;
SOURCE 03_verify.sql
SELECT CONNECTION_ID(), @@in_transaction;
```

Require the same connection ID, open transaction, zero findings across all 56 checks, matching seven protected counts and checksum sets, and the [approved rates and mappings](INSERT_GUIDE.md). Expect 18 active, 15 published and three unpublished. Confirm 33 authorized history events. Never start another transaction, issue DDL, change autocommit or leave the connection unattended. Other connections including the web API cannot verify pending changes.

## 4. Manual decision and rollback

If any verification fails, approval is withheld, or the review window expires, discard the known review transaction on the same connection.

```sql
ROLLBACK;
SELECT @@in_transaction;
SOURCE 03_verify.sql
```

Confirm the baseline was restored. Auto-increment counters may advance. On disconnect, reconnect only to inspect the actual state. Do not retry automatically. If all checks pass, wait for **separate explicit commit approval**. Only then may the operator enter the transaction commit manually in the same session. Neither SQL file performs it.

After commit, rollback cannot undo the import. For a discrepancy stop rollout, preserve the current state, identify later writes and consult the DBA. Recover to a separate instance from the verified copy and reconcile later customer transactions before any approved recovery. Never overwrite production from an old snapshot or delete catalogue rows blindly.

## 5. Post-commit acceptance

Repeat 03_verify.sql in a fresh connection before resuming customer writes. Confirm protected data matches. Use an authorized signed-in test session through the normal application login. No credentials or headers should appear in reports. Under the deployed /api/crm/v1/essential/clean-and-restoration prefix, check the following GETs using returned IDs.

- /providers returns UNITED_SHINE accepting enquiries.
- /providers/{providerId}/types returns CLEANING and RESTORATION.
- /providers/{providerId}/types/{typeId}/categories returns eight and five categories respectively, 32 associations and 15 distinct published services.
- /categories/{categoryId}/form?providerId={providerId} returns 39 fields across the 13 categories and matching price options.
- Check signed-in wallet availability and employee pay with the authorized account's actual balance. Never change balances. Shoe Cleaning should show ₹399 standard, ₹300 RP, up to 36 coins and ₹264 with sufficient coins.

Open the deployed web application in a fresh signed-in browser session. Confirm both service tabs, all category names and artwork where supported, form fields, add-ons and prices. Check the staff pricing view separately if applicable. Record sanitized status codes, counts, UI build and observed differences. Do not create enquiries or initiate payments as a test. Keep the restoration unconfirmed until the API and web checks actually succeed.
