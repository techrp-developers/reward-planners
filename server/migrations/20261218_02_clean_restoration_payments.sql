-- Clean and Restoration: final bill after service and Razorpay payment.
-- Additive: new statuses (PAYMENT_PENDING, PAID), nullable final-bill columns and one new
-- payments table. No existing row is changed. Safe to run more than once.
-- Rollback: 20261218_02_clean_restoration_payments.rollback.sql

ALTER TABLE essential_clean_restoration_enquiries
  MODIFY status ENUM('NEW','CONTACTED','FOLLOW_UP','PAYMENT_PENDING','PAID','CLOSED','CANCELLED') NOT NULL DEFAULT 'NEW';

ALTER TABLE essential_clean_restoration_enquiry_activities
  MODIFY from_status ENUM('NEW','CONTACTED','FOLLOW_UP','PAYMENT_PENDING','PAID','CLOSED','CANCELLED') DEFAULT NULL,
  MODIFY to_status ENUM('NEW','CONTACTED','FOLLOW_UP','PAYMENT_PENDING','PAID','CLOSED','CANCELLED') DEFAULT NULL;

-- Final bill entered by staff once the service is complete (NULL until billed).
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiries ADD COLUMN final_amount DECIMAL(10,2) NULL, ADD COLUMN final_pickup_fee DECIMAL(10,2) NULL, ADD COLUMN final_max_coins INT UNSIGNED NULL, ADD COLUMN final_bill_version INT UNSIGNED NOT NULL DEFAULT 0, ADD COLUMN final_bill_note VARCHAR(500) NULL, ADD COLUMN billed_by INT NULL, ADD COLUMN billed_at DATETIME NULL, ADD COLUMN paid_at DATETIME NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries' AND column_name='final_amount');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE essential_clean_restoration_enquiry_items ADD COLUMN final_price DECIMAL(10,2) NULL, ADD COLUMN final_max_coins INT UNSIGNED NULL',
  'SELECT 1') FROM information_schema.columns
  WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_items' AND column_name='final_price');
PREPARE clean_restoration_stmt FROM @sql; EXECUTE clean_restoration_stmt; DEALLOCATE PREPARE clean_restoration_stmt;

-- One row per payment attempt. Coins are held (taken from the wallet) while an attempt is
-- CREATED, written to the wallet ledger when PAID, and given back when RELEASED.
CREATE TABLE IF NOT EXISTS essential_clean_restoration_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  enquiry_id BIGINT UNSIGNED NOT NULL,
  customer_user_id INT NOT NULL,
  bill_version INT UNSIGNED NOT NULL,
  method ENUM('RAZORPAY','COINS_ONLY') NOT NULL,
  total_amount DECIMAL(10,2) NOT NULL,
  coins_used INT UNSIGNED NOT NULL DEFAULT 0,
  payable_amount DECIMAL(10,2) NOT NULL,
  status ENUM('CREATED','PAID','RELEASED','REVIEW') NOT NULL DEFAULT 'CREATED',
  razorpay_order_id VARCHAR(64) NULL,
  razorpay_payment_id VARCHAR(64) NULL,
  raw_response LONGTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at DATETIME NULL,
  released_at DATETIME NULL,
  UNIQUE KEY uq_cr_payments_order (razorpay_order_id),
  UNIQUE KEY uq_cr_payments_payment (razorpay_payment_id),
  KEY idx_cr_payments_enquiry (enquiry_id, status),
  CONSTRAINT fk_cr_payments_enquiry FOREIGN KEY (enquiry_id) REFERENCES essential_clean_restoration_enquiries(id),
  CONSTRAINT chk_cr_payments_amounts CHECK (total_amount >= 0 AND payable_amount >= 0 AND payable_amount + coins_used = total_amount)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO essential_clean_restoration_schema_migrations (migration_name) VALUES ('20261218_02_clean_restoration_payments.sql');
