/**
 * Runs the real migration and SQL repository against MySQL / MariaDB.
 *
 *   npm run test:mf:db
 *
 * It creates a new, uniquely named database, uses only that database, and drops
 * it afterwards. It runs only against a local server and is skipped otherwise.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const mysql = require("mysql2/promise");

require("dotenv").config({ path: path.join(__dirname, "../../../../.env"), quiet: true });

const { createRepository } = require("../models/repository");
const { startApp, activate, fatcaInput, uccInput } = require("./helpers");
const { todayIso, addDays } = require("../utils/dates");
const { NseError } = require("../utils/errors");

const host = process.env.DB_HOST || "localhost";
const isLocal = ["localhost", "127.0.0.1", "::1"].includes(host);
const server = {
  host, port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "", connectTimeout: 4000,
};

test("migration and SQL repository work end to end", { skip: isLocal ? false : "DB_HOST is not local" }, async (t) => {
  let admin;
  try {
    admin = await mysql.createConnection(server);
  } catch (error) {
    t.skip(`No local database server (${error.code})`);
    return;
  }
  const database = `mf_scratch_test_${crypto.randomBytes(5).toString("hex")}`;
  // No IF NOT EXISTS: this fails rather than ever reusing an existing database.
  await admin.query(`CREATE DATABASE \`${database}\``);
  const pool = mysql.createPool({ ...server, database, dateStrings: true, charset: "utf8mb4", connectionLimit: 5 });
  let app;
  const quiet = console.error;

  try {
    const sql = ["20261201_01_mf_nse_invest.sql", "20261216_01_mf_nav.sql", "20261218_01_mf_funds.sql", "20261219_01_mf_sip_rules_and_terms.sql", "20261220_01_mf_calendar.sql"]
      .map((name) => fs.readFileSync(path.join(__dirname, "../../../../migrations", name), "utf8"))
      .join("\n")
      .replace(/^\s*--.*$/gm, "");
    for (const statement of sql.split(";").map((part) => part.trim()).filter(Boolean)) await pool.query(statement);

    const repo = createRepository(pool);
    app = await startApp(undefined, { repo });
    const { call, nse, services } = app;
    console.error = () => {};
    const expectStatus = async (status, ...args) => {
      const response = await call(...args);
      assert.equal(response.status, status, `${args[0]} ${args[1]}: ${JSON.stringify(response.body)}`);
      return response.body.data;
    };

    // Onboarding: every investor and bank column.
    await activate(app, 1);
    await expectStatus(200, "POST", "/onboarding/fatca", { body: fatcaInput });
    await expectStatus(200, "POST", "/onboarding/consent", { body: { consent: true } });
    assert.equal((await expectStatus(200, "GET", "/journey")).ready_to_invest, true);
    const duplicatePan = await call("POST", "/onboarding/ucc", { user: 2, body: uccInput() });
    assert.equal(duplicatePan.body.code, "PAN_ALREADY_REGISTERED", "the real unique key must be enforced");

    nse.on("clientBank", (body) => ({ bank_dtl: [{ ...body.bank_dtl[0], status: "SUCCESS" }] }));
    const extra = await expectStatus(201, "POST", "/banks", { body: { account_type: "SB", account_no: "55555555555", ifsc: "HDFC0000001" } });
    await expectStatus(200, "DELETE", `/banks/${extra.id}`);
    await expectStatus(201, "POST", "/banks", { body: { account_type: "SB", account_no: "55555555555", ifsc: "HDFC0000001" } });
    const banks = await expectStatus(200, "GET", "/banks");
    assert.equal(banks.length, 2);
    const bankId = banks.at(-1).id;

    // Orders: real unique key under concurrency, then refresh and payment.
    const key = "db-idempotency-123";
    const body = { scheme_code: "AXBDGP-GR", amount: "5000.50" };
    const both = await Promise.all([1, 2].map(() => call("POST", "/orders/purchase", { key, body })));
    assert.equal(nse.sent("order").length, 1, JSON.stringify(both));
    const [order] = await expectStatus(200, "GET", "/orders");
    assert.equal(order.amount, "5000.50");
    assert.ok(order.created_at);

    nse.on("payment", { status: "success", basket_id: "B1" });
    const payments = await Promise.all([1, 2].map(() => call("POST", "/payments", {
      body: { payment_mode: "UPI", order_ids: [order.id], bank_id: bankId, vpa: "a@upi" },
    })));
    assert.deepEqual(payments.map((response) => response.status).sort(), [201, 409]);
    const paid = payments.find((response) => response.status === 201).body.data;
    const callback = new URL(nse.sent("payment")[0].body.callback_url).pathname.replace("/v1/mf", "");
    nse.on("upiStatus", { client_code: "RP00000001", order_amount: "5000.50", status: "SUCCESS" });
    await call("POST", callback, { user: 0, body: { nse_upi_ref_no: "UPI1" } });
    assert.equal((await expectStatus(200, "GET", `/payments/${paid.id}`)).status, "SUCCESS");

    nse.on("orderStatus", nse.report([{ client_code: "RP00000001", order_id: order.order_id, order_status: "VALID" }]));
    nse.on("allotments", nse.report([{ clientcode: "RP00000001", orderno: order.order_id, allottednav: "10.5", allottedqty: "476.2381", allotmentamt: "5000.50" }]));
    assert.equal((await expectStatus(200, "POST", `/orders/${order.id}/refresh`)).allotted_units, "476.2381");

    await expectStatus(201, "POST", "/orders/redeem", { body: { scheme_code: "A-GR", folio_no: "F1", units: "1.125" } });
    await expectStatus(201, "POST", "/orders/switch", { body: { from_scheme_code: "A-GR", to_scheme_code: "B-GR", folio_no: "F1", all_units: "Y" } });
    nse.on("order", () => { throw new NseError("timeout", { outcomeUnknown: true }); });
    await expectStatus(202, "POST", "/orders/purchase", { body });

    // Mandates and every plan type.
    const mandate = await expectStatus(201, "POST", "/mandates", {
      body: { bank_id: bankId, mandate_type: "E", amount: "10000", start_date: todayIso(), end_date: addDays(todayIso(), 900) },
    });
    nse.on("mandateStatus", nse.report([{ clientCode: "RP00000001", mandateId: mandate.mandate_id, status: "APPROVED", umrnNo: "UMRN1" }]));
    assert.equal((await expectStatus(200, "POST", `/mandates/${mandate.id}/refresh`)).status, "APPROVED");

    const plan = { scheme_code: "A-GR", amc_code: "AXF", amount: "2000", frequency: "MONTHLY", start_date: addDays(todayIso(), 10), installments: 12, mandate_id: mandate.id };
    const xsip = await expectStatus(201, "POST", "/plans/xsip", { body: plan });
    await expectStatus(201, "POST", "/plans/sip", { body: plan });
    await expectStatus(201, "POST", `/plans/${xsip.id}/topup`, {
      body: { topup_amount: "500", start_date: addDays(todayIso(), 40), end_date: addDays(todayIso(), 400) },
    });
    const transfer = { frequency: "MONTHLY", start_date: addDays(todayIso(), 10), installments: 6, units: "2.5", folio_no: "F1" };
    await expectStatus(201, "POST", "/plans/stp", { body: { ...transfer, from_scheme_code: "A-GR", to_scheme_code: "B-GR" } });
    await expectStatus(201, "POST", "/plans/swp", { body: { ...transfer, scheme_code: "A-GR", bank_id: bankId } });
    assert.equal((await expectStatus(200, "POST", `/plans/${xsip.id}/cancel`, { body: { reason_code: "01" } })).status, "CANCEL_REQUESTED");
    assert.equal((await expectStatus(200, "GET", "/plans")).length, 5);

    // Scheme master: real upsert and search SQL, including LIKE wildcards.
    nse.on("masterDownload", "Scheme Code|Scheme Name|AMC Code|Purchase Allowed\nA-GR|Alpha 100% Fund|AXF|Y\nB-GR|Beta Fund|AXF|N\n");
    await services.schemes.sync();
    await services.schemes.sync();
    assert.equal((await expectStatus(200, "GET", "/schemes?amc_code=AXF")).length, 2);
    assert.deepEqual((await expectStatus(200, "GET", "/schemes?search=100%25")).map((row) => row.scheme_code), ["A-GR"]);
    assert.equal((await expectStatus(200, "GET", "/schemes?search=_&limit=1&offset=0")).length, 0);

    // Fund discovery, SIP rules, terms and retention: the real SQL, not the in-memory copy.
    const stamp = "2026-12-01 00:00:00";
    await repo.insert("schemes", { scheme_code: "A-GR-L1", scheme_name: "Alpha 100% Fund (high ticket)", purchase_allowed: "Y", synced_at: stamp });
    const alpha = { amfi_code: "1", isin: "INF1", fund_house: "Alpha MF", category: "Large Cap Fund", scheme_class: "EQUITY", base_name: "Alpha Fund", plan: "REGULAR", option_type: "GROWTH", synced_at: stamp };
    const metas = [{ scheme_code: "A-GR", ...alpha }, { scheme_code: "A-GR-L1", ...alpha }, { scheme_code: "B-GR", ...alpha, amfi_code: "2", base_name: "Beta Fund", plan: "DIRECT" }];
    await repo.upsertFundMeta(metas);
    await repo.upsertFundMeta(metas);
    assert.equal((await repo.findMany("fundMeta", { amfi_code: ["1", "2"] }, { limit: 20 })).length, 3, "upserting twice adds nothing");
    await repo.upsertFundReturns({ amfi_code: "1", latest_nav: 12.5, latest_nav_date: "2026-12-17", history_start: "2023-01-01", return_1y: 10.5, computed_at: stamp });
    await repo.upsertFundReturns({ amfi_code: "1", latest_nav: 12.5, latest_nav_date: "2026-12-17", history_start: "2023-01-01", return_1y: 10.5, computed_at: stamp });
    const listed = await repo.listFunds({ plan: "REGULAR", option: "GROWTH", purchasable: true }, { sort: "return_1y", order: "desc" });
    assert.deepEqual([listed.total, listed.rows.map((row) => row.scheme_code)], [1, ["A-GR"]], "the -L1 copy and the non-purchasable fund are hidden");
    assert.equal(Number(listed.rows[0].return_1y), 10.5);
    assert.equal((await repo.listFunds({ plan: "DIRECT" }, {})).total, 1);
    assert.deepEqual((await repo.fundCategories({ plan: "REGULAR", option: "GROWTH" })).map((row) => [row.category, row.funds]), [["Large Cap Fund", 1]]);
    assert.equal((await repo.fundVariants("Alpha Fund", "Alpha MF")).length, 1);
    assert.equal((await repo.fundsByCodes(["A-GR", "B-GR"])).length, 2);
    assert.equal((await repo.fundByCode("A-GR")).base_name, "Alpha Fund");
    await repo.upsertFundNavs([{ amfi_code: "1", nav_date: "2026-12-16", nav: "12" }, { amfi_code: "1", nav_date: "2026-12-17", nav: "12.5" }]);
    await repo.upsertFundNavs([{ amfi_code: "1", nav_date: "2026-12-17", nav: "12.6" }]);
    assert.deepEqual((await repo.fundNavSeries("1")).map((row) => [row.nav_date, Number(row.nav)]), [["2026-12-16", 12], ["2026-12-17", 12.6]]);

    // Injection attempts against the real database: the text is only ever data, and sort names are an allow-list.
    const injected = await call("GET", `/funds?plan=ALL&option=ALL&search=${encodeURIComponent("' OR '1'='1")}`);
    assert.equal(injected.body.data.total, 0);
    assert.equal((await call("GET", `/funds?sort=${encodeURIComponent("name; DROP TABLE mf_orders; --")}`)).status, 400);
    assert.equal((await call("GET", `/schemes?search=${encodeURIComponent("x' UNION SELECT scheme_code FROM mf_investors -- ")}`)).body.data.length, 0);
    assert.ok((await repo.findMany("orders", { user_id: 1 }, { limit: 5 })).length >= 1, "the orders table is intact");

    const rule = { scheme_code: "A-GR", frequency: "MONTHLY", txn_mode: "DP", dates: "1,2", status: 1, min_amount: 1000, max_amount: null, multiplier: 1, min_installments: 6, max_installments: null, pause_flag: "Y", synced_at: stamp };
    await repo.upsertSipRules([rule]);
    await repo.upsertSipRules([{ ...rule, min_amount: 2000 }]);
    const stored = await repo.sipRulesFor("A-GR");
    assert.deepEqual([stored.length, Number(stored[0].min_amount)], [1, 2000], "a re-sync updates the rule instead of duplicating it");

    await repo.insert("acceptances", { user_id: 1, document: "TERMS_AND_RISK", version: "v1" });
    await assert.rejects(repo.insert("acceptances", { user_id: 1, document: "TERMS_AND_RISK", version: "v1" }), { code: "ER_DUP_ENTRY" });
    await repo.insert("watchlist", { user_id: 1, scheme_code: "A-GR" });
    assert.equal(await repo.remove("watchlist", { user_id: 1, scheme_code: "A-GR" }), 1);
    assert.equal(await repo.remove("watchlist", { user_id: 1, scheme_code: "A-GR" }), 0);

    assert.ok((await repo.countByStatus("investors")).ACTIVE >= 1);
    assert.ok((await repo.changedSince("investors", "2000-01-01 00:00:00", 5)).length >= 1);

    // Retention: old prices go, each fund keeps its newest, even when that is old.
    await repo.upsertNavs([
      { scheme_code: "LIVE", nav_date: "2026-12-17", nav: "10" }, { scheme_code: "LIVE", nav_date: "2026-06-01", nav: "9" },
      { scheme_code: "LIVE", nav_date: "2026-05-01", nav: "8" }, { scheme_code: "SHUT", nav_date: "2025-03-01", nav: "7" },
      { scheme_code: "SHUT", nav_date: "2025-02-01", nav: "6" },
    ]);
    assert.equal(await repo.pruneNav("2026-09-01"), 3);
    assert.deepEqual((await repo.navSeries(["LIVE", "SHUT"], "2000-01-01")).map((row) => `${row.scheme_code} ${row.nav_date}`).sort(), ["LIVE 2026-12-17", "SHUT 2025-03-01"]);
  } finally {
    console.error = quiet;
    if (app) await app.close();
    await pool.end();
    await admin.query(`DROP DATABASE \`${database}\``);
    await admin.end();
  }
});
