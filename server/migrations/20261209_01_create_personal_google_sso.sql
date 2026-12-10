-- Personal Gmail sign-in for existing employees (opt-in, behind
-- SSO_PERSONAL_GOOGLE_ENABLED). Additive only: no existing table or column is
-- changed, and the company SSO tables (20261113_01) are not touched.
-- Run from server: node scripts/migrate-personal-google-sso.js
-- NOT yet applied anywhere. Review before running in any environment.
-- Foreign keys are omitted to match the existing schema style; indexes are provided.

-- A personal Google account (immutable `sub`) linked to exactly one RP customer.
-- One personal Gmail per customer; one customer per Google account.
CREATE TABLE IF NOT EXISTS customer_personal_google_identities (
  id BIGINT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  company_id INT NOT NULL,
  employee_id INT NOT NULL,
  subject VARCHAR(255) CHARACTER SET ascii NOT NULL,
  email VARCHAR(320) NULL,
  linked_via ENUM('otp') NOT NULL DEFAULT 'otp',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_personal_google_subject (subject),
  UNIQUE KEY uq_personal_google_user (user_id),
  KEY idx_personal_google_company (company_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Short-lived, single-use permission to link, issued only after a real
-- (non-bypass) OTP verification. Only the SHA-256 of the token is stored.
CREATE TABLE IF NOT EXISTS personal_google_link_authorizations (
  id BIGINT NOT NULL AUTO_INCREMENT,
  token_hash CHAR(64) CHARACTER SET ascii NOT NULL,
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

-- OIDC transactions (state/nonce/PKCE, browser-bound) for link and login,
-- plus the one-time handoff code exchanged for a normal RP session.
CREATE TABLE IF NOT EXISTS personal_google_transactions (
  id BIGINT NOT NULL AUTO_INCREMENT,
  state_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  browser_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  purpose ENUM('link', 'login') NOT NULL,
  link_user_id INT NULL,
  link_company_id INT NULL,
  link_employee_id INT NULL,
  nonce VARCHAR(128) CHARACTER SET ascii NOT NULL,
  code_verifier VARCHAR(128) CHARACTER SET ascii NOT NULL,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME NULL,
  handoff_hash CHAR(64) CHARACTER SET ascii NULL,
  handoff_user_id INT NULL,
  handoff_company_id INT NULL,
  handoff_employee_id INT NULL,
  handoff_expires_at DATETIME NULL,
  handoff_consumed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_personal_google_state (state_hash),
  UNIQUE KEY uq_personal_google_handoff (handoff_hash),
  KEY idx_personal_google_tx_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
