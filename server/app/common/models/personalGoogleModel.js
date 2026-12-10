// Data access for personal Gmail sign-in. Every query is parameterised.
// Single-use rows are consumed with a conditional UPDATE so only one caller wins.
const db = require("../../../config/database");

const personalGoogleModel = {
  /* ---------------------- Link authorizations ---------------------- */

  // Any earlier unused authorization for this user stops working.
  async revokeLinkAuthorizations(userId) {
    await db.execute(
      `UPDATE personal_google_link_authorizations
          SET consumed_at = NOW()
        WHERE user_id = ? AND consumed_at IS NULL`,
      [userId],
    );
  },

  async createLinkAuthorization({ tokenHash, userId, companyId, employeeId, expiresAt, ip }) {
    await db.execute(
      `DELETE FROM personal_google_link_authorizations
        WHERE expires_at < (NOW() - INTERVAL 1 DAY) LIMIT 500`,
    );
    await db.execute(
      `INSERT INTO personal_google_link_authorizations
        (token_hash, user_id, company_id, employee_id, expires_at, created_ip)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [tokenHash, userId, companyId, employeeId, expiresAt, ip ? String(ip).slice(0, 45) : null],
    );
  },

  async consumeLinkAuthorization(tokenHash) {
    const [result] = await db.execute(
      `UPDATE personal_google_link_authorizations
          SET consumed_at = NOW()
        WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`,
      [tokenHash],
    );
    if (!result.affectedRows) return null;
    const [[row]] = await db.execute(
      `SELECT user_id, company_id, employee_id
         FROM personal_google_link_authorizations WHERE token_hash = ? LIMIT 1`,
      [tokenHash],
    );
    return row || null;
  },

  /* -------------------------- Transactions -------------------------- */

  async createTransaction(tx) {
    await db.execute(
      `DELETE FROM personal_google_transactions
        WHERE expires_at < (NOW() - INTERVAL 1 DAY) LIMIT 500`,
    );
    await db.execute(
      `INSERT INTO personal_google_transactions
        (state_hash, browser_hash, purpose, link_user_id, link_company_id, link_employee_id,
         nonce, code_verifier, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tx.stateHash,
        tx.browserHash,
        tx.purpose,
        tx.linkUserId ?? null,
        tx.linkCompanyId ?? null,
        tx.linkEmployeeId ?? null,
        tx.nonce,
        tx.codeVerifier,
        tx.expiresAt,
      ],
    );
  },

  async consumeTransaction(stateHash) {
    const [result] = await db.execute(
      `UPDATE personal_google_transactions
          SET consumed_at = NOW()
        WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > NOW()`,
      [stateHash],
    );
    if (!result.affectedRows) return null;
    const [[row]] = await db.execute(
      `SELECT id, browser_hash, purpose, link_user_id, link_company_id, link_employee_id,
              nonce, code_verifier
         FROM personal_google_transactions WHERE state_hash = ? LIMIT 1`,
      [stateHash],
    );
    return row || null;
  },

  async setHandoff(transactionId, { handoffHash, userId, companyId, employeeId, expiresAt }) {
    await db.execute(
      `UPDATE personal_google_transactions
          SET handoff_hash = ?, handoff_user_id = ?, handoff_company_id = ?,
              handoff_employee_id = ?, handoff_expires_at = ?
        WHERE id = ?`,
      [handoffHash, userId, companyId, employeeId, expiresAt, transactionId],
    );
  },

  async consumeHandoff(handoffHash) {
    const [result] = await db.execute(
      `UPDATE personal_google_transactions
          SET handoff_consumed_at = NOW()
        WHERE handoff_hash = ? AND handoff_consumed_at IS NULL AND handoff_expires_at > NOW()`,
      [handoffHash],
    );
    if (!result.affectedRows) return null;
    const [[row]] = await db.execute(
      `SELECT handoff_user_id AS user_id, handoff_company_id AS company_id,
              handoff_employee_id AS employee_id
         FROM personal_google_transactions WHERE handoff_hash = ? LIMIT 1`,
      [handoffHash],
    );
    return row || null;
  },

  /* ---------------------------- Identities ---------------------------- */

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

  async createIdentity({ userId, companyId, employeeId, subject, email }) {
    await db.execute(
      `INSERT INTO customer_personal_google_identities
        (user_id, company_id, employee_id, subject, email, linked_via, last_login_at)
       VALUES (?, ?, ?, ?, ?, 'otp', NULL)`,
      [userId, companyId, employeeId, subject, email],
    );
  },

  async touchIdentity(identityId, email) {
    await db.execute(
      `UPDATE customer_personal_google_identities
          SET last_login_at = NOW(), email = ?
        WHERE id = ?`,
      [email, identityId],
    );
  },
};

module.exports = personalGoogleModel;
