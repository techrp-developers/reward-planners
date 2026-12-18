/** A user's saved funds. Adding the same fund twice is harmless. */
const { badRequest, notFound, conflict } = require("../utils/errors");
const { publicFund } = require("./exploreService");

const MAX_ITEMS = 100;

function createWatchlistService({ repo }) {
  const clean = (code) => {
    // Only a real string: an array or number would otherwise be quietly turned into one.
    if (typeof code !== "string") throw badRequest("scheme_code is invalid", { field: "scheme_code" });
    const text = code.trim();
    if (!text || text.length > 30) throw badRequest("scheme_code is invalid", { field: "scheme_code" });
    return text;
  };

  async function list(userId) {
    const rows = await repo.findMany("watchlist", { user_id: userId }, { limit: MAX_ITEMS });
    const funds = await repo.fundsByCodes(rows.map((row) => row.scheme_code));
    // Newest saved first; a saved fund that left the master list is skipped, not an error.
    return rows.map((row) => funds.find((fund) => fund.scheme_code === row.scheme_code)).filter(Boolean).map(publicFund);
  }

  async function add(userId, body) {
    const code = clean(body?.scheme_code);
    if (!(await repo.findScheme(code))) throw notFound("Fund");
    const existing = await repo.findMany("watchlist", { user_id: userId }, { limit: MAX_ITEMS + 1 });
    if (existing.some((row) => row.scheme_code === code)) return { scheme_code: code, saved: true };
    if (existing.length >= MAX_ITEMS) throw conflict("WATCHLIST_FULL", `A watchlist holds at most ${MAX_ITEMS} funds`);
    try {
      await repo.insert("watchlist", { user_id: userId, scheme_code: code });
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error; // two taps at once: already saved
    }
    return { scheme_code: code, saved: true };
  }

  async function remove(userId, schemeCode) {
    await repo.remove("watchlist", { user_id: userId, scheme_code: clean(schemeCode) });
    return { scheme_code: clean(schemeCode), saved: false };
  }

  return { list, add, remove };
}

module.exports = { createWatchlistService };
