// Bulk push-notification campaigns from an Excel (.xlsx) or .csv sheet: one row per
// campaign. The template carries dropdowns (Module, Category, Announcement type, Opens,
// Audience) so values always match what the Create Notification form accepts. Every row
// is still created and scheduled through the normal campaign endpoints and checks.
const ExcelJS = require("exceljs");
const XLSX = require("xlsx");
const { ANNOUNCEMENT_TYPES, CATEGORIES, MODULE_OPTIONS, validateCampaignInput } = require("./campaignRules");
const { DESTINATIONS } = require("./notificationDestinations");
const { DEFAULT_TIMEZONE, fromSqlUtc, zonedParts } = require("./campaignSchedule");

const MAX_ROWS = 500;
const CATEGORY_LABELS = { marketing: "Marketing", engagement: "Engagement", announcement: "Announcement" };
const AUDIENCES = { all_companies: "All companies", assigned_companies: "My assigned companies" };
const COLUMNS = [
  ["name", "Campaign name *", 32],
  ["module", "Module *", 24],
  ["category", "Category *", 16],
  ["announcement_type", "Announcement type", 22],
  ["destination", "Opens (tap destination)", 30],
  ["destination_id", "Destination ID", 16],
  ["title_en", "English title *", 34],
  ["body_en", "English message *", 50],
  ["audience", "Audience", 22],
  ["send_date", "Send date * (YYYY-MM-DD)", 22],
  ["send_time", "Send time * (HH:MM, 24h)", 22],
  ["expiry_date", "Expiry date (optional)", 20],
];
const EXPORT_COLUMNS = [...COLUMNS, ["status", "Status (export only)", 16], ["campaign_id", "Campaign ID (export only)", 18]];

/** Destinations a campaign may open, labelled for people ("Shop home"), unique. */
function destinationOptions() {
  // Only destinations the app can open today (a route exists) and that campaigns may use.
  const allowed = DESTINATIONS.filter((destination) => destination.campaignAllowed !== false && destination.route);
  const counts = allowed.reduce((map, d) => map.set(d.label, (map.get(d.label) || 0) + 1), new Map());
  return allowed.map((d) => ({ key: d.key, module: d.module, entity: d.entity || null, label: counts.get(d.label) > 1 ? `${d.label} [${d.key}]` : d.label }));
}
function lists() {
  return {
    modules: MODULE_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
    categories: CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] || value })),
    announcementTypes: Object.entries(ANNOUNCEMENT_TYPES).map(([value, label]) => ({ value, label })),
    destinations: destinationOptions(),
    audiences: Object.entries(AUDIENCES).map(([value, label]) => ({ value, label })),
  };
}

const squash = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** Matches a cell to an option by label or value, ignoring case and punctuation. */
function pick(options, cell) {
  const text = squash(cell);
  if (!text) return null;
  return options.find((option) => squash(option.label) === text || squash(option.value ?? option.key) === text) || null;
}
function columnFor(header) {
  const h = squash(header);
  if (!h) return null;
  const match = [...EXPORT_COLUMNS].sort((a, b) => squash(b[1]).length - squash(a[1]).length)
    .find(([key, label]) => h === squash(label) || h.startsWith(squash(label.replace(/\s*[*(].*$/, ""))) || h === squash(key));
  return match ? match[0] : null;
}

const pad = (n) => String(n).padStart(2, "0");
/** Excel serial, YYYY-MM-DD, DD-MM-YYYY or DD/MM/YYYY -> YYYY-MM-DD (or null). */
function parseDate(value) {
  if (value === "" || value == null) return "";
  if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value);
    return parsed ? `${parsed.y}-${pad(parsed.m)}-${pad(parsed.d)}` : null;
  }
  const text = String(value).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}
