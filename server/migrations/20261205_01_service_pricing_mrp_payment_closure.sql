-- Service pricing presentation and unpaid-order safety (2026-12-05). Additive only: no existing
-- column, row, index or enum value is changed or removed. Requires 20261204_01/02.
--
-- service_variants.approved_mrp        manager-approved comparison price (MRP). Same basis as the
--                                      customer payable: GST and fixed fees included. NULL = none
--                                      approved (historical original_price is NOT promoted).
-- service_variants.mrp_approved_by/at  who approved it, when (also in service_pricing_history)
-- service_variants.price_includes_gst  fixed_price only: 1 = `price` already includes GST
--                                      (inclusive), 0 = GST is added on top (exclusive, default)
-- service_payment_closures             one row per unpaid parent order that is being closed
--                                      (expiry or manager cancellation): Razorpay reconciliation
--                                      result, exactly-once coin release, late-payment outcome.
--                                      (parent_order_id is latin1 like service_orders so joins never hit a collation mismatch.)

ALTER TABLE service_variants
  ADD COLUMN approved_mrp DECIMAL(10,2) NULL,
  ADD COLUMN mrp_approved_by INT NULL,
  ADD COLUMN mrp_approved_at DATETIME NULL,
  ADD COLUMN price_includes_gst TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE service_payment_closures (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  parent_order_id VARCHAR(36) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
  user_id INT NOT NULL,
  reason ENUM('expiry','manager_cancel','late_payment') NOT NULL,
  state ENUM('closing','expired','paid','review','reopened') NOT NULL DEFAULT 'closing',
  requested_by INT NULL,
  coins_reserved INT NOT NULL DEFAULT 0,
  coins_released TINYINT(1) NOT NULL DEFAULT 0,
  attempts INT NOT NULL DEFAULT 0,
  reconciliation LONGTEXT NULL,
  last_error VARCHAR(255) NULL,
  late_payment_id VARCHAR(64) CHARACTER SET latin1 COLLATE latin1_swedish_ci NULL,
  resolved_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_spc_parent (parent_order_id),
  KEY idx_spc_state (state, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
