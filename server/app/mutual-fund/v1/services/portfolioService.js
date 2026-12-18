/**
 * "My investments": holdings, gains, allocation and value over time.
 *
 * Built only from this user's own allotted orders and the stored NAV history, so it
 * can never show another investor's money. Units come from NSE's allotment and
 * redemption reports (copied into mf_orders when an order is refreshed); a user's
 * current price is the newest stored NAV.
 *
 * Cost is tracked with the average-cost method: selling units removes cost in
 * proportion. Limits, shown to the app instead of hidden:
 *  - A holding is flagged `needs_review` if a switch-out was sized by amount, because
 *    the units that left cannot be known from the order alone.
 *  - SIP/XSIP instalments appear only once they exist as orders in mf_orders.
 *  - The value-over-time chart dates each order by the day it was placed, so it is
 *    approximate around allotment days.
 */
const { badRequest } = require("../utils/errors");
const { todayIso, addDays } = require("../utils/dates");
const { RANGES, thin } = require("./navService");

const MAX_ORDERS = 2000;
const EPSILON = 0.0005; // units below this are rounding dust, not a holding
const round = (value, places) => Number(Number(value).toFixed(places));
const num = (value) => (value === null || value === undefined || value === "" ? 0 : Number(value));
const day = (value) => String(value || "").slice(0, 10);

/** Applies one allotted order to the running positions (a Map keyed scheme|folio). */
function applyOrder(positions, order) {
  const folio = order.folio_no || "";
  const position = (scheme) => {
    const key = `${scheme}|${folio}`;
    if (!positions.has(key)) positions.set(key, { scheme_code: scheme, folio_no: folio || null, units: 0, invested: 0, lastNav: null, review: false });
    return positions.get(key);
  };
  const buy = (scheme, units, amount, nav) => {
    const holding = position(scheme);
    holding.units += units;
    holding.invested += amount > 0 ? amount : units * nav;
    if (nav > 0) holding.lastNav = nav;
  };
  const sell = (scheme, units, everything) => {
    const holding = position(scheme);
    const sold = everything ? holding.units : Math.min(units, holding.units);
    if (holding.units > 0) holding.invested -= holding.invested * (sold / holding.units);
    holding.units -= sold;
    if (holding.units < EPSILON) { holding.units = 0; holding.invested = 0; }
  };

  const units = num(order.allotted_units);
  const nav = num(order.allotted_nav);
  if (order.order_type === "PURCHASE" && units > 0) {
    buy(order.scheme_code, units, num(order.allotted_amount) || num(order.amount), nav);
  } else if (order.order_type === "REDEMPTION" && units > 0) {
    sell(order.scheme_code, units, order.all_units === "Y");
  } else if (order.order_type === "SWITCH" && units > 0 && order.to_scheme_code) {
    buy(order.to_scheme_code, units, num(order.allotted_amount), nav);
    if (order.all_units === "Y") sell(order.scheme_code, 0, true);
    else if (num(order.units) > 0) sell(order.scheme_code, num(order.units), false);
    else position(order.scheme_code).review = true; // sized by amount: units out unknown
  }
}

