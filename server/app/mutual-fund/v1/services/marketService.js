/**
 * Market days and cut-off times: "is the market open today, and when will an order placed now be processed?"
 *
 * Source: NSE's settlement calendar (MASTER_DOWNLOAD, file_type SET), verified on UAT:
 *   Settlement Type|Settlement No|Trading Date|Funds Pay In Date|SEC Pay In Date|Funds Pay Out Date|SEC Pay Out Date
 * with one row per trading day for each settlement type (MF, L0, L1, T1, T2). A date with no row is a
 * weekend or a holiday. Each fund's cut-off time and settlement type come from the scheme master.
 *
 * What it promises, and what it does not:
 *  - "processed on" is the trading day the order is picked up (today before the cut-off on a trading
 *    day, otherwise the next trading day). It is NOT the NAV date: the NAV a fund applies also depends
 *    on when the money is received, which NSE and the fund house decide.
 *  - "expected payout date" is the calendar's funds pay-out date for that fund's settlement type, shown
 *    as expected. It is not a guarantee.
 */
const { NseError, badRequest, notFound } = require("../utils/errors");
const { isIsoDate, todayIso, addDays } = require("../utils/dates");
const { parseSchemeRules } = require("../utils/schemeRules");

const BATCH = 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const WORKING_TYPE = "MF"; // present on every trading day

/** Parses the calendar file. A file without the key columns is refused whole. */
function parseCalendar(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/).filter((line) => line.trim());
  const headers = (lines.shift() || "").split("|").map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const at = (name) => headers.indexOf(name);
  const columns = { type: at("settlementtype"), no: at("settlementno"), trading: at("tradingdate"), payIn: at("fundspayindate"), payOut: at("fundspayoutdate") };
  if (columns.type < 0 || columns.trading < 0) throw new Error("Unrecognised settlement calendar columns");
  const rows = new Map();
  for (const line of lines) {
    const cells = line.split("|").map((cell) => cell.trim());
    const type = (cells[columns.type] || "").toUpperCase();
    const date = cells[columns.trading];
    if (!/^[A-Z0-9]{1,4}$/.test(type) || !isIsoDate(date)) continue;
    const dateOrNull = (value) => (isIsoDate(value) ? value : null);
    rows.set(`${type}|${date}`, {
      settlement_type: type, settlement_no: (cells[columns.no] || "").slice(0, 12) || null, trading_date: date,
      funds_pay_in: dateOrNull(cells[columns.payIn]), funds_pay_out: dateOrNull(cells[columns.payOut]),
    });
  }
  return [...rows.values()];
}

function createMarketService({ repo, schemes, now = () => new Date() }) {
  async function sync() {
    const rows = parseCalendar(await schemes.download("SET"));
    if (!rows.length) throw new NseError("The settlement calendar file was empty");
    const syncedAt = now().toISOString().slice(0, 19).replace("T", " ");
    for (let i = 0; i < rows.length; i += BATCH) await repo.upsertCalendar(rows.slice(i, i + BATCH).map((row) => ({ ...row, synced_at: syncedAt })));
    return { calendar_days: rows.length, synced_at: syncedAt };
  }

  /** Indian date and clock time right now: the cut-off times are in India time. */
  function indiaClock() {
    const ist = new Date(now().getTime() + IST_OFFSET_MS).toISOString();
    return { date: ist.slice(0, 10), time: ist.slice(11, 19) };
  }

  /** The trading day an order is processed on, given its cut-off time. */
  function processedOn(days, today, time, cutoff) {
    const todayTrades = days[0]?.trading_date && String(days[0].trading_date).slice(0, 10) === today;
    const beforeCutoff = Boolean(cutoff) && time < cutoff;
    if (todayTrades && (beforeCutoff || !cutoff)) return { day: today, row: days[0], beforeCutoff: cutoff ? beforeCutoff : null };
    const next = days.find((row) => String(row.trading_date).slice(0, 10) > today);
    return { day: next ? String(next.trading_date).slice(0, 10) : null, row: next || null, beforeCutoff: cutoff ? beforeCutoff : null };
  }

  async function status(query = {}) {
    const code = query.scheme_code === undefined ? null : String(query.scheme_code).trim();
    if (code !== null && (!code || code.length > 30)) throw badRequest("scheme_code is invalid", { field: "scheme_code" });
    const { date: today, time } = indiaClock();

    const days = await repo.calendarFrom(WORKING_TYPE, today, 5);
    if (!days.length) {
      return { available: false, today, message: "Market days are not loaded yet, so order timing cannot be shown." };
    }
    const todayTrades = String(days[0].trading_date).slice(0, 10) === today;
    const next = days.find((row) => String(row.trading_date).slice(0, 10) > today);
    const result = {
      available: true, today, time_ist: time.slice(0, 5), is_trading_day: todayTrades,
      next_trading_day: next ? String(next.trading_date).slice(0, 10) : null,
      note: "Times are India time. Orders are processed on the trading day shown; the NAV applied also depends on when the money is received.",
    };
    if (code === null) return result;

    const scheme = await repo.findOne("schemes", { scheme_code: code });
    if (!scheme) throw notFound("Fund");
    const rules = parseSchemeRules(scheme.raw_data);
    const settlementType = (rules?.settlement || "").toUpperCase();
    // Pay-out dates only for a fund whose settlement type is known: borrowing another type's dates
    // would show an "expected" payout the fund may not have.
    let ownDays = [];
    if (settlementType) ownDays = settlementType === WORKING_TYPE ? days : await repo.calendarFrom(settlementType, today, 5);

    const side = (cutoff) => {
      const placed = processedOn(days, today, time, cutoff);
      const payout = ownDays.find((row) => String(row.trading_date).slice(0, 10) === placed.day);
      return { cutoff: cutoff || null, before_cutoff: placed.beforeCutoff, processed_on: placed.day, payout };
    };
    const purchase = side(rules?.purchase.cutoff);
    const redemption = side(rules?.redemption.cutoff);
    return {
      ...result, scheme_code: code, settlement_type: settlementType || null,
      purchase: { cutoff: purchase.cutoff, before_cutoff: purchase.before_cutoff, processed_on: purchase.processed_on },
      redemption: {
        cutoff: redemption.cutoff, before_cutoff: redemption.before_cutoff, processed_on: redemption.processed_on,
        expected_payout_date: redemption.payout?.funds_pay_out ? String(redemption.payout.funds_pay_out).slice(0, 10) : null,
      },
    };
  }

  return { sync, status };
}

module.exports = { createMarketService, parseCalendar };
