-- =====================================================================================
-- Reward Planners – External Services (svc_*) schema upgrade. SEPARATE from the Service module file.
-- Contents: migrations 20261126_00, 20261126_01, 20261126_02, 20261127_01, 20261127_02, verbatim
-- (they are already guarded with IF NOT EXISTS / information_schema checks), plus the
-- external_services_schema_migrations tracking rows that `npm run migrate:external-services` uses,
-- so the npm runner will not re-apply them later.
-- Safe to run more than once. Creates new svc_* tables and adds columns to them only;
-- no existing production table is changed. No DROP, TRUNCATE or DELETE.
-- Select the target database first (no USE statement). Back up before importing.
-- =====================================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS external_services_schema_migrations (
  migration_name VARCHAR(255) NOT NULL PRIMARY KEY,
  applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ================= 20261126_00_external_services_core.sql
CREATE TABLE IF NOT EXISTS svc_service_types (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS svc_categories (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  service_type_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(60) NOT NULL,
  name VARCHAR(120) NOT NULL,
  image_key VARCHAR(255) DEFAULT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_svc_categories_type_code (service_type_id, code),
  UNIQUE KEY uq_svc_categories_id_type (id, service_type_id),
  CONSTRAINT fk_svc_categories_type FOREIGN KEY (service_type_id) REFERENCES svc_service_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS svc_category_fields (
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
  CONSTRAINT fk_svc_fields_category FOREIGN KEY (category_id) REFERENCES svc_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS svc_enquiries (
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
  CONSTRAINT fk_svc_enquiries_type FOREIGN KEY (service_type_id) REFERENCES svc_service_types(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS svc_enquiry_items (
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
  CONSTRAINT fk_svc_items_enquiry_type FOREIGN KEY (enquiry_id, service_type_id) REFERENCES svc_enquiries(id, service_type_id),
  CONSTRAINT fk_svc_items_category_type FOREIGN KEY (category_id, service_type_id) REFERENCES svc_categories(id, service_type_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS svc_enquiry_photos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  enquiry_item_id BIGINT UNSIGNED NOT NULL,
  storage_key VARCHAR(255) NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_svc_photos_item (enquiry_item_id, sort_order),
  CONSTRAINT fk_svc_photos_item FOREIGN KEY (enquiry_item_id) REFERENCES svc_enquiry_items(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS svc_enquiry_activities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  enquiry_id BIGINT UNSIGNED NOT NULL,
  staff_user_id INT NOT NULL,
  activity_type ENUM('CALL','NOTE','STATUS_CHANGE') NOT NULL,
  note TEXT,
  from_status ENUM('NEW','CONTACTED','FOLLOW_UP','CLOSED','CANCELLED') DEFAULT NULL,
  to_status ENUM('NEW','CONTACTED','FOLLOW_UP','CLOSED','CANCELLED') DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_svc_activities_enquiry (enquiry_id, created_at),
  CONSTRAINT fk_svc_activities_enquiry FOREIGN KEY (enquiry_id) REFERENCES svc_enquiries(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ================= 20261126_01_external_services_staff_followup.sql
-- MySQL validates existing rows when adding an enforced CHECK. If this fails,
-- repair FOLLOW_UP rows with no date before retrying; do not disable checks.
-- Preflight: SELECT COUNT(*) FROM svc_enquiries
--            WHERE status = 'FOLLOW_UP' AND next_follow_up_at IS NULL;
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_enquiries ADD CONSTRAINT chk_svc_enq_followup CHECK (status <> ''FOLLOW_UP'' OR next_follow_up_at IS NOT NULL)',
  'SELECT 1') FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='svc_enquiries' AND constraint_name='chk_svc_enq_followup');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_enquiry_activities ADD CONSTRAINT chk_svc_activity_status CHECK (activity_type <> ''STATUS_CHANGE'' OR (from_status IS NOT NULL AND to_status IS NOT NULL))',
  'SELECT 1') FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='svc_enquiry_activities' AND constraint_name='chk_svc_activity_status');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_enquiries ADD COLUMN assigned_staff_id INT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='svc_enquiries' AND column_name='assigned_staff_id');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_enquiries ADD INDEX idx_svc_enquiries_assigned_status (assigned_staff_id,status)',
  'SELECT 1') FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='svc_enquiries' AND index_name='idx_svc_enquiries_assigned_status');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;


-- ================= 20261126_02_external_service_providers.sql
-- External providers are independent of product vendors and in-house services.
CREATE TABLE IF NOT EXISTS svc_external_providers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS svc_provider_categories (
  provider_id BIGINT UNSIGNED NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (provider_id, category_id),
  CONSTRAINT fk_svc_offering_provider FOREIGN KEY (provider_id) REFERENCES svc_external_providers(id),
  CONSTRAINT fk_svc_offering_category FOREIGN KEY (category_id) REFERENCES svc_categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historical enquiries remain NULL: no provider can be inferred from their data.
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_enquiries ADD COLUMN provider_id BIGINT UNSIGNED NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='svc_enquiries' AND column_name='provider_id');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_enquiries ADD INDEX idx_svc_enquiries_provider (provider_id)',
  'SELECT 1') FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='svc_enquiries' AND index_name='idx_svc_enquiries_provider');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_enquiries ADD CONSTRAINT fk_svc_enquiries_provider FOREIGN KEY (provider_id) REFERENCES svc_external_providers(id)',
  'SELECT 1') FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='svc_enquiries' AND constraint_name='fk_svc_enquiries_provider' AND constraint_type='FOREIGN KEY');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;


