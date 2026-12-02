-- In-house Service Master (38-service spreadsheet) — additive schema.
-- Apply with `npm run migrate:service-master` (localhost only). That runner checks
-- information_schema and applies only missing pieces; this file is the reviewable
-- reference for DBAs applying the same change to staging/production after approval.
-- Nothing here drops, renames or rewrites existing data. Existing services default
-- to pricing_mode='legacy' + publication_status='published', so current behaviour,
-- prices and historical orders are unchanged.

ALTER TABLE services
  ADD COLUMN service_code VARCHAR(20) NULL,
  ADD COLUMN sub_category VARCHAR(150) NULL,
  ADD COLUMN hsn_sac VARCHAR(10) NULL,
  ADD COLUMN gst_rate DECIMAL(5,2) NULL,
  ADD COLUMN customer_segment ENUM('individual','business','both') NULL,
  ADD COLUMN fee_basis VARCHAR(100) NULL,
  ADD COLUMN tat_text VARCHAR(255) NULL,
  ADD COLUMN provider_type VARCHAR(150) NULL,
  ADD COLUMN provider_name VARCHAR(150) NULL,
  ADD COLUMN pricing_mode ENUM('legacy','fixed_price','enquiry_only') NOT NULL DEFAULT 'legacy',
  ADD COLUMN pricing_version INT UNSIGNED NOT NULL DEFAULT 1,
  ADD COLUMN publication_status ENUM('draft','published','archived') NOT NULL DEFAULT 'published',
  ADD COLUMN master_meta LONGTEXT NULL,
  ADD UNIQUE KEY uq_services_service_code (service_code);

ALTER TABLE service_variants
  ADD COLUMN variant_code VARCHAR(20) NULL,
  ADD COLUMN pricing_mode ENUM('legacy','fixed_price','enquiry_only') NULL,
  ADD COLUMN gst_rate DECIMAL(5,2) NULL,
  ADD COLUMN govt_fee DECIMAL(10,2) NULL,
  ADD COLUMN govt_fee_type ENUM('none','fixed','at_actual','enquiry') NOT NULL DEFAULT 'none',
  ADD COLUMN govt_fee_gst_applicable TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN follow_up_fee DECIMAL(10,2) NULL,
  ADD COLUMN follow_up_fee_type ENUM('none','fixed','at_actual','enquiry') NOT NULL DEFAULT 'none',
  ADD COLUMN mps_listed_price_reference DECIMAL(10,2) NULL,
  ADD COLUMN mps_professional_fee_reference DECIMAL(10,2) NULL,
  ADD COLUMN mps_govt_fee_reference VARCHAR(50) NULL,
  ADD COLUMN pricing_input_status VARCHAR(100) NULL,
  ADD COLUMN sheet_payable_reference DECIMAL(10,2) NULL,
  ADD COLUMN pricing_version INT UNSIGNED NOT NULL DEFAULT 1,
  ADD COLUMN updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  ADD UNIQUE KEY uq_service_variants_variant_code (variant_code);

ALTER TABLE service_documents
  ADD COLUMN requirement_type ENUM('mandatory','conditional','optional') NOT NULL DEFAULT 'mandatory',
  ADD COLUMN condition_note VARCHAR(500) NULL,
  ADD COLUMN sort_order INT NOT NULL DEFAULT 0;
-- Derived, not assumed: existing non-mandatory rows were optional.
UPDATE service_documents SET requirement_type='optional' WHERE is_mandatory=0 AND requirement_type='mandatory';

