-- Price-drop reminders compare the current sale price with the price the
-- customer saw when the item was added. Additive and nullable: existing rows
-- keep NULL and are never treated as a price drop.
--
-- Apply with: npm run migrate:cart-price-snapshot
--   (checks information_schema first, so it is safe to run twice; uses
--   ALGORITHM=INSTANT and stops rather than copying the table under a lock)
--
-- Equivalent SQL (last column, metadata-only on MariaDB >= 10.3 / MySQL >= 8.0.12):
ALTER TABLE cart_items
  ADD COLUMN price_at_add DECIMAL(10,2) NULL DEFAULT NULL,
  ALGORITHM=INSTANT;

-- Rollback (only after the application code is reverted; the code also works
-- without the column):
--   ALTER TABLE cart_items DROP COLUMN price_at_add;
CREATE TABLE IF NOT EXISTS notification_preference_audit (
  audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  field ENUM('marketing_enabled', 'engagement_enabled') NOT NULL,
  -- NULL old_value = the employee had no stored choice before this change.
  old_value TINYINT(1) NULL,
  new_value TINYINT(1) NOT NULL,
  -- app (employee toggle) | first_save (row created by another setting) | admin | import
  source VARCHAR(30) NOT NULL,
  disclosure_version VARCHAR(30) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (audit_id),
  KEY idx_preference_audit_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Verify (read-only):
--   SHOW CREATE TABLE notification_preference_audit;
-- Rollback (after reverting the code, and only if the audit history may be discarded):
--   DROP TABLE notification_preference_audit;
