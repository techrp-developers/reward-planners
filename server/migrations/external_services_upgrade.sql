-- Essential / Clean and Restoration. Stop legacy workers before upgrading.
SET NAMES utf8mb4;
-- Rename only existing module tables in one statement. A destination collision aborts the rename.
SET @moves = CONCAT_WS(', ',
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='external_services_schema_migrations'), 'external_services_schema_migrations TO essential_clean_restoration_schema_migrations', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_service_types'), 'svc_service_types TO essential_clean_restoration_service_types', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_categories'), 'svc_categories TO essential_clean_restoration_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_category_fields'), 'svc_category_fields TO essential_clean_restoration_category_fields', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiries'), 'svc_enquiries TO essential_clean_restoration_enquiries', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiry_items'), 'svc_enquiry_items TO essential_clean_restoration_enquiry_items', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiry_photos'), 'svc_enquiry_photos TO essential_clean_restoration_enquiry_photos', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiry_activities'), 'svc_enquiry_activities TO essential_clean_restoration_enquiry_activities', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_external_providers'), 'svc_external_providers TO essential_clean_restoration_providers', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_provider_categories'), 'svc_provider_categories TO essential_clean_restoration_provider_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiry_photo_uploads'), 'svc_enquiry_photo_uploads TO essential_clean_restoration_enquiry_photo_uploads', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_service_pricing'), 'svc_service_pricing TO essential_clean_restoration_service_pricing', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_service_pricing_categories'), 'svc_service_pricing_categories TO essential_clean_restoration_service_pricing_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_service_pricing_history'), 'svc_service_pricing_history TO essential_clean_restoration_service_pricing_history', NULL));
SET @sql = IF(@moves='', 'SELECT 1', CONCAT('RENAME TABLE ', @moves));
PREPARE clean_restoration_stmt FROM @sql;
EXECUTE clean_restoration_stmt;
DEALLOCATE PREPARE clean_restoration_stmt;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_schema_migrations (
  migration_name VARCHAR(255) NOT NULL PRIMARY KEY,
  applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ================= 20261126_00_external_services_core.sql
CREATE TABLE IF NOT EXISTS essential_clean_restoration_service_types (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_categories (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  service_type_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(60) NOT NULL,
  name VARCHAR(120) NOT NULL,
  image_key VARCHAR(255) DEFAULT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_svc_categories_type_code (service_type_id, code),
  UNIQUE KEY uq_svc_categories_id_type (id, service_type_id),
  CONSTRAINT fk_svc_categories_type FOREIGN KEY (service_type_id) REFERENCES essential_clean_restoration_service_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_category_fields (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  category_id BIGINT UNSIGNED NOT NULL,
  field_key VARCHAR(60) NOT NULL,
  label VARCHAR(120) NOT NULL,
  input_type ENUM('TEXT','NUMBER','SELECT','MULTI_SELECT','BOOLEAN') NOT NULL,
  options_json JSON DEFAULT NULL,
  is_required TINYINT(1) NOT NULL DEFAULT 0,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_svc_fields_category_key (category_id, field_key),
  CONSTRAINT fk_svc_fields_category FOREIGN KEY (category_id) REFERENCES essential_clean_restoration_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_enquiries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  enquiry_no VARCHAR(40) NOT NULL,
  service_type_id BIGINT UNSIGNED NOT NULL,
  customer_user_id BIGINT UNSIGNED NOT NULL,
  address_id BIGINT UNSIGNED DEFAULT NULL,
  customer_name VARCHAR(150) NOT NULL,
  customer_mobile VARCHAR(20) NOT NULL,
  city_area VARCHAR(150) NOT NULL,
  pincode VARCHAR(10) NOT NULL,
  address_snapshot JSON DEFAULT NULL,
  pickup_required TINYINT(1) NOT NULL DEFAULT 0,
  customer_notes TEXT,
  status ENUM('NEW','CONTACTED','FOLLOW_UP','CLOSED','CANCELLED') NOT NULL DEFAULT 'NEW',
  next_follow_up_at DATETIME DEFAULT NULL,
  partner_share_consent_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_svc_enquiries_no (enquiry_no),
  UNIQUE KEY uq_svc_enquiries_id_type (id, service_type_id),
  KEY idx_svc_enquiries_customer (customer_user_id, created_at),
  KEY idx_svc_enquiries_status (status, created_at),
  KEY idx_svc_enquiries_follow_up (status, next_follow_up_at),
  CONSTRAINT fk_svc_enquiries_type FOREIGN KEY (service_type_id) REFERENCES essential_clean_restoration_service_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_enquiry_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  enquiry_id BIGINT UNSIGNED NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  service_type_id BIGINT UNSIGNED NOT NULL,
  category_name_snapshot VARCHAR(120) NOT NULL,
  item_name VARCHAR(150) NOT NULL,
  quantity SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  answers_json JSON NOT NULL,
  item_notes TEXT,
  KEY idx_svc_items_enquiry (enquiry_id, service_type_id),
  KEY idx_svc_items_category (category_id, service_type_id),
  CONSTRAINT chk_svc_items_quantity CHECK (quantity > 0),
  CONSTRAINT fk_svc_items_enquiry_type FOREIGN KEY (enquiry_id, service_type_id) REFERENCES essential_clean_restoration_enquiries(id, service_type_id),
  CONSTRAINT fk_svc_items_category_type FOREIGN KEY (category_id, service_type_id) REFERENCES essential_clean_restoration_categories(id, service_type_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_enquiry_photos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  enquiry_item_id BIGINT UNSIGNED NOT NULL,
  storage_key VARCHAR(255) NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_svc_photos_item (enquiry_item_id, sort_order),
  CONSTRAINT fk_svc_photos_item FOREIGN KEY (enquiry_item_id) REFERENCES essential_clean_restoration_enquiry_items(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_enquiry_activities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  enquiry_id BIGINT UNSIGNED NOT NULL,
  staff_user_id INT NOT NULL,
  activity_type ENUM('CALL','NOTE','STATUS_CHANGE') NOT NULL,
  note TEXT,
  from_status ENUM('NEW','CONTACTED','FOLLOW_UP','CLOSED','CANCELLED') DEFAULT NULL,
  to_status ENUM('NEW','CONTACTED','FOLLOW_UP','CLOSED','CANCELLED') DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_svc_activities_enquiry (enquiry_id, created_at),
  CONSTRAINT fk_svc_activities_enquiry FOREIGN KEY (enquiry_id) REFERENCES essential_clean_restoration_enquiries(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ================= 20261126_01_external_services_staff_followup.sql
-- MySQL validates existing rows when adding an enforced CHECK. If this fails,
-- repair FOLLOW_UP rows with no date before retrying; do not disable checks.
-- Preflight: SELECT COUNT(*) FROM essential_clean_restoration_enquiries
--            WHERE status = 'FOLLOW_UP' AND next_follow_up_at IS NULL;
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD CONSTRAINT chk_svc_enq_followup CHECK (status <> ''FOLLOW_UP'' OR next_follow_up_at IS NOT NULL)',
  'SELECT 1') FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND constraint_name='chk_svc_enq_followup');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiry_activities ADD CONSTRAINT chk_svc_activity_status CHECK (activity_type <> ''STATUS_CHANGE'' OR (from_status IS NOT NULL AND to_status IS NOT NULL))',
  'SELECT 1') FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_activities' AND constraint_name='chk_svc_activity_status');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD COLUMN assigned_staff_id INT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND column_name='assigned_staff_id');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD INDEX idx_svc_enquiries_assigned_status (assigned_staff_id,status)',
  'SELECT 1') FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND index_name='idx_svc_enquiries_assigned_status');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;


-- ================= 20261126_02_external_service_providers.sql
-- External providers are independent of product vendors and in-house services.
CREATE TABLE IF NOT EXISTS essential_clean_restoration_providers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_provider_categories (
  provider_id BIGINT UNSIGNED NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (provider_id, category_id),
  CONSTRAINT fk_svc_offering_provider FOREIGN KEY (provider_id) REFERENCES essential_clean_restoration_providers(id),
  CONSTRAINT fk_svc_offering_category FOREIGN KEY (category_id) REFERENCES essential_clean_restoration_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historical enquiries remain NULL: no provider can be inferred from their data.
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD COLUMN provider_id BIGINT UNSIGNED NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND column_name='provider_id');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD INDEX idx_svc_enquiries_provider (provider_id)',
  'SELECT 1') FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND index_name='idx_svc_enquiries_provider');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD CONSTRAINT fk_svc_enquiries_provider FOREIGN KEY (provider_id) REFERENCES essential_clean_restoration_providers(id)',
  'SELECT 1') FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND constraint_name='fk_svc_enquiries_provider' AND constraint_type='FOREIGN KEY');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;


