const catalogCache = require("../../../../services/catalogCache");
/**
 * Discovery: the "explore funds" screens (list, categories, fund page, compare).
 *
 * What it can and cannot show:
 *  - Name, house, category, plan, option, NAV, minimum purchase and returns are real data.
 *  - Expense ratio, AUM, risk level and fund manager are NOT available from NSE or the
 *    free public sources, so they are deliberately absent instead of guessed.
 *  - A fund shows returns once its history has been loaded. The fund page loads its own
 *    history on first open; the backfill job covers the popular ones ahead of time.
 */
const { badRequest, notFound } = require("../utils/errors");
const { parseSchemeRules, sipSummary } = require("../utils/schemeRules");

const CLASSES = ["EQUITY", "DEBT", "HYBRID", "SOLUTION", "OTHER"];
const SORTS = ["name", "return_1m", "return_3m", "return_6m", "return_1y", "return_3y", "return_5y"];
const MAX_COMPARE = 4;
// This app is a mutual fund DISTRIBUTOR (NSE member type MFD), which can sell Regular plans.
// NSE's master has ~13,000 purchasable Regular plans and only a handful of Direct ones, so
// Regular is the default everywhere. Callers can still ask for plan=DIRECT or plan=ALL.
const DEFAULT_PLAN = "REGULAR";

const number = (value) => (value === null || value === undefined || value === "" ? null : Number(value));

function publicFund(row) {
  return {
    scheme_code: row.scheme_code,
    name: row.base_name,
    scheme_name: row.scheme_name,
    fund_house: row.fund_house || null,
    category: row.category || null,
    scheme_class: row.scheme_class,
    plan: row.plan,
    option: row.option_type,
    min_purchase_amount: number(row.min_purchase_amount),
    purchase_allowed: row.purchase_allowed === "Y",
    redemption_allowed: row.redemption_allowed === "Y",
    nav: number(row.latest_nav),
    nav_date: row.latest_nav_date ? String(row.latest_nav_date).slice(0, 10) : null,
    returns: {
      "1m": number(row.return_1m), "3m": number(row.return_3m), "6m": number(row.return_6m),
      "1y": number(row.return_1y), "3y": number(row.return_3y), "5y": number(row.return_5y),
    },
    history_start: row.history_start ? String(row.history_start).slice(0, 10) : null,
  };
}

/** Reads a query value that must be one of a fixed list; empty means "not set". */
function pick(value, allowed, field, { upper = true } = {}) {
  if (value === undefined || value === null || value === "") return undefined;
  const text = upper ? String(value).toUpperCase() : String(value);
  if (!allowed.includes(text)) throw badRequest(`${field} must be one of ${allowed.join(", ")}`, { field });
  return text;
}

