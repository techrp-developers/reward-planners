/**
 * Records that an investor accepted the terms and risk disclosure, and which version.
 *
 * Off unless MF_TERMS_VERSION is set (for example "2026-12-01"). When on, starting a purchase, a
 * SIP or an autopay mandate needs the CURRENT version accepted; changing the version asks everyone
 * again. Selling is never blocked: an investor must always be able to get out.
 *
 * The text itself lives in the app (or at MF_TERMS_URL); this keeps the proof: user, document,
 * version, time and IP address (taken by the server, never sent by the app).
 */
const { badRequest, conflict } = require("../utils/errors");

const DOCUMENT = "TERMS_AND_RISK";

function createTermsService({ repo, config }) {
  async function status(userId) {
    if (!config.termsVersion) return { required: false, accepted: true, version: null, url: null, accepted_at: null };
    const row = await repo.findOne("acceptances", { user_id: userId, document: DOCUMENT, version: config.termsVersion });
    return {
      required: true, accepted: Boolean(row), version: config.termsVersion, url: config.termsUrl || null,
      accepted_at: row ? String(row.accepted_at || "").slice(0, 19) || null : null,
    };
  }

  async function accept(userId, body, ipAddress) {
    if (!config.termsVersion) throw conflict("TERMS_NOT_REQUIRED", "There are no terms to accept right now.");
    const version = String(body?.version ?? "").trim();
    if (!version) throw badRequest("version is required", { field: "version" });
    // The app showed an older text than the one now in force: ask for the new one, do not record the old.
    if (version !== config.termsVersion) throw conflict("TERMS_VERSION_CHANGED", "The terms have been updated. Please read the latest version.");
    try {
      await repo.insert("acceptances", {
        user_id: userId, document: DOCUMENT, version, ip_address: String(ipAddress || "").replace(/^::ffff:/, "").slice(0, 45) || null,
      });
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error; // accepted before (or two taps at once)
    }
    return status(userId);
  }

  async function assertAccepted(userId) {
    const current = await status(userId);
    if (current.required && !current.accepted) {
      throw conflict("TERMS_REQUIRED", "Please accept the terms and risk disclosure to continue.");
    }
  }

  return { status, accept, assertAccepted };
}

module.exports = { createTermsService };
