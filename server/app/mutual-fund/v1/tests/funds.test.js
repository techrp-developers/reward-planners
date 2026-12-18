/** Fund discovery: AMFI data, returns, explore, watchlist, calculators, activity. No network. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers");
const { parseAmfiFile, parseHistory, computeReturns, amfiDate, dmyDate } = require("../utils/fundData");
const { sip, lumpsum, goal } = require("../services/toolsService");
const { createPublicHttp } = require("../utils/publicHttp");
const { todayIso, addDays } = require("../utils/dates");

const AMFI = [
  "Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date",
  " ",
  "Open Ended Schemes(Equity Scheme - Large Cap Fund)",
  " ",
  "Alpha Mutual Fund",
  " ",
  "1001;INF000A00001;-;Alpha Bluechip Fund;Direct Plan;Growth Option;250.5000;17-Dec-2026",
  "1002;INF000A00002;-;Alpha Bluechip Fund;Regular Plan;Growth Option;230.0000;17-Dec-2026",
  "1003;INF000A00003;INF000A00033;Alpha Bluechip Fund;Direct Plan;IDCW Option;20.0000;17-Dec-2026",
  " ",
  "Open Ended Schemes(Debt Scheme - Liquid Fund)",
  " ",
  "Beta Mutual Fund",
  " ",
  "2001;INF000B00001;-;Beta Liquid Fund;Direct Plan;Growth Option;1500.0000;17-Dec-2026",
  "",
].join("\r\n");

/** Daily NAVs that compound at exactly 10% a year, newest first like mfapi.in sends them. */
function history(startIso, endIso, annual = 0.1) {
  const day = (iso) => Date.parse(`${iso}T00:00:00Z`) / 86400000;
  const out = [];
  for (let d = day(endIso); d >= day(startIso); d -= 1) {
    const iso = new Date(d * 86400000).toISOString().slice(0, 10);
    const nav = 100 * (1 + annual) ** ((d - day(startIso)) / 365);
    out.push({ date: iso.split("-").reverse().join("-"), nav: nav.toFixed(5) });
  }
  return { meta: { scheme_code: 1001 }, data: out };
}

const nseScheme = (code, isin, extra = {}) => ({
  scheme_code: code, scheme_name: code, isin, purchase_allowed: "Y", redemption_allowed: "Y",
  min_purchase_amount: "500.00", synced_at: "2026-12-01 00:00:00", ...extra,
});

async function withFunds(run) {
  const app = await startApp();
  try {
    for (const row of [
      nseScheme("ALPHA-D-GR", "INF000A00001", { min_purchase_amount: "1000.00" }),
      nseScheme("ALPHA-D-GR-L1", "INF000A00001", { min_purchase_amount: "200000.00" }),
      nseScheme("ALPHA-R-GR", "INF000A00002"),
      nseScheme("ALPHA-D-IDCW", "INF000A00033"),
      nseScheme("BETA-D-GR", "INF000B00001"),
      nseScheme("NOMATCH-GR", "INF999Z99999"),
    ]) await app.repo.insert("schemes", row);
    app.http.on("NAVAll.txt", AMFI);
    await app.services.fundData.syncFunds();
    await run(app);
  } finally { await app.close(); }
}

test("AMFI's file is read for category, house, plan and option; a changed layout is refused", () => {
  const entries = parseAmfiFile(AMFI);
  assert.equal(entries.length, 4);
  assert.deepEqual(entries[0], {
    amfi_code: "1001", isin: "INF000A00001", isin_reinvest: null, base_name: "Alpha Bluechip Fund", plan: "DIRECT",
    option_type: "GROWTH", nav: 250.5, nav_date: "2026-12-17", fund_house: "Alpha Mutual Fund", category: "Large Cap Fund", scheme_class: "EQUITY",
  });
  assert.equal(entries[2].isin_reinvest, "INF000A00033");
  assert.equal(entries[2].option_type, "IDCW");
  assert.equal(entries[3].scheme_class, "DEBT");
  assert.equal(entries[3].fund_house, "Beta Mutual Fund");
  assert.throws(() => parseAmfiFile("1;2;3\n4;5;6"), /Unrecognised AMFI file layout/);
  assert.throws(() => parseAmfiFile(""), /Unrecognised AMFI file layout/);
  assert.equal(amfiDate("07-Jan-2026"), "2026-01-07");
  assert.equal(amfiDate("2026-01-07"), null);
  assert.equal(dmyDate("07-01-2026"), "2026-01-07");
});