-- ================= 20261127_01_external_services_presentation_and_photo_uploads.sql
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_categories ADD COLUMN icon_key VARCHAR(40) DEFAULT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_categories' AND column_name='icon_key');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_categories ADD COLUMN short_description VARCHAR(160) DEFAULT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_categories' AND column_name='short_description');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_category_fields ADD COLUMN field_group VARCHAR(20) DEFAULT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_category_fields' AND column_name='field_group');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_category_fields ADD COLUMN help_text VARCHAR(200) DEFAULT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_category_fields' AND column_name='help_text');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_category_fields ADD CONSTRAINT chk_svc_category_fields_group CHECK (field_group IS NULL OR field_group IN (''TREATMENT'',''CONDITION'',''DETAILS''))',
  'SELECT 1') FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_category_fields' AND constraint_name='chk_svc_category_fields_group');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

CREATE TABLE IF NOT EXISTS essential_clean_restoration_enquiry_photo_uploads (
  reference_id CHAR(36) NOT NULL PRIMARY KEY,
  customer_user_id BIGINT UNSIGNED NOT NULL,
  storage_key VARCHAR(255) NOT NULL UNIQUE,
  claimed_item_id BIGINT UNSIGNED DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_at DATETIME DEFAULT NULL,
  KEY idx_svc_photo_upload_owner (customer_user_id, claimed_item_id, created_at),
  CONSTRAINT fk_svc_photo_upload_item FOREIGN KEY (claimed_item_id) REFERENCES essential_clean_restoration_enquiry_items(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ================= 20261127_02_external_services_provider_index.sql
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD INDEX idx_svc_enquiries_provider_status_created (provider_id,status,created_at)',
  'SELECT 1') FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND index_name='idx_svc_enquiries_provider_status_created');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

-- ================= record as applied (same names the npm runner uses)
INSERT IGNORE INTO essential_clean_restoration_schema_migrations (migration_name) VALUES ('20261126_00_external_services_core.sql');
INSERT IGNORE INTO essential_clean_restoration_schema_migrations (migration_name) VALUES ('20261126_01_external_services_staff_followup.sql');
INSERT IGNORE INTO essential_clean_restoration_schema_migrations (migration_name) VALUES ('20261126_02_external_service_providers.sql');
INSERT IGNORE INTO essential_clean_restoration_schema_migrations (migration_name) VALUES ('20261127_01_external_services_presentation_and_photo_uploads.sql');
INSERT IGNORE INTO essential_clean_restoration_schema_migrations (migration_name) VALUES ('20261127_02_external_services_provider_index.sql');


-- ================= 20261218_01_clean_restoration_pricing.sql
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

INSERT IGNORE INTO essential_clean_restoration_schema_migrations (migration_name) VALUES ('20261218_01_clean_restoration_pricing.sql');
