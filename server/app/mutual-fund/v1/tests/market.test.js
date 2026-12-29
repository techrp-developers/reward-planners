/** Market days, cut-offs and expected payout dates. Fixed clocks; no database or network. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { memoryRepo, startApp, TEST_ENV } = require("./helpers");
const { createMarketService, parseCalendar } = require("../services/marketService");

const HEADER = "Settlement Type|Settlement No|Trading Date|Funds Pay In Date|SEC Pay In Date|Funds Pay Out Date|SEC Pay Out Date";
const row = (type, no, date, payIn, payOut) => `${type}|${no}|${date}|${payIn}|${payIn}|${payOut}|${payOut}`;
// 2026-12-18 is a Friday. 19 and 20 are the weekend; 25 December is a market holiday.
const CALENDAR = [
  HEADER,
  ...[["2026-12-18", "2026-12-22"], ["2026-12-21", "2026-12-23"], ["2026-12-22", "2026-12-24"], ["2026-12-23", "2026-12-28"], ["2026-12-24", "2026-12-29"], ["2026-12-28", "2026-12-30"]]
    .flatMap(([date, payOut]) => [row("MF", "1", date, date, payOut), row("T2", "1", date, date, payOut)]),
  "bad|row", `XX|1|not-a-date|2026-12-18|2026-12-18`,
].join("\r\n");

const MASTER = JSON.stringify({
  "NEW PURCHASE MIN AMOUNT": "1000", "PURCHASE CUTOFF TIME": "14:30:00", "REDEMPTION MIN QTY": ".001",
  "REDEMPTION CUTOFF TIME": "15:00:00", "SETTLEMENT TYPE": "T2",
});

async function at(utcNow, { calendar = CALENDAR } = {}) {
  const repo = memoryRepo();
  await repo.insert("schemes", { scheme_code: "FUND-GR", scheme_name: "Fund", raw_data: MASTER, synced_at: "2026-12-01 00:00:00" });
  await repo.insert("schemes", { scheme_code: "BARE-GR", scheme_name: "Bare", synced_at: "2026-12-01 00:00:00" });
  const service = createMarketService({ repo, schemes: { download: async () => calendar }, now: () => new Date(utcNow) });
  if (calendar) await service.sync();
  return service;
}

test("the calendar file is read by header and unusable rows are dropped", () => {
  const rows = parseCalendar(CALENDAR);
  assert.equal(rows.length, 12);
  assert.deepEqual(rows[0], { settlement_type: "MF", settlement_no: "1", trading_date: "2026-12-18", funds_pay_in: "2026-12-18", funds_pay_out: "2026-12-22" });
  assert.throws(() => parseCalendar("A|B\n1|2"), /Unrecognised settlement calendar columns/);
  assert.equal(parseCalendar([HEADER, row("MF", "1", "2026-12-18", "2026-12-18", "2026-12-22"), row("MF", "9", "2026-12-18", "2026-12-18", "2026-12-23")].join("\n")).length, 1, "one row per type and day");
});

test("before the cut-off on a trading day an order is processed today; after it, on the next trading day", async () => {
  const morning = await (await at("2026-12-18T06:00:00Z")).status({ scheme_code: "FUND-GR" }); // 11:30 India
  assert.deepEqual([morning.is_trading_day, morning.today, morning.time_ist, morning.next_trading_day], [true, "2026-12-18", "11:30", "2026-12-21"]);
  assert.deepEqual(morning.purchase, { cutoff: "14:30:00", before_cutoff: true, processed_on: "2026-12-18" });
  assert.deepEqual(morning.redemption, { cutoff: "15:00:00", before_cutoff: true, processed_on: "2026-12-18", expected_payout_date: "2026-12-22" });
  assert.equal(morning.settlement_type, "T2");

  // 14:45: the purchase cut-off has passed but the redemption cut-off has not.
  const between = await (await at("2026-12-18T09:15:00Z")).status({ scheme_code: "FUND-GR" });
  assert.equal(between.purchase.processed_on, "2026-12-21");
  assert.equal(between.purchase.before_cutoff, false);
  assert.equal(between.redemption.processed_on, "2026-12-18");

  // 16:00: both have passed, and the payout moves with the processing day.
  const evening = await (await at("2026-12-18T10:30:00Z")).status({ scheme_code: "FUND-GR" });
  assert.equal(evening.redemption.processed_on, "2026-12-21");
  assert.equal(evening.redemption.expected_payout_date, "2026-12-23");
  // Exactly at the cut-off counts as late.
  assert.equal((await (await at("2026-12-18T09:00:00Z")).status({ scheme_code: "FUND-GR" })).purchase.processed_on, "2026-12-21");
});

test("weekends and holidays roll to the next trading day, using India's date", async () => {
  const saturday = await (await at("2026-12-19T04:30:00Z")).status({ scheme_code: "FUND-GR" });
  assert.deepEqual([saturday.is_trading_day, saturday.next_trading_day, saturday.purchase.processed_on, saturday.purchase.before_cutoff], [false, "2026-12-21", "2026-12-21", true]);

  const holiday = await (await at("2026-12-25T05:00:00Z")).status({ scheme_code: "FUND-GR" });
  assert.deepEqual([holiday.is_trading_day, holiday.next_trading_day, holiday.redemption.processed_on], [false, "2026-12-28", "2026-12-28"]);
  assert.equal(holiday.redemption.expected_payout_date, "2026-12-30");

  // 20:00 UTC on Friday is already 01:30 on Saturday in India.
  const lateNight = await (await at("2026-12-18T20:00:00Z")).status({});
  assert.deepEqual([lateNight.today, lateNight.is_trading_day, lateNight.time_ist], ["2026-12-19", false, "01:30"]);
});

test("a fund with no stored rules, and no calendar at all, are both reported honestly", async () => {
  const bare = await (await at("2026-12-18T06:00:00Z")).status({ scheme_code: "BARE-GR" });
  assert.deepEqual([bare.purchase.cutoff, bare.settlement_type, bare.redemption.expected_payout_date], [null, null, null]);
  assert.equal(bare.purchase.processed_on, "2026-12-18", "with no cut-off known, a trading day is processed that day");

  const empty = await (await at("2026-12-18T06:00:00Z", { calendar: null })).status({});
  assert.equal(empty.available, false);
  assert.match(empty.message, /not loaded yet/);

  const service = await at("2026-12-18T06:00:00Z");
  await assert.rejects(service.status({ scheme_code: "NOPE" }), { status: 404 });
  await assert.rejects(service.status({ scheme_code: "" }), { status: 400 });
  await assert.rejects(service.status({ scheme_code: "x".repeat(40) }), { status: 400 });
});

test("the endpoint is for signed-in users and answers even before a calendar is loaded", async () => {
  const app = await startApp(TEST_ENV);
  try {
    assert.equal((await app.call("GET", "/market/status", { user: 0 })).status, 401);
    const response = await app.call("GET", "/market/status");
    assert.equal(response.status, 200);
    assert.equal(response.body.data.available, false);
    app.http.on("unused", "");
    // Dates from today on, so this keeps passing as the calendar year moves (the fixed CALENDAR above is for fixed-clock tests).
    const upcoming = [HEADER, ...[1, 2, 3, 4].map((days) => { const date = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10); return row("MF", "1", date, date, date); })].join("\r\n");
    app.nse.on("masterDownload", upcoming);
    await app.services.market.sync();
    const loaded = (await app.call("GET", "/market/status")).body.data;
    assert.equal(loaded.available, true);
  } finally { await app.close(); }
});