test("returns are exact, annualised after a year, and never stretched past the history", () => {
  const series = parseHistory(history("2023-01-01", "2026-12-17"));
  assert.equal(series[0].nav_date, "2023-01-01"); // sorted oldest first
  const returns = computeReturns(series);
  assert.equal(returns.return_1y, 10);
  assert.equal(returns.return_3y, 10); // annualised, not 33%
  assert.equal(returns.return_5y, null); // history is shorter than five years
  assert.ok(returns.return_1m > 0.7 && returns.return_1m < 0.9);
  assert.equal(returns.history_start, "2023-01-01");
  assert.equal(computeReturns([]), null);
  assert.equal(computeReturns(parseHistory(history("2026-11-01", "2026-12-17"))).return_1y, null);
  assert.throws(() => parseHistory({ nope: 1 }), /Unrecognised history reply/);
});

test("sync matches funds to NSE by ISIN, hides -L1 duplicates and lists Direct Growth by default", async () => {
  await withFunds(async ({ call, services, repo }) => {
    assert.equal((await repo.findMany("fundMeta", {}, { limit: 50 })).length, 5);
    const again = await services.fundData.syncFunds();
    assert.deepEqual([again.matched, again.unmatched], [5, 1]);

    // A distributor sells Regular plans, so that is the default; Direct is one query away.
    const regular = (await call("GET", "/funds")).body.data;
    assert.deepEqual(regular.funds.map((fund) => fund.scheme_code), ["ALPHA-R-GR"]);
    const direct = (await call("GET", "/funds?plan=DIRECT")).body.data;
    assert.equal(direct.total, 2);
    assert.deepEqual(direct.funds.map((fund) => fund.scheme_code), ["ALPHA-D-GR", "BETA-D-GR"]);
    assert.equal(direct.funds[0].min_purchase_amount, 1000); // the ordinary code, not the -L1 one
    assert.deepEqual(direct.funds[0].returns, { "1m": null, "3m": null, "6m": null, "1y": null, "3y": null, "5y": null });

    assert.equal((await call("GET", "/funds?plan=ALL&option=ALL")).body.data.total, 4);
    assert.deepEqual((await call("GET", "/funds?class=DEBT&plan=DIRECT")).body.data.funds.map((fund) => fund.name), ["Beta Liquid Fund"]);
    assert.equal((await call("GET", "/funds?search=bluechip&plan=ALL&option=ALL")).body.data.total, 3);
    assert.equal((await call("GET", "/funds?search=%25")).body.data.total, 0, "% is a literal, not a wildcard");

    assert.deepEqual((await call("GET", "/funds/categories")).body.data.map((item) => [item.scheme_class, item.funds]), [["EQUITY", 1]]);
    const categories = (await call("GET", "/funds/categories?plan=DIRECT")).body.data;
    assert.deepEqual(categories.map((item) => [item.scheme_class, item.funds]), [["EQUITY", 1], ["DEBT", 1]]);
    assert.deepEqual(categories[0].categories, [{ category: "Large Cap Fund", funds: 1 }]);

    for (const bad of ["sort=price", "class=GOLD", "plan=X", "order=up"]) {
      assert.equal((await call("GET", `/funds?${bad}`)).status, 400, bad);
    }
    assert.equal((await call("GET", "/funds", { user: 0 })).status, 401);
  });
});

