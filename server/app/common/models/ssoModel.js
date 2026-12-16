const db = require("../../../config/database");

// Company SSO data access. SQL only: every rule lives in ssoService.
// Times are computed by the database (NOW(), DATE_ADD) so expiry never depends
// on the Node and MySQL clocks or time zones agreeing.

const CLEANUP_LIMIT = 500;

const ssoModel = {
  /* ----------------------------- Login ----------------------------- */

  async findEnabledCompaniesByDomain(domain) {
    const [rows] = await db.execute(
      `SELECT s.company_id, s.provider, s.microsoft_tenant_id, co.company_name
       FROM company_sso_domains d
       INNER JOIN company_sso_settings s ON s.company_id = d.company_id AND s.enabled = 1
       INNER JOIN companies co ON co.company_id = d.company_id AND co.status = 1
       WHERE d.domain = ? AND d.verified_at IS NOT NULL
       ORDER BY co.company_name, s.company_id`,
      [domain],
    );
    return rows;
  },

  async getEnabledSettings(companyId) {
    const [[row]] = await db.execute(
      `SELECT s.company_id, s.provider, s.microsoft_tenant_id
       FROM company_sso_settings s
       INNER JOIN companies co ON co.company_id = s.company_id AND co.status = 1
       WHERE s.company_id = ? AND s.enabled = 1
       LIMIT 1`,
      [companyId],
    );
    return row || null;
  },

  async getVerifiedDomains(companyId) {
    const [rows] = await db.execute(
      "SELECT domain FROM company_sso_domains WHERE company_id = ? AND verified_at IS NOT NULL",
      [companyId],
    );
    return rows.map((row) => row.domain);
  },

  async createTransaction({ stateHash, browserHash, provider, companyId, nonce, codeVerifier, ttlSeconds }) {
    await db.execute(
      `DELETE FROM sso_login_transactions WHERE created_at < NOW() - INTERVAL 1 DAY LIMIT ${CLEANUP_LIMIT}`,
    );
    const [result] = await db.execute(
      `INSERT INTO sso_login_transactions
        (state_hash, browser_hash, provider, company_id, nonce, code_verifier, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))`,
      [stateHash, browserHash, provider, companyId, nonce, codeVerifier, ttlSeconds],
    );
    return result.insertId;
  },

  /** Marks the transaction used; returns it only to the one caller that won. */
  async consumeTransaction(stateHash) {
    const [result] = await db.execute(
      `UPDATE sso_login_transactions
       SET consumed_at = NOW()
       WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`,
      [stateHash],
    );
    if (result.affectedRows !== 1) return null;
    const [[row]] = await db.execute(
      `SELECT id, browser_hash, provider, company_id, nonce, code_verifier
       FROM sso_login_transactions WHERE state_hash = ? LIMIT 1`,
      [stateHash],
    );
    return row || null;
  },

  async setHandoff({ transactionId, handoffHash, userId, companyId, ttlSeconds }) {
    const [result] = await db.execute(
      `UPDATE sso_login_transactions
       SET handoff_hash = ?, handoff_user_id = ?, handoff_company_id = ?,
           handoff_expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND)
       WHERE id = ? AND handoff_hash IS NULL`,
      [handoffHash, userId, companyId, ttlSeconds, transactionId],
    );
    return result.affectedRows === 1;
  },

  async consumeHandoff(handoffHash) {
    const [result] = await db.execute(
      `UPDATE sso_login_transactions
       SET handoff_consumed_at = NOW()
       WHERE handoff_hash = ? AND handoff_consumed_at IS NULL AND handoff_expires_at > NOW()`,
      [handoffHash],
    );
    if (result.affectedRows !== 1) return null;
    const [[row]] = await db.execute(
      `SELECT handoff_user_id AS user_id, handoff_company_id AS company_id
       FROM sso_login_transactions WHERE handoff_hash = ? LIMIT 1`,
      [handoffHash],
    );
    return row || null;
  },

  /* ---------------------------- Identity ---------------------------- */

  async findIdentity(issuer, subject) {
    const [[row]] = await db.execute(
      `SELECT id, user_id, company_id, provider, issuer, subject
       FROM customer_sso_identities WHERE issuer = ? AND subject = ? LIMIT 1`,
      [issuer, subject],
    );
    return row || null;
  },

  async findIdentityForUser(userId, issuer) {
    const [[row]] = await db.execute(
      `SELECT id, user_id, company_id, provider, issuer, subject
       FROM customer_sso_identities WHERE user_id = ? AND issuer = ? LIMIT 1`,
      [userId, issuer],
    );
    return row || null;
  },

  /** Plain INSERT: a duplicate raises ER_DUP_ENTRY and the service decides. */
  async createIdentity({ userId, companyId, provider, issuer, subject, email }) {
    await db.execute(
      `INSERT INTO customer_sso_identities
        (user_id, company_id, provider, issuer, subject, email, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [userId, companyId, provider, issuer, subject, email || null],
    );
  },

  async touchIdentity(id, email) {
    await db.execute(
      "UPDATE customer_sso_identities SET last_login_at = NOW(), email = COALESCE(?, email) WHERE id = ?",
      [email || null, id],
    );
  },

  /* ------------------------- Employee lookup ------------------------ */

  async findEmployeesByCompanyEmail(companyId, email) {
    const [rows] = await db.execute(
      `SELECT id, company_id, status
       FROM company_users
       WHERE company_id = ? AND LOWER(TRIM(email)) = ?`,
      [companyId, email],
    );
    return rows;
  },

  async hasActiveEmployeeElsewhere(companyId, email) {
    const [[row]] = await db.execute(
      `SELECT id FROM company_users
       WHERE company_id <> ? AND LOWER(TRIM(email)) = ? AND status = 1
       LIMIT 1`,
      [companyId, email],
    );
    return Boolean(row);
  },

  async findCustomerByCompanyUserId(employeeId) {
    const [[row]] = await db.execute(
      "SELECT user_id FROM customer WHERE company_user_id = ? LIMIT 1",
      [employeeId],
    );
    return row || null;
  },

  /** Eligibility source: customer + employee record + company. */
  async findCustomerWithEmployment(userId) {
    const [[row]] = await db.execute(
      `SELECT
         c.user_id,
         c.status AS customer_status,
         c.is_verified,
         c.company_user_id AS employee_id,
         cu.company_id,
         cu.status AS employment_status,
         cu.name,
         cu.email,
         cu.contact AS phone,
         co.status AS company_status
       FROM customer c
       LEFT JOIN company_users cu ON cu.id = c.company_user_id
       LEFT JOIN companies co ON co.company_id = cu.company_id
       WHERE c.user_id = ?
       LIMIT 1`,
      [userId],
    );
    return row || null;
  },

  /* ------------------------------ Admin ----------------------------- */

  async companyExists(companyId) {
    const [[row]] = await db.execute("SELECT company_id FROM companies WHERE company_id = ? LIMIT 1", [companyId]);
    return Boolean(row);
  },

  async isRmAssignedToCompany(rmUserId, companyId) {
    const [[row]] = await db.execute(
      "SELECT 1 AS ok FROM rm_company_assignments WHERE rm_user_id = ? AND company_id = ? LIMIT 1",
      [rmUserId, companyId],
    );
    return Boolean(row);
  },

  async getSettings(companyId) {
    const [[row]] = await db.execute(
      `SELECT company_id, provider, enabled, microsoft_tenant_id, updated_by, updated_at
       FROM company_sso_settings WHERE company_id = ? LIMIT 1`,
      [companyId],
    );
    return row || null;
  },

  async upsertSettings({ companyId, provider, enabled, microsoftTenantId, updatedBy }, conn = db) {
    await conn.execute(
      `INSERT INTO company_sso_settings (company_id, provider, enabled, microsoft_tenant_id, updated_by)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE provider = VALUES(provider), enabled = VALUES(enabled),
         microsoft_tenant_id = VALUES(microsoft_tenant_id), updated_by = VALUES(updated_by)`,
      [companyId, provider, enabled ? 1 : 0, microsoftTenantId || null, updatedBy || null],
    );
  },

  async listDomains(companyId) {
    const [rows] = await db.execute(
      `SELECT id, company_id, domain, verification_token, verified_at, verification_method, created_at
       FROM company_sso_domains WHERE company_id = ? ORDER BY domain`,
      [companyId],
    );
    return rows;
  },

  async getDomain(companyId, domainId, conn = db) {
    const [[row]] = await conn.execute(
      `SELECT id, company_id, domain, verification_token, verified_at, verification_method
       FROM company_sso_domains WHERE company_id = ? AND id = ? LIMIT 1 ${conn === db ? "" : "FOR UPDATE"}`,
      [companyId, domainId],
    );
    return row || null;
  },

  async addDomain({ companyId, domain, verificationToken, createdBy }) {
    const [result] = await db.execute(
      `INSERT INTO company_sso_domains (company_id, domain, verification_token, created_by)
       VALUES (?, ?, ?, ?)`,
      [companyId, domain, verificationToken, createdBy || null],
    );
    return result.insertId;
  },

  async markDomainVerified({ companyId, domainId, method, verifiedBy }) {
    const [result] = await db.execute(
      `UPDATE company_sso_domains
       SET verified_at = NOW(), verification_method = ?, verified_by = ?
       WHERE company_id = ? AND id = ?`,
      [method, verifiedBy || null, companyId, domainId],
    );
    return result.affectedRows === 1;
  },

  async deleteDomain(companyId, domainId, conn = db) {
    const [result] = await conn.execute("DELETE FROM company_sso_domains WHERE company_id = ? AND id = ?", [companyId, domainId]);
    return result.affectedRows === 1;
  },

  async countVerifiedDomains(companyId, conn = db) {
    const [[row]] = await conn.execute(
      "SELECT COUNT(*) AS total FROM company_sso_domains WHERE company_id = ? AND verified_at IS NOT NULL",
      [companyId],
    );
    return Number(row.total);
  },

  async disableSettings(companyId, updatedBy, conn = db) {
    await conn.execute(
      "UPDATE company_sso_settings SET enabled = 0, updated_by = ? WHERE company_id = ?",
      [updatedBy || null, companyId],
    );
  },

  async findOtherCompaniesWithDomain(companyId, domains) {
    if (!domains.length) return [];
    const [rows] = await db.query(
      `SELECT d.domain, d.company_id, co.company_name, d.verified_at
       FROM company_sso_domains d
       LEFT JOIN companies co ON co.company_id = d.company_id
       WHERE d.company_id <> ? AND d.domain IN (?)
       ORDER BY d.domain, d.company_id`,
      [companyId, domains],
    );
    return rows;
  },

  getConnection() {
    return db.getConnection();
  },
};

module.exports = ssoModel;
