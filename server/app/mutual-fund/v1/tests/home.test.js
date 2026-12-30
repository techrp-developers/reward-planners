/** The "Recommended" and "Due" home sections. No network, no database. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers");
const { createRecommendedService, DISCLAIMER } = require("../services/recommendedService");
const { createDueService } = require("../services/dueService");

const fund = (code, category, house, r1, r3) => ({
  scheme_code: code, base_name: `${house} ${category} ${code}`, scheme_name: code, fund_house: house, category,
  scheme_class: "EQUITY", plan: "REGULAR", option_type: "GROWTH", min_purchase_amount: "500", purchase_allowed: "Y", redemption_allowed: "Y",
  latest_nav: "10", latest_nav_date: "2026-12-17", return_1y: r1, return_3y: r3, return_1m: null, return_3m: null, return_6m: null, return_5y: null,
});

/** A stand-in for repo.listFunds that filters by category and sorts like the real one. */
function fundsRepo(rows) {
  return {
    async listFunds(filters, { sort, limit }) {
      const key = sort === "return_1y" ? "return_1y" : "return_3y";
      const found = rows.filter((row) => (!filters.category || row.category === filters.category)
        && (!filters.search || row.base_name.toLowerCase().includes(filters.search.toLowerCase())));
      found.sort((a, b) => (b[key] ?? -999) - (a[key] ?? -999));
      return { total: found.length, rows: found.slice(0, limit) };
    },
  };
}

test("recommended ranks by the stated return, skips funds without history, and always carries the warning", async () => {
  const rows = [
    fund("A", "Flexi Cap Fund", "Alpha Mutual Fund", 10, 15),
    fund("B", "Flexi Cap Fund", "Beta Mutual Fund", 30, 12), // great 1 year, but ranked by 3 years
    fund("C", "Flexi Cap Fund", "Gamma Mutual Fund", 5, null), // no 3-year record: left out, never guessed
    fund("D", "Large Cap Fund", "Delta Mutual Fund", 9, 13),
    fund("L1", "Liquid Fund", "Alpha Mutual Fund", 6.5, null), // short-term shelf is ranked by 1 year
    fund("L2", "Liquid Fund", "Beta Mutual Fund", 6.9, null),
  ];
  const result = await createRecommendedService({ repo: fundsRepo(rows) }).get();
  const shelf = (key) => result.shelves.find((item) => item.key === key);

  assert.deepEqual(shelf("core_equity").funds.map((item) => item.scheme_code), ["A", "D", "B"]);
  assert.deepEqual(shelf("core_equity").funds.map((item) => item.rank), [1, 2, 3]);
  assert.match(shelf("core_equity").funds[0].reason, /^Highest 3-year return \(15\.00% a year\) among Flexi Cap Fund funds/);
  assert.deepEqual(shelf("short_term").funds.map((item) => item.scheme_code), ["L2", "L1"]);
  assert.equal(shelf("tax_saving"), undefined, "a shelf with no ranked funds is not shown");
  assert.equal(result.disclaimer, DISCLAIMER);
  assert.match(result.disclaimer, /subject to market risks/);
  assert.match(result.disclaimer, /not personal investment advice/);
});

test("recommended can be limited to the fund houses the member may sell", async () => {
  const rows = [fund("A", "Flexi Cap Fund", "Alpha Mutual Fund", 10, 15), fund("B", "Flexi Cap Fund", "Beta Mutual Fund", 10, 12)];
  const result = await createRecommendedService({ repo: fundsRepo(rows), fundHouses: ["beta"] }).get();
  assert.deepEqual(result.shelves[0].funds.map((item) => item.scheme_code), ["B"]);
});

// ---- Due ----
const NOW = () => new Date("2026-12-25T10:00:00Z");

function dueRepo({ orders = [], mandates = [], plans = [] }) {
  const tables = { orders, mandates, plans };
  return {
    async findMany(table, where) {
      return tables[table].filter((row) => Object.entries(where).every(([key, value]) => (Array.isArray(value) ? value.includes(row[key]) : row[key] === value)));
    },
    async schemesByCode(codes) { return codes.map((code) => ({ scheme_code: code, scheme_name: `Name of ${code}` })); },
  };
}