test("opening a fund loads its history once, shows returns and plan variants, and survives a dead source", async () => {
  await withFunds(async ({ call, http, repo }) => {
    http.on("/mf/1001", history("2023-01-01", "2026-12-17"));
    const fund = (await call("GET", "/funds/ALPHA-D-GR")).body.data;
    assert.equal(fund.returns["1y"], 10);
    assert.equal(fund.returns["3y"], 10);
    assert.equal(fund.has_history, true);
    assert.equal(fund.nav_date, "2026-12-17");
    // 100 compounding at 10% a year for the 3.96 years of the fake history.
    assert.ok(fund.nav > 145 && fund.nav < 147, `latest NAV comes from the stored history: ${fund.nav}`);
    assert.equal(fund.history_start, "2023-01-01");
    assert.deepEqual(fund.variants.map((variant) => `${variant.plan}/${variant.option}`).sort(), ["DIRECT/IDCW", "REGULAR/GROWTH"]);
    assert.ok(fund.unavailable.includes("expense_ratio"));

    const downloads = () => http.calls.filter((url) => url.includes("/mf/1001")).length;
    assert.equal(downloads(), 1);
    await call("GET", "/funds/ALPHA-D-GR");
    assert.equal(downloads(), 1, "history is not downloaded again the same day");
    assert.equal((await repo.fundNavSeries("1001")).length > 1000, true);

    // The source is down: the page still opens, and the failure is not retried at once.
    http.on("/mf/2001", new Error("source down"));
    const beta = await call("GET", "/funds/BETA-D-GR");
    assert.equal(beta.status, 200);
    assert.equal(beta.body.data.has_history, false);
    await call("GET", "/funds/BETA-D-GR");
    assert.equal(http.calls.filter((url) => url.includes("/mf/2001")).length, 1);

    assert.equal((await call("GET", "/funds/NOPE")).status, 404);
  });
});

test("sorting, shelves and comparison use stored returns", async () => {
  await withFunds(async ({ call, http }) => {
    http.on("/mf/1001", history("2023-01-01", "2026-12-17", 0.1));
    http.on("/mf/2001", history("2023-01-01", "2026-12-17", 0.05));
    await call("GET", "/funds/ALPHA-D-GR");
    await call("GET", "/funds/BETA-D-GR");

    const byReturn = (await call("GET", "/funds?plan=ALL&option=ALL&sort=return_3y")).body.data.funds;
    assert.deepEqual(byReturn.slice(0, 2).map((fund) => fund.scheme_code), ["ALPHA-D-GR", "BETA-D-GR"]);
    assert.equal(byReturn[2].returns["3y"], null, "funds without history sort last");
    const ascending = (await call("GET", "/funds?plan=DIRECT&sort=return_3y&order=asc")).body.data.funds;
    assert.equal(ascending[0].scheme_code, "BETA-D-GR");

    const shelves = (await call("GET", "/funds/collections?plan=DIRECT")).body.data;
    assert.deepEqual(shelves.map((shelf) => shelf.key), ["equity_1y", "equity_3y", "debt_1y"]);
    assert.equal(shelves[0].funds[0].scheme_code, "ALPHA-D-GR");

    const compared = (await call("GET", "/funds/compare?codes=ALPHA-D-GR,BETA-D-GR")).body.data;
    assert.deepEqual(compared.map((fund) => fund.returns["1y"]), [10, 5]);
    assert.equal((await call("GET", "/funds/compare?codes=ALPHA-D-GR")).status, 400);
    assert.equal((await call("GET", "/funds/compare?codes=ALPHA-D-GR,NOPE")).status, 404);
    assert.equal((await call("GET", "/funds/compare?codes=A,B,C,D,E")).status, 400);
  });
});

test("the price chart uses the full AMFI history once a fund has it", async () => {
  await withFunds(async ({ call, http }) => {
    http.on("/mf/1001", history("2023-01-01", todayIso()));
    const chart = (await call("GET", "/schemes/ALPHA-D-GR/nav?range=1Y")).body.data;
    assert.equal(chart.coverage.source, "AMFI");
    assert.ok(chart.points.length > 300 && chart.points.length <= 366);
    assert.equal(chart.change.percent > 9 && chart.change.percent < 11, true);
    const none = (await call("GET", "/schemes/NOMATCH-GR/nav")).body.data;
    assert.equal(none.coverage.source, "NSE");
  });
});

test("the backfill job loads Direct Growth funds that have no history and reports failures", async () => {
  await withFunds(async ({ services, http, repo }) => {
    http.on("/mf/1001", history("2023-01-01", "2026-12-17"));
    http.on("/mf/2001", new Error("source down"));
    const quick = { limit: 10, plan: "DIRECT", sleep: async () => {} };
    assert.deepEqual(await services.fundData.backfill(quick), { loaded: 1, failed: 1, left_for_next_run: 0, stopped_early: false });
    assert.equal((await repo.fundNavSeries("1001")).length > 1000, true);
    // Carrying on: the loaded fund is skipped, the failed one waits out its cool-down.
    assert.deepEqual(await services.fundData.backfill(quick), { loaded: 0, failed: 1, left_for_next_run: 0, stopped_early: false });
  });
});

