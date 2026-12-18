/**
 * What a fund allows, from NSE's scheme master and SIP master, as pure functions.
 *
 * Used two ways: shown on the fund page so the form can validate as the user types, and
 * checked again on the server BEFORE an order or SIP is saved or sent, so the investor gets
 * "The minimum purchase is ₹1,000" immediately instead of an NSE rejection after the fact.
 *
 * The rules are deliberately conservative. A rule that is missing, zero or "unlimited" is skipped,
 * and anything we cannot interpret with certainty (for example what the numbers mean for weekly
 * SIP dates) is left for NSE to decide. NSE still validates everything itself.
 */
const { badRequest, conflict } = require("./errors");

const UNLIMITED_AMOUNT = 1e9; // the SIP master uses 9999999999 for "no maximum"
const UNLIMITED_INSTALLMENTS = 9999;
const DAY_OF_MONTH_FREQUENCIES = ["MONTHLY", "QUARTERLY", "SEMI-ANNUAL", "ANNUAL"];
// The app's SIP spelling and NSE's master spelling differ for two frequencies.
const FREQUENCY_ALIASES = { "SEMI-ANNUALLY": "SEMI-ANNUAL", ANNUALLY: "ANNUAL" };

const number = (value) => {
  const text = String(value ?? "").trim();
  if (text === "") return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
};
/** 0 or missing means "no limit" in NSE's files. */
const limit = (value, unlimitedFrom = Infinity) => {
  const parsed = number(value);
  return parsed === null || parsed <= 0 || parsed >= unlimitedFrom ? null : parsed;
};
const rupees = (value) => `₹${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const paise = (value) => Math.round(Number(value) * 100);
// A step of Re 1 or less just means "whole rupees"; whether NSE refuses paise is not documented, so
// only real steps (for example multiples of 500) are enforced and the rest is left to NSE.
const isMultiple = (value, step) => !step || step <= 1 || paise(value) % paise(step) === 0;
const lower = (text) => String(text).toLowerCase();
const aOrAn = (text) => (/^[aeiou]/i.test(text) ? "an" : "a");
const kind = (frequency) => `${aOrAn(lower(frequency))} ${lower(frequency)} SIP`;

/** Purchase and redemption rules from one row of the scheme master (the stored raw_data). */
function parseSchemeRules(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try { data = JSON.parse(raw); } catch { return null; }
  }
  if (!data || typeof data !== "object" || !("NEW PURCHASE MIN AMOUNT" in data || "REDEMPTION MIN QTY" in data)) return null;
  const flag = (key) => (key in data ? String(data[key]).trim().toUpperCase() === "Y" : null);
  const text = (key) => String(data[key] ?? "").trim() || null;
  return {
    purchase: {
      min_new: limit(data["NEW PURCHASE MIN AMOUNT"]),
      min_additional: limit(data["ADDITIONAL PURCHASE MIN AMOUNT"]),
      max_additional: limit(data["ADDITIONAL PURCHASE MAX AMOUNT"]),
      multiple: limit(data["PURCHASE AMOUNT MULTIPLIER"]),
      cutoff: text("PURCHASE CUTOFF TIME"),
    },
    redemption: {
      min_units: limit(data["REDEMPTION MIN QTY"]), max_units: limit(data["REDEMPTION MAX QTY"]),
      min_amount: limit(data["REDEMPTION MIN AMOUNT"]), max_amount: limit(data["REDEMPTION MAX AMOUNT"]),
      cutoff: text("REDEMPTION CUTOFF TIME"),
    },
    sip_allowed: flag("SIP ALLOWED"), stp_allowed: flag("STP ENABLED"), swp_allowed: flag("SWP ENABLED"), switch_allowed: flag("SWITCH ALLOWED"),
    settlement: text("SETTLEMENT TYPE"),
    lock_in_days: limit(data["LOCK IN PERIOD"]) ,
    has_exit_load: flag("EXIT LOAD FLAG"),
  };
}

function assertPurchase(rules, amount, additional) {
  const purchase = rules?.purchase;
  if (!purchase) return;
  const min = additional ? purchase.min_additional ?? purchase.min_new : purchase.min_new ?? purchase.min_additional;
  if (min && paise(amount) < paise(min)) {
    throw badRequest(`The minimum ${additional ? "additional " : ""}purchase for this fund is ${rupees(min)}.`, { field: "amount" });
  }
  if (purchase.max_additional && additional && paise(amount) > paise(purchase.max_additional)) {
    throw badRequest(`The maximum additional purchase for this fund is ${rupees(purchase.max_additional)}.`, { field: "amount" });
  }
  if (!isMultiple(amount, purchase.multiple)) {
    throw badRequest(`The amount must be in multiples of ${rupees(purchase.multiple)}.`, { field: "amount" });
  }
}

/** Selling everything is always allowed by amount of units held, so "all units" skips the minimums. */
function assertRedemption(rules, { units, amount, all_units: allUnits }) {
  const redemption = rules?.redemption;
  if (!redemption || allUnits === "Y") return;
  if (units) {
    if (redemption.min_units && Number(units) < redemption.min_units) {
      throw badRequest(`The minimum redemption for this fund is ${redemption.min_units} units.`, { field: "units" });
    }
    if (redemption.max_units && Number(units) > redemption.max_units) {
      throw badRequest(`The maximum redemption for this fund is ${redemption.max_units} units.`, { field: "units" });
    }
  }
  if (amount) {
    if (redemption.min_amount && paise(amount) < paise(redemption.min_amount)) {
      throw badRequest(`The minimum redemption for this fund is ${rupees(redemption.min_amount)}.`, { field: "amount" });
    }
    if (redemption.max_amount && paise(amount) > paise(redemption.max_amount)) {
      throw badRequest(`The maximum redemption for this fund is ${rupees(redemption.max_amount)}.`, { field: "amount" });
    }
  }
}

/* ---------------- SIP master ---------------- */

const SIP_COLUMNS = {
  scheme_code: ["schemecode"], frequency: ["sipfrequency"], txn_mode: ["siptransactionmode"], dates: ["sipdates"],
  status: ["sipstatus"], min_amount: ["sipminimuminstallmentamount"], max_amount: ["sipmaximuminstallmentamount"],
  multiplier: ["sipmultiplieramount"], min_installments: ["sipminimuminstallmentnumbers"],
  max_installments: ["sipmaximuminstallmentnumbers"], pause_flag: ["pauseflag"],
};
const normalise = (header) => header.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Parses the pipe-delimited SIP master. A file without the key columns is refused whole. */
function parseSipMaster(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/).filter((line) => line.trim());
  const headers = (lines.shift() || "").split("|").map(normalise);
  const at = Object.fromEntries(Object.entries(SIP_COLUMNS).map(([column, names]) => [column, headers.findIndex((header) => names.includes(header))]));
  for (const required of ["scheme_code", "frequency", "txn_mode", "status", "min_amount"]) {
    if (at[required] < 0) throw new Error(`Unrecognised SIP master columns (missing ${required})`);
  }
  const rows = new Map();
  for (const line of lines) {
    const cells = line.split("|").map((cell) => cell.trim());
    const cell = (column) => (at[column] >= 0 ? cells[at[column]] ?? "" : "");
    const code = cell("scheme_code");
    const frequency = cell("frequency").toUpperCase();
    const mode = cell("txn_mode").toUpperCase();
    if (!code || code.length > 30 || !frequency || !["D", "P", "DP"].includes(mode)) continue;
    rows.set(`${code}|${frequency}|${mode}`, {
      scheme_code: code, frequency: frequency.slice(0, 15), txn_mode: mode,
      dates: cell("dates").slice(0, 120) || null, status: Number(cell("status")) === 1 ? 1 : 0,
      min_amount: number(cell("min_amount")), max_amount: number(cell("max_amount")), multiplier: number(cell("multiplier")),
      min_installments: number(cell("min_installments")), max_installments: number(cell("max_installments")),
      pause_flag: cell("pause_flag").toUpperCase().slice(0, 1) || null,
    });
  }
  return [...rows.values()];
}

/** How a fund's SIP options look on the fund page, one entry per frequency. */
function sipSummary(rules) {
  const byFrequency = new Map();
  for (const rule of rules.filter((item) => Number(item.status) === 1)) {
    const entry = byFrequency.get(rule.frequency) || {
      frequency: rule.frequency, account_types: [], days_of_month: null,
      min_amount: limit(rule.min_amount), max_amount: limit(rule.max_amount, UNLIMITED_AMOUNT), multiple: limit(rule.multiplier),
      min_installments: limit(rule.min_installments), max_installments: limit(rule.max_installments, UNLIMITED_INSTALLMENTS),
      pause_allowed: rule.pause_flag === "Y",
    };
    entry.account_types.push(...(rule.txn_mode === "DP" ? ["DEMAT", "PHYSICAL"] : rule.txn_mode === "D" ? ["DEMAT"] : ["PHYSICAL"]));
    if (DAY_OF_MONTH_FREQUENCIES.includes(rule.frequency) && rule.dates) {
      entry.days_of_month = rule.dates.split(",").map(Number).filter((day) => day >= 1 && day <= 31);
    }
    byFrequency.set(rule.frequency, entry);
  }
  return [...byFrequency.values()].map((entry) => ({ ...entry, account_types: [...new Set(entry.account_types)] }));
}

const describeDays = (days) => {
  const sorted = [...days].sort((a, b) => a - b);
  const consecutive = sorted.every((day, index) => index === 0 || day === sorted[index - 1] + 1);
  return consecutive && sorted.length > 2 ? `${sorted[0]} to ${sorted.at(-1)}` : sorted.join(", ");
};

/**
 * Checks a SIP or XSIP request against NSE's rules for that fund. `rules` are the stored
 * rows for the scheme; none stored means we do not know, so NSE decides.
 */
function assertSip(rules, { frequency, amount, installments, start_date: startDate, mode }) {
  if (!rules?.length) return;
  const wanted = mode === "P" ? "P" : "D";
  const freq = FREQUENCY_ALIASES[String(frequency).toUpperCase()] || String(frequency).toUpperCase();
  const active = rules.filter((rule) => Number(rule.status) === 1);
  const forFrequency = active.filter((rule) => rule.frequency === freq);
  if (!forFrequency.length) {
    const offered = [...new Set(active.map((rule) => rule.frequency))];
    throw conflict("SIP_NOT_AVAILABLE", offered.length
      ? `This fund does not offer ${lower(freq)} SIPs. It offers: ${offered.map(lower).join(", ")}.`
      : "A SIP is not available for this fund.");
  }
  const rule = forFrequency.find((item) => String(item.txn_mode).includes(wanted));
  if (!rule) throw conflict("SIP_NOT_AVAILABLE", "A SIP in this fund is not available for your type of account.");

  const min = limit(rule.min_amount);
  if (min && paise(amount) < paise(min)) throw badRequest(`The minimum SIP amount for this fund is ${rupees(min)}.`, { field: "amount" });
  const max = limit(rule.max_amount, UNLIMITED_AMOUNT);
  if (max && paise(amount) > paise(max)) throw badRequest(`The maximum SIP amount for this fund is ${rupees(max)}.`, { field: "amount" });
  if (!isMultiple(amount, limit(rule.multiplier))) {
    throw badRequest(`The SIP amount must be in multiples of ${rupees(rule.multiplier)}.`, { field: "amount" });
  }
  if (installments) {
    const fewest = limit(rule.min_installments);
    const most = limit(rule.max_installments, UNLIMITED_INSTALLMENTS);
    if (fewest && Number(installments) < fewest) throw badRequest(`${kind(freq).replace(/^./, (c) => c.toUpperCase())} needs at least ${fewest} instalments.`, { field: "installments" });
    if (most && Number(installments) > most) throw badRequest(`${kind(freq).replace(/^./, (c) => c.toUpperCase())} can have at most ${most} instalments.`, { field: "installments" });
  }
  // Only monthly and longer plans are checked by date: for weekly plans NSE's numbers are not
  // clearly days of the month, so those are left to NSE.
  if (DAY_OF_MONTH_FREQUENCIES.includes(freq) && rule.dates && startDate) {
    const allowed = String(rule.dates).split(",").map(Number).filter((day) => day >= 1 && day <= 31);
    const day = Number(String(startDate).slice(8, 10));
    if (allowed.length && !allowed.includes(day)) {
      throw badRequest(`${kind(freq).replace(/^./, (c) => c.toUpperCase())} can start only on day ${describeDays(allowed)} of the month.`, { field: "start_date" });
    }
  }
}

module.exports = { parseSchemeRules, assertPurchase, assertRedemption, parseSipMaster, sipSummary, assertSip, rupees };