-- Immutable order-time pricing snapshot. NULL on every historical order (legacy).
-- Invariant kept for all existing payment/refund code: price - reward_coins_used = amount paid.
ALTER TABLE service_orders
  ADD COLUMN pricing_mode ENUM('legacy','fixed_price','enquiry_only') NULL,
  ADD COLUMN pricing_version INT UNSIGNED NULL,
  ADD COLUMN service_code VARCHAR(20) NULL,
  ADD COLUMN variant_code VARCHAR(20) NULL,
  ADD COLUMN professional_fee DECIMAL(10,2) NULL,
  ADD COLUMN effective_professional_fee DECIMAL(10,2) NULL,
  ADD COLUMN promo_discount DECIMAL(10,2) NULL,
  ADD COLUMN reward_redemption_amount DECIMAL(10,2) NULL,
  ADD COLUMN taxable_amount DECIMAL(10,2) NULL,
  ADD COLUMN gst_rate DECIMAL(5,2) NULL,
  ADD COLUMN gst_amount DECIMAL(10,2) NULL,
  ADD COLUMN cgst_amount DECIMAL(10,2) NULL,
  ADD COLUMN sgst_amount DECIMAL(10,2) NULL,
  ADD COLUMN igst_amount DECIMAL(10,2) NULL,
  ADD COLUMN govt_fee_type ENUM('none','fixed','at_actual','enquiry') NULL,
  ADD COLUMN govt_fee_amount DECIMAL(10,2) NULL,
  ADD COLUMN follow_up_fee_type ENUM('none','fixed','at_actual','enquiry') NULL,
  ADD COLUMN follow_up_fee_amount DECIMAL(10,2) NULL,
  ADD COLUMN hsn_sac VARCHAR(10) NULL,
  ADD COLUMN final_payable_amount DECIMAL(10,2) NULL,
  ADD COLUMN reward_gain_amount DECIMAL(10,2) NULL,
  ADD COLUMN has_additional_fees TINYINT(1) NULL,
  ADD COLUMN pricing_snapshot LONGTEXT NULL;

ALTER TABLE service_invoices
  ADD COLUMN taxable_amount DECIMAL(10,2) NULL,
  ADD COLUMN gst_amount DECIMAL(10,2) NULL,
  ADD COLUMN cgst_amount DECIMAL(10,2) NULL,
  ADD COLUMN sgst_amount DECIMAL(10,2) NULL,
  ADD COLUMN igst_amount DECIMAL(10,2) NULL,
  ADD COLUMN govt_fee_amount DECIMAL(10,2) NULL,
  ADD COLUMN follow_up_fee_amount DECIMAL(10,2) NULL,
  ADD COLUMN supplier_gstin VARCHAR(15) NULL,
  ADD COLUMN customer_gstin VARCHAR(15) NULL,
  ADD COLUMN place_of_supply VARCHAR(100) NULL,
  ADD COLUMN tax_breakdown LONGTEXT NULL;

CREATE TABLE service_pricing_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  service_id INT NOT NULL,
  variant_id INT NULL,
  old_pricing LONGTEXT NULL,
  new_pricing LONGTEXT NOT NULL,
  pricing_version INT UNSIGNED NOT NULL,
  changed_by INT NOT NULL,
  change_reason VARCHAR(500) NOT NULL,
  source ENUM('manager','import','publish') NOT NULL DEFAULT 'manager',
  effective_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sph_service (service_id, id),
  KEY idx_sph_variant (variant_id, id),
  CONSTRAINT fk_sph_service FOREIGN KEY (service_id) REFERENCES services(id),
  CONSTRAINT fk_sph_actor FOREIGN KEY (changed_by) REFERENCES eusers(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE service_import_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  file_name VARCHAR(255) NOT NULL,
  file_sha256 CHAR(64) NOT NULL,
  mode ENUM('full','pricing_only') NOT NULL,
  status ENUM('validated','committed','failed') NOT NULL DEFAULT 'validated',
  summary_json LONGTEXT NOT NULL,
  rows_json LONGTEXT NOT NULL,
  created_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  committed_at TIMESTAMP NULL,
  KEY idx_sib_hash (file_sha256, mode, status),
  CONSTRAINT fk_sib_actor FOREIGN KEY (created_by) REFERENCES eusers(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Pricing changes for already-published records wait here until a manager publishes.
CREATE TABLE service_master_staging (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  batch_id BIGINT UNSIGNED NULL,
  code VARCHAR(20) NOT NULL,
  service_id INT NOT NULL,
  variant_id INT NOT NULL,
  payload LONGTEXT NOT NULL,
  status ENUM('pending','applied','discarded') NOT NULL DEFAULT 'pending',
  created_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  applied_by INT NULL,
  applied_at TIMESTAMP NULL,
  KEY idx_sms_service (service_id, status),
  KEY idx_sms_variant (variant_id, status),
  CONSTRAINT fk_sms_service FOREIGN KEY (service_id) REFERENCES services(id),
  CONSTRAINT fk_sms_variant FOREIGN KEY (variant_id) REFERENCES service_variants(id),
  CONSTRAINT fk_sms_batch FOREIGN KEY (batch_id) REFERENCES service_import_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
