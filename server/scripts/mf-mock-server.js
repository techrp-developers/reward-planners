/**
 * Mock mutual fund server for app developers: npm run mf:mock
 *
 * It serves the REAL /v1/mf routes and services, so every request, response, error code and rule
 * is the same as production. Only the back end is pretend:
 *   - the database is in memory (everything resets when you restart it),
 *   - NSE is a scripted stand-in that says "yes" to everything,
 *   - there are ~12 made-up funds ("Demo ...") with 5 years of prices, SIP rules and a market calendar.
 *
 * Nothing here touches NSE, the real database, or money. No login is needed: every request is user 1
 * (send `x-user: 2` to be someone else). Any `Authorization` header is ignored.
 *
 *   npm run mf:mock                 listens on http://127.0.0.1:4010/v1/mf
 *   npm run mf:mock -- --lan        also reachable from a phone on your Wi-Fi (http://<your-PC-ip>:4010/v1/mf)
 *   npm run mf:mock -- --port 5000
 *
 * Moving time along (the things NSE does by itself in real life): see GET /__mock
 *   POST /__mock/approve-mandate   { "mandate_id": 1 }
 *   POST /__mock/pay-order         { "order_id": 1 }                                  payment succeeded
 *   POST /__mock/allot-order       { "order_id": 1, "units": "9.5", "nav": "10.5", "folio": "7712345" }
 */
const express = require("express");
const { memoryRepo, fakeNse, TEST_ENV } = require("../app/mutual-fund/v1/tests/helpers");
const { createServices } = require("../app/mutual-fund/v1/services");
const { createInvestRouter } = require("../app/mutual-fund/v1/routes/investRoute");
const { loadConfig } = require("../app/mutual-fund/v1/config");
const { computeReturns } = require("../app/mutual-fund/v1/utils/fundData");
const { todayIso, addDays } = require("../app/mutual-fund/v1/utils/dates");

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => { const at = args.indexOf(`--${name}`); return at >= 0 && args[at + 1] ? args[at + 1] : fallback; };
const PORT = Number(option("port", process.env.MF_MOCK_PORT || 4010));
const HOST = flag("lan") ? "0.0.0.0" : "127.0.0.1";

const NOW = () => `${todayIso()} 10:00:00`;
const ORDER_RULES = JSON.stringify({
  "NEW PURCHASE MIN AMOUNT": "500", "ADDITIONAL PURCHASE MIN AMOUNT": "500", "PURCHASE AMOUNT MULTIPLIER": "1",
  "PURCHASE CUTOFF TIME": "14:30:00", "REDEMPTION MIN QTY": "0.001", "REDEMPTION CUTOFF TIME": "15:00:00",
  "SIP ALLOWED": "Y", "SWITCH ALLOWED": "Y", "SETTLEMENT TYPE": "T2",
});

// [NSE code, AMFI code, name, category, class, yearly growth, 1000-rupee minimum?]
const FUNDS = [
  ["DEMOELSS-GR", "900001", "Demo ELSS Tax Saver Fund", "ELSS", "EQUITY", 0.15],
  ["DEMOELSS2-GR", "900002", "Sample ELSS Tax Saver Fund", "ELSS", "EQUITY", 0.13],
  ["DEMOFLEXI-GR", "900003", "Demo Flexi Cap Fund", "Flexi Cap Fund", "EQUITY", 0.16],
  ["DEMOLARGE-GR", "900004", "Demo Large Cap Fund", "Large Cap Fund", "EQUITY", 0.12],
  ["DEMOMULTI-GR", "900005", "Sample Multi Cap Fund", "Multi Cap Fund", "EQUITY", 0.18],
  ["DEMONIFTY-GR", "900006", "Demo Nifty 50 Index Fund", "Index Funds", "EQUITY", 0.125],
  ["DEMONIFTY2-GR", "900007", "Sample Nifty 50 Index Fund", "Index Funds", "EQUITY", 0.122],
  ["DEMOHYB-GR", "900008", "Demo Aggressive Hybrid Fund", "Aggressive Hybrid Fund", "HYBRID", 0.11],
  ["DEMOBAL-GR", "900009", "Sample Balanced Advantage Fund", "Balanced Advantage Fund/ Dynamic Asset Allocation", "HYBRID", 0.095],
  ["DEMOLIQ-GR", "900010", "Demo Liquid Fund", "Liquid Fund", "DEBT", 0.068],
  ["DEMOLIQ2-GR", "900011", "Sample Liquid Fund", "Liquid Fund", "DEBT", 0.066],
  ["DEMOMM-GR", "900012", "Demo Money Market Fund", "Money Market Fund", "DEBT", 0.072],
];