/** Excel time fraction, HH:MM or h:mm AM/PM -> HH:MM (or null). */
function parseTime(value) {
  if (value === "" || value == null) return "";
  if (typeof value === "number") {
    const minutes = Math.round((value % 1) * 24 * 60);
    return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
  }
  const m = /^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(String(value).trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (m[3]) { if (hour < 1 || hour > 12) return null; hour = (hour % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0); }
  return hour < 24 && minute < 60 ? `${pad(hour)}:${pad(minute)}` : null;
}

function readRows(buffer, fileName) {
  let workbook;
  const csv = /\.csv$/i.test(fileName || "");
  try { workbook = XLSX.read(buffer, { type: "buffer", raw: csv }); } catch { throw Object.assign(new Error("The file could not be read. Upload the template as .xlsx or .csv."), { status: 422 }); }
  const sheetName = workbook.SheetNames.find((name) => squash(name) === "campaigns") || workbook.SheetNames[0];
  const grid = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "", raw: true, blankrows: false });
  if (!grid.length) throw Object.assign(new Error("The file is empty. Add one row per campaign under the header row."), { status: 422 });
  const keys = grid[0].map(columnFor);
  for (const required of ["name", "title_en", "body_en", "send_date"]) {
    if (!keys.includes(required)) throw Object.assign(new Error(`The header row needs a "${COLUMNS.find(([key]) => key === required)[1]}" column. Download the template to see the columns.`), { status: 422 });
  }
  return grid.slice(1).map((cells, index) => {
    const row = { row_number: index + 2 };
    keys.forEach((key, i) => { if (key) row[key] = typeof cells[i] === "string" ? cells[i].trim() : cells[i]; });
    return row;
  }).filter((row) => COLUMNS.some(([key]) => row[key] !== "" && row[key] != null));
}

/**
 * One sheet row -> the body the Create Notification form would send, plus row errors.
 * The campaign rules (validateCampaignInput) run on it exactly as for a typed campaign.
 */
function rowToBody(row, { scopeGlobal, timezone = DEFAULT_TIMEZONE, now = new Date() }) {
  const options = lists();
  const errors = [];
  const text = (value) => (value == null ? "" : String(value).trim());
  const moduleOption = text(row.module) ? pick(options.modules, row.module) : options.modules.find((option) => option.value === "common");
  if (!moduleOption) errors.push(`Module "${text(row.module)}" is not in the list. Use the dropdown in the template.`);
  const category = pick(options.categories, row.category);
  if (!category) errors.push(text(row.category) ? `Category "${text(row.category)}" must be Marketing, Engagement or Announcement.` : "Choose the category.");
  const announcement = text(row.announcement_type) ? pick(options.announcementTypes, row.announcement_type) : null;
  if (text(row.announcement_type) && !announcement) errors.push(`Announcement type "${text(row.announcement_type)}" is not in the list.`);
  const destination = text(row.destination) ? options.destinations.find((d) => squash(d.label) === squash(row.destination) || squash(d.key) === squash(row.destination)) : null;
  if (text(row.destination) && !destination) errors.push(`"${text(row.destination)}" is not a destination a campaign can open. Use the dropdown.`);
  if (destination && moduleOption && destination.module !== "common" && moduleOption.value !== destination.module && !(moduleOption.value === "support" && destination.module === "common")) {
    errors.push(`"${destination.label}" belongs to another module. Choose a destination for ${moduleOption.label} or a Common one.`);
  }
  const audience = text(row.audience) ? pick(options.audiences, row.audience) : { value: scopeGlobal ? "all_companies" : "assigned_companies" };
  if (!audience) errors.push(`Audience "${text(row.audience)}" must be All companies or My assigned companies.`);
  const sendDate = parseDate(row.send_date), sendTime = parseTime(row.send_time);
  const expiryDate = parseDate(row.expiry_date);
  if (!sendDate) errors.push(sendDate === "" ? "Enter the send date (YYYY-MM-DD)." : `Send date "${text(row.send_date)}" is not a date. Use YYYY-MM-DD, e.g. 2026-12-25.`);
  if (sendTime === null) errors.push(`Send time "${text(row.send_time)}" is not a time. Use HH:MM in 24 hours, e.g. 09:30 or 18:00.`);
  if (expiryDate === null) errors.push(`Expiry date "${text(row.expiry_date)}" is not a date. Use YYYY-MM-DD or leave it blank.`);

  const body = {
    name: text(row.name), module: moduleOption?.value, category: category?.value, announcement_type: announcement?.value || null,
    title_en: text(row.title_en), body_en: text(row.body_en),
    ...(destination ? { destination_type: destination.key, destination_id: text(row.destination_id) || null } : {}),
    audience_type: audience?.value, audience_filter: {}, content_type: "standard",
    delivery_mode: "once", timezone, send_date: sendDate || "", send_time: sendTime || "09:00",
    ...(expiryDate ? { expiry_date: expiryDate } : {}),
  };
  const { value, errors: ruleErrors } = validateCampaignInput(body, { now });
  for (const message of ruleErrors) if (!errors.includes(message)) errors.push(message);
  if (value.scheduled_at && value.scheduled_at.getTime() <= now.getTime() + 5 * 60 * 1000) errors.push("The send time has passed or is less than 5 minutes away. Choose a later date or time.");
  return { body, value, errors, labels: { module: moduleOption?.label || "", category: category?.label || "", destination: destination?.label || "", audience: AUDIENCES[audience?.value] || "" } };
}