function createPortfolioService({ repo, fundData = null, now = () => new Date() }) {
  /** All of the user's orders that actually moved units, oldest first. */
  async function movedOrders(userId) {
    const rows = await repo.findMany("orders", { user_id: userId, order_type: ["PURCHASE", "REDEMPTION", "SWITCH"] }, { limit: MAX_ORDERS });
    return rows.filter((row) => num(row.allotted_units) > 0).reverse();
  }

  async function summary(userId) {
    const orders = await movedOrders(userId);
    const positions = new Map();
    for (const order of orders) applyOrder(positions, order);
    const held = [...positions.values()].filter((holding) => holding.units >= EPSILON);

    const codes = [...new Set(held.map((holding) => holding.scheme_code))];
    const [latest, info] = await Promise.all([repo.latestNavs(codes), repo.schemesByCode(codes)]);
    const navOf = new Map(latest.map((row) => [row.scheme_code, row]));
    const infoOf = new Map(info.map((row) => [row.scheme_code, row]));

    const holdings = held.map((holding) => {
      const stored = navOf.get(holding.scheme_code);
      const price = stored ? num(stored.nav) : num(holding.lastNav);
      const value = holding.units * price;
      const scheme = infoOf.get(holding.scheme_code);
      return {
        scheme_code: holding.scheme_code,
        scheme_name: scheme?.scheme_name || null,
        scheme_type: scheme?.scheme_type || null,
        folio_no: holding.folio_no,
        units: round(holding.units, 3),
        invested: round(holding.invested, 2),
        average_nav: round(holding.invested / holding.units, 4),
        current_nav: price > 0 ? round(price, 4) : null,
        nav_date: stored ? day(stored.nav_date) : null,
        // "ORDER" means no stored price yet, so the NAV of the last allotment is used.
        nav_source: stored ? "NSE_NAV" : "ORDER",
        current_value: round(value, 2),
        gain: round(value - holding.invested, 2),
        gain_percent: holding.invested > 0 ? round(((value - holding.invested) / holding.invested) * 100, 2) : null,
        needs_review: holding.review,
      };
    }).sort((a, b) => b.current_value - a.current_value);

    const invested = holdings.reduce((sum, holding) => sum + holding.invested, 0);
    const value = holdings.reduce((sum, holding) => sum + holding.current_value, 0);
    const byType = new Map();
    for (const holding of holdings) {
      const type = holding.scheme_type || "OTHER";
      byType.set(type, (byType.get(type) || 0) + holding.current_value);
    }
    return {
      totals: {
        invested: round(invested, 2),
        current_value: round(value, 2),
        gain: round(value - invested, 2),
        gain_percent: invested > 0 ? round(((value - invested) / invested) * 100, 2) : null,
        holdings: holdings.length,
      },
      allocation: [...byType.entries()]
        .map(([type, amount]) => ({ scheme_type: type, value: round(amount, 2), percent: value > 0 ? round((amount / value) * 100, 2) : 0 }))
        .sort((a, b) => b.value - a.value),
      holdings,
      notes: holdings.some((holding) => holding.needs_review) ? ["Some holdings need review: a switch was placed by amount."] : [],
    };
  }

  /** Invested amount and market value on each NAV date, for a line chart. */
  async function history(userId, query = {}) {
    const range = String(query.range || "1Y").toUpperCase();
    if (!RANGES[range]) throw badRequest(`range must be one of ${Object.keys(RANGES).join(", ")}`, { field: "range" });
    const orders = await movedOrders(userId);
    if (!orders.length) return { range, points: [], note: "No investments yet." };

    const codes = [...new Set(orders.flatMap((order) => [order.scheme_code, order.to_scheme_code].filter(Boolean)))];
    const from = addDays(todayIso(now()), -RANGES[range]);
    // Full history from AMFI where the fund has it (valuing past dates properly from day one);
    // otherwise the days our own NSE NAV sync has run.
    const series = [];
    const fromNse = [];
    for (const code of codes) {
      const meta = await repo.findOne("fundMeta", { scheme_code: code });
      let amfi = [];
      if (meta) {
        if (fundData) await fundData.ensureHistory(code);
        amfi = await repo.fundNavSeries(meta.amfi_code);
      }
      if (amfi.length) series.push(...amfi.map((row) => ({ scheme_code: code, nav_date: row.nav_date, nav: row.nav })));
      else fromNse.push(code);
    }
    if (fromNse.length) series.push(...(await repo.navSeries(fromNse, "1900-01-01")));
    const dates = [...new Set(series.map((row) => day(row.nav_date)).filter((date) => date >= from))].sort();
    if (!dates.length) return { range, points: [], note: "Price history builds up one day at a time from the first NAV sync." };

    const navByScheme = new Map();
    for (const row of series) {
      if (!navByScheme.has(row.scheme_code)) navByScheme.set(row.scheme_code, []);
      navByScheme.get(row.scheme_code).push([day(row.nav_date), num(row.nav)]);
    }
    const navOn = (code, date) => {
      const list = navByScheme.get(code) || [];
      let found = null;
      for (const [d, nav] of list) { if (d > date) break; found = nav; }
      return found;
    };

    const positions = new Map();
    let next = 0;
    const points = [];
    for (const date of dates) {
      while (next < orders.length && day(orders[next].created_at) <= date) applyOrder(positions, orders[next++]);
      let invested = 0;
      let value = 0;
      for (const holding of positions.values()) {
        if (holding.units < EPSILON) continue;
        invested += holding.invested;
        value += holding.units * (navOn(holding.scheme_code, date) ?? holding.lastNav ?? 0);
      }
      if (invested > 0) points.push({ date, invested: round(invested, 2), value: round(value, 2) });
    }
    return { range, points: thin(points), note: "Orders are dated by the day they were placed, so the chart is approximate around allotment days." };
  }

  return { summary, history };
}

module.exports = { createPortfolioService, applyOrder };
