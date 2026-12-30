/**
 * "Recommended for you": rule-based shelves of funds, ranked by past returns.
 *
 * This is a ranking, not personal advice. The rule is stated in every response (`basis`) and so is
 * the risk warning (`disclaimer`). Only funds the investor can buy are listed: Regular plan,
 * Growth option, purchase open, and with a long enough price history for the number we rank by.
 *
 * Coverage depends on price history having been loaded (`mf:sync-funds -- --backfill N`): a fund
 * without history has no return to rank by and is left out, never guessed.
 */
const { publicFund } = require("./exploreService");

const SHELF_SIZE = 5;
const CANDIDATES = 60; // per category, before the final cut

/**
 * `categories` are NSE/AMFI category names exactly as stored. `metric` is the return the shelf is
 * ranked by and the one a fund must have. `search` narrows a category by name.
 */
const SHELVES = Object.freeze([
  {
    key: "tax_saving", title: "Save tax with ELSS", metric: "3y",
    categories: ["ELSS", "ELSS- Tax Saver Fund"],
    note: "ELSS funds have a 3-year lock-in. Any tax deduction depends on your tax regime.",
  },
  {
    key: "core_equity", title: "Core equity funds", metric: "3y",
    categories: ["Flexi Cap Fund", "Large Cap Fund", "Large & Mid Cap Fund", "Multi Cap Fund"],
    note: "Equity funds can fall as well as rise. They suit money you will not need for several years.",
  },
  {
    key: "index", title: "Index funds on the Nifty 50", metric: "3y",
    categories: ["Index Funds"], search: "NIFTY 50",
    note: "An index fund follows an index instead of trying to beat it.",
  },
  {
    key: "hybrid", title: "Hybrid funds", metric: "3y",
    categories: ["Aggressive Hybrid Fund", "Balanced Advantage Fund/ Dynamic Asset Allocation", "Dynamic Asset Allocation or Balanced Advantage"],
    note: "Hybrid funds mix equity and debt in one fund.",
  },
  {
    key: "short_term", title: "For money you need soon", metric: "1y",
    categories: ["Liquid Fund", "Money Market Fund", "Overnight Fund"],
    note: "Returns are usually lower and steadier than equity, but they are not guaranteed.",
  },
]);

const DISCLAIMER = "Ranked by past returns only. Past performance does not guarantee future returns. "
  + "Mutual fund investments are subject to market risks, read all scheme related documents carefully. "
  + "This is not personal investment advice.";

const metricName = { "1y": "return_1y", "3y": "return_3y" };
const metricLabel = { "1y": "1-year return", "3y": "3-year return" };

function createRecommendedService({ repo, fundHouses = [] }) {
  const allowed = fundHouses.map((name) => String(name).trim().toLowerCase()).filter(Boolean);
  // When the member is only mapped to some fund houses (NSE refuses an order for the others), the
  // list can be limited to them with MF_RECOMMEND_ONLY.
  const sellable = (row) => !allowed.length || allowed.some((name) => String(row.fund_house || "").toLowerCase().includes(name));

  async function shelf(definition) {
    const column = metricName[definition.metric];
    const seen = new Set();
    const candidates = [];
    for (const category of definition.categories) {
      const filters = { plan: "REGULAR", option: "GROWTH", category, purchasable: true, search: definition.search };
      const { rows } = await repo.listFunds(filters, { sort: column === "return_1y" ? "return_1y" : "return_3y", order: "desc", limit: CANDIDATES });
      for (const row of rows) {
        if (row[column] === null || row[column] === undefined || seen.has(row.scheme_code) || !sellable(row)) continue;
        seen.add(row.scheme_code);
        candidates.push(row);
      }
    }
    candidates.sort((a, b) => Number(b[column]) - Number(a[column]) || String(a.base_name).localeCompare(String(b.base_name)));
    const funds = candidates.slice(0, SHELF_SIZE).map((row, index) => ({
      ...publicFund(row),
      rank: index + 1,
      reason: `${index === 0 ? "Highest" : `No. ${index + 1} by`} ${metricLabel[definition.metric]} (${Number(row[column]).toFixed(2)}%${definition.metric === "3y" ? " a year" : ""}) among ${row.category} funds with a track record`,
    }));
    return {
      key: definition.key, title: definition.title, note: definition.note,
      ranked_by: metricLabel[definition.metric], considered: candidates.length, funds,
    };
  }

  async function get() {
    const shelves = (await Promise.all(SHELVES.map(shelf))).filter((item) => item.funds.length);
    return {
      shelves,
      basis: "Regular plan, Growth option, open for purchase, ranked within each shelf by the return shown. Only funds with enough price history are ranked.",
      disclaimer: DISCLAIMER,
    };
  }

  return { get };
}

module.exports = { createRecommendedService, SHELVES, DISCLAIMER };
