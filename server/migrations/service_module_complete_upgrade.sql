-- =====================================================================================
-- Reward Planners – Service module complete schema upgrade (branch sahil-code)
-- Generated 2026-12-08 from the working development schema (SHOW CREATE TABLE),
-- compared against the production dump of 2026-12-07 (MariaDB 10.11.20).
--
-- Covers migrations 20261201_01, 20261201_02, 20261202_01, 20261203_01, 20261204_01,
-- 20261204_02 and 20261205_01. The 20261117_* prerequisites are already in production.
-- Optional index clean-ups 20261205_02/_03 are intentionally NOT included.
--
-- Safe to run more than once and on a partially migrated database:
--   ADD COLUMN / ADD KEY / CREATE TABLE use IF NOT EXISTS; enum widening and character-set
--   repairs run only when the current definition is the known older one.
-- Additive only: no DROP, TRUNCATE or DELETE. Existing prices, MRP, rewards, GST settings,
-- orders and wallet data are not changed. One backfill (service_documents.requirement_type)
-- is the same as in 20261201_01.
--
-- Requirements: MariaDB 10.4+ (production is 10.11). Select the target database first;
-- this file contains no USE statement. Back up the database before importing.
-- Afterwards run service_module_verify_schema.sql: every row must say OK.
-- =====================================================================================

SET NAMES utf8mb4;
SET @rp_old_sql_mode = @@SESSION.sql_mode;
SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO';

-- -------------------------------------------------------------------------------------
-- 1. Existing tables: new columns and unique keys
-- -------------------------------------------------------------------------------------

