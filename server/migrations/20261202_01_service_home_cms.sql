-- Dynamic Service Home (Service Manager → Home Screen Management) — additive schema.
-- Apply with `npm run migrate:service-home` (localhost, idempotent: only missing columns,
-- widened enums and missing tables are applied, then the initial layout is seeded).
-- Existing rows, IDs, item order and the legacy /v1/service/home `data` response are unchanged.

ALTER TABLE service_home_sections
  ADD COLUMN subtitle VARCHAR(255) NULL,
  ADD COLUMN renderer_key VARCHAR(40) NULL,
  ADD COLUMN source_type ENUM('manual','auto_ranked','cms','all_active') NOT NULL DEFAULT 'manual',
  ADD COLUMN max_items INT NULL,
  ADD COLUMN show_see_all TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN see_all_target LONGTEXT NULL,
  ADD COLUMN cms_zone VARCHAR(40) NULL,
  ADD COLUMN start_at DATETIME NULL,
  ADD COLUMN end_at DATETIME NULL,
  ADD COLUMN layout_config LONGTEXT NULL,
  ADD COLUMN updated_by INT NULL,
  ADD COLUMN updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  MODIFY COLUMN section_type ENUM('services','banners','mixed','categories','bundles','cms') DEFAULT 'services';

ALTER TABLE service_home_section_items
  ADD COLUMN category_id INT NULL,
  ADD COLUMN variant_id INT NULL,
  ADD COLUMN bundle_id INT NULL,
  ADD COLUMN campaign_id BIGINT NULL,
  ADD COLUMN display_name VARCHAR(255) NULL,
  ADD COLUMN subtitle VARCHAR(255) NULL,
  ADD COLUMN image_url VARCHAR(500) NULL,
  ADD COLUMN background_color VARCHAR(20) NULL,
  ADD COLUMN background_config LONGTEXT NULL,
  ADD COLUMN cta_text VARCHAR(60) NULL,
  ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN start_at DATETIME NULL,
  ADD COLUMN end_at DATETIME NULL,
  ADD COLUMN updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  MODIFY COLUMN item_type ENUM('service','banner','bundle','category','variant','campaign') DEFAULT 'service';

-- service_banners is latin1; new free-text columns are utf8mb4 so managers can type ₹ or emoji.
ALTER TABLE service_banners
  ADD COLUMN redirect_ids LONGTEXT NULL,
  ADD COLUMN cta_label VARCHAR(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL,
  ADD COLUMN start_at DATETIME NULL,
  ADD COLUMN end_at DATETIME NULL,
  ADD COLUMN publication_status ENUM('draft','published','archived') NOT NULL DEFAULT 'published',
  ADD COLUMN text_in_artwork TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN updated_by INT NULL,
  MODIFY COLUMN redirect_type ENUM('service','bundle','external','service_category','variant','services','campaign') DEFAULT 'service';

CREATE TABLE service_home_layout_versions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  version_no INT UNSIGNED NULL,
  state ENUM('draft','published','superseded','discarded') NOT NULL,
  snapshot LONGTEXT NOT NULL,
  based_on_version_id BIGINT UNSIGNED NULL,
  note VARCHAR(500) NULL,
  created_by INT NOT NULL,
  updated_by INT NULL,
  published_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  published_at TIMESTAMP NULL,
  UNIQUE KEY uq_shlv_version_no (version_no),
  KEY idx_shlv_state (state, id),
  CONSTRAINT fk_shlv_creator FOREIGN KEY (created_by) REFERENCES eusers(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
