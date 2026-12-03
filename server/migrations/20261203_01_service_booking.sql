-- Service booking journey (2026-12-03). Additive only: no existing column, row or enum
-- value is changed or removed. Requires 20261201_01 (Service Master).
--
-- service_booking_form_versions  versioned booking form per service (draft -> published)
-- service_booking_drafts         customer booking details before payment (expire, no order)
-- service_order_booking_details  immutable per-order snapshot: form version, applicant,
--                                answers and document requirements frozen at order time
-- service_order_events           order timeline: notes, verification, assignment, bookings
-- Columns on service_documents, parent_order_documents and service_orders support variant
-- scoped / rule-based documents, document verification and staff assignment.
--
-- Join columns referencing latin1 tables (parent_order_id) are declared latin1 so joins
-- never hit a collation mismatch. Personal data lives only in the drafts and booking
-- details tables, never in audit logs or events.

ALTER TABLE service_documents
  ADD COLUMN applies_to_variant_ids LONGTEXT NULL,
  ADD COLUMN condition_rule LONGTEXT NULL,
  ADD COLUMN instructions VARCHAR(500) NULL,
  ADD COLUMN requires_document_number TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN number_label VARCHAR(100) NULL;

ALTER TABLE parent_order_documents
  ADD COLUMN verification_status ENUM('pending','verified','rejected') NOT NULL DEFAULT 'pending',
  ADD COLUMN verified_by INT NULL,
  ADD COLUMN verified_at DATETIME NULL,
  ADD COLUMN rejection_reason VARCHAR(500) NULL;

ALTER TABLE service_orders
  ADD COLUMN assigned_to INT NULL;

CREATE TABLE service_booking_form_versions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id INT NOT NULL,
  version_no INT UNSIGNED NULL,
  state ENUM('draft','published','superseded','discarded') NOT NULL DEFAULT 'draft',
  definition LONGTEXT NOT NULL,
  based_on_version_id INT UNSIGNED NULL,
  note VARCHAR(500) NULL,
  created_by INT NOT NULL,
  updated_by INT NOT NULL,
  published_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  published_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_booking_form_service_state (service_id, state),
  UNIQUE KEY uq_booking_form_version (service_id, version_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE service_booking_drafts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_ref CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  user_id INT NOT NULL,
  source ENUM('buy_now','cart','bundle') NOT NULL,
  service_id INT NOT NULL,
  variant_id INT NOT NULL,
  cart_item_id INT NULL,
  bundle_id INT NULL,
  bundle_item_id INT NULL,
  form_version_id INT UNSIGNED NULL,
  applicant_type ENUM('self','someone_else') NOT NULL DEFAULT 'self',
  applicant_json LONGTEXT NULL,
  answers_json LONGTEXT NULL,
  validation_state ENUM('incomplete','valid','invalid') NOT NULL DEFAULT 'incomplete',
  validation_errors LONGTEXT NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_booking_draft_ref (booking_ref),
  KEY idx_booking_draft_user (user_id, expires_at),
  KEY idx_booking_draft_cart_item (cart_item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE service_order_booking_details (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_order_id INT NOT NULL,
  parent_order_id CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  user_id INT NOT NULL,
  booking_ref CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NULL,
  form_version_id INT UNSIGNED NULL,
  form_version_no INT UNSIGNED NULL,
  form_snapshot LONGTEXT NULL,
  applicant_type ENUM('self','someone_else') NULL,
  applicant_json LONGTEXT NULL,
  answers_json LONGTEXT NULL,
  document_requirements LONGTEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_order_booking_order (service_order_id),
  KEY idx_order_booking_parent (parent_order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE service_order_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  parent_order_id CHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  service_order_id INT NULL,
  event_type VARCHAR(40) NOT NULL,
  actor_type ENUM('customer','manager','system') NOT NULL,
  actor_id INT NULL,
  note VARCHAR(1000) NULL,
  metadata LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_order_events_parent (parent_order_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
