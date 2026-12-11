-- Personal Gmail sign-in, linked only after a verified OTP.
-- Run from server: npm run migrate:personal-google-sso
-- Additive only. The migration script verifies the resulting structure.
-- Subjects and hashes use ascii_bin: Google subjects are case-sensitive
-- identifiers and must never match case-insensitively.

CREATE TABLE IF NOT EXISTS customer_personal_google_identities (
  id BIGINT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  company_id INT NOT NULL,
  employee_id INT NOT NULL,
  subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(320) NULL,
  linked_via ENUM('otp') NOT NULL DEFAULT 'otp',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_personal_google_subject (subject),
  UNIQUE KEY uq_personal_google_user (user_id),
  KEY idx_personal_google_company (company_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS personal_google_link_authorizations (
  id BIGINT NOT NULL AUTO_INCREMENT,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id INT NOT NULL,
  company_id INT NOT NULL,
  employee_id INT NOT NULL,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME NULL,
  created_ip VARCHAR(45) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_personal_google_link_token (token_hash),
  KEY idx_personal_google_link_user (user_id),
  KEY idx_personal_google_link_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS personal_google_transactions (
  id BIGINT NOT NULL AUTO_INCREMENT,
  state_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  browser_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purpose ENUM('link', 'login') NOT NULL,
  link_user_id INT NULL,
  link_company_id INT NULL,
  link_employee_id INT NULL,
  nonce VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  code_verifier VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME NULL,
  handoff_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  handoff_user_id INT NULL,
  handoff_company_id INT NULL,
  handoff_employee_id INT NULL,
  handoff_expires_at DATETIME NULL,
  handoff_consumed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_personal_google_state (state_hash),
  UNIQUE KEY uq_personal_google_handoff (handoff_hash),
  KEY idx_personal_google_tx_expiry (expires_at),
  KEY idx_personal_google_tx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
