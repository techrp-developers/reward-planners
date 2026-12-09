-- Service module production readiness (2026-12-04). Additive only: no existing column,
-- row, index or enum value is changed or removed. Requires 20261203_01 (service booking).
--
-- service_documents                 is_active (retire instead of delete), document_type,
--                                   subject (applicant- or order-specific document)
-- service_document_versions         draft -> published document configuration per service
-- service_order_booking_details     applicant_ref: opaque applicant identifier per parent order
-- service_order_document_slots      one upload slot per applicant (or order item) and document
-- service_order_document_requirements  which order item needs which slot (frozen at order time)
-- service_support_contacts          dashboard-managed support contacts (service > category > default)
-- service_trust_claims              approved, evidenced trust statistics only
--
-- Join columns referencing latin1 tables are latin1 so joins never hit a collation mismatch.
-- Slot and applicant identifiers are random UUIDs and never contain personal data.

ALTER TABLE service_documents
  ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN document_type VARCHAR(50) NULL,
  ADD COLUMN subject ENUM('applicant','order') NOT NULL DEFAULT 'applicant';

ALTER TABLE service_order_booking_details
  ADD COLUMN applicant_ref CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NULL;

CREATE TABLE service_document_versions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  service_id INT NOT NULL,
  version_no INT NULL,
  state ENUM('draft','published','superseded','discarded') NOT NULL DEFAULT 'draft',
  definition LONGTEXT NOT NULL,
  before_publish LONGTEXT NULL,
  note VARCHAR(500) NULL,
  created_by INT NOT NULL,
  updated_by INT NOT NULL,
  published_by INT NULL,
  published_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_service_document_versions (service_id, state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE service_order_document_slots (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  slot_ref CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  parent_order_id CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  applicant_ref CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NULL,
  subject ENUM('applicant','order') NOT NULL DEFAULT 'applicant',
  document_key VARCHAR(100) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  document_name VARCHAR(255) NOT NULL,
  requirement ENUM('mandatory','optional') NOT NULL,
  is_expirable TINYINT(1) NOT NULL DEFAULT 0,
  requires_document_number TINYINT(1) NOT NULL DEFAULT 0,
  number_label VARCHAR(100) NULL,
  instructions VARCHAR(500) NULL,
  condition_note VARCHAR(500) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  file_path VARCHAR(500) NULL,
  uploaded TINYINT(1) NOT NULL DEFAULT 0,
  uploaded_at DATETIME NULL,
  document_number VARCHAR(255) NULL,
  expiry_date DATE NULL,
  verification_status ENUM('pending','verified','rejected') NULL,
  verified_by INT NULL,
  verified_at DATETIME NULL,
  rejection_reason VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_document_slot_ref (slot_ref),
  KEY idx_document_slots_parent (parent_order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE service_order_document_requirements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  slot_id BIGINT UNSIGNED NOT NULL,
  parent_order_id CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  service_order_id INT NOT NULL,
  service_id INT NOT NULL,
  variant_id INT NULL,
  document_key VARCHAR(100) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  requirement ENUM('mandatory','optional') NOT NULL,
  requirement_type VARCHAR(20) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_order_document_requirement (service_order_id, document_key),
  KEY idx_document_requirements_slot (slot_id),
  KEY idx_document_requirements_parent (parent_order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE service_support_contacts (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  scope ENUM('default','category','service') NOT NULL,
  scope_id INT NULL,
  heading VARCHAR(120) NOT NULL,
  message VARCHAR(500) NULL,
  call_number VARCHAR(20) NULL,
  whatsapp_number VARCHAR(20) NULL,
  email VARCHAR(150) NULL,
  working_hours VARCHAR(150) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_support_scope (scope, scope_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE service_trust_claims (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  scope ENUM('default','category','service') NOT NULL DEFAULT 'default',
  scope_id INT NULL,
  label VARCHAR(120) NOT NULL,
  value VARCHAR(60) NOT NULL,
  evidence VARCHAR(500) NOT NULL,
  status ENUM('draft','approved','rejected','retired') NOT NULL DEFAULT 'draft',
  approved_by INT NULL,
  approved_at DATETIME NULL,
  expires_at DATE NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_by INT NOT NULL,
  updated_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_trust_claims_scope (scope, scope_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
