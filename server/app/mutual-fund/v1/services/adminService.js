/**
 * Read-only views for the support team: who is stuck where. Only masked data leaves here
 * (no PAN, bank or form contents), and these routes sit behind the dashboard login.
 */
const { badRequest } = require("../utils/errors");

const STATUSES = ["UCC_SUBMITTING", "UCC_UNKNOWN", "UCC_FAILED", "REGISTERED", "ACTIVE"];

function createAdminService({ repo }) {
  async function investors(query = {}) {
    const status = query.status ? String(query.status).toUpperCase() : null;
    if (status && !STATUSES.includes(status)) throw badRequest(`status must be one of ${STATUSES.join(", ")}`, { field: "status" });
    const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 50, 1), 200);
    const offset = Math.max(Number.parseInt(query.offset, 10) || 0, 0);

    const [counts, rows] = await Promise.all([
      repo.countByStatus("investors"),
      repo.findMany("investors", status ? { status } : { status: STATUSES }, { limit, offset }),
    ]);
    return {
      counts,
      investors: rows.map((row) => ({
        id: row.id, user_id: row.user_id, client_code: row.client_code, holder_name: row.holder_name, pan: row.pan_masked,
        status: row.status, status_remark: row.status_remark || null,
        fatca_status: row.fatca_status, consent_status: row.consent_status, paperless_flag: row.paperless_flag,
        activated_at: row.activated_at || null, created_at: row.created_at || null, updated_at: row.updated_at || null,
      })),
      limit, offset,
    };
  }
  return { investors };
}

module.exports = { createAdminService };
