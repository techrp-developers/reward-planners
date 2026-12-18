/**
 * Statements an investor can download: transactions, holdings and realised gains.
 *
 * Built from the user's own allotted orders only. Limits, stated in every response:
 *  - Transaction dates are the day the order was PLACED. NSE's allotment date is not stored,
 *    so a purchase placed late in a day can be allotted a working day later.
 *  - Realised gains use FIFO (first units bought are the first sold). A switch placed by
 *    amount cannot be matched to units, so it is listed under `warnings` instead of guessed.
 *  - This is NOT tax advice. Whether a gain is short or long term depends on the fund type
 *    and the law on the sale date, so `period` is filled only for equity funds (12 months)
 *    and is null for everything else. Ask a tax adviser before filing.
 */
const { badRequest } = require("../utils/errors");
const { isIsoDate, todayIso, addDays, daysBetween } = require("../utils/dates");

const MAX_ORDERS = 5000;
const MAX_RANGE_DAYS = 366 * 5;
const EPSILON = 0.0005;
const DISCLAIMER = "Not tax advice. Dates are order dates. Check figures with your fund house statements and a tax adviser.";

const num = (value) => (value === null || value === undefined || value === "" ? 0 : Number(value));
const day = (value) => String(value || "").slice(0, 10);
const round = (value, places = 2) => Number(Number(value).toFixed(places));

/** The Indian financial year of a date: 2026-04-01 to 2027-03-31 is "2026-27". */
function financialYear(iso) {
  const [year, month] = iso.split("-").map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}

function parseRange(query) {
  const today = todayIso();
  const from = query.from ? String(query.from) : addDays(today, -365);
  const to = query.to ? String(query.to) : today;
  if (!isIsoDate(from)) throw badRequest("from must be YYYY-MM-DD", { field: "from" });
  if (!isIsoDate(to)) throw badRequest("to must be YYYY-MM-DD", { field: "to" });
  if (from > to) throw badRequest("from must not be after to", { field: "from" });
  if (daysBetween(from, to) > MAX_RANGE_DAYS) throw badRequest("The range can be at most 5 years", { field: "to" });
  return { from, to };
}

const TRANSACTION_COLUMNS = [
  { key: "date", header: "Date" }, { key: "type", header: "Type" }, { key: "scheme_name", header: "Scheme" },
  { key: "scheme_code", header: "Scheme code" }, { key: "folio_no", header: "Folio" }, { key: "amount", header: "Amount (INR)" },
  { key: "units", header: "Units" }, { key: "nav", header: "NAV" }, { key: "order_id", header: "Order ID" },
];
const HOLDING_COLUMNS = [
  { key: "scheme_name", header: "Scheme" }, { key: "scheme_code", header: "Scheme code" }, { key: "folio_no", header: "Folio" },
  { key: "units", header: "Units" }, { key: "average_nav", header: "Average NAV" }, { key: "invested", header: "Invested (INR)" },
  { key: "current_nav", header: "Current NAV" }, { key: "nav_date", header: "NAV date" },
  { key: "current_value", header: "Current value (INR)" }, { key: "gain", header: "Gain (INR)" }, { key: "gain_percent", header: "Gain %" },
];
const GAIN_COLUMNS = [
  { key: "financial_year", header: "Financial year" }, { key: "scheme_name", header: "Scheme" }, { key: "folio_no", header: "Folio" },
  { key: "buy_date", header: "Buy date" }, { key: "sell_date", header: "Sell date" }, { key: "units", header: "Units" },
  { key: "cost", header: "Cost (INR)" }, { key: "proceeds", header: "Proceeds (INR)" }, { key: "gain", header: "Gain (INR)" },
  { key: "holding_days", header: "Holding days" }, { key: "period", header: "Period (equity only)" },
];

/**
 * FIFO matching of sales to the purchases they came from. Pure, so it is tested on its own.
 * `orders` must be oldest first; `classOf(code)` gives the scheme class (EQUITY, DEBT, ...).
 */
function matchLots(orders, classOf = () => null) {
  const lots = new Map(); // "scheme|folio" -> [{ date, units, unitCost }]
  const sales = [];
  const warnings = [];

  const lotsOf = (scheme, folio) => {
    const key = `${scheme}|${folio}`;
    if (!lots.has(key)) lots.set(key, []);
    return lots.get(key);
  };
  const addLot = (scheme, folio, date, units, amount, nav) => {
    const total = amount > 0 ? amount : units * nav;
    lotsOf(scheme, folio).push({ date, units, unitCost: total / units });
  };
  const sell = (order, scheme, folio, date, unitsSold, proceeds, everything) => {
    const queue = lotsOf(scheme, folio);
    let remaining = everything ? queue.reduce((sum, lot) => sum + lot.units, 0) : unitsSold;
    const total = remaining;
    while (remaining > EPSILON && queue.length) {
      const lot = queue[0];
      const take = Math.min(lot.units, remaining);
      const share = take / total;
      const cost = take * lot.unitCost;
      const gotten = proceeds * share;
      const days = daysBetween(lot.date, date);
      const equity = classOf(scheme) === "EQUITY";
      sales.push({
        order_id: order.id, scheme_code: scheme, folio_no: folio || null, buy_date: lot.date, sell_date: date,
        units: take, cost, proceeds: gotten, gain: gotten - cost, holding_days: days,
        period: equity ? (days > 365 ? "LONG" : "SHORT") : null, financial_year: financialYear(date),
      });
      lot.units -= take;
      remaining -= take;
      if (lot.units < EPSILON) queue.shift();
    }
    if (remaining > EPSILON) {
      warnings.push({ order_id: order.id, scheme_code: scheme, message: "More units were sold than purchases on record. Some history may be missing." });
    }
  };

  for (const order of orders) {
    const units = num(order.allotted_units);
    if (units <= 0) continue;
    const folio = order.folio_no || "";
    const date = day(order.created_at);
    const amount = num(order.allotted_amount);
    const nav = num(order.allotted_nav);

    if (order.order_type === "PURCHASE") {
      addLot(order.scheme_code, folio, date, units, amount || num(order.amount), nav);
    } else if (order.order_type === "REDEMPTION") {
      sell(order, order.scheme_code, folio, date, units, amount || units * nav, order.all_units === "Y");
    } else if (order.order_type === "SWITCH" && order.to_scheme_code) {
      const consideration = amount || units * nav;
      if (order.all_units === "Y") sell(order, order.scheme_code, folio, date, 0, consideration, true);
      else if (num(order.units) > 0) sell(order, order.scheme_code, folio, date, num(order.units), consideration, false);
      else warnings.push({ order_id: order.id, scheme_code: order.scheme_code, message: "A switch placed by amount cannot be matched to units, so its gain is not included." });
      addLot(order.to_scheme_code, folio, date, units, consideration, nav);
    }
  }
  return { sales, warnings };
}