function localParts(date, timezone) {
  const d = fromSqlUtc(date);
  if (!d) return { date: "", time: "" };
  const p = zonedParts(d, timezone || DEFAULT_TIMEZONE);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}
/** A stored campaign -> one sheet row (the same columns the import reads). */
function campaignToRow(campaign) {
  const options = lists();
  const moduleOption = MODULE_OPTIONS.find((option) => option.module === campaign.module && option.screen && option.screen === campaign.target_screen)
    || MODULE_OPTIONS.find((option) => option.module === campaign.module && !option.screen);
  const send = localParts(campaign.scheduled_at || campaign.next_run_at, campaign.timezone);
  const expiry = localParts(campaign.expires_at, campaign.timezone);
  return {
    name: campaign.name || "", module: moduleOption?.label || campaign.module || "", category: CATEGORY_LABELS[campaign.category] || campaign.category || "",
    announcement_type: ANNOUNCEMENT_TYPES[campaign.announcement_type] || "",
    destination: options.destinations.find((d) => d.key === campaign.destination_type)?.label || "", destination_id: campaign.destination_id || "",
    title_en: campaign.title_en || "", body_en: campaign.body_en || "",
    audience: AUDIENCES[campaign.audience_type] || campaign.audience_type || "",
    send_date: send.date, send_time: send.time, expiry_date: expiry.date,
    status: campaign.status || "", campaign_id: campaign.campaign_id || "",
  };
}

const EXAMPLES = (date) => [
  { name: "Weekend shopping offer", module: "Products & E-commerce", category: "Marketing", destination: "Shop home", title_en: "Weekend deals are live", body_en: "Up to 30% off on electronics this weekend. Tap to shop.", send_date: date(3), send_time: "10:00" },
  { name: "Monthly step challenge", module: "RP Move / Fitness", category: "Engagement", destination: "RP Move dashboard", title_en: "New step challenge", body_en: "Walk 8,000 steps a day this month and earn bonus coins.", send_date: date(5), send_time: "08:30" },
  { name: "Office closed for holiday", module: "Common / General", category: "Announcement", announcement_type: "Event or holiday", destination: "Home", title_en: "Office holiday on Friday", body_en: "The office is closed on Friday for the festival. Support resumes on Monday.", send_date: date(7), send_time: "17:00", expiry_date: date(10) },
];

