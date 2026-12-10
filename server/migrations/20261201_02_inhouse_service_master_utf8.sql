-- Follow-up to 20261201_01: the parent tables are latin1, so the new free-text
-- columns inherited latin1 and cannot hold ₹, en dashes or arrows that managers
-- type. These columns are new (added by _01), so converting them is safe.
-- The legacy latin1 columns (name, title, description, document_name …) are NOT
-- converted here; that is a separate, shared-table decision. The importer keeps
-- text for those columns within latin1 and rejects anything it cannot represent.
ALTER TABLE services
  MODIFY COLUMN sub_category VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL,
  MODIFY COLUMN fee_basis VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL,
  MODIFY COLUMN tat_text VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL,
  MODIFY COLUMN provider_type VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL,
  MODIFY COLUMN provider_name VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL,
  MODIFY COLUMN master_meta LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL;

ALTER TABLE service_variants
  MODIFY COLUMN mps_govt_fee_reference VARCHAR(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL,
  MODIFY COLUMN pricing_input_status VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL;

ALTER TABLE service_documents
  MODIFY COLUMN condition_note VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL;

ALTER TABLE service_orders
  MODIFY COLUMN pricing_snapshot LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL;

ALTER TABLE service_invoices
  MODIFY COLUMN place_of_supply VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL,
  MODIFY COLUMN tax_breakdown LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL;
