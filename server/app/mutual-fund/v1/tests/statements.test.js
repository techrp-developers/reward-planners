/** Statements: transactions, holdings and realised gains, as JSON and CSV. No database or network. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers");
const { toCsv, cell } = require("../utils/csv");
const { matchLots, financialYear } = require("../services/statementService");

const order = (patch) => ({
  id: 0, user_id: 1, order_type: "PURCHASE", scheme_code: "ALPHA-R-GR", all_units: "N", status: "SUBMITTED", payment_status: "SUCCESS",
  amount: null, allotted_units: null, allotted_nav: null, allotted_amount: null, folio_no: null, ...patch,
});
const at = (date) => `${date} 10:00:00`;

test("CSV cells are quoted, spreadsheet formulas are defused, and numbers stay numbers", () => {
  assert.equal(cell('Say "hi", ok'), '"Say ""hi"", ok"');
  assert.equal(cell("=HYPERLINK(\"http://x\")"), "\"'=HYPERLINK(\"\"http://x\"\")\"");
  assert.equal(cell("+91 98765"), "'+91 98765");
  assert.equal(cell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(cell(-120.5), "-120.5", "a negative gain is a number, not a formula");
  assert.equal(cell(null), "");
  assert.equal(cell(Number.NaN), "");
  const csv = toCsv([{ a: "x", b: -1 }], [{ key: "a", header: "A" }, { key: "b", header: "B" }]);
  assert.equal(csv, "﻿A,B\r\nx,-1\r\n");
});

test("the financial year runs April to March", () => {
  assert.equal(financialYear("2027-03-31"), "2026-27");
  assert.equal(financialYear("2027-04-01"), "2027-28");
  assert.equal(financialYear("2026-12-01"), "2026-27");
});

test("FIFO matches the oldest purchases first and splits proceeds by units", () => {
  const { sales, warnings } = matchLots([
    order({ id: 1, created_at: at("2025-01-10"), allotted_units: "10", allotted_nav: "10", allotted_amount: "100" }),
    order({ id: 2, created_at: at("2025-03-10"), allotted_units: "10", allotted_nav: "20", allotted_amount: "200" }),
    order({ id: 3, created_at: at("2026-12-01"), order_type: "REDEMPTION", allotted_units: "15", allotted_amount: "450" }),
  ], () => "EQUITY");
  assert.deepEqual(warnings, []);
  assert.equal(sales.length, 2);
  // 15 units sold for 450 (30 each): 10 from the first lot (cost 100) and 5 from the second (cost 100).
  assert.deepEqual(sales.map((sale) => [sale.units, sale.cost, sale.proceeds, sale.gain]), [[10, 100, 300, 200], [5, 100, 150, 50]]);
  assert.deepEqual(sales.map((sale) => sale.buy_date), ["2025-01-10", "2025-03-10"]);
  assert.equal(sales[0].holding_days, 690);
  assert.equal(sales[0].period, "LONG");
  assert.equal(sales[0].financial_year, "2026-27");

  // Not equity: no short/long label is guessed.
  const debt = matchLots([
    order({ id: 1, created_at: at("2026-11-01"), allotted_units: "10", allotted_nav: "10", allotted_amount: "100" }),
    order({ id: 2, created_at: at("2026-12-01"), order_type: "REDEMPTION", allotted_units: "10", allotted_amount: "120" }),
  ], () => "DEBT");
  assert.equal(debt.sales[0].period, null);
  assert.equal(debt.sales[0].gain, 20);
});

test("selling everything, selling more than was bought, folios and switches", () => {
  const all = matchLots([
    order({ id: 1, created_at: at("2026-01-01"), allotted_units: "4", allotted_nav: "10", allotted_amount: "40" }),
    order({ id: 2, created_at: at("2026-01-02"), allotted_units: "6", allotted_nav: "10", allotted_amount: "60" }),
    order({ id: 3, created_at: at("2026-06-01"), order_type: "REDEMPTION", all_units: "Y", allotted_units: "10", allotted_amount: "150" }),
  ]);
  assert.deepEqual(all.sales.map((sale) => sale.units), [4, 6]);
  assert.equal(all.sales.reduce((sum, sale) => sum + sale.proceeds, 0), 150);

  const missing = matchLots([
    order({ id: 1, created_at: at("2026-01-01"), allotted_units: "2", allotted_nav: "10", allotted_amount: "20" }),
    order({ id: 2, created_at: at("2026-02-01"), order_type: "REDEMPTION", allotted_units: "5", allotted_amount: "60" }),
  ]);
  assert.equal(missing.sales.length, 1);
  assert.match(missing.warnings[0].message, /history may be missing/);

  // The same scheme in two folios never mixes.
  const folios = matchLots([
    order({ id: 1, created_at: at("2026-01-01"), folio_no: "F1", allotted_units: "5", allotted_nav: "10", allotted_amount: "50" }),
    order({ id: 2, created_at: at("2026-02-01"), folio_no: "F2", order_type: "REDEMPTION", allotted_units: "5", allotted_amount: "60" }),
  ]);
  assert.equal(folios.sales.length, 0);
  assert.equal(folios.warnings.length, 1);

  // A switch by units is a sale of the source and a purchase of the target; by amount it is flagged.
  const switched = matchLots([
    order({ id: 1, created_at: at("2026-01-01"), allotted_units: "10", allotted_nav: "10", allotted_amount: "100" }),
    order({ id: 2, created_at: at("2026-02-01"), order_type: "SWITCH", to_scheme_code: "BETA-R-GR", units: "4", allotted_units: "2", allotted_nav: "30", allotted_amount: "60" }),
    order({ id: 3, created_at: at("2026-03-01"), order_type: "SWITCH", to_scheme_code: "BETA-R-GR", allotted_units: "1", allotted_nav: "30", allotted_amount: "30" }),
    order({ id: 4, created_at: at("2026-04-01"), scheme_code: "BETA-R-GR", order_type: "REDEMPTION", allotted_units: "3", allotted_amount: "120" }),
  ]);
  assert.deepEqual(switched.sales.map((sale) => [sale.scheme_code, sale.units, sale.cost, sale.proceeds]), [
    // Selling 3 units of BETA draws on two separate switch-in lots (2 units at 30, 1 unit at 30),
    // so it shows as two rows whose proceeds (120) split by units: 80 and 40.
    ["ALPHA-R-GR", 4, 40, 60], ["BETA-R-GR", 2, 60, 80], ["BETA-R-GR", 1, 30, 40],
  ]);
  assert.equal(switched.warnings.length, 1);
  assert.match(switched.warnings[0].message, /placed by amount/);
});

async function withStatements(run) {
  const app = await startApp();
  try {
    const { repo } = app;
    await repo.insert("schemes", { scheme_code: "ALPHA-R-GR", scheme_name: "Alpha Bluechip Fund", isin: "INF000A00002", purchase_allowed: "Y", synced_at: "2026-12-01 00:00:00" });
    await repo.insert("schemes", { scheme_code: "BETA-R-GR", scheme_name: "Beta, \"Liquid\" Fund", isin: "INF000B00002", purchase_allowed: "Y", synced_at: "2026-12-01 00:00:00" });
    await repo.insert("fundMeta", { scheme_code: "ALPHA-R-GR", amfi_code: "1", base_name: "Alpha Bluechip Fund", scheme_class: "EQUITY", plan: "REGULAR", option_type: "GROWTH", synced_at: "2026-12-01 00:00:00" });
    await repo.insert("fundMeta", { scheme_code: "BETA-R-GR", amfi_code: "2", base_name: "Beta Liquid Fund", scheme_class: "DEBT", plan: "REGULAR", option_type: "GROWTH", synced_at: "2026-12-01 00:00:00" });
    const add = (patch) => repo.insert("orders", order({ id: undefined, ...patch }));
    await add({ created_at: at("2025-01-10"), allotted_units: "10", allotted_nav: "10", allotted_amount: "100" });
    await add({ created_at: at("2025-03-10"), allotted_units: "10", allotted_nav: "20", allotted_amount: "200" });
    await add({ created_at: at("2026-10-01"), allotted_units: "5", allotted_nav: "40", allotted_amount: "200" });
    await add({ created_at: at("2026-12-01"), order_type: "REDEMPTION", allotted_units: "15", allotted_amount: "450" });
    await add({ created_at: at("2026-12-10"), order_type: "REDEMPTION", allotted_units: "10", allotted_amount: "500" });
    await add({ created_at: at("2026-12-15"), scheme_code: "BETA-R-GR", allotted_units: "3", allotted_nav: "50", allotted_amount: "150" });
    await add({ created_at: at("2026-12-16"), allotted_units: null }); // not allotted: in no statement
    await add({ user_id: 2, created_at: at("2026-12-01"), allotted_units: "99", allotted_nav: "10", allotted_amount: "990" });
    await run(app);
  } finally { await app.close(); }
}

async function raw(app, path, user = 1) {
  const response = await fetch(`${app.origin}${path}`, { headers: { "x-user": String(user) } });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

test("the transaction statement lists allotted orders in a date range, for this user only", async () => {
  await withStatements(async ({ call }) => {
    const { rows, from, to, note } = (await call("GET", "/statements/transactions?from=2025-01-01&to=2026-12-31")).body.data;
    assert.deepEqual([from, to], ["2025-01-01", "2026-12-31"]);
    assert.deepEqual(rows.map((row) => [row.date, row.type, row.units]), [
      ["2025-01-10", "PURCHASE", 10], ["2025-03-10", "PURCHASE", 10], ["2026-10-01", "PURCHASE", 5],
      ["2026-12-01", "REDEMPTION", 15], ["2026-12-10", "REDEMPTION", 10], ["2026-12-15", "PURCHASE", 3],
    ]);
    assert.equal(rows[0].scheme_name, "Alpha Bluechip Fund");
    assert.match(note, /Not tax advice/);
    const narrow = (await call("GET", "/statements/transactions?from=2026-12-01&to=2026-12-10")).body.data.rows;
    assert.equal(narrow.length, 2);
    assert.equal((await call("GET", "/statements/transactions?from=2025-01-01&to=2026-12-31", { user: 3 })).body.data.rows.length, 0);

    for (const bad of ["from=2026-13-01", "from=2026-12-31&to=2026-01-01", "from=2015-01-01&to=2026-12-31", "to=soon"]) {
      assert.equal((await call("GET", `/statements/transactions?${bad}`)).status, 400, bad);
    }
    assert.equal((await call("GET", "/statements/transactions", { user: 0 })).status, 401);
  });
});

test("realised gains follow FIFO by financial year and label short and long term for equity only", async () => {
  await withStatements(async ({ call }) => {
    const { summary, rows, warnings } = (await call("GET", "/statements/gains")).body.data;
    assert.deepEqual(warnings, []);
    // 10 sold at 30 from the 2025-01 lot (cost 100) and 5 from the 2025-03 lot (cost 100), then 5 more of
    // that lot (cost 100) and 5 from the 2026-10 lot (cost 200) for 500: 250 each.
    assert.deepEqual(summary, [{
      financial_year: "2026-27", cost: 500, proceeds: 950, gain: 450, short_term_equity_gain: 50, long_term_equity_gain: 400,
    }]);
    assert.deepEqual(rows.map((row) => [row.buy_date, row.units, row.gain, row.period]), [
      ["2025-01-10", 10, 200, "LONG"], ["2025-03-10", 5, 50, "LONG"], ["2025-03-10", 5, 150, "LONG"], ["2026-10-01", 5, 50, "SHORT"],
    ]);
    assert.equal((await call("GET", "/statements/gains?fy=2025-26")).body.data.rows.length, 0);
    assert.equal((await call("GET", "/statements/gains?fy=2026-27")).body.data.rows.length, 4);
    assert.equal((await call("GET", "/statements/gains?fy=2026")).status, 400);
  });
});

test("statements download as CSV with safe headers, and holdings are priced from stored NAVs", async () => {
  await withStatements(async (app) => {
    await app.repo.insert("nav", { scheme_code: "BETA-R-GR", nav_date: "2026-12-17", nav: "60" });
    const csv = await raw(app, "/statements/holdings?format=csv");
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type"), /text\/csv/);
    assert.match(csv.headers.get("content-disposition"), /attachment; filename="mf-holdings\.csv"/);
    assert.equal(csv.headers.get("cache-control"), "no-store");
    const [header, line, ...rest] = csv.text.replace(/^﻿/, "").trim().split("\r\n");
    assert.equal(header, "Scheme,Scheme code,Folio,Units,Average NAV,Invested (INR),Current NAV,NAV date,Current value (INR),Gain (INR),Gain %");
    assert.equal(rest.length, 0);
    // The scheme name has a comma and quotes, so it is quoted: 3 units bought for 150, now 60 each.
    assert.equal(line, '"Beta, ""Liquid"" Fund",BETA-R-GR,,3,50,150,60,2026-12-17,180,30,20');

    const transactions = await raw(app, "/statements/transactions?from=2026-12-01&to=2026-12-31&format=csv");
    assert.match(transactions.headers.get("content-disposition"), /mf-transactions\.csv/);
    assert.equal(transactions.text.trim().split("\r\n").length, 4);
    const gains = await raw(app, "/statements/gains?format=csv");
    assert.match(gains.text, /Financial year,Scheme,Folio,Buy date,Sell date,Units,Cost \(INR\),Proceeds \(INR\),Gain \(INR\),Holding days,Period \(equity only\)/);
    assert.equal((await raw(app, "/statements/holdings?format=csv", 0)).status, 401);
  });
});
