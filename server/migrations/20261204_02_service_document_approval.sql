-- Service document approval and support-contact approval (2026-12-04). Additive only.
-- Requires 20261204_01 (service readiness).
--
-- service_document_versions  review_state: editing -> submitted -> approved (publish needs approved);
--                            submitted/approved by and at; source of a staged draft.
-- service_support_contacts   approval_status, approved_by, approved_at: customers see approved contacts only.

ALTER TABLE service_document_versions
  ADD COLUMN review_state ENUM('editing','submitted','approved') NOT NULL DEFAULT 'editing',
  ADD COLUMN submitted_by INT NULL,
  ADD COLUMN submitted_at DATETIME NULL,
  ADD COLUMN approved_by INT NULL,
  ADD COLUMN approved_at DATETIME NULL,
  ADD COLUMN source VARCHAR(100) NULL;

ALTER TABLE service_support_contacts
  ADD COLUMN approval_status ENUM('draft','approved') NOT NULL DEFAULT 'draft',
  ADD COLUMN approved_by INT NULL,
  ADD COLUMN approved_at DATETIME NULL;
