/** Production hardening: fund rules, SIP rules, folio capture, terms, abuse limits, retention. No network. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, activate, TEST_ENV } = require("./helpers");
const {
  parseSchemeRules, assertPurchase, assertRedemption, parseSipMaster, sipSummary, assertSip,
} = require("../utils/schemeRules");
const { createFundDataService } = require("../services/fundDataService");
const { todayIso, addDays } = require("../utils/dates");

const MASTER_ROW = {
  "NEW PURCHASE MIN AMOUNT": "5000", "ADDITIONAL PURCHASE MIN AMOUNT": "1000", "ADDITIONAL PURCHASE MAX AMOUNT": "200000",
  "PURCHASE AMOUNT MULTIPLIER": "500", "PURCHASE CUTOFF TIME": "14:30:00", "REDEMPTION MIN QTY": ".001", "REDEMPTION MAX QTY": "0",
  "REDEMPTION MIN AMOUNT": "500", "REDEMPTION MAX AMOUNT": "0", "REDEMPTION CUTOFF TIME": "15:00:00", "SIP ALLOWED": "Y",
  "STP ENABLED": "N", "SWP ENABLED": "Y", "SWITCH ALLOWED": "Y", "SETTLEMENT TYPE": "T2", "LOCK IN PERIOD": "0", "EXIT LOAD FLAG": "Y",
};
const rulesOf = (patch = {}) => parseSchemeRules({ ...MASTER_ROW, ...patch });

const SIP_FILE = [
  "AMC CODE|AMC NAME|SCHEME CODE|SCHEME_NAME|SIP TRANSACTION MODE|SIP FREQUENCY|SIP DATES|SIP MINIMUM GAP|SIP MAXIMUM GAP|SIP INSTALLMENT GAP|SIP STATUS|SIP MINIMUM INSTALLMENT AMOUNT|SIP MAXIMUM INSTALLMENT AMOUNT|SIP MULTIPLIER AMOUNT|SIP MINIMUM INSTALLMENT NUMBERS|SIP MAXIMUM INSTALLMENT NUMBERS|SCHEME ISIN|SCHEME TYPE|PAUSE FLAG",
  "AXIS|Axis|AXBDGP-GR|Axis Fund|DP|MONTHLY|1,2,3,4,5,6,7,8,9,10,15,20|7|60|30|1|1000|9999999999|500|6|9999|INF1|EQUITY|Y",
  "AXIS|Axis|AXBDGP-GR|Axis Fund|D|QUARTERLY|1,5,10|90|120|90|1|2000|50000|1|4|40|INF1|EQUITY|N",
  "AXIS|Axis|AXBDGP-GR|Axis Fund|DP|WEEKLY|2|7|30|7|1|500|9999999999|1|10|9999|INF1|EQUITY|Y",
  "AXIS|Axis|AXBDGP-GR|Axis Fund|DP|DAILY||1|1|1|0|100|9999999999|1|10|9999|INF1|EQUITY|N", // inactive
  "||BADROW|x|ZZ|MONTHLY|1|1|1|1|1|1|1|1|1|1|INF|EQ|Y", // refused: unknown transaction mode
].join("\r\n");

test("purchase rules: new vs additional minimums, the maximum, real multiples, and no guessing", () => {
  const rules = rulesOf();
  assert.equal(rules.purchase.min_new, 5000);
  assert.equal(rules.purchase.min_additional, 1000);
  assert.equal(rules.purchase.max_additional, 200000);
  assert.equal(rules.purchase.cutoff, "14:30:00");
  assert.equal(rules.settlement, "T2");
  assert.equal(rules.has_exit_load, true);
  assert.equal(rules.stp_allowed, false);
  assert.equal(rules.lock_in_days, null, "0 means no lock-in");

  assert.throws(() => assertPurchase(rules, "4999", false), /minimum purchase for this fund is ₹5,000/);
  assert.doesNotThrow(() => assertPurchase(rules, "5000", false));
  assert.throws(() => assertPurchase(rules, "999", true), /minimum additional purchase for this fund is ₹1,000/);
  assert.doesNotThrow(() => assertPurchase(rules, "1000", true));
  assert.throws(() => assertPurchase(rules, "250000", true), /maximum additional purchase for this fund is ₹2,00,000/);
  assert.throws(() => assertPurchase(rules, "5250", false), /multiples of ₹500/);
  assert.doesNotThrow(() => assertPurchase(rules, "5500", false));

  // A step of Re 1 only means whole rupees, and whether NSE refuses paise is not documented: not enforced.
  assert.doesNotThrow(() => assertPurchase(rulesOf({ "PURCHASE AMOUNT MULTIPLIER": "1" }), "5000.50", false));
  // No rules at all (a master without these columns) never blocks an order.
  assert.equal(parseSchemeRules({ "SCHEME CODE": "X" }), null);
  assert.equal(parseSchemeRules("not json"), null);
  assert.doesNotThrow(() => assertPurchase(null, "1", false));
});

test("redemption rules skip the minimums when selling everything", () => {
  const rules = rulesOf();
  assert.throws(() => assertRedemption(rules, { units: "0.0001" }), /minimum redemption for this fund is 0.001 units/);
  assert.throws(() => assertRedemption(rules, { amount: "100" }), /minimum redemption for this fund is ₹500/);
  assert.doesNotThrow(() => assertRedemption(rules, { amount: "500" }));
  assert.doesNotThrow(() => assertRedemption(rules, { units: "0.0001", all_units: "Y" }));
  assert.doesNotThrow(() => assertRedemption(null, { units: "0" }));
});

test("the SIP master is read by header; unusable rows are dropped and a changed layout is refused", () => {
  const rows = parseSipMaster(SIP_FILE);
  assert.deepEqual(rows.map((row) => [row.frequency, row.txn_mode, row.status]), [["MONTHLY", "DP", 1], ["QUARTERLY", "D", 1], ["WEEKLY", "DP", 1], ["DAILY", "DP", 0]]);
  assert.equal(rows[0].min_amount, 1000);
  assert.equal(rows[0].multiplier, 500);
  assert.throws(() => parseSipMaster("A|B\n1|2"), /missing scheme_code/);
});

test("SIP rules: frequency, account type, amounts, instalments and start day", () => {
  const rules = parseSipMaster(SIP_FILE);
  const ask = (patch) => assertSip(rules, { frequency: "MONTHLY", amount: "1000", installments: 12, start_date: "2027-01-10", mode: "P", ...patch });
  assert.doesNotThrow(() => ask({}));
  assert.throws(() => ask({ frequency: "FORTNIGHTLY" }), (error) => error.code === "SIP_NOT_AVAILABLE" && /offers: monthly, quarterly, weekly/.test(error.message));
  assert.throws(() => ask({ frequency: "DAILY" }), /does not offer daily SIPs/);
  assert.throws(() => ask({ frequency: "QUARTERLY", installments: 8 }), /not available for your type of account/, "quarterly is demat only");
  assert.doesNotThrow(() => ask({ frequency: "QUARTERLY", installments: 8, mode: "C", amount: "2000", start_date: "2027-01-05" }));
  assert.throws(() => ask({ amount: "500" }), /minimum SIP amount for this fund is ₹1,000/);
  assert.throws(() => ask({ amount: "1200" }), /multiples of ₹500/);
  assert.throws(() => ask({ installments: 3 }), /A monthly SIP needs at least 6 instalments/);
  assert.throws(() => ask({ start_date: "2027-01-11" }), /A monthly SIP can start only on day 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20 of the month/);
  assert.throws(() => ask({ frequency: "QUARTERLY", mode: "C", amount: "60000", installments: 8, start_date: "2027-01-05" }), /maximum SIP amount for this fund is ₹50,000/);
  assert.throws(() => ask({ frequency: "QUARTERLY", mode: "C", amount: "2000", installments: 99, start_date: "2027-01-05" }), /at most 40 instalments/);
  // Weekly numbers are not clearly days of the month, so the start date is left to NSE.
  assert.doesNotThrow(() => ask({ frequency: "WEEKLY", amount: "500", installments: 10, start_date: "2027-01-13" }));
  // No stored rules means we do not know, so NSE decides.
  assert.doesNotThrow(() => assertSip([], { frequency: "MONTHLY", amount: "1", mode: "P" }));
  // The app's spelling of two frequencies maps to NSE's.
  const annual = [{ frequency: "ANNUAL", txn_mode: "DP", status: 1, min_amount: 1000, max_amount: 9999999999, multiplier: 1, min_installments: 3, max_installments: 9999, dates: "1,2" }];
  assert.doesNotThrow(() => assertSip(annual, { frequency: "ANNUALLY", amount: "1000", installments: 3, start_date: "2027-02-02", mode: "P" }));

  const summary = sipSummary(rules);
  assert.deepEqual(summary.map((entry) => entry.frequency), ["MONTHLY", "QUARTERLY", "WEEKLY"]);
  assert.deepEqual(summary[0].days_of_month, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20]);
  assert.equal(summary[0].max_amount, null, "9999999999 means no maximum");
  assert.equal(summary[0].max_installments, null);
  assert.deepEqual(summary[1].account_types, ["DEMAT"]);
  assert.equal(summary[2].days_of_month, null);
});

async function withApp(env, run) {
  const app = await startApp(env);
  try { await run(app); } finally { await app.close(); }
}

test("an order that breaks the fund's rules is refused before anything is saved or sent", async () => {
  await withApp(TEST_ENV, async (app) => {
    const { call, nse, repo } = app;
    await activate(app);
    await repo.insert("schemes", {
      scheme_code: "RULE-GR", scheme_name: "Rule Fund", purchase_allowed: "Y", redemption_allowed: "Y",
      raw_data: JSON.stringify(MASTER_ROW), synced_at: "2026-12-01 00:00:00",
    });
    const refused = await call("POST", "/orders/purchase", { body: { scheme_code: "RULE-GR", amount: "1000" } });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.details.field, "amount");
    assert.match(refused.body.message, /minimum purchase for this fund is ₹5,000/);
    assert.equal(nse.sent("order").length, 0, "nothing reached NSE");
    assert.equal((await repo.findMany("orders", {}, { limit: 10 })).length, 0, "nothing was saved");
    assert.equal((await call("POST", "/orders/purchase", { body: { scheme_code: "RULE-GR", amount: "5500" } })).status, 201);

    const redeem = await call("POST", "/orders/redeem", { body: { scheme_code: "RULE-GR", folio_no: "F1", amount: "100" } });
    assert.equal(redeem.status, 400);
    assert.match(redeem.body.message, /minimum redemption for this fund is ₹500/);
  });
});

test("a SIP that breaks NSE's rules is refused with a clear reason, and the fund page shows the rules", async () => {
  await withApp(TEST_ENV, async (app) => {
    const { call, nse, repo, services } = app;
    await activate(app);
    await repo.insert("schemes", { scheme_code: "AXBDGP-GR", scheme_name: "Axis Fund", isin: "INF1", purchase_allowed: "Y", raw_data: JSON.stringify(MASTER_ROW), synced_at: "2026-12-01 00:00:00" });
    await repo.upsertSipRules(parseSipMaster(SIP_FILE).map((row) => ({ ...row, synced_at: "2026-12-01 00:00:00" })));
    await repo.insert("fundMeta", { scheme_code: "AXBDGP-GR", amfi_code: "7", base_name: "Axis Fund", scheme_class: "EQUITY", plan: "REGULAR", option_type: "GROWTH", history_synced_at: `${todayIso()} 00:00:00`, synced_at: "2026-12-01 00:00:00" });

    const start = addDays(todayIso(), 30).slice(0, 8);
    const plan = { scheme_code: "AXBDGP-GR", amc_code: "AXIS", amount: "1000", frequency: "MONTHLY", start_date: `${start}10`, installments: 12 };
    const wrongDay = await call("POST", "/plans/sip", { body: { ...plan, start_date: `${start}11` } });
    assert.equal(wrongDay.status, 400);
    assert.equal(wrongDay.body.details.field, "start_date");
    assert.match(wrongDay.body.message, /can start only on day/);
    assert.equal((await call("POST", "/plans/sip", { body: { ...plan, amount: "500" } })).body.details.field, "amount");
    assert.equal(nse.sent("sip").length, 0);
    assert.equal((await call("POST", "/plans/sip", { body: plan })).status, 201);

    const detail = (await call("GET", "/funds/AXBDGP-GR")).body.data;
    assert.equal(detail.rules.purchase.min_new, 5000);
    assert.equal(detail.rules.redemption.min_units, 0.001);
    assert.deepEqual(detail.sip.map((entry) => entry.frequency), ["MONTHLY", "QUARTERLY", "WEEKLY"]);
    assert.ok(services.schemes.assertSipRules);
  });
});

test("the folio NSE assigns is saved from the allotment report, so selling and holdings can use it", async () => {
  await withApp(TEST_ENV, async (app) => {
    const { call, nse, repo } = app;
    await activate(app);
    const order = (await call("POST", "/orders/purchase", { body: { scheme_code: "ALPHA-R-GR", amount: "5000" } })).body.data;
    assert.equal(order.folio_no, null);

    nse.on("orderStatus", nse.report([{ client_code: "RP00000001", order_id: order.order_id, order_status: "VALID" }]));
    nse.on("allotments", nse.report([{ clientcode: "RP00000001", orderno: order.order_id, allottednav: "10.0000", allottedqty: "500.0000", allotmentamt: "5000.00", foliono: " 7712345 " }]));
    const refreshed = (await call("POST", `/orders/${order.id}/refresh`)).body.data;
    assert.equal(refreshed.folio_no, "7712345");

    const portfolio = (await call("GET", "/portfolio")).body.data;
    assert.equal(portfolio.holdings[0].folio_no, "7712345", "the holding now shows its folio");

    // A folio the user typed is never overwritten, and a blank folio changes nothing.
    await repo.update("orders", { id: order.id }, { folio_no: "TYPED1" });
    nse.on("allotments", nse.report([{ clientcode: "RP00000001", orderno: order.order_id, allottednav: "10.0000", allottedqty: "500.0000", allotmentamt: "5000.00", foliono: "OTHER" }]));
    assert.equal((await call("POST", `/orders/${order.id}/refresh`)).body.data.folio_no, "TYPED1");
  });
});

test("terms: off by default, then required before buying, never before selling, and re-asked when they change", async () => {
  await withApp(TEST_ENV, async (app) => {
    const { call, nse } = app;
    await activate(app);
    assert.deepEqual((await call("GET", "/terms")).body.data, { required: false, accepted: true, version: null, url: null, accepted_at: null });
    assert.equal((await call("POST", "/terms/accept", { body: { version: "v1" } })).body.code, "TERMS_NOT_REQUIRED");
    assert.equal((await call("POST", "/orders/purchase", { body: { scheme_code: "ALPHA-R-GR", amount: "5000" } })).status, 201);
    assert.equal(nse.sent("order").length, 1);
  });

  const v1 = { ...TEST_ENV, MF_TERMS_VERSION: "2026-12-01", MF_TERMS_URL: "https://example.com/terms" };
  await withApp(v1, async (app) => {
    const { call, nse, repo, config } = app;
    await activate(app);
    const buy = () => call("POST", "/orders/purchase", { body: { scheme_code: "ALPHA-R-GR", amount: "5000" } });

    const status = (await call("GET", "/terms")).body.data;
    assert.deepEqual([status.required, status.accepted, status.version, status.url], [true, false, "2026-12-01", "https://example.com/terms"]);
    assert.equal((await call("GET", "/journey")).body.data.terms.accepted, false, "the journey carries the terms status");

    const blocked = await buy();
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, "TERMS_REQUIRED");
    for (const [path, body] of [["/plans/sip", {}], ["/plans/xsip", {}], ["/mandates", {}]]) {
      assert.equal((await call("POST", path, { body })).body.code, "TERMS_REQUIRED", path);
    }
    assert.equal(nse.sent("order").length, 0);
    // Selling is never blocked by terms: it reaches normal validation instead.
    const sell = await call("POST", "/orders/redeem", { body: { scheme_code: "ALPHA-R-GR", folio_no: "F1", units: "1" } });
    assert.notEqual(sell.body.code, "TERMS_REQUIRED");

    assert.equal((await call("POST", "/terms/accept", { body: {} })).status, 400);
    assert.equal((await call("POST", "/terms/accept", { body: { version: "2025-01-01" } })).body.code, "TERMS_VERSION_CHANGED");
    const accepted = await call("POST", "/terms/accept", { body: { version: "2026-12-01" } });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.data.accepted, true);
    assert.equal((await call("POST", "/terms/accept", { body: { version: "2026-12-01" } })).status, 200, "accepting twice is harmless");
    assert.equal((await repo.findMany("acceptances", {}, { limit: 10 })).length, 1);
    assert.equal((await repo.findOne("acceptances", {})).ip_address, "127.0.0.1", "the server records the address, with no ::ffff: prefix");
    assert.equal((await buy()).status, 201);
    assert.equal((await call("GET", "/terms", { user: 2 })).body.data.accepted, false, "acceptance is per user");

    // A new version asks everyone again.
    config.termsVersion = "2027-01-01";
    assert.equal((await buy()).body.code, "TERMS_REQUIRED");
  });
});

test("opening fund pages cannot be used to hammer the outside data source", async () => {
  const { memoryRepo } = require("./helpers");
  const repo = memoryRepo();
  for (const n of [1, 2, 3, 4]) {
    await repo.insert("fundMeta", { scheme_code: `F${n}`, amfi_code: String(n), base_name: `Fund ${n}`, scheme_class: "EQUITY", plan: "REGULAR", option_type: "GROWTH", synced_at: "2026-12-01 00:00:00" });
  }
  const history = { data: [{ date: "15-12-2026", nav: "10" }, { date: "16-12-2026", nav: "11" }] };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const http = { getJson: async (url) => { calls.push(url); await gate; return history; }, getText: async () => "" };
  const service = createFundDataService({ repo, http, maxConcurrent: 2, maxPerMinute: 3, now: () => new Date("2026-12-18T06:00:00Z") });

  const running = [service.ensureHistory("F1"), service.ensureHistory("F2")];
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await service.ensureHistory("F3"), { ok: false, reason: "BUSY" }, "too many downloads at once");
  assert.equal((await repo.findOne("fundMeta", { scheme_code: "F3" })).history_failed_at ?? null, null, "being busy is not held against the fund");
  release();
  assert.deepEqual((await Promise.all(running)).map((result) => result.ok), [true, true]);

  assert.equal((await service.ensureHistory("F3")).ok, true);
  assert.deepEqual(await service.ensureHistory("F4"), { ok: false, reason: "BUSY" }, "the per-minute cap of 3");
  assert.equal((await service.ensureHistory("F4", { background: true })).ok, true, "the paced batch job is exempt");
  assert.equal(calls.length, 4);
});

test("read endpoints are rate limited per user, with a tighter cap on fund pages", async () => {
  await withApp(TEST_ENV, async ({ call, repo }) => {
    await repo.insert("schemes", { scheme_code: "A-GR", scheme_name: "A", isin: "INF2", purchase_allowed: "Y", synced_at: "2026-12-01 00:00:00" });
    await repo.insert("fundMeta", { scheme_code: "A-GR", amfi_code: "9", base_name: "A", scheme_class: "EQUITY", plan: "REGULAR", option_type: "GROWTH", history_synced_at: `${todayIso()} 00:00:00`, synced_at: "2026-12-01 00:00:00" });
    const statuses = [];
    for (let i = 0; i < 42; i += 1) statuses.push((await call("GET", "/funds/A-GR", { user: 5 })).status);
    assert.equal(statuses.slice(0, 40).every((status) => status === 200), true);
    assert.deepEqual(statuses.slice(40), [429, 429]);
    assert.equal((await call("GET", "/funds/A-GR", { user: 6 })).status, 200, "another user is unaffected");

    let limited = 0;
    for (let i = 0; i < 125; i += 1) if ((await call("GET", "/watchlist", { user: 7 })).status === 429) limited += 1;
    assert.equal(limited, 5, "120 reads a minute, the rest are refused");
  });
});

test("pruning old NSE prices keeps each fund's newest price", async () => {
  const { memoryRepo } = require("./helpers");
  const repo = memoryRepo();
  const prices = [["LIVE", "2026-12-17"], ["LIVE", "2026-10-01"], ["LIVE", "2026-06-01"], ["CLOSED", "2025-03-01"], ["CLOSED", "2025-02-01"], ["NEW", "2026-12-10"]];
  for (const [scheme_code, nav_date] of prices) await repo.insert("nav", { scheme_code, nav_date, nav: "10" });
  assert.equal(await repo.pruneNav("2026-11-01"), 3);
  assert.deepEqual((await repo.navSeries(["LIVE", "CLOSED", "NEW"], "2000-01-01")).map((row) => `${row.scheme_code} ${row.nav_date}`).sort(), [
    "CLOSED 2025-03-01", "LIVE 2026-12-17", "NEW 2026-12-10", // the old ones go; each fund keeps its newest
  ]);
});

test("the portfolio chart uses AMFI history, so past days are valued from the first day", async () => {
  await withApp(TEST_ENV, async ({ call, repo }) => {
    const today = todayIso();
    await repo.insert("orders", {
      user_id: 1, order_type: "PURCHASE", scheme_code: "AMF-GR", amount: "1000.00", all_units: "N", status: "SUBMITTED", payment_status: "SUCCESS",
      created_at: `${addDays(today, -3)} 10:00:00`, allotted_units: "100", allotted_nav: "10", allotted_amount: "1000",
    });
    await repo.insert("fundMeta", { scheme_code: "AMF-GR", amfi_code: "55", base_name: "Amf", scheme_class: "EQUITY", plan: "REGULAR", option_type: "GROWTH", history_synced_at: `${today} 00:00:00`, synced_at: "2026-12-01 00:00:00" });
    // No NSE prices were ever synced: only AMFI's history exists.
    for (const [offset, nav] of [[-10, "9.5"], [-3, "10"], [-2, "10.5"], [-1, "11"], [0, "12"]]) {
      await repo.insert("fundNav", { amfi_code: "55", nav_date: addDays(today, offset), nav });
    }
    const { points } = (await call("GET", "/portfolio/history?range=1M")).body.data;
    assert.deepEqual(points.map((point) => [point.date, point.invested, point.value]), [
      [addDays(today, -3), 1000, 1000], [addDays(today, -2), 1000, 1050], [addDays(today, -1), 1000, 1100], [today, 1000, 1200],
    ]);
  });
});