/** Weekday prices for five years, growing steadily with a little ripple, newest last. */
function prices(growth, seed) {
  const out = [];
  const end = Date.parse(`${todayIso()}T00:00:00Z`) / 86400000;
  for (let day = end - 365 * 5 - 5; day <= end; day += 1) {
    const iso = new Date(day * 86400000).toISOString().slice(0, 10);
    const weekday = new Date(day * 86400000).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const years = (day - (end - 365 * 5)) / 365;
    const ripple = 1 + 0.012 * Math.sin(day / (6 + seed)) ;
    out.push({ nav_date: iso, nav: (10 * (1 + growth) ** years * ripple).toFixed(4) });
  }
  return out;
}

async function seed(repo) {
  const stamp = NOW();
  for (const [index, [code, amfi, name, category, scheme_class, growth]] of FUNDS.entries()) {
    const isin = `INF9MOCK${String(index + 1).padStart(4, "0")}`;
    await repo.insert("schemes", {
      scheme_code: code, scheme_name: `${name} - Regular Plan - Growth`, isin, amc_code: "DEMOMF", scheme_type: scheme_class,
      purchase_allowed: "Y", redemption_allowed: "Y", min_purchase_amount: "500.00", raw_data: ORDER_RULES, synced_at: stamp,
    });
    await repo.insert("fundMeta", {
      scheme_code: code, amfi_code: amfi, isin, base_name: name, plan: "REGULAR", option_type: "GROWTH",
      fund_house: "Demo Mutual Fund", category, scheme_class, history_synced_at: stamp, synced_at: stamp,
    });
    const series = prices(growth, index);
    // Straight into the in-memory tables: row-by-row inserts re-check uniqueness and are slow for ~15,000 prices.
    series.forEach((point, at) => repo.tables.fundNav.push({ id: 100000 * (index + 1) + at, amfi_code: amfi, ...point, created_at: stamp }));
    await repo.upsertFundReturns({ amfi_code: amfi, ...computeReturns(series), computed_at: stamp });
    series.slice(-30).forEach((point, at) => repo.tables.nav.push({ id: 100000 * (index + 1) + at, scheme_code: code, ...point, created_at: stamp }));
    for (const mode of ["P", "D"]) {
      await repo.upsertSipRules([{
        scheme_code: code, frequency: "MONTHLY", txn_mode: mode, dates: "1,5,10,15,20,25,28", status: 1, min_amount: 500,
        max_amount: 100000, multiplier: 100, min_installments: 6, max_installments: 120, pause_flag: "Y", synced_at: stamp,
      }]);
    }
  }
  const rows = [];
  for (let offset = 0; offset < 120; offset += 1) {
    const date = addDays(todayIso(), offset);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const type of ["MF", "T2"]) rows.push({ settlement_type: type, settlement_no: "1", trading_date: date, funds_pay_in: date, funds_pay_out: addDays(date, 2), synced_at: stamp });
  }
  await repo.upsertCalendar(rows);
}