-- ================= 20261127_01_external_services_presentation_and_photo_uploads.sql
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_categories ADD COLUMN icon_key VARCHAR(40) DEFAULT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='svc_categories' AND column_name='icon_key');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_categories ADD COLUMN short_description VARCHAR(160) DEFAULT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='svc_categories' AND column_name='short_description');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_category_fields ADD COLUMN field_group VARCHAR(20) DEFAULT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='svc_category_fields' AND column_name='field_group');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_category_fields ADD COLUMN help_text VARCHAR(200) DEFAULT NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='svc_category_fields' AND column_name='help_text');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_category_fields ADD CONSTRAINT chk_svc_category_fields_group CHECK (field_group IS NULL OR field_group IN (''TREATMENT'',''CONDITION'',''DETAILS''))',
  'SELECT 1') FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='svc_category_fields' AND constraint_name='chk_svc_category_fields_group');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

CREATE TABLE IF NOT EXISTS svc_enquiry_photo_uploads (
  reference_id CHAR(36) NOT NULL PRIMARY KEY,
  customer_user_id BIGINT UNSIGNED NOT NULL,
  storage_key VARCHAR(255) NOT NULL UNIQUE,
  claimed_item_id BIGINT UNSIGNED DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_at DATETIME DEFAULT NULL,
  KEY idx_svc_photo_upload_owner (customer_user_id, claimed_item_id, created_at),
  CONSTRAINT fk_svc_photo_upload_item FOREIGN KEY (claimed_item_id) REFERENCES svc_enquiry_items(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


-- ================= 20261127_02_external_services_provider_index.sql
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE svc_enquiries ADD INDEX idx_svc_enquiries_provider_status_created (provider_id,status,created_at)',
  'SELECT 1') FROM information_schema.statistics
  WHERE table_schema=DATABASE() AND table_name='svc_enquiries' AND index_name='idx_svc_enquiries_provider_status_created');
PREPARE external_services_stmt FROM @sql; EXECUTE external_services_stmt; DEALLOCATE PREPARE external_services_stmt;

-- ================= record as applied (same names the npm runner uses)
INSERT IGNORE INTO external_services_schema_migrations (migration_name) VALUES ('20261126_00_external_services_core.sql');
INSERT IGNORE INTO external_services_schema_migrations (migration_name) VALUES ('20261126_01_external_services_staff_followup.sql');
INSERT IGNORE INTO external_services_schema_migrations (migration_name) VALUES ('20261126_02_external_service_providers.sql');
INSERT IGNORE INTO external_services_schema_migrations (migration_name) VALUES ('20261127_01_external_services_presentation_and_photo_uploads.sql');
INSERT IGNORE INTO external_services_schema_migrations (migration_name) VALUES ('20261127_02_external_services_provider_index.sql');