test("a throttled source pauses the backfill and retries, and is not held against the fund", async () => {
  await withFunds(async ({ services, http, repo }) => {
    let calls = 0;
    http.on("/mf/1001", () => {
      calls += 1;
      if (calls <= 2) throw Object.assign(new Error("slow down"), { response: { status: 429 } });
      return history("2023-01-01", "2026-12-17");
    });
    http.on("/mf/2001", history("2023-01-01", "2026-12-17"));
    const waits = [];
    const result = await services.fundData.backfill({ limit: 10, plan: "DIRECT", concurrency: 1, pauseMs: 1000, sleep: async (ms) => { waits.push(ms); } });
    assert.deepEqual(result, { loaded: 2, failed: 0, left_for_next_run: 0, stopped_early: false });
    assert.ok(waits.includes(1000) && waits.includes(2000), "each pause is longer than the last");
    assert.equal((await repo.findOne("fundMeta", { scheme_code: "ALPHA-D-GR" })).history_failed_at, null);

    // A source that never recovers stops the run instead of hammering it.
    const never = await startApp();
    try {
      await never.repo.insert("schemes", nseScheme("Z-D-GR", "INF000A00001"));
      never.http.on("NAVAll.txt", AMFI);
      await never.services.fundData.syncFunds();
      never.http.on("/mf/", () => { throw Object.assign(new Error("slow down"), { response: { status: 429 } }); });
      const stopped = await never.services.fundData.backfill({ limit: 5, plan: "DIRECT", concurrency: 1, maxPauses: 2, sleep: async () => {} });
      assert.equal(stopped.stopped_early, true);
      assert.equal(stopped.loaded, 0);
      assert.ok(stopped.left_for_next_run >= 1);
    } finally { await never.close(); }
  });
});

test("the daily sync adds today's NAV to funds whose history is stored", async () => {
  await withFunds(async ({ call, http, services, repo }) => {
    http.on("/mf/1001", history("2023-01-01", "2026-12-16"));
    await call("GET", "/funds/ALPHA-D-GR");
    const before = (await repo.fundNavSeries("1001")).length;
    const result = await services.fundData.syncFunds(); // AMFI's file says 250.5 on 2026-12-17
    assert.equal(result.navs_appended, 1);
    const series = await repo.fundNavSeries("1001");
    assert.equal(series.length, before + 1);
    assert.deepEqual(series.at(-1), { nav_date: "2026-12-17", nav: 250.5 });
  });
});

test("a watchlist is private, idempotent and checks the fund exists", async () => {
  await withFunds(async ({ call }) => {
    assert.equal((await call("POST", "/watchlist", { body: { scheme_code: "ALPHA-D-GR" } })).status, 201);
    assert.equal((await call("POST", "/watchlist", { body: { scheme_code: "ALPHA-D-GR" } })).status, 201);
    await call("POST", "/watchlist", { body: { scheme_code: "BETA-D-GR" } });
    assert.deepEqual((await call("GET", "/watchlist")).body.data.map((fund) => fund.scheme_code), ["BETA-D-GR", "ALPHA-D-GR"]);
    assert.deepEqual((await call("GET", "/watchlist", { user: 2 })).body.data, []);
    assert.equal((await call("POST", "/watchlist", { body: { scheme_code: "NOPE" } })).status, 404);
    assert.equal((await call("POST", "/watchlist", { body: {} })).status, 400);
    await call("DELETE", "/watchlist/ALPHA-D-GR");
    assert.deepEqual((await call("GET", "/watchlist")).body.data.map((fund) => fund.scheme_code), ["BETA-D-GR"]);
    assert.equal((await call("DELETE", "/watchlist/ALPHA-D-GR", { user: 2 })).status, 200, "removing something absent is harmless");
    assert.equal((await call("GET", "/watchlist")).body.data.length, 1, "another user's removal changed nothing");
  });
});