function createStatementService({ repo }) {
  async function allotted(userId) {
    const rows = await repo.findMany("orders", { user_id: userId, order_type: ["PURCHASE", "REDEMPTION", "SWITCH"] }, { limit: MAX_ORDERS });
    return rows.filter((row) => num(row.allotted_units) > 0).reverse();
  }

  async function names(codes) {
    return new Map((await repo.schemesByCode([...new Set(codes.filter(Boolean))])).map((row) => [row.scheme_code, row]));
  }

  /** Every allotted purchase, redemption and switch in a date range, oldest first. */
  async function transactions(userId, query = {}) {
    const { from, to } = parseRange(query);
    const orders = (await allotted(userId)).filter((order) => day(order.created_at) >= from && day(order.created_at) <= to);
    const schemes = await names(orders.flatMap((order) => [order.scheme_code, order.to_scheme_code]));
    const nameOf = (code) => schemes.get(code)?.scheme_name || code;

    const rows = [];
    for (const order of orders) {
      const base = { date: day(order.created_at), order_id: order.id, folio_no: order.folio_no || null, nav: num(order.allotted_nav) || null };
      const amount = num(order.allotted_amount) || null;
      if (order.order_type === "SWITCH" && order.to_scheme_code) {
        rows.push({ ...base, type: "SWITCH_OUT", scheme_code: order.scheme_code, scheme_name: nameOf(order.scheme_code), amount, units: num(order.units) || null });
        rows.push({ ...base, type: "SWITCH_IN", scheme_code: order.to_scheme_code, scheme_name: nameOf(order.to_scheme_code), amount, units: num(order.allotted_units) });
      } else {
        rows.push({ ...base, type: order.order_type, scheme_code: order.scheme_code, scheme_name: nameOf(order.scheme_code), amount, units: num(order.allotted_units) });
      }
    }
    return { from, to, columns: TRANSACTION_COLUMNS, rows, note: DISCLAIMER };
  }

  /** Realised gains by financial year, FIFO. `fy` like "2026-27" limits it to one year. */
  async function gains(userId, query = {}) {
    const fy = query.fy ? String(query.fy) : null;
    if (fy && !/^\d{4}-\d{2}$/.test(fy)) throw badRequest("fy must look like 2026-27", { field: "fy" });
    const orders = await allotted(userId);
    const codes = orders.flatMap((order) => [order.scheme_code, order.to_scheme_code]);
    const schemes = await names(codes);
    const classes = new Map((await repo.fundsByCodes([...new Set(codes.filter(Boolean))])).map((row) => [row.scheme_code, row.scheme_class]));

    const { sales, warnings } = matchLots(orders, (code) => classes.get(code) || null);
    const rows = sales.filter((sale) => !fy || sale.financial_year === fy).map((sale) => ({
      ...sale,
      scheme_name: schemes.get(sale.scheme_code)?.scheme_name || sale.scheme_code,
      units: round(sale.units, 3), cost: round(sale.cost), proceeds: round(sale.proceeds), gain: round(sale.gain),
    }));

    const byYear = new Map();
    for (const row of rows) {
      const entry = byYear.get(row.financial_year) || { financial_year: row.financial_year, cost: 0, proceeds: 0, gain: 0, short_term_equity_gain: 0, long_term_equity_gain: 0 };
      entry.cost += row.cost; entry.proceeds += row.proceeds; entry.gain += row.gain;
      if (row.period === "SHORT") entry.short_term_equity_gain += row.gain;
      if (row.period === "LONG") entry.long_term_equity_gain += row.gain;
      byYear.set(row.financial_year, entry);
    }
    const summary = [...byYear.values()].sort((a, b) => a.financial_year.localeCompare(b.financial_year)).map((entry) => ({
      financial_year: entry.financial_year, cost: round(entry.cost), proceeds: round(entry.proceeds), gain: round(entry.gain),
      short_term_equity_gain: round(entry.short_term_equity_gain), long_term_equity_gain: round(entry.long_term_equity_gain),
    }));
    return { columns: GAIN_COLUMNS, summary, rows, warnings, note: DISCLAIMER };
  }

  return { transactions, gains, HOLDING_COLUMNS };
}

module.exports = { createStatementService, matchLots, financialYear, TRANSACTION_COLUMNS, HOLDING_COLUMNS, GAIN_COLUMNS };