test("due lists what the investor must do, upcoming SIPs and expiring mandates", async () => {
  const repo = dueRepo({
    orders: [
      { id: 1, user_id: 1, order_type: "PURCHASE", status: "SUBMITTED", payment_status: "PENDING", nse_order_status: "VALID", remark: "2FA PENDING", scheme_code: "X1", amount: "100.00", created_at: "2026-12-25 09:00:00" },
      { id: 2, user_id: 1, order_type: "PURCHASE", status: "SUBMITTED", payment_status: "PENDING", nse_order_status: "VALID", remark: "AUTH PENDING", scheme_code: "X2", amount: "200.00", created_at: "2026-12-24 09:00:00" },
      { id: 3, user_id: 1, order_type: "PURCHASE", status: "SUBMITTED", payment_status: "PENDING", nse_order_status: "INVALID", remark: "FAILURE", scheme_code: "X3", amount: "300.00", created_at: "2026-12-25 08:00:00" }, // NSE gave up on it
      { id: 4, user_id: 1, order_type: "PURCHASE", status: "SUBMITTED", payment_status: "PENDING", nse_order_status: "VALID", remark: "", scheme_code: "X4", amount: "400.00", created_at: "2026-11-01 08:00:00" }, // long lapsed
      { id: 5, user_id: 2, order_type: "PURCHASE", status: "SUBMITTED", payment_status: "PENDING", nse_order_status: "VALID", remark: "2FA PENDING", scheme_code: "X5", amount: "500.00", created_at: "2026-12-25 09:00:00" }, // someone else
      { id: 6, user_id: 1, order_type: "PURCHASE", status: "SUBMITTED", payment_status: "SUCCESS", nse_order_status: "VALID", remark: "", scheme_code: "X6", amount: "600.00", created_at: "2026-12-25 09:00:00" }, // already paid
    ],
    mandates: [
      { id: 10, user_id: 1, status: "REGISTERED", amount: "5000.00", end_date: "2027-12-27", created_at: "2026-12-25 09:00:00" },
      { id: 11, user_id: 1, status: "APPROVED", amount: "10000.00", end_date: "2027-01-05", created_at: "2026-01-01 09:00:00" },
      { id: 12, user_id: 1, status: "APPROVED", amount: "20000.00", end_date: "2027-12-01", created_at: "2026-01-01 09:00:00" }, // far away
    ],
    plans: [
      { id: 20, user_id: 1, plan_type: "XSIP", status: "REGISTERED", scheme_code: "S1", amount: "2000.00", frequency: "MONTHLY", start_date: "2026-11-05", installments: 12, mandate_id: 11 },
      { id: 21, user_id: 1, plan_type: "SIP", status: "REGISTERED", scheme_code: "S2", amount: "500.00", frequency: "MONTHLY", start_date: "2026-06-28", installments: 12, mandate_id: 12 },
      { id: 22, user_id: 1, plan_type: "SIP", status: "REGISTERED", scheme_code: "S3", amount: "500.00", frequency: "QUARTERLY", start_date: "2026-11-20", installments: 4, mandate_id: null }, // next one is 20 Feb: outside 30 days
    ],
  });
  const due = await createDueService({ repo, terms: { status: async () => ({ required: true, accepted: false, url: "https://example.test/terms" }) }, now: NOW }).get(1);

  assert.deepEqual(due.actions.map((item) => item.type), ["TERMS", "ORDER_AUTHORISE", "ORDER_PAY", "MANDATE_AUTHORISE"]);
  assert.deepEqual(due.actions.filter((item) => item.reference_type === "order").map((item) => item.reference_id), [1, 2], "an INVALID, a lapsed, a paid and another user's order are not shown");
  assert.deepEqual(due.actions[1].action, { label: "Authorise", method: "POST", path: "/links", body: { target: "ORDER", id: 1 } });
  assert.equal(due.actions[0].action.url, "https://example.test/terms");

  assert.deepEqual(due.sips.map((item) => [item.plan_id, item.due_date, item.days_left]), [[21, "2026-12-28", 3], [20, "2027-01-05", 11]]);
  assert.equal(due.sips[1].warning, null);
  assert.deepEqual(due.mandates_expiring.map((item) => [item.mandate_id, item.end_date, item.days_left]), [[11, "2027-01-05", 11]]);
  assert.deepEqual(due.counts, { actions: 4, sips: 2, mandates_expiring: 1, total: 7 });
});

test("due warns when the mandate behind a SIP ends before the instalment", async () => {
  const repo = dueRepo({
    mandates: [{ id: 11, user_id: 1, status: "APPROVED", amount: "10000.00", end_date: "2026-12-30", created_at: "2026-01-01 09:00:00" }],
    plans: [{ id: 20, user_id: 1, plan_type: "XSIP", status: "REGISTERED", scheme_code: "S1", amount: "2000.00", frequency: "MONTHLY", start_date: "2026-11-05", installments: 12, mandate_id: 11 }],
  });
  const due = await createDueService({ repo, now: NOW }).get(1, { days: "30" });
  assert.equal(due.sips[0].due_date, "2027-01-05");
  assert.match(due.sips[0].warning, /mandate ends before this instalment/);
});

test("due rejects a bad days value and the routes need a signed-in user", async () => {
  const bad = (days) => createDueService({ repo: dueRepo({}), now: NOW }).get(1, { days });
  for (const days of ["0", "91", "abc", ["5"], "1.5"]) await assert.rejects(bad(days), (error) => error.status === 400, String(days));

  const app = await startApp();
  try {
    assert.equal((await app.call("GET", "/due", { user: 0 })).status, 401);
    assert.equal((await app.call("GET", "/recommended", { user: 0 })).status, 401);
    const empty = await app.call("GET", "/due");
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.data.counts, { actions: 0, sips: 0, mandates_expiring: 0, total: 0 });
    assert.equal((await app.call("GET", "/due?days=999")).status, 400);
    const picks = await app.call("GET", "/recommended");
    assert.equal(picks.status, 200);
    assert.ok(Array.isArray(picks.body.data.shelves));
    assert.match(picks.body.data.disclaimer, /market risks/);
  } finally {
    await app.close?.();
  }
});
