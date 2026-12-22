/**
 * Investment calculators (SIP, lumpsum, goal). Pure maths with bounded inputs: nothing is
 * stored and no NSE call is made. Results are illustrations at an assumed rate, not forecasts,
 * and the answer says so.
 */
const { badRequest } = require("../utils/errors");

const NOTE = "An illustration at a fixed assumed return. Real returns vary and are not guaranteed.";
const round = (value) => Math.round(value * 100) / 100;

function read(query, name, { min, max, integer = false }) {
  const text = String(query[name] ?? "").trim();
  const value = Number(text);
  if (!text || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw badRequest(`${name} must be ${integer ? "a whole number " : "a number "}from ${min} to ${max}`, { field: name });
  }
  return value;
}

const MONTHLY = (rate) => rate / 100 / 12;

/** Value after `months` of a monthly investment paid at the start of each month. */
function sipValue(monthly, rate, months) {
  const i = MONTHLY(rate);
  if (i === 0) return monthly * months;
  return monthly * (((1 + i) ** months - 1) / i) * (1 + i);
}

function sip(query = {}) {
  const monthly = read(query, "monthly_amount", { min: 100, max: 10000000 });
  const rate = read(query, "annual_return", { min: 0, max: 50 });
  const years = read(query, "years", { min: 1, max: 50, integer: true });
  const yearly = Array.from({ length: years }, (_, index) => {
    const months = (index + 1) * 12;
    return { year: index + 1, invested: round(monthly * months), value: round(sipValue(monthly, rate, months)) };
  });
  const last = yearly.at(-1);
  return { invested: last.invested, value: last.value, gain: round(last.value - last.invested), yearly, note: NOTE };
}

function lumpsum(query = {}) {
  const amount = read(query, "amount", { min: 500, max: 1000000000 });
  const rate = read(query, "annual_return", { min: 0, max: 50 });
  const years = read(query, "years", { min: 1, max: 50, integer: true });
  const yearly = Array.from({ length: years }, (_, index) => ({
    year: index + 1, invested: round(amount), value: round(amount * (1 + rate / 100) ** (index + 1)),
  }));
  const last = yearly.at(-1);
  return { invested: last.invested, value: last.value, gain: round(last.value - last.invested), yearly, note: NOTE };
}

/** The monthly SIP needed to reach a target, optionally counting money already invested. */
function goal(query = {}) {
  const target = read(query, "target_amount", { min: 1000, max: 10000000000 });
  const rate = read(query, "annual_return", { min: 0, max: 50 });
  const years = read(query, "years", { min: 1, max: 50, integer: true });
  const current = query.current_savings === undefined || query.current_savings === "" ? 0 : read(query, "current_savings", { min: 0, max: 10000000000 });
  const months = years * 12;
  const grownSavings = current * (1 + rate / 100) ** years;
  const gap = Math.max(target - grownSavings, 0);
  const perRupee = sipValue(1, rate, months);
  const monthly = gap === 0 ? 0 : gap / perRupee;
  return {
    target_amount: round(target), years, monthly_sip_needed: Math.ceil(monthly),
    total_invested: round(Math.ceil(monthly) * months + current), savings_grow_to: round(grownSavings),
    already_covered: gap === 0, note: NOTE,
  };
}

function createToolsService() {
  return { sip, lumpsum, goal };
}

module.exports = { createToolsService, sip, lumpsum, goal };
