/**
 * NAV (price) history for charts.
 *
 * NSE's NAV file (MASTER_DOWNLOAD, file_type NAV) has no header row and holds only the
 * latest NAV of each scheme, one row per scheme:
 *
 *   NAV date | scheme code | scheme name | RTA scheme code | flag | ISIN | NAV | RTA
 *
 * Verified against a real UAT file (31,550 rows). Because the file is a snapshot, history
 * is built by syncing it every day (npm run mf:sync-nav). Rows whose NAV is 0 are skipped
 * (funds with no price), and a row's own date is kept, so a stale fund keeps its old date
 * instead of being stamped with today's.
 */
const { NseError, badRequest, notFound } = require("../utils/errors");
const { isIsoDate, todayIso, addDays } = require("../utils/dates");

const BATCH = 1000;
const COLUMNS = 8;
const MAX_POINTS = 366;
// A file that is mostly unreadable is a format change, not data: refuse it whole.
const MAX_BAD_SHARE = 0.05;

const RANGES = Object.freeze({ "1M": 30, "3M": 91, "6M": 182, "1Y": 365, "3Y": 1096, "5Y": 1826, ALL: 36500 });

/** Parses the NAV file into {scheme_code, nav_date, nav} rows. Exported for tests. */
function parseNavFile(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/).filter((line) => line.trim());
  const rows = new Map();
  let bad = 0;
  for (const line of lines) {
    const cells = line.split("|").map((cell) => cell.trim());
    const [date, code] = cells;
    const nav = cells[6];
    if (cells.length !== COLUMNS || !isIsoDate(date) || !code || code.length > 30 || !/^\d+(\.\d+)?$/.test(nav || "")) {
      bad += 1;
      continue;
    }
    if (Number(nav) <= 0) continue; // a fund with no price today: not an error
    rows.set(`${code}|${date}`, { scheme_code: code, nav_date: date, nav });
  }
  if (!lines.length || bad / lines.length > MAX_BAD_SHARE) {
    throw new NseError(`Unrecognised NAV file layout (${bad} of ${lines.length} lines unreadable)`);
  }
  return [...rows.values()];
}

/** At most `limit` points, always keeping the first and last. */
function thin(points, limit = MAX_POINTS) {
  if (points.length <= limit) return points;
  const step = (points.length - 1) / (limit - 1);
  return Array.from({ length: limit }, (_, i) => points[Math.round(i * step)]);
}

const round = (value, places) => Number(Number(value).toFixed(places));

function createNavService({ repo, schemes, fundData = null, now = () => new Date() }) {
  /** Downloads today's NAV file and stores it. Safe to run more than once a day. */
  async function sync() {
    const text = await schemes.download("NAV");
    const rows = parseNavFile(text);
    if (!rows.length) throw new NseError("The NAV file contained no prices");
    for (let i = 0; i < rows.length; i += BATCH) await repo.upsertNavs(rows.slice(i, i + BATCH));
    return { navs: rows.length, synced_at: now().toISOString().slice(0, 19).replace("T", " ") };
  }

  /**
   * Price history of one scheme for a chart. `range` is 1M, 3M, 6M, 1Y, 3Y, 5Y or ALL.
   * History only goes back to the first sync, and the answer says so.
   */
  async function history(schemeCode, query = {}) {
    const code = String(schemeCode || "").trim();
    if (!code || code.length > 30) throw badRequest("scheme code is invalid", { field: "scheme_code" });
    const range = String(query.range || "1Y").toUpperCase();
    if (!RANGES[range]) throw badRequest(`range must be one of ${Object.keys(RANGES).join(", ")}`, { field: "range" });

    const scheme = await repo.findScheme(code);
    const from = addDays(todayIso(now()), -RANGES[range]);

    // A fund matched to AMFI has full history; otherwise only the days our own NSE sync has run.
    let series = [];
    let source = "NSE";
    const meta = await repo.findOne("fundMeta", { scheme_code: code });
    if (meta) {
      if (fundData) await fundData.ensureHistory(code);
      series = await repo.fundNavSeries(meta.amfi_code, from);
      if (series.length) source = "AMFI";
    }
    if (!series.length) series = await repo.navSeries([code], from);
    if (!scheme && !series.length) throw notFound("Scheme");

    const points = series.map((row) => ({ date: String(row.nav_date).slice(0, 10), nav: round(row.nav, 4) }));
    const first = points[0];
    const last = points.at(-1);
    return {
      scheme_code: code,
      scheme_name: scheme?.scheme_name || null,
      range,
      latest: last || null,
      change: first && last && points.length > 1 && first.nav > 0
        ? { from_date: first.date, absolute: round(last.nav - first.nav, 4), percent: round(((last.nav - first.nav) / first.nav) * 100, 2) }
        : null,
      points: thin(points),
      coverage: {
        source,
        stored_points: points.length,
        first_date: first?.date || null,
        note: points.length < 2 ? "Price history builds up one day at a time from the first NAV sync." : null,
      },
    };
  }

  return { sync, history };
}

module.exports = { createNavService, parseNavFile, thin, RANGES };
