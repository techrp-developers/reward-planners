// Data access for company SSO. Every query is parameterised and scoped by company.
const db = require("../../../config/database");

const ssoModel = {
  /* ---------------------------- Routing ---------------------------- */

  // Enabled SSO companies that have this domain verified.
  async findEnabledCompaniesByDomain(domain) {
    const [rows] = await db.execute(
      `SELECT s.company_id, co.company_name, s.provider, s.microsoft_tenant_id
         FROM company_sso_domains d
         JOIN company_sso_settings s ON s.company_id = d.company_id
         JOIN companies co ON co.company_id = s.company_id
        WHERE d.domain = ?
          AND d.verified_at IS NOT NULL
          AND s.enabled = 1
          AND co.status = 1
        ORDER BY co.company_name ASC`,
      [domain],
    );
    return rows;
  },

  async getEnabledSettings(companyId) {
    const [[row]] = await db.execute(
      `SELECT s.company_id, s.provider, s.microsoft_tenant_id
         FROM company_sso_settings s
         JOIN companies co ON co.company_id = s.company_id
        WHERE s.company_id = ? AND s.enabled = 1 AND co.status = 1
        LIMIT 1`,
      [companyId],
    );
    return row || null;
  },

  async getVerifiedDomains(companyId) {
    const [rows] = await db.execute(
      `SELECT domain FROM company_sso_domains
        WHERE company_id = ? AND verified_at IS NOT NULL`,
      [companyId],
    );
    return rows.map((row) => row.domain);
  },

  /* -------------------------- Transactions -------------------------- */

  async createTransaction(tx) {
    // Opportunistic cleanup keeps the table small without a cron job.
    await db.execute(
      `DELETE FROM sso_login_transactions
        WHERE expires_at < (NOW() - INTERVAL 1 DAY) LIMIT 500`,
    );
    await db.execute(
      `INSERT INTO sso_login_transactions
        (state_hash, browser_hash, provider, company_id, nonce, code_verifier, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        tx.stateHash,
        tx.browserHash,
        tx.provider,
        tx.companyId,
        tx.nonce,
        tx.codeVerifier,
        tx.expiresAt,
      ],
    );
  },

  // Atomically marks the transaction used; returns it only on the first call.
  async consumeTransaction(stateHash) {
    const [result] = await db.execute(
      `UPDATE sso_login_transactions
          SET consumed_at = NOW()
        WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`,
      [stateHash],
    );
    if (!result.affectedRows) return null;
    const [[row]] = await db.execute(
      `SELECT id, browser_hash, provider, company_id, nonce, code_verifier
         FROM sso_login_transactions WHERE state_hash = ? LIMIT 1`,
      [stateHash],
    );
    return row || null;
  },

  async setHandoff(transactionId, handoffHash, userId, expiresAt) {
    await db.execute(
      `UPDATE sso_login_transactions
          SET handoff_hash = ?, handoff_user_id = ?, handoff_expires_at = ?
        WHERE id = ?`,
      [handoffHash, userId, expiresAt, transactionId],
    );
  },

  async consumeHandoff(handoffHash) {
    const [result] = await db.execute(
      `UPDATE sso_login_transactions
          SET handoff_consumed_at = NOW()
        WHERE handoff_hash = ? AND handoff_consumed_at IS NULL AND handoff_expires_at > NOW()`,
      [handoffHash],
    );
    if (!result.affectedRows) return null;
    const [[row]] = await db.execute(
      `SELECT handoff_user_id AS user_id, company_id
         FROM sso_login_transactions WHERE handoff_hash = ? LIMIT 1`,
      [handoffHash],
    );
    return row || null;
  },

  /* ----------------------- Identity & linking ----------------------- */

  async findIdentity(issuer, subject) {
    const [[row]] = await db.execute(
      `SELECT id, user_id, company_id, provider
         FROM customer_sso_identities WHERE issuer = ? AND subject = ? LIMIT 1`,
      [issuer, subject],
    );
    return row || null;
  },

  async findIdentityForUser(userId, issuer) {
    const [[row]] = await db.execute(
      `SELECT id, subject FROM customer_sso_identities
        WHERE user_id = ? AND issuer = ? LIMIT 1`,
      [userId, issuer],
    );
    return row || null;
  },

  async createIdentity({ userId, companyId, provider, issuer, subject, email }) {
    await db.execute(
      `INSERT INTO customer_sso_identities
        (user_id, company_id, provider, issuer, subject, email, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [userId, companyId, provider, issuer, subject, email],
    );
  },

  async touchIdentity(identityId, email) {
    await db.execute(
      `UPDATE customer_sso_identities SET last_login_at = NOW(), email = ? WHERE id = ?`,
      [email, identityId],
    );
  },

  // Employee lookups are always scoped to the SSO company.
  async findEmployeesByCompanyEmail(companyId, email) {
    const [rows] = await db.execute(
      `SELECT id, company_id, name, email, contact AS phone, status
         FROM company_users
        WHERE company_id = ? AND LOWER(TRIM(email)) = ?
        ORDER BY status = 1 DESC, id DESC`,
      [companyId, email],
    );
    return rows;
  },

  async hasActiveEmployeeElsewhere(companyId, email) {
    const [rows] = await db.execute(
      `SELECT id FROM company_users
        WHERE company_id <> ? AND LOWER(TRIM(email)) = ? AND status = 1
        LIMIT 1`,
      [companyId, email],
    );
    return rows.length > 0;
  },

  async findCustomerByCompanyUserId(companyUserId) {
    const [[row]] = await db.execute(
      `SELECT user_id FROM customer WHERE company_user_id = ? LIMIT 1`,
      [companyUserId],
    );
    return row || null;
  },

  // Customer with its employee record and company, used to authorise every SSO login.
  async findCustomerWithEmployment(userId) {
    const [[row]] = await db.execute(
      `SELECT c.user_id, c.name, c.email, c.status, c.is_verified,
              cu.id AS employee_id, cu.company_id AS employee_company_id,
              cu.name AS employee_name, cu.contact AS employee_phone,
              cu.status AS employment_status, co.status AS company_status
         FROM customer c
         LEFT JOIN company_users cu ON cu.id = c.company_user_id
         LEFT JOIN companies co ON co.company_id = cu.company_id
        WHERE c.user_id = ?
        LIMIT 1`,
      [userId],
    );
    return row || null;
  },

  /* ----------------------------- Admin ----------------------------- */

  async getSettings(companyId) {
    const [[row]] = await db.execute(
      `SELECT company_id, provider, enabled, microsoft_tenant_id, updated_at
         FROM company_sso_settings WHERE company_id = ? LIMIT 1`,
      [companyId],
    );
    return row || null;
  },

  async upsertSettings({ companyId, provider, enabled, microsoftTenantId, updatedBy }) {
    await db.execute(
      `INSERT INTO company_sso_settings
        (company_id, provider, enabled, microsoft_tenant_id, updated_by)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE provider = VALUES(provider), enabled = VALUES(enabled),
         microsoft_tenant_id = VALUES(microsoft_tenant_id), updated_by = VALUES(updated_by)`,
      [companyId, provider, enabled ? 1 : 0, microsoftTenantId, updatedBy],
    );
  },

  async listDomains(companyId) {
    const [rows] = await db.execute(
      `SELECT id, domain, verification_token, verified_at, verification_method, created_at
         FROM company_sso_domains WHERE company_id = ? ORDER BY domain ASC`,
      [companyId],
    );
    return rows;
  },

  async getDomain(companyId, domainId) {
    const [[row]] = await db.execute(
      `SELECT id, domain, verification_token, verified_at
         FROM company_sso_domains WHERE company_id = ? AND id = ? LIMIT 1`,
      [companyId, domainId],
    );
    return row || null;
  },

  async addDomain(companyId, domain, verificationToken) {
    const [result] = await db.execute(
      `INSERT INTO company_sso_domains (company_id, domain, verification_token)
       VALUES (?, ?, ?)`,
      [companyId, domain, verificationToken],
    );
    return result.insertId;
  },

  async markDomainVerified(companyId, domainId, method, verifiedBy) {
    await db.execute(
      `UPDATE company_sso_domains
          SET verified_at = NOW(), verification_method = ?, verified_by = ?
        WHERE company_id = ? AND id = ?`,
      [method, verifiedBy, companyId, domainId],
    );
  },

  async deleteDomain(companyId, domainId) {
    const [result] = await db.execute(
      `DELETE FROM company_sso_domains WHERE company_id = ? AND id = ?`,
      [companyId, domainId],
    );
    return result.affectedRows > 0;
  },

  async countVerifiedDomains(companyId) {
    const [[row]] = await db.execute(
      `SELECT COUNT(*) AS total FROM company_sso_domains
        WHERE company_id = ? AND verified_at IS NOT NULL`,
      [companyId],
    );
    return Number(row?.total || 0);
  },

  // Other companies that also have this domain verified (ambiguity warning for admins).
  async findOtherCompaniesWithDomain(companyId, domain) {
    const [rows] = await db.execute(
      `SELECT d.company_id, co.company_name
         FROM company_sso_domains d
         JOIN companies co ON co.company_id = d.company_id
        WHERE d.domain = ? AND d.company_id <> ? AND d.verified_at IS NOT NULL`,
      [domain, companyId],
    );
    return rows;
  },

  async companyExists(companyId) {
    const [[row]] = await db.execute(
      `SELECT company_id FROM companies WHERE company_id = ? AND status = 1 LIMIT 1`,
      [companyId],
    );
    return Boolean(row);
  },
};

module.exports = ssoModel;
