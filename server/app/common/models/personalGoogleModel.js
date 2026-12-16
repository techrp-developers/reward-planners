const db = require("../../../config/database");

// Personal Gmail sign-in data access. SQL only: rules live in
// personalGoogleService. Expiry uses database time (see ssoModel).

const CLEANUP_LIMIT = 500;

const personalGoogleModel = {
  /* --------------------------- Link tokens -------------------------- */

  async revokeLinkAuthorizations(userId) {
    await db.execute(
      `UPDATE personal_google_link_authorizations
       SET consumed_at = NOW()
       WHERE user_id = ? AND consumed_at IS NULL`,
      [userId],
    );
  },

  async createLinkAuthorization({ tokenHash, userId, companyId, employeeId, ip, ttlSeconds }) {
    await db.execute(
      `DELETE FROM personal_google_link_authorizations WHERE created_at < NOW() - INTERVAL 1 DAY LIMIT ${CLEANUP_LIMIT}`,
    );
    await db.execute(
      `INSERT INTO personal_google_link_authorizations
        (token_hash, user_id, company_id, employee_id, expires_at, created_ip)
       VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND), ?)`,
      [tokenHash, userId, companyId, employeeId, ttlSeconds, ip ? String(ip).slice(0, 45) : null],
    );
  },

  async consumeLinkAuthorization(tokenHash) {
    const [result] = await db.execute(
      `UPDATE personal_google_link_authorizations
       SET consumed_at = NOW()
       WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`,
      [tokenHash],
    );
    if (result.affectedRows !== 1) return null;
    const [[row]] = await db.execute(
      `SELECT user_id, company_id, employee_id
       FROM personal_google_link_authorizations WHERE token_hash = ? LIMIT 1`,
      [tokenHash],
    );
    return row || null;
  },

  /* -------------------------- Transactions -------------------------- */

  async createTransaction({ stateHash, browserHash, purpose, link, nonce, codeVerifier, ttlSeconds }) {
    await db.execute(
      `DELETE FROM personal_google_transactions WHERE created_at < NOW() - INTERVAL 1 DAY LIMIT ${CLEANUP_LIMIT}`,
    );
    const [result] = await db.execute(
      `INSERT INTO personal_google_transactions
        (state_hash, browser_hash, purpose, link_user_id, link_company_id, link_employee_id,
         nonce, code_verifier, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))`,
      [
        stateHash,
        browserHash,
        purpose,
        link?.userId ?? null,
        link?.companyId ?? null,
        link?.employeeId ?? null,
        nonce,
        codeVerifier,
        ttlSeconds,
      ],
    );
    return result.insertId;
  },

  async consumeTransaction(stateHash) {
    const [result] = await db.execute(
      `UPDATE personal_google_transactions
       SET consumed_at = NOW()
       WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`,
      [stateHash],
    );
    if (result.affectedRows !== 1) return null;
    const [[row]] = await db.execute(
      `SELECT id, browser_hash, purpose, link_user_id, link_company_id, link_employee_id, nonce, code_verifier
       FROM personal_google_transactions WHERE state_hash = ? LIMIT 1`,
      [stateHash],
    );
    return row || null;
  },

  async setHandoff({ transactionId, handoffHash, userId, companyId, employeeId, ttlSeconds }) {
    const [result] = await db.execute(
      `UPDATE personal_google_transactions
       SET handoff_hash = ?, handoff_user_id = ?, handoff_company_id = ?, handoff_employee_id = ?,
           handoff_expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND)
       WHERE id = ? AND handoff_hash IS NULL`,
      [handoffHash, userId, companyId, employeeId, ttlSeconds, transactionId],
    );
    return result.affectedRows === 1;
  },

  async consumeHandoff(handoffHash) {
    const [result] = await db.execute(
      `UPDATE personal_google_transactions
       SET handoff_consumed_at = NOW()
       WHERE handoff_hash = ? AND handoff_consumed_at IS NULL AND handoff_expires_at > NOW()`,
      [handoffHash],
    );
    if (result.affectedRows !== 1) return null;
    const [[row]] = await db.execute(
      `SELECT handoff_user_id AS user_id, handoff_company_id AS company_id, handoff_employee_id AS employee_id
       FROM personal_google_transactions WHERE handoff_hash = ? LIMIT 1`,
      [handoffHash],
    );
    return row || null;
  },

  /* ---------------------------- Identity ---------------------------- */

  async findIdentityBySubject(subject) {
    const [[row]] = await db.execute(
      `SELECT id, user_id, company_id, employee_id, subject
       FROM customer_personal_google_identities WHERE subject = ? LIMIT 1`,
      [subject],
    );
    return row || null;
  },

  async findIdentityForUser(userId) {
    const [[row]] = await db.execute(
      `SELECT id, user_id, company_id, employee_id, subject
       FROM customer_personal_google_identities WHERE user_id = ? LIMIT 1`,
      [userId],
    );
    return row || null;
  },

  /** Plain INSERT: a duplicate raises ER_DUP_ENTRY and the service decides. */
  async createIdentity({ userId, companyId, employeeId, subject, email }) {
    await db.execute(
      `INSERT INTO customer_personal_google_identities
        (user_id, company_id, employee_id, subject, email, linked_via)
       VALUES (?, ?, ?, ?, ?, 'otp')`,
      [userId, companyId, employeeId, subject, email || null],
    );
  },

  async touchIdentity(id, email) {
    await db.execute(
      "UPDATE customer_personal_google_identities SET last_login_at = NOW(), email = COALESCE(?, email) WHERE id = ?",
      [email || null, id],
    );
  },
};

module.exports = personalGoogleModel;