test("calculators agree with a month-by-month simulation and reject silly input", async () => {
  const monthly = sip({ monthly_amount: "5000", annual_return: "12", years: "10" });
  assert.equal(monthly.invested, 600000);
  assert.ok(Math.abs(monthly.value - 1161695.38) < 0.05);
  assert.equal(monthly.yearly.length, 10);
  assert.equal(lumpsum({ amount: "100000", annual_return: "10", years: "5" }).value, 161051);
  assert.equal(goal({ target_amount: "1000000", annual_return: "12", years: "10" }).monthly_sip_needed, 4305);
  assert.equal(goal({ target_amount: "1000000", annual_return: "12", years: "10", current_savings: "5000000" }).already_covered, true);
  assert.equal(sip({ monthly_amount: "1000", annual_return: "0", years: "2" }).value, 24000);
  for (const bad of [{}, { monthly_amount: "50", annual_return: "12", years: "10" }, { monthly_amount: "5000", annual_return: "80", years: "10" }, { monthly_amount: "5000", annual_return: "12", years: "2.5" }]) {
    assert.throws(() => sip(bad), { status: 400 });
  }
  await withFunds(async ({ call }) => {
    assert.equal((await call("GET", "/tools/sip?monthly_amount=5000&annual_return=12&years=10")).body.data.invested, 600000);
    assert.equal((await call("GET", "/tools/goal?target_amount=x&annual_return=12&years=10")).status, 400);
  });
});

test("the activity timeline merges everything, newest first, scoped to the user", async () => {
  await withFunds(async ({ call, repo }) => {
    const today = todayIso();
    const old = addDays(today, -3);
    await repo.insert("orders", { user_id: 1, order_type: "PURCHASE", scheme_code: "ALPHA-D-GR", amount: "1000.00", allotted_units: "4.5", all_units: "N", status: "SUBMITTED", payment_status: "SUCCESS", created_at: `${old} 09:00:00` });
    await repo.insert("orders", { user_id: 1, order_type: "PURCHASE", scheme_code: "BETA-D-GR", amount: "500.00", all_units: "N", status: "FAILED", payment_status: "PENDING", remark: "Client status is inactive.", created_at: `${today} 10:00:00` });
    await repo.insert("plans", { user_id: 1, plan_type: "SIP", scheme_code: "ALPHA-D-GR", amount: "2000.00", frequency: "MONTHLY", installments: 12, status: "REGISTERED", created_at: `${today} 11:00:00` });
    await repo.insert("mandates", { user_id: 1, mandate_type: "E", amount: "10000.00", status: "SUBMITTED", created_at: `${today} 12:00:00` });
    await repo.insert("payments", { user_id: 1, payment_mode: "UPI", amount: "500.00", status: "FAILED", created_at: `${today} 10:05:00` });
    await repo.insert("orders", { user_id: 2, order_type: "PURCHASE", scheme_code: "ALPHA-D-GR", amount: "9.00", all_units: "N", status: "SUBMITTED", payment_status: "PENDING", created_at: `${today} 13:00:00` });

    const { events, next_before } = (await call("GET", "/activity")).body.data;
    assert.equal(next_before, null);
    assert.deepEqual(events.map((event) => event.type), ["MANDATE", "PLAN", "PAYMENT", "ORDER", "ORDER"]);
    assert.deepEqual(events.map((event) => event.status_group), ["IN_PROGRESS", "DONE", "FAILED", "FAILED", "DONE"]);
    assert.equal(events[3].subtitle, "Client status is inactive.");
    assert.equal(events[4].title, "Purchase: ALPHA-D-GR");
    assert.equal(events[4].units, 4.5);
    assert.equal(events[1].subtitle, "MONTHLY, 12 instalments");

    const page = (await call("GET", "/activity?limit=2")).body.data;
    assert.equal(page.events.length, 2);
    assert.equal(page.next_before, `${today} 11:00:00`);
    const next = (await call("GET", `/activity?limit=2&before=${encodeURIComponent(page.next_before)}`)).body.data;
    assert.deepEqual(next.events.map((event) => event.type), ["PAYMENT", "ORDER"]);
    assert.equal((await call("GET", "/activity?before=yesterday")).status, 400);
    assert.equal((await call("GET", "/activity", { user: 3 })).body.data.events.length, 0);
  });
});

test("the public data client refuses any host that is not AMFI or mfapi.in, even on a redirect", async () => {
  const http = createPublicHttp();
  await assert.rejects(http.getText("https://example.com/file.txt"), /Blocked request/);
  await assert.rejects(http.getText("http://www.amfiindia.com/spages/NAVAll.txt"), /Blocked request/);
  await assert.rejects(http.getJson("https://api.mfapi.in.evil.test/mf/1"), /Blocked request/);
});
