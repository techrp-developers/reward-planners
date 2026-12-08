-- Company-level single sign-on (Google Workspace / Microsoft Entra ID).
-- Additive only: no existing table or column is changed.
-- Run from server: npm run migrate:company-sso
-- Foreign keys are intentionally omitted to match the existing schema style
-- (integer key signedness differs between legacy tables); indexes are provided.

CREATE TABLE IF NOT EXISTS company_sso_settings (
  company_id INT NOT NULL,
  provider ENUM('google', 'microsoft') NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  -- Microsoft Entra directory (tenant) GUID; required when provider = microsoft.
  microsoft_tenant_id CHAR(36) CHARACTER SET ascii NULL,
  updated_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (company_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A domain may be listed for more than one company; login handles that
-- ambiguity explicitly instead of picking one silently.
CREATE TABLE IF NOT EXISTS company_sso_domains (
  id INT NOT NULL AUTO_INCREMENT,
  company_id INT NOT NULL,
  domain VARCHAR(253) CHARACTER SET ascii NOT NULL,
  verification_token VARCHAR(64) CHARACTER SET ascii NOT NULL,
  verified_at DATETIME NULL,
  verification_method ENUM('dns', 'manual') NULL,
  verified_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_company_sso_domain (company_id, domain),
  KEY idx_company_sso_domain_lookup (domain, verified_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Links a provider identity (issuer + subject) to an existing RP customer.
CREATE TABLE IF NOT EXISTS customer_sso_identities (
  id BIGINT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  company_id INT NOT NULL,
  provider ENUM('google', 'microsoft') NOT NULL,
  issuer VARCHAR(255) CHARACTER SET ascii NOT NULL,
  subject VARCHAR(255) CHARACTER SET ascii NOT NULL,
  email VARCHAR(320) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sso_identity (issuer, subject),
  UNIQUE KEY uq_sso_user_issuer (user_id, issuer),
  KEY idx_sso_identity_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Short-lived, single-use login transactions (state/nonce/PKCE) and the
-- one-time handoff code that the web app exchanges for a normal RP session.
CREATE TABLE IF NOT EXISTS sso_login_transactions (
  id BIGINT NOT NULL AUTO_INCREMENT,
  state_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  browser_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  provider ENUM('google', 'microsoft') NOT NULL,
  company_id INT NOT NULL,
  nonce VARCHAR(128) CHARACTER SET ascii NOT NULL,
  code_verifier VARCHAR(128) CHARACTER SET ascii NOT NULL,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME NULL,
  handoff_hash CHAR(64) CHARACTER SET ascii NULL,
  handoff_user_id INT NULL,
  handoff_expires_at DATETIME NULL,
  handoff_consumed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sso_state (state_hash),
  UNIQUE KEY uq_sso_handoff (handoff_hash),
  KEY idx_sso_tx_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
