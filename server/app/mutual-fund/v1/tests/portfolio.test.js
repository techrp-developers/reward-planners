/** NAV history, holdings and charts. No database or network. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./helpers");
const { parseNavFile, thin } = require("../services/navService");
const { applyOrder } = require("../services/portfolioService");
const { todayIso, addDays } = require("../utils/dates");

const navLine = (date, code, nav) => `${date}|${code}|FUND ${code}|X|Z|INF000A00001|${nav}|CAMS`;

async function withApp(run) {
  const app = await startApp();
  try { await run(app); } finally { await app.close(); }
}

const order = (patch) => ({
  user_id: 1, order_type: "PURCHASE", scheme_code: "AAA-GR", all_units: "N", status: "SUBMITTED", payment_status: "SUCCESS",
  amount: "1000.00", allotted_units: null, allotted_nav: null, allotted_amount: null, ...patch,
});

test("the NAV file is parsed row by row and a changed layout is refused", () => {
  const rows = parseNavFile([
    navLine("2026-12-17", "AAA-GR", "10.5000"),
    navLine("2026-12-17", "AAA-GR", "10.5000"), // repeated row: stored once
    navLine("2026-12-17", "ZERO-GR", "0"), // no price: skipped, not an error
    navLine("2026-06-30", "OLD-GR", "7.25"), // a stale fund keeps its own date
  ].join("\r\n"));
  assert.deepEqual(rows, [
    { scheme_code: "AAA-GR", nav_date: "2026-12-17", nav: "10.5000" },
    { scheme_code: "OLD-GR", nav_date: "2026-06-30", nav: "7.25" },
  ]);
  assert.throws(() => parseNavFile("Scheme Code|Scheme Name|NAV\nA|B|1"), { code: "NSE_UNAVAILABLE" });
  assert.throws(() => parseNavFile(""), { code: "NSE_UNAVAILABLE" });
});

test("a long series is thinned for charts but keeps both ends", () => {
  const points = Array.from({ length: 1000 }, (_, i) => ({ date: String(i), nav: i }));
  const out = thin(points, 100);
  assert.equal(out.length, 100);
  assert.equal(out[0], points[0]);
  assert.equal(out.at(-1), points.at(-1));
});

test("NAV sync builds history one day at a time and the chart endpoint reads it", async () => {
  await withApp(async ({ call, nse, services }) => {
    const today = todayIso();
    const yesterday = addDays(today, -1);
    nse.on("masterDownload", [navLine(yesterday, "AAA-GR", "10.0000"), navLine(yesterday, "BBB-GR", "50")].join("\n"));
    assert.equal((await services.nav.sync()).navs, 2);
    nse.on("masterDownload", [navLine(today, "AAA-GR", "11.0000")].join("\n"));
    await services.nav.sync();
    await services.nav.sync(); // running again changes nothing

    const chart = (await call("GET", "/schemes/AAA-GR/nav?range=1M")).body.data;
    assert.deepEqual(chart.points, [{ date: yesterday, nav: 10 }, { date: today, nav: 11 }]);
    assert.deepEqual(chart.latest, { date: today, nav: 11 });
    assert.deepEqual(chart.change, { from_date: yesterday, absolute: 1, percent: 10 });
    assert.equal(chart.coverage.stored_points, 2);

    const single = (await call("GET", "/schemes/BBB-GR/nav")).body.data;
    assert.equal(single.change, null);
    assert.match(single.coverage.note, /builds up/);

    assert.equal((await call("GET", "/schemes/AAA-GR/nav?range=2W")).status, 400);
    assert.equal((await call("GET", "/schemes/NOPE-GR/nav")).status, 404);
    assert.equal((await call("GET", "/schemes/AAA-GR/nav", { user: 0 })).status, 401);
  });
});

test("holdings use average cost, the newest stored NAV, and only the user's own orders", async () => {
  await withApp(async ({ call, nse, services, repo }) => {
    const today = todayIso();
    await repo.insert("orders", order({ amount: "1000.00", allotted_units: "100", allotted_nav: "10", allotted_amount: "1000" }));
    await repo.insert("orders", order({ amount: "600.00", allotted_units: "50", allotted_nav: "12", allotted_amount: "600" }));
    await repo.insert("orders", order({ order_type: "REDEMPTION", amount: null, allotted_units: "30", allotted_nav: "13", allotted_amount: "390" }));
    // Unallotted, failed and other users' orders never count.
    await repo.insert("orders", order({ allotted_units: null }));
    await repo.insert("orders", order({ user_id: 2, allotted_units: "999", allotted_nav: "10", allotted_amount: "9990" }));
    await repo.insert("schemes", { scheme_code: "AAA-GR", scheme_name: "Alpha Growth", scheme_type: "EQUITY", synced_at: "2026-12-01 00:00:00" });

    nse.on("masterDownload", navLine(today, "AAA-GR", "15"));
    await services.nav.sync();

    const { totals, holdings, allocation } = (await call("GET", "/portfolio")).body.data;
    assert.equal(holdings.length, 1);
    const [holding] = holdings;
    assert.equal(holding.units, 120); // 100 + 50 - 30
    assert.equal(holding.invested, 1280); // 1600 less 1/5 of the cost
    assert.equal(holding.current_nav, 15);
    assert.equal(holding.nav_source, "NSE_NAV");
    assert.equal(holding.current_value, 1800);
    assert.equal(holding.gain, 520);
    assert.equal(holding.gain_percent, 40.63);
    assert.equal(holding.scheme_name, "Alpha Growth");
    assert.deepEqual(totals, { invested: 1280, current_value: 1800, gain: 520, gain_percent: 40.63, holdings: 1 });
    assert.deepEqual(allocation, [{ scheme_type: "EQUITY", value: 1800, percent: 100 }]);

    const other = (await call("GET", "/portfolio", { user: 2 })).body.data;
    assert.equal(other.holdings[0].units, 999);
    assert.equal((await call("GET", "/portfolio", { user: 3 })).body.data.holdings.length, 0);
  });
});

test("without a stored price the last allotment NAV is used and says so", async () => {
  await withApp(async ({ call, repo }) => {
    await repo.insert("orders", order({ allotted_units: "10", allotted_nav: "20", allotted_amount: "200" }));
    const [holding] = (await call("GET", "/portfolio")).body.data.holdings;
    assert.equal(holding.nav_source, "ORDER");
    assert.equal(holding.current_value, 200);
    assert.equal(holding.nav_date, null);
  });
});

test("selling everything clears a holding; a switch sized by amount is flagged for review", () => {
  const positions = new Map();
  applyOrder(positions, order({ allotted_units: "10", allotted_nav: "10", allotted_amount: "100" }));
  applyOrder(positions, order({ order_type: "REDEMPTION", all_units: "Y", allotted_units: "10" }));
  assert.equal([...positions.values()][0].units, 0);

  const switched = new Map();
  applyOrder(switched, order({ allotted_units: "10", allotted_nav: "10", allotted_amount: "100" }));
  applyOrder(switched, order({ order_type: "SWITCH", to_scheme_code: "BBB-GR", allotted_units: "4", allotted_nav: "25", allotted_amount: "100" }));
  const [from, to] = [...switched.values()];
  assert.equal(from.review, true);
  assert.equal(to.scheme_code, "BBB-GR");
  assert.equal(to.units, 4);

  const bySwitchUnits = new Map();
  applyOrder(bySwitchUnits, order({ allotted_units: "10", allotted_nav: "10", allotted_amount: "100" }));
  applyOrder(bySwitchUnits, order({ order_type: "SWITCH", to_scheme_code: "BBB-GR", units: "6", allotted_units: "4", allotted_nav: "15", allotted_amount: "60" }));
  const [left] = [...bySwitchUnits.values()];
  assert.equal(left.units, 4);
  assert.equal(left.invested, 40);
  assert.equal(left.review, false);
});

test("the value-over-time chart follows orders and stored prices", async () => {
  await withApp(async ({ call, nse, services, repo }) => {
    const today = todayIso();
    const yesterday = addDays(today, -1);
    const twoDays = addDays(today, -2);
    await repo.insert("orders", order({ created_at: `${yesterday} 10:00:00`, allotted_units: "100", allotted_nav: "10", allotted_amount: "1000" }));

    assert.deepEqual((await call("GET", "/portfolio/history", { user: 3 })).body.data.points, []);

    for (const [date, nav] of [[twoDays, "9"], [yesterday, "10"], [today, "12"]]) {
      nse.on("masterDownload", navLine(date, "AAA-GR", nav));
      await services.nav.sync();
    }
    const { points } = (await call("GET", "/portfolio/history?range=1M")).body.data;
    // Nothing is invested before the order was placed, so the first point is the order's day.
    assert.deepEqual(points, [
      { date: yesterday, invested: 1000, value: 1000 },
      { date: today, invested: 1000, value: 1200 },
    ]);
    assert.equal((await call("GET", "/portfolio/history?range=bad")).status, 400);
  });
});
