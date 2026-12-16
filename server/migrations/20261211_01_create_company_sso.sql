-- Company SSO (Google Workspace, Microsoft Entra ID).
-- Run from server: npm run migrate:company-sso
-- Additive only. The migration script verifies the resulting structure and
-- refuses to continue if an existing table differs from what the code needs.
-- Identifiers, subjects and hashes are compared byte-for-byte (ascii_bin).

CREATE TABLE IF NOT EXISTS company_sso_settings (
  company_id INT NOT NULL,
  provider ENUM('google', 'microsoft') NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  microsoft_tenant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  updated_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (company_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS company_sso_domains (
  id INT NOT NULL AUTO_INCREMENT,
  company_id INT NOT NULL,
  domain VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  verification_token CHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  verified_at DATETIME NULL,
  verification_method ENUM('dns', 'manual') NULL,
  verified_by INT NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_company_sso_domain (company_id, domain),
  KEY idx_company_sso_domain_lookup (domain, verified_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS customer_sso_identities (
  id BIGINT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  company_id INT NOT NULL,
  provider ENUM('google', 'microsoft') NOT NULL,
  issuer VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(320) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_customer_sso_subject (issuer, subject),
  UNIQUE KEY uq_customer_sso_user_issuer (user_id, issuer),
  KEY idx_customer_sso_company (company_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sso_login_transactions (
  id BIGINT NOT NULL AUTO_INCREMENT,
  state_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  browser_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider ENUM('google', 'microsoft') NOT NULL,
  company_id INT NOT NULL,
  nonce VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  code_verifier VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME NULL,
  handoff_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  handoff_user_id INT NULL,
  handoff_company_id INT NULL,
  handoff_expires_at DATETIME NULL,
  handoff_consumed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sso_tx_state (state_hash),
  UNIQUE KEY uq_sso_tx_handoff (handoff_hash),
  KEY idx_sso_tx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
