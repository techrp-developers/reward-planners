-- Clean and Restoration: service pricing, redemption rules and enquiry pricing snapshots.
-- Additive only: three new tables and two nullable JSON columns. No existing row,
-- category, provider or enquiry is changed. Safe to run more than once.
-- MariaDB 10.4+ and MySQL 8.0.16+ (CHECK constraints are enforced on both).
-- Rollback: 20261218_01_clean_restoration_pricing.rollback.sql

-- Restore the complete set archived by the non-destructive pricing rollback.
SET @sql = IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE()
  AND table_name='essential_clean_restoration_service_pricing_archive'),
  'RENAME TABLE essential_clean_restoration_service_pricing_archive TO essential_clean_restoration_service_pricing, essential_clean_restoration_service_pricing_categories_archive TO essential_clean_restoration_service_pricing_categories, essential_clean_restoration_service_pricing_history_archive TO essential_clean_restoration_service_pricing_history', 'SELECT 1');
PREPARE clean_restoration_stmt FROM @sql;
EXECUTE clean_restoration_stmt;
DEALLOCATE PREPARE clean_restoration_stmt;

-- One commercial configuration per provider and service code. Edits update the row
-- and bump version; every change is copied to essential_clean_restoration_service_pricing_history, so a price
-- has exactly one current version and its full history.
CREATE TABLE IF NOT EXISTS essential_clean_restoration_service_pricing (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  provider_id BIGINT UNSIGNED NOT NULL,
  service_code VARCHAR(60) NOT NULL,
  service_name VARCHAR(150) NOT NULL,
  price_role ENUM('BASE','ADD_ON','FEE') NOT NULL DEFAULT 'BASE',
  pricing_type ENUM('FIXED','STARTING_FROM','PER_UNIT','RANGE','QUOTE_ON_INSPECTION','FEE') NOT NULL,
  unit ENUM('PAIR','PIECE','ITEM','SEAT','ORDER') NOT NULL,
  standard_price DECIMAL(10,2) DEFAULT NULL,
  standard_min DECIMAL(10,2) DEFAULT NULL,
  standard_max DECIMAL(10,2) DEFAULT NULL,
  vendor_cost DECIMAL(10,2) DEFAULT NULL,
  vendor_cost_note VARCHAR(255) DEFAULT NULL,
  rp_price_mode ENUM('DIRECT','DISCOUNT_PERCENT') NOT NULL DEFAULT 'DIRECT',
  rp_price DECIMAL(10,2) DEFAULT NULL,
  rp_min DECIMAL(10,2) DEFAULT NULL,
  rp_max DECIMAL(10,2) DEFAULT NULL,
  rp_discount_percent DECIMAL(5,2) DEFAULT NULL,
  can_redeem_reward TINYINT(1) NOT NULL DEFAULT 1,
  redemption_type ENUM('percentage','fixed') NOT NULL DEFAULT 'percentage',
  redemption_value DECIMAL(10,2) NOT NULL DEFAULT 12.00,
  max_redemption_amount DECIMAL(10,2) DEFAULT NULL,
  remarks VARCHAR(500) DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  is_published TINYINT(1) NOT NULL DEFAULT 0,
  effective_from DATETIME DEFAULT NULL,
  effective_to DATETIME DEFAULT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  published_at DATETIME DEFAULT NULL,
  published_by INT DEFAULT NULL,
  created_by INT DEFAULT NULL,
  updated_by INT DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_svc_pricing_provider_code (provider_id, service_code),
  UNIQUE KEY uq_svc_pricing_id_provider (id, provider_id),
  KEY idx_svc_pricing_live (provider_id, is_active, is_published, price_role),
  CONSTRAINT fk_svc_pricing_provider FOREIGN KEY (provider_id) REFERENCES essential_clean_restoration_providers(id),
  CONSTRAINT chk_svc_pricing_amounts CHECK (
    (standard_price IS NULL OR standard_price >= 0) AND (standard_min IS NULL OR standard_min >= 0)
    AND (standard_max IS NULL OR standard_max >= 0) AND (vendor_cost IS NULL OR vendor_cost >= 0)
    AND (rp_price IS NULL OR rp_price >= 0) AND (rp_min IS NULL OR rp_min >= 0) AND (rp_max IS NULL OR rp_max >= 0)
    AND (max_redemption_amount IS NULL OR max_redemption_amount >= 0) AND redemption_value >= 0),
  CONSTRAINT chk_svc_pricing_ranges CHECK (
    (standard_min IS NULL OR standard_max IS NULL OR standard_min <= standard_max)
    AND (rp_min IS NULL OR rp_max IS NULL OR rp_min <= rp_max)
    AND (rp_price IS NULL OR standard_price IS NULL OR rp_price <= standard_price)
    AND (rp_min IS NULL OR standard_min IS NULL OR rp_min <= standard_min)
    AND (rp_max IS NULL OR standard_max IS NULL OR rp_max <= standard_max)),
  CONSTRAINT chk_svc_pricing_percent CHECK (
    (redemption_type <> 'percentage' OR redemption_value <= 100)
    AND (rp_discount_percent IS NULL OR (rp_discount_percent >= 0 AND rp_discount_percent <= 100))),
  CONSTRAINT chk_svc_pricing_fee CHECK (price_role <> 'FEE' OR (pricing_type = 'FEE' AND can_redeem_reward = 0)),
  CONSTRAINT chk_svc_pricing_period CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_from < effective_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Which provider categories (and optionally which treatment option) a price applies to.
-- One price can serve several categories without duplicating its commercial values.
-- is_default marks the option used when an older client sends no service option.
CREATE TABLE IF NOT EXISTS essential_clean_restoration_service_pricing_categories (
  pricing_id BIGINT UNSIGNED NOT NULL,
  provider_id BIGINT UNSIGNED NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  treatment_code VARCHAR(60) DEFAULT NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (pricing_id, category_id),
  KEY idx_svc_pricing_categories_category (category_id, provider_id),
  CONSTRAINT fk_svc_pricing_categories_pricing FOREIGN KEY (pricing_id, provider_id) REFERENCES essential_clean_restoration_service_pricing(id, provider_id),
  CONSTRAINT fk_svc_pricing_categories_offering FOREIGN KEY (provider_id, category_id) REFERENCES essential_clean_restoration_provider_categories(provider_id, category_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_service_pricing_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pricing_id BIGINT UNSIGNED NOT NULL,
  version INT UNSIGNED NOT NULL,
  action ENUM('CREATE','UPDATE','PUBLISH','UNPUBLISH','ACTIVATE','DEACTIVATE','SEED') NOT NULL,
  snapshot JSON NOT NULL,
  changed_by INT DEFAULT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_svc_pricing_history (pricing_id, version),
  CONSTRAINT fk_svc_pricing_history_pricing FOREIGN KEY (pricing_id) REFERENCES essential_clean_restoration_service_pricing(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Immutable estimate snapshots. NULL for enquiries created before pricing existed.
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiry_items ADD COLUMN pricing_snapshot JSON NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_items' AND column_name='pricing_snapshot');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD COLUMN pricing_summary_snapshot JSON NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND column_name='pricing_summary_snapshot');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;