async function buildWorkbook({ rows, exportMode = false, scopeGlobal = true }) {
  const options = lists();
  const columns = exportMode ? EXPORT_COLUMNS : COLUMNS;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Campaigns", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = columns.map(([key, header, width]) => ({ key, header, width }));
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF852BAF" } };
  // Dates and times stay text so Excel does not reformat them.
  for (const key of ["send_date", "send_time", "expiry_date", "destination_id"]) sheet.getColumn(key).numFmt = "@";
  rows.forEach((row) => sheet.addRow(row));

  // Dropdown lists live on a hidden sheet (long lists cannot be written inline).
  const listSheet = workbook.addWorksheet("Lists", { state: "hidden" });
  const listColumns = { module: options.modules, category: options.categories, announcement_type: options.announcementTypes, destination: options.destinations, audience: scopeGlobal ? options.audiences : options.audiences.filter((a) => a.value === "assigned_companies") };
  Object.entries(listColumns).forEach(([key, values], index) => {
    const letter = String.fromCharCode(65 + index);
    listSheet.getCell(`${letter}1`).value = key;
    values.forEach((option, i) => { listSheet.getCell(`${letter}${i + 2}`).value = option.label; });
    const column = sheet.getColumn(key).letter;
    for (let r = 2; r <= MAX_ROWS + 1; r++) {
      sheet.getCell(`${column}${r}`).dataValidation = {
        type: "list", allowBlank: true, formulae: [`Lists!$${letter}$2:$${letter}$${values.length + 1}`],
        showErrorMessage: true, errorStyle: "error", errorTitle: "Choose from the list", error: "Pick a value from the dropdown.",
      };
    }
  });

  const guide = workbook.addWorksheet("How to fill");
  guide.columns = [{ header: "Column", key: "c", width: 28 }, { header: "How to fill it", key: "h", width: 100 }];
  guide.getRow(1).font = { bold: true };
  [
    ["Campaign name *", "Your own name for the campaign, e.g. Weekend shopping offer. Customers do not see it."],
    ["Module *", "Dropdown. The notification category in the app (Common / General, Products & E-commerce, Services…). It does not choose who receives it."],
    ["Category *", "Dropdown. Marketing (employees can opt out), Engagement, or Announcement (company news; no offers or prices)."],
    ["Announcement type", "Dropdown. Only for Announcement rows (Company update, HR / policy, Event or holiday…). Announcements use the Common / General module."],
    ["Opens (tap destination)", "Dropdown. The screen that opens when the employee taps the notification. Blank = the module's default screen."],
    ["Destination ID", "Only for destinations that open one item (a product, category, service or promotion): its ID."],
    ["English title *", "Up to 255 characters, e.g. Weekend deals are live."],
    ["English message *", "Up to 1000 characters."],
    ["Audience", `Dropdown. ${scopeGlobal ? "All companies, or My assigned companies (RMs)." : "My assigned companies."} Blank = ${scopeGlobal ? "All companies" : "My assigned companies"}.`],
    ["Send date *", "YYYY-MM-DD, e.g. 2026-12-25. Plan a whole month: one row per send."],
    ["Send time *", `HH:MM in 24 hours, e.g. 09:30 or 18:00 (${DEFAULT_TIMEZONE}). Blank = 09:00.`],
    ["Expiry date (optional)", "After this date (23:59) the campaign is no longer delivered."],
    ["After upload", "Every row is checked first. Confirm to create the campaigns and schedule them; each one is sent at its own date and time."],
  ].forEach(([c, h]) => guide.addRow({ c, h }));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function toCsv(rows, exportMode = false) {
  const columns = exportMode ? EXPORT_COLUMNS : COLUMNS;
  const cell = (value) => { const s = String(value ?? ""); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [columns.map(([, header]) => header), ...rows.map((row) => columns.map(([key]) => row[key] ?? ""))];
  return Buffer.from(`﻿${lines.map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`, "utf8");
}

/** Future example dates (YYYY-MM-DD) in the campaign timezone. */
const exampleDate = (now = new Date()) => (days) => localParts(new Date(now.getTime() + days * 86400000), DEFAULT_TIMEZONE).date;

module.exports = { COLUMNS, EXPORT_COLUMNS, MAX_ROWS, lists, columnFor, parseDate, parseTime, readRows, rowToBody, campaignToRow, buildWorkbook, toCsv, EXAMPLES, exampleDate };