function createExploreService({ repo, fundData }) {
  /** Regular Growth, purchasable funds unless the caller asks otherwise ("ALL"). */
  function filtersFrom(query) {
    const plan = pick(query.plan, ["DIRECT", "REGULAR", "ALL"], "plan") || DEFAULT_PLAN;
    const option = pick(query.option, ["GROWTH", "IDCW", "ALL"], "option") || "GROWTH";
    const search = String(query.search || "").trim();
    if (search.length > 80) throw badRequest("search is too long", { field: "search" });
    const text = (value, field) => {
      const result = String(value || "").trim();
      if (result.length > 160) throw badRequest(`${field} is too long`, { field });
      return result || undefined;
    };
    return {
      plan: plan === "ALL" ? undefined : plan,
      option: option === "ALL" ? undefined : option,
      schemeClass: pick(query.class, CLASSES, "class"),
      category: text(query.category, "category"),
      fundHouse: text(query.amc, "amc"),
      search: search || undefined,
      purchasable: String(query.purchasable ?? "true") !== "false",
    };
  }

  async function list(query = {}) {
    const filters = filtersFrom(query);
    const sort = pick(query.sort, SORTS, "sort", { upper: false }) || "name";
    const order = pick(query.order, ["ASC", "DESC"], "order") || (sort === "name" ? "ASC" : "DESC");
    const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 20, 1), 50);
    const offset = Math.max(Number.parseInt(query.offset, 10) || 0, 0);
    const { total, rows } = await repo.listFunds(filters, { sort, order, limit, offset });
    return { total, limit, offset, funds: rows.map(publicFund) };
  }

  async function categories(query = {}) {
    const filters = filtersFrom({ ...query, class: undefined, category: undefined, search: undefined });
    const rows = await catalogCache.read("fund_categories", [filters], () => repo.fundCategories(filters));
    const grouped = new Map();
    for (const row of rows) {
      if (!grouped.has(row.scheme_class)) grouped.set(row.scheme_class, []);
      grouped.get(row.scheme_class).push({ category: row.category, funds: row.funds });
    }
    return CLASSES.filter((name) => grouped.has(name)).map((name) => ({
      scheme_class: name,
      funds: grouped.get(name).reduce((sum, item) => sum + item.funds, 0),
      categories: grouped.get(name),
    }));
  }

  /** The fund page. Loads the fund's own history the first time it is opened. */
  async function detail(schemeCode) {
    const code = String(schemeCode || "").trim();
    if (!code || code.length > 30) throw badRequest("scheme code is invalid", { field: "scheme_code" });
    let row = await repo.fundByCode(code);
    if (!row) throw notFound("Fund");
    if (row.latest_nav === null || row.latest_nav === undefined) {
      await fundData.ensureHistory(code);
      row = (await repo.fundByCode(code)) || row;
    }
    const [variants, scheme, sipRows] = await Promise.all([
      repo.fundVariants(row.base_name, row.fund_house),
      catalogCache.read("schemes", ["master", code], () => repo.findOne("schemes", { scheme_code: code })),
      catalogCache.read("schemes", ["sip", code], () => repo.sipRulesFor(code)),
    ]);
    return {
      ...publicFund(row),
      variants: variants
        .filter((variant) => variant.scheme_code !== code)
        .map((variant) => ({
          scheme_code: variant.scheme_code, plan: variant.plan, option: variant.option_type,
          min_purchase_amount: number(variant.min_purchase_amount), purchase_allowed: variant.purchase_allowed === "Y",
        })),
      has_history: row.latest_nav !== null && row.latest_nav !== undefined,
      // What the form may ask for (minimums, multiples, cut-off times) and which SIPs exist.
      // null when the stored master has no such columns. The server checks the same rules on every order.
      rules: parseSchemeRules(scheme?.raw_data),
      sip: sipSummary(sipRows),
      // Not published by NSE or AMFI's free files; shown as unavailable rather than invented.
      unavailable: ["expense_ratio", "aum", "risk_level", "fund_manager", "holdings"],
    };
  }

  async function compare(query = {}) {
    const codes = [...new Set(String(query.codes || "").split(",").map((code) => code.trim()).filter(Boolean))];
    if (codes.length < 2 || codes.length > MAX_COMPARE) throw badRequest(`codes must list 2 to ${MAX_COMPARE} funds`, { field: "codes" });
    if (codes.some((code) => code.length > 30)) throw badRequest("a scheme code is invalid", { field: "codes" });
    const found = await repo.fundsByCodes(codes);
    const missing = codes.filter((code) => !found.some((row) => row.scheme_code === code));
    if (missing.length) throw notFound(`Fund ${missing[0]}`);
    await Promise.all(found.filter((row) => row.latest_nav === null || row.latest_nav === undefined).map((row) => fundData.ensureHistory(row.scheme_code)));
    const fresh = await repo.fundsByCodes(codes);
    return codes.map((code) => publicFund(fresh.find((row) => row.scheme_code === code)));
  }

  /** Ready-made shelves for the home of the explore tab, from funds that have returns. */
  async function collections(query = {}) {
    const base = filtersFrom({ plan: query.plan, option: query.option });
    // Cache shelf membership only. Refresh NAV, returns and purchase status in one query.
    const shelf = async (key, title, filters, sort) => {
      const { rows } = await repo.listFunds({ ...base, ...filters }, { sort, order: "desc", limit: 40 });
      const column = sort;
      return { key, title, sort, funds: rows.filter((row) => row[column] !== null && row[column] !== undefined).slice(0, 8).map(publicFund) };
    };
    const load = () => Promise.all([
      shelf("equity_1y", "Top equity funds, 1 year", { schemeClass: "EQUITY" }, "return_1y"),
      shelf("equity_3y", "Top equity funds, 3 years", { schemeClass: "EQUITY" }, "return_3y"),
      shelf("debt_1y", "Top debt funds, 1 year", { schemeClass: "DEBT" }, "return_1y"),
      shelf("hybrid_1y", "Top hybrid funds, 1 year", { schemeClass: "HYBRID" }, "return_1y"),
    ]);
    let fresh;
    const groups = await catalogCache.read("fund_collections", [base], async () => {
      fresh = await load();
      return fresh.map(item => ({ ...item, funds: item.funds.map(fund => fund.scheme_code) }));
    });
    if (fresh) return fresh.filter(item => item.funds.length);
    const codes = [...new Set(groups.flatMap(item => item.funds))];
    if (!codes.length) return [];
    const current = new Map((await repo.fundsByCodes(codes)).map(row => [row.scheme_code, publicFund(row)]));
    return groups.map(item => ({ ...item, funds: item.funds.map(code => current.get(code)).filter(Boolean) }))
      .filter(item => item.funds.length);
  }

  return { list, categories, detail, compare, collections };
}

module.exports = { createExploreService, publicFund };
