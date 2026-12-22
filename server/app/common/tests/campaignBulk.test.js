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
  for (const row of Bulk.examples(day)) {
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
  assert.match(text, /Send date "someday" is not a real date/);
  assert.match(text, /Send time "late" is not a time/);
});

test("a send time in the past is refused", () => {
  const { errors } = Bulk.rowToBody({ name: "Old", category: "Engagement", title_en: "t", body_en: "b", send_date: day(-1), send_time: "09:00" }, { scopeGlobal: true, now });
  assert.ok(errors.some((message) => /passed|past|future/i.test(message)), errors.join(" | "));
});

test("the template has dropdowns and reads back as the example rows (xlsx and csv)", async () => {
  const rows = Bulk.examples(day);
  const buffer = await Bulk.buildWorkbook({ rows });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ["Campaigns", "Destination items", "Lists", "How to fill"]);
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

const catalog = {
  service: [{ id: 3, name: "Licence" }, { id: 5, name: "Renewal" }],
  product: [{ id: 3, name: "Watch" }],
};
const audienceOptions = [
  { company_id: 7, company_name: "Acme", department: "Sales", designation: "Lead" },
  { company_id: 7, company_name: "Acme", department: "Sales", designation: "Manager" },
  { company_id: 7, company_name: "Acme", department: "HR", designation: "Recruiter" },
];
const context = { now, catalog, audienceOptions, scopeGlobal: false };

test("bulk image IDs survive CSV import and invalid IDs are rejected", () => {
  const [row] = Bulk.readRows(Buffer.from(Bulk.toCsv([{ ...service, media_id: 42 }])), "images.csv");
  const result = Bulk.rowToBody(row, context);
  assert.equal(result.body.content_type, "image");
  assert.deepEqual(result.value.media, { default: 42 });
  assert.match(Bulk.rowToBody({ ...row, media_id: "bad" }, context).errors.join(), /Image ID/);
});
const [product, service] = Bulk.examples(day, catalog);
const check = patch => Bulk.rowToBody({ ...service, ...patch }, context);

test("destination map and named ranges use the right catalog for each row", async () => {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await Bulk.buildWorkbook({ ...context, rows: [product, service] }));
  const sheet = book.getWorksheet("Campaigns");
  assert.ok(sheet.getCell("F501").dataValidation.formulae[0].includes("$E501,DestinationMap"));
  assert.ok(sheet.getCell("M2").dataValidation.formulae[0].includes("RoleMap"));
  assert.ok(book.definedNames.getRanges("RoleMap").ranges.length);
  const map = book.getWorksheet("Lists").getSheetValues().slice(2);
  for (const [row, entity] of [[service, "service"], [product, "product"]]) {
    assert.equal(map.find(cells => cells[11] === row.destination)[12], "Items_" + entity);
    assert.ok(book.definedNames.getRanges("Items_" + entity).ranges.length);
    const { body, errors } = check(row);
    assert.deepEqual(errors, []);
    assert.equal(body.destination_id, "3");
    assert.equal(body.destination_type, entity);
  }
});

test("reject missing, stale, inactive, cross-catalog and conflicting item identifiers", () => {
  for (const patch of [
    { destination_item: "" }, { destination_item: "Old [#3]" }, { destination_id: 5 },
    { destination_item: "", destination_id: 99 }, { ...product, destination_item: "", destination_id: 5 },
    { ...product, destination_item: "Licence [#3]" }, { destination: "Home" },
  ]) assert.ok(check(patch).errors.length);
  assert.equal(check({ destination_item: "", destination_id: 5 }).labels.destination_item, "Renewal");
  assert.equal(check({ destination_item: "Renewal" }).body.destination_id, "5");
  assert.deepEqual(check({ destination: "Home", destination_item: "" }).errors, []);
});

test("scoped company, department and multiple designations are applied together", () => {
  const patch = { company: "Acme [#7]", department: "Sales", designation: "Manager; Lead" };
  assert.deepEqual(check(patch).body.audience_filter, { company_ids: [7], departments: ["Sales"], designations: ["Manager", "Lead"] });
  assert.ok(check({ ...patch, designation: "Recruiter" }).errors.length);
  assert.ok(check({ ...patch, company: "Other [#8]" }).errors.length);
  assert.equal(check({ designation: "All designations" }).body.audience_filter.designations, undefined);
});

