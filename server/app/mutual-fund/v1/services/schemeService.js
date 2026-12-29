const catalogCache = require("../../../../services/catalogCache");
/**
 * Scheme master: downloaded from NSE as a pipe-delimited file and cached in
 * mf_schemes for search and basic order checks.
 *
 * The API spec does not list the file's column names, so headers are matched
 * against likely spellings. If the key columns cannot be found, the sync stops
 * without writing anything. Check COLUMNS against a real UAT file.
 */
const { NseError, badRequest, conflict } = require("../utils/errors");
const { parseSchemeRules, assertPurchase, assertRedemption, parseSipMaster, assertSip } = require("../utils/schemeRules");

const BATCH = 500;
const COLUMNS = {
  scheme_code: ["schemecode", "nsesymbol", "symbol"],
  scheme_name: ["schemename"],
  isin: ["isin", "isinno", "isinnumber"],
  amc_code: ["amccode", "amc"],
  scheme_type: ["schemetype", "schemecategory"],
  purchase_allowed: ["purchaseallowed", "purchaseallowedflag"],
  redemption_allowed: ["redemptionallowed", "redemptionallowedflag", "redeemallowed"],
  min_purchase_amount: ["minimumpurchaseamount", "minpurchaseamount", "purchaseminamount", "newpurchaseminamount"],
};
const LIMITS = { scheme_code: 30, scheme_name: 255, isin: 20, amc_code: 30, scheme_type: 60, purchase_allowed: 1, redemption_allowed: 1 };

const normalise = (header) => header.toLowerCase().replace(/[^a-z0-9]/g, "");

function parseSchemeMaster(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/).filter((line) => line.trim());
  const headers = (lines.shift() || "").split("|").map((header) => header.trim());
  const normalised = headers.map(normalise);
  const positions = Object.fromEntries(Object.entries(COLUMNS).map(([column, aliases]) =>
    [column, normalised.findIndex((header) => aliases.includes(header))]));
  if (positions.scheme_code < 0 || positions.scheme_name < 0) {
    throw new NseError(`Unrecognised scheme master columns: ${headers.slice(0, 30).join(", ").slice(0, 400)}`);
  }

  return lines.map((line) => {
    const cells = line.split("|").map((cell) => cell.trim());
    const row = {};
    for (const [column, position] of Object.entries(positions)) {
      const value = position >= 0 ? cells[position] || "" : "";
      if (column === "min_purchase_amount") {
        row[column] = value && Number.isFinite(Number(value)) ? value : null;
      } else {
        row[column] = value ? value.slice(0, LIMITS[column]) : null;
      }
    }
    row.raw_data = JSON.stringify(Object.fromEntries(headers.map((header, i) => [header, cells[i] || ""])));
    return row;
  }).filter((row) => row.scheme_code && row.scheme_name);
}

function createSchemeService({ repo, nse, now = () => new Date() }) {
  async function download(fileType) {
    const data = await nse.post("masterDownload", { file_type: fileType }, { responseType: "text" });
    const text = String(data ?? "");
    // A failure arrives as JSON instead of a text file.
    if (text.trimStart().startsWith("{")) {
      let remark = "NSE returned no file";
      try { remark = JSON.parse(text).response_status_remarks || remark; } catch { /* keep default */ }
      throw new NseError(remark);
    }
    return text;
  }

  async function sync() {
    const rows = parseSchemeMaster(await download("SCH"));
    if (!rows.length) throw new NseError("The scheme master file was empty");
    const syncedAt = now().toISOString().slice(0, 19).replace("T", " ");
    for (let i = 0; i < rows.length; i += BATCH) {
      await repo.upsertSchemes(rows.slice(i, i + BATCH).map((row) => ({ ...row, synced_at: syncedAt })));
    }
    await catalogCache.invalidate("schemes", "fund_categories", "fund_collections");
    return { schemes: rows.length, synced_at: syncedAt };
  }

  async function search(query = {}) {
    const text = String(query.search || "").trim();
    if (text.length > 80) throw badRequest("search is too long", { field: "search" });
    return repo.searchSchemes({
      search: text,
      amcCode: String(query.amc_code || "").trim().slice(0, 30),
      limit: Math.min(Math.max(Number(query.limit) || 20, 1), 100) | 0,
      offset: Math.max(Number(query.offset) || 0, 0) | 0,
    });
  }

  /**
   * Early check only: blocks a scheme the cached master explicitly disallows.
   * Unknown schemes pass through, since NSE validates every order itself.
   */
  async function assertAllowed(schemeCode, action) {
    const scheme = await repo.findOne("schemes", { scheme_code: schemeCode });
    const flag = scheme?.[action === "purchase" ? "purchase_allowed" : "redemption_allowed"];
    if (String(flag || "").toUpperCase() === "N") {
      throw conflict("SCHEME_NOT_ALLOWED", `${action === "purchase" ? "Purchase" : "Redemption"} is not allowed for ${schemeCode}`);
    }
  }

  /**
   * Downloads NSE's SIP master (which frequencies, start days, amounts and instalment counts
   * each fund allows) and stores it. About 50,000 rows; run it with the daily jobs.
   */
  async function syncSipRules() {
    const rows = parseSipMaster(await download("SIP"));
    if (!rows.length) throw new NseError("The SIP master file was empty");
    const syncedAt = now().toISOString().slice(0, 19).replace("T", " ");
    for (let i = 0; i < rows.length; i += BATCH * 2) {
      await repo.upsertSipRules(rows.slice(i, i + BATCH * 2).map((row) => ({ ...row, synced_at: syncedAt })));
    }
    await catalogCache.invalidate("schemes");
    return { sip_rules: rows.length, synced_at: syncedAt };
  }

  /** Purchase and redemption rules of one fund, or null if the stored master has none. */
  async function rulesFor(schemeCode) {
    const scheme = await repo.findOne("schemes", { scheme_code: schemeCode });
    return scheme ? parseSchemeRules(scheme.raw_data) : null;
  }

  async function assertPurchaseRules(schemeCode, amount, additional) {
    assertPurchase(await rulesFor(schemeCode), amount, additional);
  }

  async function assertRedemptionRules(schemeCode, quantity) {
    assertRedemption(await rulesFor(schemeCode), quantity);
  }

  async function sipRulesFor(schemeCode) {
    return repo.sipRulesFor(schemeCode);
  }

  async function assertSipRules(schemeCode, request) {
    assertSip(await repo.sipRulesFor(schemeCode), request);
  }

  return { download, sync, syncSipRules, search, assertAllowed, rulesFor, assertPurchaseRules, assertRedemptionRules, sipRulesFor, assertSipRules };
}

module.exports = { createSchemeService, parseSchemeMaster };