async function main() {
  const repo = memoryRepo();
  await seed(repo);
  const nse = fakeNse();
  const config = loadConfig({ ...TEST_ENV, MF_TERMS_VERSION: "mock-1", MF_TERMS_URL: "https://example.test/terms" });
  const publicHttp = { getText: async () => { throw new Error("The mock server does not call outside sites"); }, getJson: async () => { throw new Error("The mock server does not call outside sites"); } };
  const services = createServices({ repo, nse, config, publicHttp });

  // What NSE would report later. Rows accumulate; the same fake NSE answers every refresh.
  const reports = { mandates: [], orders: [], allotments: [], upi: null };
  nse.on("mandateStatus", () => nse.report(reports.mandates));
  nse.on("orderStatus", () => nse.report(reports.orders));
  nse.on("allotments", () => nse.report(reports.allotments));

  const app = express();
  app.use((req, res, next) => {
    res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS" });
    return req.method === "OPTIONS" ? res.sendStatus(204) : next();
  });
  app.use(express.json({ limit: "10mb" }));

  const auth = (req, res, next) => { req.user = { user_id: Number(req.get("x-user")) || 1 }; next(); };
  app.use("/v1/mf", createInvestRouter({ services, config, auth, adminAuth: [(req, res) => res.status(403).json({ success: false, message: "Admin routes are off in the mock" })] }));

  const clientCodeOf = async (userId) => (await repo.findOne("investors", { user_id: userId }))?.client_code;
  const needs = (res, ...pairs) => pairs.some(([value]) => value === undefined || value === null || value === "") && (res.status(400).json({ success: false, message: `Send ${pairs.map(([, name]) => name).join(", ")}` }), true);

  app.get("/__mock", (req, res) => res.json({
    about: "Mock mutual fund server: real routes, pretend NSE, in-memory data.",
    base_url: `http://${HOST === "0.0.0.0" ? "<this-pc-ip>" : HOST}:${PORT}/v1/mf`,
    user: "Everything runs as user 1. Send header x-user: <n> to be another user.",
    steps: {
      "POST /__mock/approve-mandate": { mandate_id: "id from POST /mandates" },
      "POST /__mock/pay-order": { order_id: "id from POST /orders/purchase" },
      "POST /__mock/allot-order": { order_id: "id", units: "9.5", nav: "10.5", folio: "7712345 (optional)" },
    },
    try_first: ["GET /v1/mf/journey", "GET /v1/mf/funds", "GET /v1/mf/recommended", "POST /v1/mf/onboarding/ucc"],
  }));

  app.post("/__mock/approve-mandate", async (req, res) => {
    const mandate = await repo.findOne("mandates", { id: Number(req.body?.mandate_id) });
    if (!mandate) return res.status(404).json({ success: false, message: "No such mandate" });
    reports.mandates = reports.mandates.filter((row) => row.memberMandateId !== mandate.member_mandate_no);
    reports.mandates.push({
      clientCode: await clientCodeOf(mandate.user_id), mandateId: mandate.nse_mandate_id || `2026${String(mandate.id).padStart(11, "0")}`,
      memberMandateId: mandate.member_mandate_no, status: "APPROVED", umrnNo: `UMRN${mandate.id}`,
    });
    return res.json({ success: true, message: `Mandate ${mandate.id} will show APPROVED on the next refresh (POST /mandates/${mandate.id}/refresh)` });
  });

  app.post("/__mock/pay-order", async (req, res) => {
    const order = await repo.findOne("orders", { id: Number(req.body?.order_id) });
    if (!order) return res.status(404).json({ success: false, message: "No such order" });
    const payment = (await repo.findMany("payments", { user_id: order.user_id }, { limit: 50 })).find((row) => String(row.order_ids).includes(String(order.id)));
    if (payment) await repo.update("payments", { id: payment.id }, { status: "SUCCESS" });
    await repo.update("orders", { id: order.id }, { payment_status: "SUCCESS" });
    reports.orders = reports.orders.filter((row) => row.order_id !== order.nse_order_id);
    reports.orders.push({ client_code: await clientCodeOf(order.user_id), order_id: order.nse_order_id, order_status: "VALID" });
    return res.json({ success: true, message: `Order ${order.id} is paid` });
  });

  app.post("/__mock/allot-order", async (req, res) => {
    const { order_id: id, units, nav, folio } = req.body || {};
    if (needs(res, [id, "order_id"], [units, "units"], [nav, "nav"])) return undefined;
    const order = await repo.findOne("orders", { id: Number(id) });
    if (!order) return res.status(404).json({ success: false, message: "No such order" });
    reports.allotments = reports.allotments.filter((row) => row.orderno !== order.nse_order_id);
    reports.allotments.push({
      clientcode: await clientCodeOf(order.user_id), orderno: order.nse_order_id, allottednav: String(nav), allottedqty: String(units),
      allotmentamt: (Number(units) * Number(nav)).toFixed(2), ...(folio ? { foliono: String(folio) } : {}),
    });
    reports.orders = reports.orders.filter((row) => row.order_id !== order.nse_order_id);
    reports.orders.push({ client_code: await clientCodeOf(order.user_id), order_id: order.nse_order_id, order_status: "VALID" });
    return res.json({ success: true, message: `Order ${order.id} will show as allotted on the next refresh (POST /orders/${order.id}/refresh)` });
  });

  app.listen(PORT, HOST, () => {
    console.log(`Mock mutual fund server: http://${HOST}:${PORT}/v1/mf   (guide: http://${HOST}:${PORT}/__mock)`);
    console.log("Pretend data only: no NSE, no database, no money. Restarting resets everything.");
    if (HOST === "0.0.0.0") console.log("Reachable from your network: use http://<this-PC's-IP>:" + PORT + "/v1/mf on the phone.");
  });
}

main().catch((error) => { console.error("Mock server failed to start:", error.message); process.exitCode = 1; });
