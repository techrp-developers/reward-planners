const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const Bulk = require("../utils/campaignBulk");

const now = new Date("2026-12-16T06:00:00Z");
const day = (offset) => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);

test("header names map to columns, with or without the hints", () => {
  assert.equal(Bulk.columnFor("Campaign name *"), "name");
  assert.equal(Bulk.columnFor("campaign name"), "name");
  assert.equal(Bulk.columnFor("Send date * (YYYY-MM-DD)"), "send_date");
  assert.equal(Bulk.columnFor("Opens (tap destination)"), "destination");
  assert.equal(Bulk.columnFor("Destination ID"), "destination_id");
  assert.equal(Bulk.columnFor("Status (export only)"), "status");
  assert.equal(Bulk.columnFor("something else"), null);
});

test("dates and times are read from Excel numbers and common text forms", () => {
  assert.equal(Bulk.parseDate("2026-12-25"), "2026-12-25");
  assert.equal(Bulk.parseDate("25/12/2026"), "2026-12-25");
  assert.equal(Bulk.parseDate(46000), "2025-12-09");
  assert.equal(Bulk.parseDate("tomorrow"), null);
  assert.equal(Bulk.parseDate(""), "");
  assert.equal(Bulk.parseTime("9:05"), "09:05");
  assert.equal(Bulk.parseTime("6:30 pm"), "18:30");
  assert.equal(Bulk.parseTime(0.75), "18:00");
  assert.equal(Bulk.parseTime("25:00"), null);
});

test("the dropdown lists only hold destinations the app can open", () => {
  const { destinations } = Bulk.lists();
  assert.ok(destinations.length > 0);
  assert.ok(!destinations.some((d) => /^Announcements$|^Events$/.test(d.label)), "screens without a route are left out");
  assert.equal(new Set(destinations.map((d) => d.label)).size, destinations.length, "labels are unique");
});

test("every example row in the template is valid", () => {
  for (const row of Bulk.EXAMPLES(day)) {
    const { errors } = Bulk.rowToBody(row, { scopeGlobal: true, now });
    assert.deepEqual(errors, [], row.name);
  }
});

test("a row becomes the same body the compose form sends", () => {
  const { body, value, errors, labels } = Bulk.rowToBody({
    name: "Weekend offer", module: "products & e-commerce", category: "marketing", destination: "Shop home",
    title_en: "Deals", body_en: "Tap to shop", send_date: day(3), send_time: "10:00",
  }, { scopeGlobal: true, now });
  assert.deepEqual(errors, []);
  assert.equal(body.category, "marketing");
  assert.equal(body.delivery_mode, "once");
  assert.equal(body.audience_type, "all_companies");
  assert.equal(labels.audience, "All companies");
  assert.ok(value.scheduled_at instanceof Date);
});

test("RM users default to their assigned companies", () => {
  const { body } = Bulk.rowToBody({ name: "x", category: "Engagement", title_en: "t", body_en: "b", send_date: day(2), send_time: "09:00" }, { scopeGlobal: false, now });
  assert.equal(body.audience_type, "assigned_companies");
});

test("bad cells give plain-language errors", () => {
  const { errors } = Bulk.rowToBody({
    name: "Bad", module: "Nope", category: "Promo", destination: "Moon", title_en: "t", body_en: "b",
    send_date: "someday", send_time: "late",
  }, { scopeGlobal: true, now });
  const text = errors.join("\n");
  assert.match(text, /Module "Nope" is not in the list/);
  assert.match(text, /Category "Promo" must be Marketing, Engagement or Announcement/);
  assert.match(text, /"Moon" is not a destination/);
  assert.match(text, /Send date "someday" is not a date/);
  assert.match(text, /Send time "late" is not a time/);
});

test("a send time in the past is refused", () => {
  const { errors } = Bulk.rowToBody({ name: "Old", category: "Engagement", title_en: "t", body_en: "b", send_date: day(-1), send_time: "09:00" }, { scopeGlobal: true, now });
  assert.ok(errors.some((message) => /passed|past|future/i.test(message)), errors.join(" | "));
});

test("the template has dropdowns and reads back as the example rows (xlsx and csv)", async () => {
  const rows = Bulk.EXAMPLES(day);
  const buffer = await Bulk.buildWorkbook({ rows });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ["Campaigns", "Lists", "How to fill"]);
  assert.equal(workbook.getWorksheet("Lists").state, "hidden");
  const sheet = workbook.getWorksheet("Campaigns");
  const destinationColumn = Bulk.COLUMNS.findIndex(([key]) => key === "destination") + 1;
  assert.equal(sheet.getCell(2, destinationColumn).dataValidation?.type, "list");

  const fromXlsx = Bulk.readRows(buffer, "campaigns.xlsx");
  assert.equal(fromXlsx.length, rows.length);
  assert.equal(fromXlsx[0].name, rows[0].name);
  assert.equal(fromXlsx[0].row_number, 2);

  const fromCsv = Bulk.readRows(Bulk.toCsv(rows), "campaigns.csv");
  assert.equal(fromCsv.length, rows.length);
  assert.equal(Bulk.parseDate(fromCsv[2].send_date), rows[2].send_date);
  for (const row of fromCsv) assert.deepEqual(Bulk.rowToBody(row, { scopeGlobal: true, now }).errors, [], row.name);
});

test("a file without the required columns is rejected with a clear message", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Campaigns").addRow(["Title only"]);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  assert.throws(() => Bulk.readRows(buffer, "x.xlsx"), /header row needs a "Campaign name \*" column/);
});

test("export rows carry status and campaign id", () => {
  const row = Bulk.campaignToRow({ name: "A", module: "common", category: "marketing", title_en: "t", body_en: "b", audience_type: "all_companies", status: "scheduled", campaign_id: "CMP-1", scheduled_at: "2026-12-20 04:30:00", timezone: "Asia/Kolkata" });
  assert.equal(row.status, "scheduled");
  assert.equal(row.campaign_id, "CMP-1");
  assert.equal(row.category, "Marketing");
  assert.equal(row.send_date, "2026-12-20");
  assert.equal(row.send_time, "10:00");
});