ALTER TABLE `services`
  ADD COLUMN IF NOT EXISTS `service_code` varchar(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `sub_category` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `hsn_sac` varchar(10) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `gst_rate` decimal(5,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `customer_segment` enum('individual','business','both') DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `fee_basis` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `tat_text` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `provider_type` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `provider_name` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `pricing_mode` enum('legacy','fixed_price','enquiry_only') NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS `pricing_version` int(10) unsigned NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS `publication_status` enum('draft','published','archived') NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS `master_meta` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD UNIQUE KEY IF NOT EXISTS `uq_services_service_code` (`service_code`);

ALTER TABLE `service_variants`
  ADD COLUMN IF NOT EXISTS `variant_code` varchar(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `pricing_mode` enum('legacy','fixed_price','enquiry_only') DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `gst_rate` decimal(5,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `govt_fee` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `govt_fee_type` enum('none','fixed','at_actual','enquiry') NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS `govt_fee_gst_applicable` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `follow_up_fee` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `follow_up_fee_type` enum('none','fixed','at_actual','enquiry') NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS `mps_listed_price_reference` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `mps_professional_fee_reference` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `mps_govt_fee_reference` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `pricing_input_status` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `sheet_payable_reference` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `pricing_version` int(10) unsigned NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD COLUMN IF NOT EXISTS `approved_mrp` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `mrp_approved_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `mrp_approved_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `price_includes_gst` tinyint(1) NOT NULL DEFAULT 0,
  ADD UNIQUE KEY IF NOT EXISTS `uq_service_variants_variant_code` (`variant_code`);

ALTER TABLE `service_documents`
  ADD COLUMN IF NOT EXISTS `requirement_type` enum('mandatory','conditional','optional') NOT NULL DEFAULT 'mandatory',
  ADD COLUMN IF NOT EXISTS `condition_note` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `sort_order` int(11) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `applies_to_variant_ids` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `condition_rule` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `instructions` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `requires_document_number` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `number_label` varchar(100) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `is_active` tinyint(1) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS `document_type` varchar(50) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `subject` enum('applicant','order') NOT NULL DEFAULT 'applicant';

ALTER TABLE `service_orders`
  ADD COLUMN IF NOT EXISTS `pricing_mode` enum('legacy','fixed_price','enquiry_only') DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `pricing_version` int(10) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `service_code` varchar(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `variant_code` varchar(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `professional_fee` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `effective_professional_fee` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `promo_discount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `reward_redemption_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `taxable_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `gst_rate` decimal(5,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `gst_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `cgst_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `sgst_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `igst_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `govt_fee_type` enum('none','fixed','at_actual','enquiry') DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `govt_fee_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `follow_up_fee_type` enum('none','fixed','at_actual','enquiry') DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `follow_up_fee_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `hsn_sac` varchar(10) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `final_payable_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `reward_gain_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `has_additional_fees` tinyint(1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `pricing_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `assigned_to` int(11) DEFAULT NULL;

ALTER TABLE `service_invoices`
  ADD COLUMN IF NOT EXISTS `taxable_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `gst_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `cgst_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `sgst_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `igst_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `govt_fee_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `follow_up_fee_amount` decimal(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `supplier_gstin` varchar(15) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `customer_gstin` varchar(15) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `place_of_supply` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `tax_breakdown` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL;

ALTER TABLE `parent_order_documents`
  ADD COLUMN IF NOT EXISTS `verification_status` enum('pending','verified','rejected') NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS `verified_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `verified_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `rejection_reason` varchar(500) DEFAULT NULL;

ALTER TABLE `service_home_sections`
  ADD COLUMN IF NOT EXISTS `subtitle` varchar(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `renderer_key` varchar(40) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `source_type` enum('manual','auto_ranked','cms','all_active') NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS `max_items` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `show_see_all` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `see_all_target` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `cms_zone` varchar(40) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `start_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `end_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `layout_config` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `updated_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp();

ALTER TABLE `service_home_section_items`
  ADD COLUMN IF NOT EXISTS `category_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `variant_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `bundle_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `campaign_id` bigint(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `display_name` varchar(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `subtitle` varchar(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `image_url` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `background_color` varchar(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `background_config` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `cta_text` varchar(60) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `is_active` tinyint(1) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS `start_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `end_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp();

ALTER TABLE `service_banners`
  ADD COLUMN IF NOT EXISTS `redirect_ids` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `cta_label` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `start_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `end_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `publication_status` enum('draft','published','archived') NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS `text_in_artwork` tinyint(1) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS `updated_by` int(11) DEFAULT NULL;

-- -------------------------------------------------------------------------------------
-- 2. Widen ENUMs (only when the column still has the older production definition)
-- -------------------------------------------------------------------------------------
SET @rp_sql = IF((SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_banners' AND COLUMN_NAME='redirect_type') = 'enum(''service'',''bundle'',''external'')',
  'ALTER TABLE `service_banners` MODIFY COLUMN `redirect_type` enum(''service'',''bundle'',''external'',''service_category'',''variant'',''services'',''campaign'') DEFAULT ''service''', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_home_sections' AND COLUMN_NAME='section_type') = 'enum(''services'',''banners'',''mixed'')',
  'ALTER TABLE `service_home_sections` MODIFY COLUMN `section_type` enum(''services'',''banners'',''mixed'',''categories'',''bundles'',''cms'') DEFAULT ''services''', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_home_section_items' AND COLUMN_NAME='item_type') = 'enum(''service'',''banner'',''bundle'')',
  'ALTER TABLE `service_home_section_items` MODIFY COLUMN `item_type` enum(''service'',''banner'',''bundle'',''category'',''variant'',''campaign'') DEFAULT ''service''', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;

-- -------------------------------------------------------------------------------------
-- 3. Character-set repair: new text columns must be utf8mb4 (20261201_02). Runs only on a
--    database where 20261201_01 was applied without _02; converting latin1 to utf8mb4 is lossless.
-- -------------------------------------------------------------------------------------
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='services' AND COLUMN_NAME='sub_category') <> 'utf8mb4',
  'ALTER TABLE `services` MODIFY COLUMN `sub_category` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='services' AND COLUMN_NAME='fee_basis') <> 'utf8mb4',
  'ALTER TABLE `services` MODIFY COLUMN `fee_basis` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='services' AND COLUMN_NAME='tat_text') <> 'utf8mb4',
  'ALTER TABLE `services` MODIFY COLUMN `tat_text` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='services' AND COLUMN_NAME='provider_type') <> 'utf8mb4',
  'ALTER TABLE `services` MODIFY COLUMN `provider_type` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='services' AND COLUMN_NAME='provider_name') <> 'utf8mb4',
  'ALTER TABLE `services` MODIFY COLUMN `provider_name` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='services' AND COLUMN_NAME='master_meta') <> 'utf8mb4',
  'ALTER TABLE `services` MODIFY COLUMN `master_meta` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_variants' AND COLUMN_NAME='mps_govt_fee_reference') <> 'utf8mb4',
  'ALTER TABLE `service_variants` MODIFY COLUMN `mps_govt_fee_reference` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_variants' AND COLUMN_NAME='pricing_input_status') <> 'utf8mb4',
  'ALTER TABLE `service_variants` MODIFY COLUMN `pricing_input_status` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_documents' AND COLUMN_NAME='condition_note') <> 'utf8mb4',
  'ALTER TABLE `service_documents` MODIFY COLUMN `condition_note` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_orders' AND COLUMN_NAME='pricing_snapshot') <> 'utf8mb4',
  'ALTER TABLE `service_orders` MODIFY COLUMN `pricing_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_invoices' AND COLUMN_NAME='place_of_supply') <> 'utf8mb4',
  'ALTER TABLE `service_invoices` MODIFY COLUMN `place_of_supply` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_invoices' AND COLUMN_NAME='tax_breakdown') <> 'utf8mb4',
  'ALTER TABLE `service_invoices` MODIFY COLUMN `tax_breakdown` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;
SET @rp_sql = IF((SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_banners' AND COLUMN_NAME='cta_label') <> 'utf8mb4',
  'ALTER TABLE `service_banners` MODIFY COLUMN `cta_label` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL', 'DO 0');
PREPARE rp_stmt FROM @rp_sql; EXECUTE rp_stmt; DEALLOCATE PREPARE rp_stmt;

-- -------------------------------------------------------------------------------------
-- 4. Backfill from 20261201_01: documents stored as non-mandatory are 'optional'
--    (the new column defaults to 'mandatory'). Idempotent.
-- -------------------------------------------------------------------------------------
UPDATE `service_documents` SET requirement_type='optional' WHERE is_mandatory=0 AND requirement_type='mandatory';

-- -------------------------------------------------------------------------------------
-- 5. New tables (exact working definitions, in foreign-key order)
-- -------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `service_booking_drafts` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `booking_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `user_id` int(11) NOT NULL,
  `source` enum('buy_now','cart','bundle') NOT NULL,
  `service_id` int(11) NOT NULL,
  `variant_id` int(11) NOT NULL,
  `cart_item_id` int(11) DEFAULT NULL,
  `bundle_id` int(11) DEFAULT NULL,
  `bundle_item_id` int(11) DEFAULT NULL,
  `form_version_id` int(10) unsigned DEFAULT NULL,
  `applicant_type` enum('self','someone_else') NOT NULL DEFAULT 'self',
  `applicant_json` longtext DEFAULT NULL,
  `answers_json` longtext DEFAULT NULL,
  `validation_state` enum('incomplete','valid','invalid') NOT NULL DEFAULT 'incomplete',
  `validation_errors` longtext DEFAULT NULL,
  `expires_at` datetime NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_booking_draft_ref` (`booking_ref`),
  KEY `idx_booking_draft_user` (`user_id`,`expires_at`),
  KEY `idx_booking_draft_cart_item` (`cart_item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_booking_form_versions` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `service_id` int(11) NOT NULL,
  `version_no` int(10) unsigned DEFAULT NULL,
  `state` enum('draft','published','superseded','discarded') NOT NULL DEFAULT 'draft',
  `definition` longtext NOT NULL,
  `based_on_version_id` int(10) unsigned DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  `created_by` int(11) NOT NULL,
  `updated_by` int(11) NOT NULL,
  `published_by` int(11) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `published_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_booking_form_version` (`service_id`,`version_no`),
  KEY `idx_booking_form_service_state` (`service_id`,`state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_document_versions` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `service_id` int(11) NOT NULL,
  `version_no` int(11) DEFAULT NULL,
  `state` enum('draft','published','superseded','discarded') NOT NULL DEFAULT 'draft',
  `definition` longtext NOT NULL,
  `before_publish` longtext DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  `created_by` int(11) NOT NULL,
  `updated_by` int(11) NOT NULL,
  `published_by` int(11) DEFAULT NULL,
  `published_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `review_state` enum('editing','submitted','approved') NOT NULL DEFAULT 'editing',
  `submitted_by` int(11) DEFAULT NULL,
  `submitted_at` datetime DEFAULT NULL,
  `approved_by` int(11) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `source` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_service_document_versions` (`service_id`,`state`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_home_layout_versions` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `version_no` int(10) unsigned DEFAULT NULL,
  `state` enum('draft','published','superseded','discarded') NOT NULL,
  `snapshot` longtext NOT NULL,
  `based_on_version_id` bigint(20) unsigned DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  `created_by` int(11) NOT NULL,
  `updated_by` int(11) DEFAULT NULL,
  `published_by` int(11) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `published_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_shlv_version_no` (`version_no`),
  KEY `idx_shlv_state` (`state`,`id`),
  KEY `fk_shlv_creator` (`created_by`),
  CONSTRAINT `fk_shlv_creator` FOREIGN KEY (`created_by`) REFERENCES `eusers` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_import_batches` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `file_name` varchar(255) NOT NULL,
  `file_sha256` char(64) NOT NULL,
  `mode` enum('full','pricing_only') NOT NULL,
  `status` enum('validated','committed','failed') NOT NULL DEFAULT 'validated',
  `summary_json` longtext NOT NULL,
  `rows_json` longtext NOT NULL,
  `created_by` int(11) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `committed_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_sib_hash` (`file_sha256`,`mode`,`status`),
  KEY `fk_sib_actor` (`created_by`),
  CONSTRAINT `fk_sib_actor` FOREIGN KEY (`created_by`) REFERENCES `eusers` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_master_staging` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `batch_id` bigint(20) unsigned DEFAULT NULL,
  `code` varchar(20) NOT NULL,
  `service_id` int(11) NOT NULL,
  `variant_id` int(11) NOT NULL,
  `payload` longtext NOT NULL,
  `status` enum('pending','applied','discarded') NOT NULL DEFAULT 'pending',
  `created_by` int(11) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `applied_by` int(11) DEFAULT NULL,
  `applied_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_sms_service` (`service_id`,`status`),
  KEY `idx_sms_variant` (`variant_id`,`status`),
  KEY `fk_sms_batch` (`batch_id`),
  CONSTRAINT `fk_sms_batch` FOREIGN KEY (`batch_id`) REFERENCES `service_import_batches` (`id`),
  CONSTRAINT `fk_sms_service` FOREIGN KEY (`service_id`) REFERENCES `services` (`id`),
  CONSTRAINT `fk_sms_variant` FOREIGN KEY (`variant_id`) REFERENCES `service_variants` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_order_booking_details` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `service_order_id` int(11) NOT NULL,
  `parent_order_id` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `user_id` int(11) NOT NULL,
  `booking_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,
  `form_version_id` int(10) unsigned DEFAULT NULL,
  `form_version_no` int(10) unsigned DEFAULT NULL,
  `form_snapshot` longtext DEFAULT NULL,
  `applicant_type` enum('self','someone_else') DEFAULT NULL,
  `applicant_json` longtext DEFAULT NULL,
  `answers_json` longtext DEFAULT NULL,
  `document_requirements` longtext NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `applicant_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_order_booking_order` (`service_order_id`),
  KEY `idx_order_booking_parent` (`parent_order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_order_document_requirements` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `slot_id` bigint(20) unsigned NOT NULL,
  `parent_order_id` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `service_order_id` int(11) NOT NULL,
  `service_id` int(11) NOT NULL,
  `variant_id` int(11) DEFAULT NULL,
  `document_key` varchar(100) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `requirement` enum('mandatory','optional') NOT NULL,
  `requirement_type` varchar(20) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_order_document_requirement` (`service_order_id`,`document_key`),
  KEY `idx_document_requirements_slot` (`slot_id`),
  KEY `idx_document_requirements_parent` (`parent_order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_order_document_slots` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `slot_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `parent_order_id` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `applicant_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,
  `subject` enum('applicant','order') NOT NULL DEFAULT 'applicant',
  `document_key` varchar(100) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `document_name` varchar(255) NOT NULL,
  `requirement` enum('mandatory','optional') NOT NULL,
  `is_expirable` tinyint(1) NOT NULL DEFAULT 0,
  `requires_document_number` tinyint(1) NOT NULL DEFAULT 0,
  `number_label` varchar(100) DEFAULT NULL,
  `instructions` varchar(500) DEFAULT NULL,
  `condition_note` varchar(500) DEFAULT NULL,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `file_path` varchar(500) DEFAULT NULL,
  `uploaded` tinyint(1) NOT NULL DEFAULT 0,
  `uploaded_at` datetime DEFAULT NULL,
  `document_number` varchar(255) DEFAULT NULL,
  `expiry_date` date DEFAULT NULL,
  `verification_status` enum('pending','verified','rejected') DEFAULT NULL,
  `verified_by` int(11) DEFAULT NULL,
  `verified_at` datetime DEFAULT NULL,
  `rejection_reason` varchar(500) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_document_slot_ref` (`slot_ref`),
  KEY `idx_document_slots_parent` (`parent_order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_order_events` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `parent_order_id` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `service_order_id` int(11) DEFAULT NULL,
  `event_type` varchar(40) NOT NULL,
  `actor_type` enum('customer','manager','system') NOT NULL,
  `actor_id` int(11) DEFAULT NULL,
  `note` varchar(1000) DEFAULT NULL,
  `metadata` longtext DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_order_events_parent` (`parent_order_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_payment_closures` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `parent_order_id` varchar(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  `user_id` int(11) NOT NULL,
  `reason` enum('expiry','manager_cancel','late_payment') NOT NULL,
  `state` enum('closing','expired','paid','review','reopened') NOT NULL DEFAULT 'closing',
  `requested_by` int(11) DEFAULT NULL,
  `coins_reserved` int(11) NOT NULL DEFAULT 0,
  `coins_released` tinyint(1) NOT NULL DEFAULT 0,
  `attempts` int(11) NOT NULL DEFAULT 0,
  `reconciliation` longtext DEFAULT NULL,
  `last_error` varchar(255) DEFAULT NULL,
  `late_payment_id` varchar(64) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,
  `resolved_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_spc_parent` (`parent_order_id`),
  KEY `idx_spc_state` (`state`,`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_pricing_history` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `service_id` int(11) NOT NULL,
  `variant_id` int(11) DEFAULT NULL,
  `old_pricing` longtext DEFAULT NULL,
  `new_pricing` longtext NOT NULL,
  `pricing_version` int(10) unsigned NOT NULL,
  `changed_by` int(11) NOT NULL,
  `change_reason` varchar(500) NOT NULL,
  `source` enum('manager','import','publish') NOT NULL DEFAULT 'manager',
  `effective_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_sph_service` (`service_id`,`id`),
  KEY `idx_sph_variant` (`variant_id`,`id`),
  KEY `fk_sph_actor` (`changed_by`),
  CONSTRAINT `fk_sph_actor` FOREIGN KEY (`changed_by`) REFERENCES `eusers` (`user_id`),
  CONSTRAINT `fk_sph_service` FOREIGN KEY (`service_id`) REFERENCES `services` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_support_contacts` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `scope` enum('default','category','service') NOT NULL,
  `scope_id` int(11) DEFAULT NULL,
  `heading` varchar(120) NOT NULL,
  `message` varchar(500) DEFAULT NULL,
  `call_number` varchar(20) DEFAULT NULL,
  `whatsapp_number` varchar(20) DEFAULT NULL,
  `email` varchar(150) DEFAULT NULL,
  `working_hours` varchar(150) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `updated_by` int(11) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `approval_status` enum('draft','approved') NOT NULL DEFAULT 'draft',
  `approved_by` int(11) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_support_scope` (`scope`,`scope_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `service_trust_claims` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `scope` enum('default','category','service') NOT NULL DEFAULT 'default',
  `scope_id` int(11) DEFAULT NULL,
  `label` varchar(120) NOT NULL,
  `value` varchar(60) NOT NULL,
  `evidence` varchar(500) NOT NULL,
  `status` enum('draft','approved','rejected','retired') NOT NULL DEFAULT 'draft',
  `approved_by` int(11) DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `expires_at` date DEFAULT NULL,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_by` int(11) NOT NULL,
  `updated_by` int(11) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_trust_claims_scope` (`scope`,`scope_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- -------------------------------------------------------------------------------------
-- 6. Complete new tables created by an earlier, partial run of these migrations
--    (no-ops when section 5 created them).
-- -------------------------------------------------------------------------------------

ALTER TABLE `service_booking_drafts`
  ADD COLUMN IF NOT EXISTS `booking_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `user_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `source` enum('buy_now','cart','bundle') NOT NULL,
  ADD COLUMN IF NOT EXISTS `service_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `variant_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `cart_item_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `bundle_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `bundle_item_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `form_version_id` int(10) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `applicant_type` enum('self','someone_else') NOT NULL DEFAULT 'self',
  ADD COLUMN IF NOT EXISTS `applicant_json` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `answers_json` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `validation_state` enum('incomplete','valid','invalid') NOT NULL DEFAULT 'incomplete',
  ADD COLUMN IF NOT EXISTS `validation_errors` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `expires_at` datetime NOT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD KEY IF NOT EXISTS `idx_booking_draft_cart_item` (`cart_item_id`),
  ADD KEY IF NOT EXISTS `idx_booking_draft_user` (`user_id`,`expires_at`),
  ADD UNIQUE KEY IF NOT EXISTS `uq_booking_draft_ref` (`booking_ref`);

ALTER TABLE `service_booking_form_versions`
  ADD COLUMN IF NOT EXISTS `service_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `version_no` int(10) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `state` enum('draft','published','superseded','discarded') NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS `definition` longtext NOT NULL,
  ADD COLUMN IF NOT EXISTS `based_on_version_id` int(10) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `note` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `updated_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `published_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD COLUMN IF NOT EXISTS `published_at` datetime DEFAULT NULL,
  ADD KEY IF NOT EXISTS `idx_booking_form_service_state` (`service_id`,`state`),
  ADD UNIQUE KEY IF NOT EXISTS `uq_booking_form_version` (`service_id`,`version_no`);

ALTER TABLE `service_document_versions`
  ADD COLUMN IF NOT EXISTS `service_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `version_no` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `state` enum('draft','published','superseded','discarded') NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS `definition` longtext NOT NULL,
  ADD COLUMN IF NOT EXISTS `before_publish` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `note` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `updated_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `published_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `published_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD COLUMN IF NOT EXISTS `review_state` enum('editing','submitted','approved') NOT NULL DEFAULT 'editing',
  ADD COLUMN IF NOT EXISTS `submitted_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `submitted_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `approved_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `approved_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `source` varchar(100) DEFAULT NULL,
  ADD KEY IF NOT EXISTS `idx_service_document_versions` (`service_id`,`state`);

ALTER TABLE `service_home_layout_versions`
  ADD COLUMN IF NOT EXISTS `version_no` int(10) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `state` enum('draft','published','superseded','discarded') NOT NULL,
  ADD COLUMN IF NOT EXISTS `snapshot` longtext NOT NULL,
  ADD COLUMN IF NOT EXISTS `based_on_version_id` bigint(20) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `note` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `updated_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `published_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD COLUMN IF NOT EXISTS `published_at` timestamp NULL DEFAULT NULL,
  ADD KEY IF NOT EXISTS `fk_shlv_creator` (`created_by`),
  ADD KEY IF NOT EXISTS `idx_shlv_state` (`state`,`id`),
  ADD UNIQUE KEY IF NOT EXISTS `uq_shlv_version_no` (`version_no`),
  ADD CONSTRAINT `fk_shlv_creator` FOREIGN KEY IF NOT EXISTS (`created_by`) REFERENCES `eusers` (`user_id`);

ALTER TABLE `service_import_batches`
  ADD COLUMN IF NOT EXISTS `file_name` varchar(255) NOT NULL,
  ADD COLUMN IF NOT EXISTS `file_sha256` char(64) NOT NULL,
  ADD COLUMN IF NOT EXISTS `mode` enum('full','pricing_only') NOT NULL,
  ADD COLUMN IF NOT EXISTS `status` enum('validated','committed','failed') NOT NULL DEFAULT 'validated',
  ADD COLUMN IF NOT EXISTS `summary_json` longtext NOT NULL,
  ADD COLUMN IF NOT EXISTS `rows_json` longtext NOT NULL,
  ADD COLUMN IF NOT EXISTS `created_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `committed_at` timestamp NULL DEFAULT NULL,
  ADD KEY IF NOT EXISTS `fk_sib_actor` (`created_by`),
  ADD KEY IF NOT EXISTS `idx_sib_hash` (`file_sha256`,`mode`,`status`),
  ADD CONSTRAINT `fk_sib_actor` FOREIGN KEY IF NOT EXISTS (`created_by`) REFERENCES `eusers` (`user_id`);

ALTER TABLE `service_master_staging`
  ADD COLUMN IF NOT EXISTS `batch_id` bigint(20) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `code` varchar(20) NOT NULL,
  ADD COLUMN IF NOT EXISTS `service_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `variant_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `payload` longtext NOT NULL,
  ADD COLUMN IF NOT EXISTS `status` enum('pending','applied','discarded') NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS `created_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `applied_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `applied_at` timestamp NULL DEFAULT NULL,
  ADD KEY IF NOT EXISTS `fk_sms_batch` (`batch_id`),
  ADD KEY IF NOT EXISTS `idx_sms_service` (`service_id`,`status`),
  ADD KEY IF NOT EXISTS `idx_sms_variant` (`variant_id`,`status`),
  ADD CONSTRAINT `fk_sms_batch` FOREIGN KEY IF NOT EXISTS (`batch_id`) REFERENCES `service_import_batches` (`id`),
  ADD CONSTRAINT `fk_sms_service` FOREIGN KEY IF NOT EXISTS (`service_id`) REFERENCES `services` (`id`),
  ADD CONSTRAINT `fk_sms_variant` FOREIGN KEY IF NOT EXISTS (`variant_id`) REFERENCES `service_variants` (`id`);

ALTER TABLE `service_order_booking_details`
  ADD COLUMN IF NOT EXISTS `service_order_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `parent_order_id` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `user_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `booking_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `form_version_id` int(10) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `form_version_no` int(10) unsigned DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `form_snapshot` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `applicant_type` enum('self','someone_else') DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `applicant_json` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `answers_json` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `document_requirements` longtext NOT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `applicant_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,
  ADD KEY IF NOT EXISTS `idx_order_booking_parent` (`parent_order_id`),
  ADD UNIQUE KEY IF NOT EXISTS `uq_order_booking_order` (`service_order_id`);

ALTER TABLE `service_order_document_requirements`
  ADD COLUMN IF NOT EXISTS `slot_id` bigint(20) unsigned NOT NULL,
  ADD COLUMN IF NOT EXISTS `parent_order_id` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `service_order_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `service_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `variant_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `document_key` varchar(100) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `requirement` enum('mandatory','optional') NOT NULL,
  ADD COLUMN IF NOT EXISTS `requirement_type` varchar(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD KEY IF NOT EXISTS `idx_document_requirements_parent` (`parent_order_id`),
  ADD KEY IF NOT EXISTS `idx_document_requirements_slot` (`slot_id`),
  ADD UNIQUE KEY IF NOT EXISTS `uniq_order_document_requirement` (`service_order_id`,`document_key`);

ALTER TABLE `service_order_document_slots`
  ADD COLUMN IF NOT EXISTS `slot_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `parent_order_id` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `applicant_ref` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `subject` enum('applicant','order') NOT NULL DEFAULT 'applicant',
  ADD COLUMN IF NOT EXISTS `document_key` varchar(100) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `document_name` varchar(255) NOT NULL,
  ADD COLUMN IF NOT EXISTS `requirement` enum('mandatory','optional') NOT NULL,
  ADD COLUMN IF NOT EXISTS `is_expirable` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `requires_document_number` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `number_label` varchar(100) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `instructions` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `condition_note` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `sort_order` int(11) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `file_path` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `uploaded` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `uploaded_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `document_number` varchar(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `expiry_date` date DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `verification_status` enum('pending','verified','rejected') DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `verified_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `verified_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `rejection_reason` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD KEY IF NOT EXISTS `idx_document_slots_parent` (`parent_order_id`),
  ADD UNIQUE KEY IF NOT EXISTS `uniq_document_slot_ref` (`slot_ref`);

ALTER TABLE `service_order_events`
  ADD COLUMN IF NOT EXISTS `parent_order_id` char(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `service_order_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `event_type` varchar(40) NOT NULL,
  ADD COLUMN IF NOT EXISTS `actor_type` enum('customer','manager','system') NOT NULL,
  ADD COLUMN IF NOT EXISTS `actor_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `note` varchar(1000) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `metadata` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD KEY IF NOT EXISTS `idx_order_events_parent` (`parent_order_id`,`created_at`);

ALTER TABLE `service_payment_closures`
  ADD COLUMN IF NOT EXISTS `parent_order_id` varchar(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  ADD COLUMN IF NOT EXISTS `user_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `reason` enum('expiry','manager_cancel','late_payment') NOT NULL,
  ADD COLUMN IF NOT EXISTS `state` enum('closing','expired','paid','review','reopened') NOT NULL DEFAULT 'closing',
  ADD COLUMN IF NOT EXISTS `requested_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `coins_reserved` int(11) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `coins_released` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `attempts` int(11) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `reconciliation` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `last_error` varchar(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `late_payment_id` varchar(64) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `resolved_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD KEY IF NOT EXISTS `idx_spc_state` (`state`,`updated_at`),
  ADD UNIQUE KEY IF NOT EXISTS `uq_spc_parent` (`parent_order_id`);

ALTER TABLE `service_pricing_history`
  ADD COLUMN IF NOT EXISTS `service_id` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `variant_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `old_pricing` longtext DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `new_pricing` longtext NOT NULL,
  ADD COLUMN IF NOT EXISTS `pricing_version` int(10) unsigned NOT NULL,
  ADD COLUMN IF NOT EXISTS `changed_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `change_reason` varchar(500) NOT NULL,
  ADD COLUMN IF NOT EXISTS `source` enum('manager','import','publish') NOT NULL DEFAULT 'manager',
  ADD COLUMN IF NOT EXISTS `effective_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD KEY IF NOT EXISTS `fk_sph_actor` (`changed_by`),
  ADD KEY IF NOT EXISTS `idx_sph_service` (`service_id`,`id`),
  ADD KEY IF NOT EXISTS `idx_sph_variant` (`variant_id`,`id`),
  ADD CONSTRAINT `fk_sph_actor` FOREIGN KEY IF NOT EXISTS (`changed_by`) REFERENCES `eusers` (`user_id`),
  ADD CONSTRAINT `fk_sph_service` FOREIGN KEY IF NOT EXISTS (`service_id`) REFERENCES `services` (`id`);

ALTER TABLE `service_support_contacts`
  ADD COLUMN IF NOT EXISTS `scope` enum('default','category','service') NOT NULL,
  ADD COLUMN IF NOT EXISTS `scope_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `heading` varchar(120) NOT NULL,
  ADD COLUMN IF NOT EXISTS `message` varchar(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `call_number` varchar(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `whatsapp_number` varchar(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `email` varchar(150) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `working_hours` varchar(150) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `is_active` tinyint(1) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS `updated_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD COLUMN IF NOT EXISTS `approval_status` enum('draft','approved') NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS `approved_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `approved_at` datetime DEFAULT NULL,
  ADD UNIQUE KEY IF NOT EXISTS `uniq_support_scope` (`scope`,`scope_id`);

ALTER TABLE `service_trust_claims`
  ADD COLUMN IF NOT EXISTS `scope` enum('default','category','service') NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS `scope_id` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `label` varchar(120) NOT NULL,
  ADD COLUMN IF NOT EXISTS `value` varchar(60) NOT NULL,
  ADD COLUMN IF NOT EXISTS `evidence` varchar(500) NOT NULL,
  ADD COLUMN IF NOT EXISTS `status` enum('draft','approved','rejected','retired') NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS `approved_by` int(11) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `approved_at` datetime DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `expires_at` date DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `sort_order` int(11) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `created_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `updated_by` int(11) NOT NULL,
  ADD COLUMN IF NOT EXISTS `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  ADD COLUMN IF NOT EXISTS `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  ADD KEY IF NOT EXISTS `idx_trust_claims_scope` (`scope`,`scope_id`,`status`);

SET SESSION sql_mode = @rp_old_sql_mode;
-- End of upgrade. Next: run service_module_verify_schema.sql.
