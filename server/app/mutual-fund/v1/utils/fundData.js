/**
 * Pure helpers for public fund data: AMFI's NAV file, mfapi.in's history reply and
 * return calculations. No I/O, so every rule here is covered by plain unit tests.
 *
 * AMFI NAVAll.txt (verified live; ~14,500 schemes):
 *   Scheme Code;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;NAV;Date
 * Category lines such as "Open Ended Schemes(Equity Scheme - Large Cap Fund)" and fund house
 * lines such as "Axis Mutual Fund" sit between blocks of scheme rows.
 */

const MONTHS = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

const CLASS_BY_PREFIX = [
  [/^equity scheme/i, "EQUITY"],
  [/^debt scheme/i, "DEBT"],
  [/^hybrid scheme/i, "HYBRID"],
  [/^solution oriented/i, "SOLUTION"],
];

/** "17-Dec-2026" -> "2026-12-17"; anything else -> null. */
function amfiDate(text) {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(text || "").trim());
  const month = match && MONTHS[match[2].toLowerCase()];
  return match && month ? `${match[3]}-${month}-${match[1].padStart(2, "0")}` : null;
}

/** "17-12-2026" (mfapi.in) -> "2026-12-17"; anything else -> null. */
function dmyDate(text) {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(text || "").trim());
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
}

const plan = (text) => (/direct/i.test(text) ? "DIRECT" : /regular/i.test(text) ? "REGULAR" : "OTHER");
const optionType = (text) => (/growth/i.test(text) ? "GROWTH" : /idcw|dividend|income distribution/i.test(text) ? "IDCW" : "OTHER");
const isin = (text) => (/^INF[0-9A-Z]{9}$/.test(String(text || "").trim()) ? String(text).trim() : null);

/** Splits "Equity Scheme - Large Cap Fund" into its class and a short label. */
function describeCategory(raw) {
  const text = String(raw || "").trim();
  const found = CLASS_BY_PREFIX.find(([pattern]) => pattern.test(text));
  return {
    scheme_class: found ? found[1] : "OTHER",
    category: text.replace(/^[^-]+-\s*/, "").trim() || text || null,
  };
}

/**
 * Parses AMFI's file into one entry per scheme. A file whose scheme lines mostly do not
 * have the expected 8 columns is refused: that is a format change, not data.
 */
function parseAmfiFile(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/);
  const entries = [];
  let category = null;
  let fundHouse = null;
  let schemeLines = 0;
  let bad = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^Scheme Code;/i.test(line)) continue;
    if (/^\d+;/.test(line)) {
      schemeLines += 1;
      const cells = line.split(";").map((cell) => cell.trim());
      const nav = Number(cells[6]);
      const date = amfiDate(cells[7]);
      if (cells.length !== 8 || !date || !Number.isFinite(nav) || nav <= 0) { bad += 1; continue; }
      entries.push({
        amfi_code: cells[0],
        isin: isin(cells[1]),
        isin_reinvest: isin(cells[2]),
        base_name: cells[3].slice(0, 255),
        plan: plan(cells[4]),
        option_type: optionType(cells[5]),
        nav,
        nav_date: date,
        fund_house: fundHouse,
        ...describeCategory(category),
      });
      continue;
    }
    const section = /^(.*?Schemes?)\s*\((.+)\)\s*$/i.exec(line);
    if (section) { category = section[2]; continue; }
    if (!line.includes(";")) fundHouse = line.slice(0, 120);
  }

  if (!schemeLines || bad / schemeLines > 0.05) {
    throw new Error(`Unrecognised AMFI file layout (${bad} of ${schemeLines} scheme lines unreadable)`);
  }
  return entries;
}

/** mfapi.in reply -> [{nav_date, nav}] oldest first, one row per date, bad rows dropped. */
function parseHistory(body) {
  const data = body && Array.isArray(body.data) ? body.data : null;
  if (!data) throw new Error("Unrecognised history reply");
  const byDate = new Map();
  for (const item of data) {
    const date = dmyDate(item?.date);
    const nav = Number(item?.nav);
    if (date && Number.isFinite(nav) && nav > 0) byDate.set(date, nav);
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([nav_date, nav]) => ({ nav_date, nav }));
}

const PERIODS = Object.freeze({ return_1m: 1, return_3m: 3, return_6m: 6, return_1y: 12, return_3y: 36, return_5y: 60 });

function monthsBefore(isoDate, months) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const total = year * 12 + (month - 1) - months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total % 12;
  const last = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

const dayNumber = (iso) => Date.parse(`${iso}T00:00:00Z`) / 86400000;
const round2 = (value) => Number(value.toFixed(2));

/**
 * Returns over standard periods from a series sorted oldest first.
 * Up to 1 year the figure is the plain change; beyond that it is annualised (CAGR).
 * A period is null when the history does not reach back that far: a short history is never
 * stretched into a longer period's number.
 */
function computeReturns(series) {
  if (!series.length) return null;
  const latest = series.at(-1);
  const out = { latest_nav: latest.nav, latest_nav_date: latest.nav_date, history_start: series[0].nav_date };
  for (const [key, months] of Object.entries(PERIODS)) {
    const target = monthsBefore(latest.nav_date, months);
    if (series[0].nav_date > target) { out[key] = null; continue; }
    let low = 0;
    let high = series.length - 1;
    while (low < high) { // the last point on or before the target date
      const mid = Math.ceil((low + high) / 2);
      if (series[mid].nav_date <= target) low = mid; else high = mid - 1;
    }
    const base = series[low];
    const ratio = latest.nav / base.nav;
    if (months <= 12) {
      out[key] = round2((ratio - 1) * 100);
    } else {
      const days = dayNumber(latest.nav_date) - dayNumber(base.nav_date);
      out[key] = days > 0 ? round2((ratio ** (365 / days) - 1) * 100) : null;
    }
  }
  return out;
}

module.exports = { parseAmfiFile, parseHistory, computeReturns, amfiDate, dmyDate, describeCategory, PERIODS };