test("IST dates preserve exact minutes and require a delivery window", () => {
  const patch = { send_date: "2027-01-05", send_time: "10:00", expiry_date: "2027-01-05" };
  const timed = check({ ...patch, expiry_time: "20:00" });
  assert.deepEqual(timed.errors, []);
  assert.equal(timed.value.scheduled_at.toISOString(), "2027-01-05T04:30:00.000Z");
  assert.equal(timed.value.expires_at.toISOString(), "2027-01-05T14:30:00.000Z");
  assert.equal(check({ ...patch, expiry_time: "" }).value.expires_at.toISOString(), "2027-01-05T18:29:00.000Z");
  for (const invalid of [{ send_date: "2027-02-29" }, { send_time: "10:00:30" }, { expiry_time: "10:09" }, { expiry_time: "09:00" }, { expiry_date: "" }, { send_date: day(0), send_time: "11:34" }]) {
    assert.ok(check({ ...patch, ...invalid }).errors.length);
  }
});

test("month of independent schedules survives CSV and Excel export and import", async () => {
  const names = { service: new Map(catalog.service.map(o => [o.id, { ...o, active: o.id === 3 }])) };
  const stored = { ...check({}).value, expires_at: null };
  assert.match(Bulk.campaignToRow({ ...stored, destination_id: "5" }, { names }).export_note, /inactive/);
  assert.match(Bulk.campaignToRow({ ...stored, destination_id: "6" }, { names }).export_note, /no longer exists/);
  const rows = Array.from({ length: 31 }, (_, i) => Bulk.campaignToRow({ ...stored, scheduled_at: new Date(Date.UTC(2027, 0, i + 1, 6, i)) }, { names }));
  for (const [buffer, file] of [[Bulk.toCsv(rows, true), "x.csv"], [await Bulk.buildWorkbook({ ...context, rows, exportMode: true }), "x.xlsx"]]) {
    const read = Bulk.readRows(buffer, file);
    assert.equal(read.length, 31);
    read.forEach((row, i) => {
      const parsed = Bulk.rowToBody(row, context);
      assert.deepEqual(parsed.errors, []);
      assert.equal(parsed.value.scheduled_at.getTime(), Date.UTC(2027, 0, i + 1, 6, i));
    });
  }
});

test("preview never writes, duplicate rows are skipped and a retry reuses the scheduled campaign", async t => {
  for (const path of ["../../../config/database", "../../../config/firebase"]) {
    const file = require.resolve(path);
    require.cache[file] = { id: file, filename: file, loaded: true, exports: {} };
  }
  const controller = require("../controller/rmNotificationController");
  const audience = require("../models/notificationAudienceModel");
  t.mock.method(controller, "bulkOptions", async () => context);
  t.mock.method(audience, "getScope", async () => ({ global: false, companyIds: [7] }));
  t.mock.method(audience, "bulkPreferences", async () => [{ employees: 2, engagement_enabled: 1, quiet_hours_start: "16:00", quiet_hours_end: "18:00" }]);
  t.mock.method(require("../models/notificationCampaignModel"), "audit", async () => {});
  t.mock.method(require("../models/notificationMediaModel"), "entityStatus", async () => ({ ok: true }));
  const created = new Map();
  const calls = [];
  t.mock.method(controller, "callInternal", async (action, req, { body }) => {
    calls.push(action);
    if (action === "createCampaign") {
      assert.equal(body.destination_id, "5");
      assert.equal(body.delivery_mode, "once");
      const key = body.client_request_id;
      if (!created.has(key)) created.set(key, { campaign_id: 1, status: "draft" });
      return { body: { success: true, data: created.get(key) } };
    }
    assert.equal(body.mode, "schedule");
    [...created.values()][0].status = "scheduled";
    return { body: { success: true } };
  });
  const row = { ...service, send_date: Bulk.exampleDate()(10), expiry_date: "", expiry_time: "", destination_item: "Renewal" };
  const file = { buffer: Bulk.toCsv([row, row]), originalname: "sheet.csv" };
  const res = { status() { return this; }, json(payload) { return payload; } };
  const upload = body => controller.bulkUpload({ user: { role: "rm", user_id: 9 }, file, body }, res);
  const preview = await upload({});
  assert.deepEqual(calls, []);
  assert.equal(preview.data.summary.invalid, 1);
  assert.match(preview.data.rows[0].warnings.join(), /quiet hours/);
  assert.equal((await upload({ commit: "1", review: "stale" })).success, false);
  assert.deepEqual(calls, []);
  for (let i = 0; i < 2; i++) assert.equal((await upload({ commit: "1", review: preview.data.review })).data.summary.scheduled, 1);
  assert.deepEqual(calls, ["createCampaign", "sendCampaign", "createCampaign"]);
});
