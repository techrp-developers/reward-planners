-- Service partner portal: one login per partner business, shared by every
-- Essential vertical (Clean & Restoration today, Turf and Laundry next).
-- Safe to run repeatedly. Apply with: npm run migrate:service-partners

CREATE TABLE IF NOT EXISTS service_verticals (
  code VARCHAR(40) NOT NULL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  is_live TINYINT(1) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO service_verticals (code, name, is_live, sort_order) VALUES
  ('CLEAN_RESTORATION', 'Cleaning & Restoration', 1, 1),
  ('LAUNDRY', 'Laundry', 0, 2),
  ('TURF', 'Turf Booking', 0, 3);

CREATE TABLE IF NOT EXISTS service_partners (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  partner_code VARCHAR(20) NOT NULL,
  business_name VARCHAR(150) NOT NULL,
  legal_name VARCHAR(150) NULL,
  contact_name VARCHAR(150) NULL,
  phone VARCHAR(20) NULL,
  email VARCHAR(191) NULL,
  gstin VARCHAR(15) NULL,
  pan VARCHAR(10) NULL,
  address_line VARCHAR(255) NULL,
  city VARCHAR(100) NULL,
  state VARCHAR(100) NULL,
  pincode VARCHAR(10) NULL,
  logo_key VARCHAR(255) NULL,
  logo_png MEDIUMBLOB NULL,
  bank_account_name VARCHAR(150) NULL,
  bank_account_number VARCHAR(30) NULL,
  bank_ifsc VARCHAR(11) NULL,
  upi_id VARCHAR(100) NULL,
  status ENUM('ACTIVE','SUSPENDED') NOT NULL DEFAULT 'ACTIVE',
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_service_partners_user (user_id),
  UNIQUE KEY uq_service_partners_code (partner_code),
  KEY idx_service_partners_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Which verticals a partner works in. provider_ref_id points at that vertical's
-- own provider row (e.g. essential_clean_restoration_providers.id), so every
-- vertical keeps its own order tables.
CREATE TABLE IF NOT EXISTS service_partner_verticals (
  partner_id BIGINT UNSIGNED NOT NULL,
  vertical_code VARCHAR(40) NOT NULL,
  provider_ref_id BIGINT UNSIGNED NULL,
  commission_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  status ENUM('ACTIVE','SUSPENDED') NOT NULL DEFAULT 'ACTIVE',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (partner_id, vertical_code),
  UNIQUE KEY uq_spv_provider (vertical_code, provider_ref_id),
  CONSTRAINT fk_spv_partner FOREIGN KEY (partner_id) REFERENCES service_partners(id),
  CONSTRAINT fk_spv_vertical FOREIGN KEY (vertical_code) REFERENCES service_verticals(code),
  CONSTRAINT chk_spv_commission CHECK (commission_percent >= 0 AND commission_percent <= 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Settlements paid by Reward Planners to the partner.
CREATE TABLE IF NOT EXISTS service_partner_payouts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  partner_id BIGINT UNSIGNED NOT NULL,
  vertical_code VARCHAR(40) NULL,
  amount DECIMAL(12,2) NOT NULL,
  period_from DATE NULL,
  period_to DATE NULL,
  reference VARCHAR(100) NULL,
  note VARCHAR(500) NULL,
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_spp_partner (partner_id, paid_at),
  CONSTRAINT fk_spp_partner FOREIGN KEY (partner_id) REFERENCES service_partners(id),
  CONSTRAINT chk_spp_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Partner's own work progress on an order (their part of the job), kept as a history.
-- The latest row is the current stage. Separate from the order/payment status.
CREATE TABLE IF NOT EXISTS service_partner_work_progress (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  vertical_code VARCHAR(40) NOT NULL,
  order_ref_id BIGINT UNSIGNED NOT NULL,
  partner_id BIGINT UNSIGNED NOT NULL,
  stage VARCHAR(40) NOT NULL,
  note VARCHAR(500) NULL,
  updated_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_spwp_order (vertical_code, order_ref_id, id),
  CONSTRAINT fk_spwp_partner FOREIGN KEY (partner_id) REFERENCES service_partners(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
