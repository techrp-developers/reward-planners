// Bulk push-notification campaigns from an Excel (.xlsx) or .csv sheet: one row per
// campaign. The template carries dropdowns filled from live data (modules, destinations,
// the catalog items a destination opens, the RM's companies, departments and
// designations), so nobody types an ID. Every row is re-checked on import against the
// current catalog and audience, then created and scheduled through the normal campaign
// endpoints and checks.
const ExcelJS = require("exceljs");
const XLSX = require("xlsx");
const { ANNOUNCEMENT_TYPES, CATEGORIES, MODULE_OPTIONS, validateCampaignInput } = require("./campaignRules");
const { DESTINATIONS, getDestination } = require("./notificationDestinations");
const { DEFAULT_TIMEZONE, fromSqlUtc, isValidTimezone, zonedParts } = require("./campaignSchedule");

const MAX_ROWS = 500;
const CATEGORY_LABELS = { marketing: "Marketing", engagement: "Engagement", announcement: "Announcement" };
const AUDIENCES = { all_companies: "All companies", assigned_companies: "My assigned companies", company: "Selected companies" };
const NO_ITEM = "(no item needed)";
const ALL_DEPARTMENTS = "All departments";
const ALL_DESIGNATIONS = "All designations";
// Catalog item lists, one per destination entity that opens a single item.
const ENTITY_LISTS = {
  service_category: { noun: "service category", title: "Service categories (reference only)" },
  service: { noun: "service", title: "Services" },
  product: { noun: "product", title: "Products" },
  category: { noun: "product category", title: "Product categories" },
  offer_campaign: { noun: "promotion", title: "Promotions" },
  promo_content: { noun: "promotional banner", title: "Promotional banners" },
};

const COLUMNS = [
  ["name", "Campaign name *", 30],
  ["module", "Module *", 22],
  ["category", "Category *", 15],
  ["announcement_type", "Announcement type", 20],
  ["destination", "Opens (tap destination)", 26],
  ["destination_item", "Destination Item Name", 40],
  ["destination_id", "Destination ID", 14],
  ["title_en", "English title *", 32],
  ["body_en", "English message *", 48],
  ["audience", "Audience", 22],
  ["company", "Company", 30],
  ["department", "Department", 22],
  ["designation", "Designation", 26],
  ["send_date", "Send date * (YYYY-MM-DD)", 20],
  ["send_time", "Send time * (HH:MM, 24h)", 20],
  ["expiry_date", "Expiry date (optional)", 19],
  ["expiry_time", "Expiry time (optional)", 19],
  ["timezone", "Timezone", 16],
  ["media_id", "Image ID (optional)", 22],
];
const EXPORT_COLUMNS = [...COLUMNS,
  ["status", "Status (export only)", 14], ["campaign_id", "Campaign ID (export only)", 16], ["export_note", "Check (export only)", 44]];

/** Destinations a bulk row may open: the app has the screen and campaigns may use it. */
function destinationOptions() {
  const allowed = DESTINATIONS.map((d) => getDestination(d.key))
    .filter((d) => d.campaignAllowed && d.route && d.entity !== "product_list");
  const counts = allowed.reduce((map, d) => map.set(d.label, (map.get(d.label) || 0) + 1), new Map());
  return allowed.map((d) => ({
    key: d.key, module: d.module, entity: d.entity || null,
    needsItem: Boolean(d.entity && ENTITY_LISTS[d.entity]),
    label: counts.get(d.label) > 1 ? `${d.label} [${d.key}]` : d.label,
  }));
}
function lists() {
  return {
    modules: MODULE_OPTIONS.map((option) => ({ value: option.value, label: option.label, module: option.module })),
    categories: CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] || value })),
    announcementTypes: Object.entries(ANNOUNCEMENT_TYPES).map(([value, label]) => ({ value, label })),
    destinations: destinationOptions(),
    audiences: Object.entries(AUDIENCES).map(([value, label]) => ({ value, label })),
  };
}

const squash = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const text = (value) => (value == null ? "" : String(value).trim());
const itemLabel = (item) => `${item.name} [#${item.id}]`;
/** "A; B" -> ["A", "B"] (several values in one cell). */
const splitList = (value) => text(value).split(/\s*;\s*/).map((part) => part.trim()).filter(Boolean);

/** Matches a cell to an option by label or value, ignoring case and punctuation. */
function pick(options, cell) {
  const wanted = squash(cell);
  if (!wanted) return null;
  return options.find((option) => squash(option.label) === wanted || squash(option.value ?? option.key) === wanted) || null;
}
function columnFor(header) {
  const h = squash(header);
  if (!h) return null;
  if (h === "destinationitem") return "destination_item";
  const match = [...EXPORT_COLUMNS].sort((a, b) => squash(b[1]).length - squash(a[1]).length)
    .find(([key, label]) => h === squash(label) || h.startsWith(squash(label.replace(/\s*[*(].*$/, ""))) || h === squash(key));
  return match ? match[0] : null;
}

const pad = (n) => String(n).padStart(2, "0");
const realDate = (y, m, d) => {
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d)
    ? `${y}-${pad(m)}-${pad(d)}` : null;
};
/**
 * Excel serial, YYYY-MM-DD, DD-MM-YYYY or DD/MM/YYYY -> YYYY-MM-DD; "" when blank,
 * null when not a real calendar date. Serials are read as calendar days (no timezone shift).
 */
function parseDate(value) {
  if (value === "" || value == null) return "";
  if (typeof value === "number") {
    if (!Number.isInteger(value)) return null;
    const parsed = XLSX.SSF.parse_date_code(value);
    return parsed ? realDate(parsed.y, parsed.m, parsed.d) : null;
  }
  const raw = String(value).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(raw);
  if (m) return realDate(m[1], m[2], m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(raw);
  if (m) return realDate(m[3], m[2], m[1]);
  return null;
}
/** Excel time fraction, HH:MM or h:mm AM/PM -> HH:MM; "" when blank, null when invalid. */
function parseTime(value) {
  if (value === "" || value == null) return "";
  if (typeof value === "number") {
    const minutes = Math.round(value * 1440);
    if (minutes < 0 || minutes >= 1440 || Math.abs(value * 1440 - minutes) > 1e-6) return null;
    return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
  }
  const m = /^(\d{1,2})[:.](\d{2})(?::00)?\s*(am|pm)?$/i.exec(String(value).trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (m[3]) { if (hour < 1 || hour > 12) return null; hour = (hour % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0); }
  return hour < 24 && minute < 60 ? `${pad(hour)}:${pad(minute)}` : null;
}

const sheetError = (message) => Object.assign(new Error(message), { status: 422 });
function readRows(buffer, fileName) {
  let workbook;
  const csv = /\.csv$/i.test(fileName || "");
  try { workbook = XLSX.read(buffer, { type: "buffer", raw: csv }); } catch { throw sheetError("The file could not be read. Upload the template as .xlsx or .csv."); }
  const sheetName = workbook.SheetNames.find((name) => squash(name) === "campaigns") || workbook.SheetNames[0];
  const grid = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "", raw: true, blankrows: true });
  if (!grid.length) throw sheetError("The file is empty. Add one row per campaign under the header row.");
  const keys = grid[0].map(columnFor);
  for (const required of ["name", "title_en", "body_en", "send_date"]) {
    if (!keys.includes(required)) throw sheetError(`The header row needs a "${COLUMNS.find(([key]) => key === required)[1]}" column. Download the template to see the columns.`);
  }
  return grid.slice(1).map((cells, index) => {
    const row = { row_number: index + 2 };
    keys.forEach((key, i) => { if (key) row[key] = typeof cells[i] === "string" ? cells[i].trim() : cells[i]; });
    if (!csv && workbook.Workbook?.WBProps?.date1904) {
      for (const key of ["send_date", "expiry_date"]) if (typeof row[key] === "number") row[key] += 1462;
    }
    return row;
  }).filter((row) => COLUMNS.some(([key]) => row[key] !== "" && row[key] != null && !(key === "destination_item" && row[key] === NO_ITEM)));
}

/** Plain cell values (as the user wrote them) for the editable preview. */
function rowInput(row) {
  const input = { row_number: Number(row.row_number) || 0 };
  for (const [key] of COLUMNS) {
    if (key === "send_date" || key === "expiry_date") input[key] = parseDate(row[key]) || text(row[key]);
    else if (key === "send_time" || key === "expiry_time") input[key] = parseTime(row[key]) || text(row[key]);
    else input[key] = text(row[key]);
  }
  return input;
}

/** The catalog item a row points at: from "Name [#id]", an exact name, and/or the ID column. */
function resolveItem(destination, row, catalog) {
  const meta = ENTITY_LISTS[destination.entity];
  const items = catalog[destination.entity] || [];
  const cell = text(row.destination_item) === NO_ITEM ? "" : text(row.destination_item);
  const idCell = text(row.destination_id);
  const Noun = meta.noun[0].toUpperCase() + meta.noun.slice(1);
  let item = null;
  if (cell) {
    const tagged = /\[#\s*(\d+)\s*\]\s*$/.exec(cell);
    if (tagged) {
      item = items.find((candidate) => candidate.id === Number(tagged[1])) || null;
      if (item && cell.slice(0, tagged.index).trim().toLowerCase() !== item.name.toLowerCase()) return { error: Noun + " ID " + item.id + " does not match the selected name. Choose a current item." };
      if (!item) return { error: `"${cell}" is no longer an active ${meta.noun}. Pick a ${meta.noun} from the dropdown.` };
    } else {
      const named = items.filter((candidate) => candidate.name.toLowerCase() === cell.toLowerCase());
      if (named.length > 1) return { error: `More than one ${meta.noun} is called "${cell}". Pick it from the dropdown (it shows the ID).` };
      if (!named.length) return { error: `"${cell}" is not an active ${meta.noun}. Pick a ${meta.noun} from the dropdown.` };
      item = named[0];
    }
    if (idCell && String(item.id) !== idCell) {
      return { error: `${Noun} ID ${idCell} does not match the selected ${meta.noun} "${item.name}" (ID ${item.id}). Fix the ID or clear it.` };
    }
    return { item };
  }
  if (idCell) {
    item = items.find((candidate) => String(candidate.id) === idCell) || null;
    if (!item) return { error: `${Noun} ID ${idCell} is not an active ${meta.noun}. Choose a valid ${destination.label} item.` };
    return { item };
  }
  return { error: `Choose the ${meta.noun} to open in "Destination item" (pick it from the dropdown).` };
}

/** Company / department / designation cells -> audience_type + audience_filter, checked against the RM's employees. */
function resolveAudience(row, { scopeGlobal, audienceOptions }) {
  const errors = [];
  const audienceCell = text(row.audience);
  const audience = audienceCell ? pick(lists().audiences, audienceCell) : null;
  if (audienceCell && !audience) errors.push(`Audience "${audienceCell}" must be ${scopeGlobal ? "All companies" : "My assigned companies"} or Selected companies.`);

  const companies = new Map();
  for (const option of audienceOptions) companies.set(option.company_id, option.company_name);
  const companyCells = splitList(row.company);
  const companyIds = [];
  for (const cell of companyCells) {
    const tagged = /\[#\s*(\d+)\s*\]\s*$/.exec(cell);
    const matches = [...companies].filter(([, name]) => String(name).toLowerCase() === cell.toLowerCase());
    const id = tagged ? Number(tagged[1]) : matches.length === 1 ? matches[0][0] : null;
    if (tagged && companies.has(id) && cell.slice(0, tagged.index).trim().toLowerCase() !== companies.get(id).trim().toLowerCase()) {
      errors.push("Company name and ID do not match. Choose a company from the list.");
    }
    if (!id || !companies.has(id)) errors.push(`Company "${cell}" is not one of the companies you can send to.`);
    else if (!companyIds.includes(id)) companyIds.push(id);
  }
  let type = audience?.value || (companyCells.length ? "company" : scopeGlobal ? "all_companies" : "assigned_companies");
  if (type === "company" && !companyCells.length) errors.push(`Choose the company in the Company column, or set Audience to ${scopeGlobal ? "All companies" : "My assigned companies"}.`);
  if (type !== "company" && companyCells.length) errors.push(`Audience "${AUDIENCES[type]}" sends to every company. Set Audience to Selected companies to send to the Company column only.`);

  const inCompanies = audienceOptions.filter((option) => !companyIds.length || companyIds.includes(option.company_id));
  const where = companyIds.length ? (companyIds.length === 1 ? companies.get(companyIds[0]) : "the selected companies") : "your companies";
  const match = (values, field, label, everyone, pool) => values.filter((value) => squash(value) !== squash(everyone))
    .map((value) => {
      const found = pool.find((option) => option[field] && option[field].toLowerCase() === value.toLowerCase());
      if (!found) errors.push(`${label} "${value}" has no active employees in ${where}. Pick it from the dropdown.`);
      return found?.[field];
    }).filter(Boolean);
  const departments = [...new Set(match(splitList(row.department), "department", "Department", ALL_DEPARTMENTS, inCompanies))];
  const designationPool = departments.length ? inCompanies.filter((option) => departments.includes(option.department)) : inCompanies;
  const designations = [...new Set(match(splitList(row.designation), "designation", "Designation", ALL_DESIGNATIONS, designationPool))];

  if (text(row.company) && !companyIds.length && !errors.length) errors.push("Choose a valid company.");
  const filter = { company_ids: type === "company" ? companyIds : [], ...(departments.length ? { departments } : {}), ...(designations.length ? { designations } : {}) };
  return {
    type, filter, errors,
    labels: {
      audience: AUDIENCES[type] || "",
      company: companyIds.map((id) => companies.get(id)).join("; "),
      department: departments.join("; ") || ALL_DEPARTMENTS,
      designation: designations.join("; ") || ALL_DESIGNATIONS,
    },
  };
}

/**
 * One sheet row -> the body the Create Notification form would send, plus row errors.
 * `catalog` (MediaModel.bulkCatalog) and `audienceOptions` (AudienceModel.audienceOptions)
 * are the current server data the row is checked against.
 */
function rowToBody(row, { scopeGlobal, now = new Date(), catalog = {}, audienceOptions = [] }) {
  const options = lists();
  const errors = [];
  const moduleOption = text(row.module) ? pick(options.modules, row.module) : options.modules.find((option) => option.value === "common");
  if (!moduleOption) errors.push(`Module "${text(row.module)}" is not in the list. Use the dropdown in the template.`);
  const category = pick(options.categories, row.category);
  if (!category) errors.push(text(row.category) ? `Category "${text(row.category)}" must be Marketing, Engagement or Announcement.` : "Choose the category.");
  const announcement = text(row.announcement_type) ? pick(options.announcementTypes, row.announcement_type) : null;
  if (text(row.announcement_type) && !announcement) errors.push(`Announcement type "${text(row.announcement_type)}" is not in the list.`);

  const destination = text(row.destination) ? options.destinations.find((d) => squash(d.label) === squash(row.destination) || squash(d.key) === squash(row.destination)) : null;
  if (text(row.destination) && !destination) errors.push(`"${text(row.destination)}" is not a destination a campaign can open. Use the dropdown.`);
  let item = null;
  const itemGiven = (text(row.destination_item) && text(row.destination_item) !== NO_ITEM) || text(row.destination_id);
  if (destination?.needsItem) {
    const resolved = resolveItem(destination, row, catalog);
    if (resolved.error) errors.push(resolved.error);
    item = resolved.item || null;
  } else if (itemGiven) {
    errors.push(destination
      ? `"${destination.label}" does not open a single item. Clear Destination item and Destination ID.`
      : "Choose Opens (tap destination) for the destination item, or clear Destination item and Destination ID.");
  }

  const audience = resolveAudience(row, { scopeGlobal, audienceOptions });
  errors.push(...audience.errors);

  const timezone = text(row.timezone) || DEFAULT_TIMEZONE;
  if (!isValidTimezone(timezone)) errors.push(`Timezone "${timezone}" is not valid. Use ${DEFAULT_TIMEZONE}.`);
  const sendDate = parseDate(row.send_date), sendTime = parseTime(row.send_time);
  const expiryDate = parseDate(row.expiry_date), expiryTime = parseTime(row.expiry_time);
  if (!sendDate) errors.push(sendDate === "" ? "Enter the send date (YYYY-MM-DD)." : `Send date "${text(row.send_date)}" is not a real date. Use YYYY-MM-DD, e.g. 2027-01-05.`);
  if (sendTime === "") errors.push("Enter the send time (HH:MM, 24 hours), e.g. 10:00.");
  if (sendTime === null) errors.push(`Send time "${text(row.send_time)}" is not a time. Use HH:MM in 24 hours, e.g. 09:30 or 18:00.`);
  if (expiryDate === null) errors.push(`Expiry date "${text(row.expiry_date)}" is not a real date. Use YYYY-MM-DD or leave it blank.`);
  if (expiryTime === null) errors.push(`Expiry time "${text(row.expiry_time)}" is not a time. Use HH:MM in 24 hours or leave it blank.`);
  if (expiryTime && !expiryDate) errors.push("Expiry time needs an expiry date. Add the date or clear the time.");

  const imageId = text(row.media_id);
  if (imageId && (!/^[1-9]\d*$/.test(imageId) || !Number.isSafeInteger(Number(imageId)))) {
    errors.push("Image ID must be a positive number from the notification media library.");
  }
  const body = {
    name: text(row.name), module: moduleOption?.value, category: category?.value, announcement_type: announcement?.value || null,
    title_en: text(row.title_en), body_en: text(row.body_en),
    ...(destination ? { destination_type: destination.key, destination_id: item ? String(item.id) : null } : {}),
    audience_type: audience.type, audience_filter: audience.filter,
    ...(imageId ? { content_type: "image", media: { default: Number(imageId) } } : { content_type: "standard" }),
    delivery_mode: "once", timezone: isValidTimezone(timezone) ? timezone : DEFAULT_TIMEZONE,
    send_date: sendDate || "", send_time: sendTime || "",
    ...(expiryDate ? { expiry_date: expiryDate, ...(expiryTime ? { expiry_time: expiryTime } : {}) } : {}),
  };
  const { value, errors: ruleErrors } = validateCampaignInput(body, { now });
  for (const key of ["company_ids", "departments", "designations"]) {
    if (audience.filter[key]?.length > value.audience_filter[key].length) errors.push("Too many or oversized audience values in " + key + ".");
  }
  for (const [instant, date, time, field] of [[value.scheduled_at, sendDate, sendTime, "Send"], [value.expires_at, expiryDate, expiryTime || "23:59", "Expiry"]]) {
    if (instant && date && time) {
      const local = localParts(instant, body.timezone);
      if (local.date !== date || local.time !== time) errors.push(field + " time does not exist in this timezone.");
    }
  }
  // The row's own messages already explain bad dates and missing items in sheet terms.
  const covered = new Set(["Send date/time is invalid.", "Expiry date is invalid."]);
  const itemCovered = (message) => destination && /^Select the /.test(message);
  for (const message of ruleErrors) {
    if (errors.includes(message) || ((!sendDate || !sendTime || expiryDate === null || expiryTime === null) && covered.has(message)) || itemCovered(message)) continue;
    errors.push(message);
  }
  if (value.scheduled_at && value.scheduled_at.getTime() <= now.getTime() + 5 * 60 * 1000) errors.push("The send time has passed or is less than 5 minutes away. Choose a later date or time.");
  return {
    body, value, errors,
    labels: {
      module: moduleOption?.label || "", category: category?.label || "", destination: destination?.label || "",
      destination_item: item ? item.name : "", destination_id: item ? String(item.id) : "", ...audience.labels,
    },
  };
}

function localParts(date, timezone) {
  const d = fromSqlUtc(date);
  if (!d) return { date: "", time: "" };
  const p = zonedParts(d, timezone || DEFAULT_TIMEZONE);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}
/**
 * A stored campaign -> one sheet row (the same columns the import reads).
 * `names` = { [entity]: Map(id -> { name, active }) } for the destination items,
 * `companies` = Map(company_id -> name). Nothing stored is changed; problems go in "Check".
 */
function campaignToRow(campaign, { names = {}, companies = new Map() } = {}) {
  const options = lists();
  const notes = [];
  const moduleOption = MODULE_OPTIONS.find((option) => option.module === campaign.module && option.screen && option.screen === campaign.target_screen)
    || MODULE_OPTIONS.find((option) => option.module === campaign.module && !option.screen);
  const send = localParts(campaign.scheduled_at || campaign.next_run_at, campaign.timezone);
  const expiry = localParts(campaign.expires_at, campaign.timezone);
  const destination = campaign.destination_type ? getDestination(campaign.destination_type) : null;
  const option = options.destinations.find((d) => d.key === campaign.destination_type);
  let item = "";
  if (campaign.destination_type && !option) notes.push(`Opens "${destination?.label || campaign.destination_type}" cannot be used in bulk upload.`);
  if (destination && moduleOption && moduleOption.module !== "common" && destination.module !== "common" && destination.module !== moduleOption.module) {
    notes.push(`"${destination.label}" belongs to another module than ${moduleOption.label}.`);
  }
  if (option?.needsItem && !campaign.destination_id) notes.push("Destination ID is missing.");
  if (option && !option.needsItem && campaign.destination_id) notes.push("This screen does not take a destination ID.");
  if (destination?.entity && ENTITY_LISTS[destination.entity] && campaign.destination_id) {
    const found = names[destination.entity]?.get(Number(campaign.destination_id));
    const Noun = ENTITY_LISTS[destination.entity].noun.replace(/^./, (c) => c.toUpperCase());
    if (!found) notes.push(`${Noun} ID ${campaign.destination_id} no longer exists.`);
    else {
      item = itemLabel({ id: campaign.destination_id, name: found.name });
      if (!found.active) notes.push(`${Noun} "${found.name}" (ID ${campaign.destination_id}) is inactive.`);
    }
  }
  const filter = campaign.audience_filter || {};
  const companyCells = (filter.company_ids || []).map((id) => (companies.has(Number(id)) ? itemLabel({ id, name: companies.get(Number(id)) }) : `#${id}`));
  if (!AUDIENCES[campaign.audience_type]) notes.push(`Audience "${campaign.audience_type}" (chosen employees) cannot be re-imported; pick companies instead.`);
  return {
    name: campaign.name || "", module: moduleOption?.label || campaign.module || "", category: CATEGORY_LABELS[campaign.category] || campaign.category || "",
    announcement_type: ANNOUNCEMENT_TYPES[campaign.announcement_type] || "",
    destination: option?.label || destination?.label || "", destination_item: item, destination_id: campaign.destination_id || "",
    title_en: campaign.title_en || "", body_en: campaign.body_en || "",
    audience: AUDIENCES[campaign.audience_type] || campaign.audience_type || "",
    company: campaign.audience_type === "company" ? companyCells.join("; ") : "",
    department: (filter.departments || []).join("; "), designation: (filter.designations || []).join("; "),
    send_date: send.date, send_time: send.time, expiry_date: expiry.date, expiry_time: expiry.date ? expiry.time : "",
    timezone: campaign.timezone || DEFAULT_TIMEZONE,
    media_id: campaign.media?.default || campaign.media?.en || "",
    status: campaign.status || "", campaign_id: campaign.campaign_id || "", export_note: notes.join(" "),
  };
}

/** Example rows built from real catalog items (none are invented). */
function examples(date, catalog = {}) {
  const service = catalog.service?.[0];
  const product = catalog.product?.[0];
  return [
    product
      ? { name: "Product of the week", module: "Products & E-commerce", category: "Marketing", destination: "Product details", destination_item: itemLabel(product), title_en: `${product.name} is on offer`.slice(0, 255), body_en: "Tap to see the price and buy.", send_date: date(3), send_time: "10:00" }
      : { name: "Weekend shopping offer", module: "Products & E-commerce", category: "Marketing", destination: "Shop home", destination_item: NO_ITEM, title_en: "Weekend deals are live", body_en: "Up to 30% off this weekend. Tap to shop.", send_date: date(3), send_time: "10:00" },
    service
      ? { name: `${service.name} reminder`.slice(0, 150), module: "Services", category: "Engagement", destination: "Service details", destination_item: itemLabel(service), title_en: `Need ${service.name}?`.slice(0, 255), body_en: "Apply in a few taps from the app.", send_date: date(4), send_time: "16:30", expiry_date: date(6), expiry_time: "20:00" }
      : { name: "Services reminder", module: "Services", category: "Engagement", destination: "Services home", destination_item: NO_ITEM, title_en: "Services in the app", body_en: "Apply for documents and insurance in a few taps.", send_date: date(4), send_time: "16:30" },
    { name: "Office closed for holiday", module: "Common / General", category: "Announcement", announcement_type: "Event or holiday", destination: "Home", destination_item: NO_ITEM, title_en: "Office holiday on Friday", body_en: "The office is closed on Friday for the festival. Support resumes on Monday.", send_date: date(5), send_time: "11:00", expiry_date: date(7) },
  ].map((row) => ({ timezone: DEFAULT_TIMEZONE, ...row }));
}

function columnLetter(n) {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/**
 * The .xlsx template / export. `catalog` fills the destination item lists,
 * `audienceOptions` the company, department and designation lists.
 */
async function buildWorkbook({ rows, exportMode = false, scopeGlobal = true, catalog = {}, audienceOptions = [] }) {
  const options = lists();
  const columns = exportMode ? EXPORT_COLUMNS : COLUMNS;
  const letterOf = (key) => columnLetter(columns.findIndex(([k]) => k === key) + 1);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Campaigns", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = columns.map(([key, header, width]) => ({ key, header, width }));
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF852BAF" } };
  // Dates, times and IDs stay text so Excel does not reformat or shift them.
  for (const key of ["send_date", "send_time", "expiry_date", "expiry_time", "destination_id"]) sheet.getColumn(key).numFmt = "@";
  rows.forEach((row) => sheet.addRow(row));

  // Destination items: one visible list per kind ("Name [#ID]"); the "Opens" value picks the list.
  const items = workbook.addWorksheet("Destination items", { views: [{ state: "frozen", ySplit: 1 }] });
  const itemNames = {};
  Object.entries(ENTITY_LISTS).forEach(([entity, meta], index) => {
    const letter = columnLetter(index + 1);
    const values = (catalog[entity] || []).map(itemLabel);
    items.getCell(`${letter}1`).value = `${meta.title} (name [#ID])`;
    items.getCell(`${letter}1`).font = { bold: true };
    items.getColumn(index + 1).width = 44;
    (values.length ? values : [`(no active ${meta.noun})`]).forEach((value, i) => { items.getCell(`${letter}${i + 2}`).value = value; });
    itemNames[entity] = `Items_${entity}`;
    workbook.definedNames.add(`'Destination items'!$${letter}$2:$${letter}$${Math.max(values.length, 1) + 1}`, itemNames[entity]);
  });

  const listSheet = workbook.addWorksheet("Lists", { state: "hidden" });
  const companyMap = new Map(audienceOptions.map((option) => [option.company_id, option.company_name]));
  const uniqueSorted = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const listColumns = {
    module: options.modules.map((o) => o.label),
    category: options.categories.map((o) => o.label),
    announcement_type: options.announcementTypes.map((o) => o.label),
    destination: options.destinations.map((o) => o.label),
    audience: (scopeGlobal ? ["all_companies", "company"] : ["assigned_companies", "company"]).map((key) => AUDIENCES[key]),
    company: [...companyMap].map(([id, name]) => itemLabel({ id, name })),
    department: [ALL_DEPARTMENTS, ...uniqueSorted(audienceOptions.map((o) => o.department))],
    designation: [ALL_DESIGNATIONS, ...uniqueSorted(audienceOptions.map((o) => o.designation))],
    timezone: [DEFAULT_TIMEZONE],
  };
  const validation = (formula, strict) => ({
    type: "list", allowBlank: true, formulae: [formula], showErrorMessage: true,
    errorStyle: strict ? "stop" : "warning", errorTitle: "Choose from the list",
    error: strict ? "Pick a value from the dropdown." : "Not in the list. For several values write them as A; B. The upload checks every value.",
  });
  Object.entries(listColumns).forEach(([key, values], index) => {
    const letter = columnLetter(index + 1);
    listSheet.getCell(`${letter}1`).value = key;
    (values.length ? values : ["(none)"]).forEach((value, i) => { listSheet.getCell(`${letter}${i + 2}`).value = value; });
    const name = `List_${key}`;
    workbook.definedNames.add(`Lists!$${letter}$2:$${letter}$${Math.max(values.length, 1) + 1}`, name);
    // Company, department and designation may hold several values ("A; B").
    const strict = !["company", "department", "designation", "timezone"].includes(key);
    const column = letterOf(key);
    for (let r = 2; r <= MAX_ROWS + 1; r++) sheet.getCell(`${column}${r}`).dataValidation = validation(name, strict);
  });
  // Opens -> name of its item list (or the one-cell "no item" list).
  const mapStart = Object.keys(listColumns).length + 2;
  const mapLetter = columnLetter(mapStart), nameLetter = columnLetter(mapStart + 1), noneLetter = columnLetter(mapStart + 2);
  listSheet.getCell(`${mapLetter}1`).value = "destination";
  listSheet.getCell(`${nameLetter}1`).value = "item list";
  options.destinations.forEach((d, i) => {
    listSheet.getCell(`${mapLetter}${i + 2}`).value = d.label;
    listSheet.getCell(`${nameLetter}${i + 2}`).value = d.needsItem ? itemNames[d.entity] : "Items_none";
  });
  listSheet.getCell(`${noneLetter}1`).value = "none";
  listSheet.getCell(`${noneLetter}2`).value = NO_ITEM;
  workbook.definedNames.add(`Lists!$${noneLetter}$2:$${noneLetter}$2`, "Items_none");
  workbook.definedNames.add(`Lists!$${mapLetter}$2:$${nameLetter}$${options.destinations.length + 1}`, "DestinationMap");
  const destinationLetter = letterOf("destination"), itemLetter = letterOf("destination_item");
  for (let r = 2; r <= MAX_ROWS + 1; r++) {
    // Dependent dropdown: Service details -> services only, Product details -> products only.
    sheet.getCell(`${itemLetter}${r}`).dataValidation = validation(`INDIRECT(VLOOKUP($${destinationLetter}${r},DestinationMap,2,FALSE))`, true);
  }

  // Excel uses a single company and department per dropdown. Multiple values
  // fall back to the scope-wide list and are checked on import.
  const groups = new Map();
  for (const o of audienceOptions) {
    const company = itemLabel({ id: o.company_id, name: o.company_name });
    for (const key of [company + "|", ...(o.department ? ["|" + o.department, company + "|" + o.department] : [])]) {
      if (!groups.has(key)) groups.set(key, new Set([ALL_DESIGNATIONS]));
      if (o.designation) groups.get(key).add(o.designation);
    }
  }
  if (groups.size) {
    let index = 2, start = 2;
    for (const [key, roles] of groups) {
      const name = "Roles_" + index;
      listSheet.getCell("O" + index).value = key;
      listSheet.getCell("P" + index).value = name;
      let end = start;
      for (const role of roles) listSheet.getCell("Q" + end++).value = role;
      workbook.definedNames.add("Lists!$Q$" + start + ":$Q$" + (end - 1), name);
      start = end;
      index++;
    }
    workbook.definedNames.add("Lists!$O$2:$P$" + (index - 1), "RoleMap");
    for (let r = 2; r <= MAX_ROWS + 1; r++) {
      const company = "$" + letterOf("company") + r;
      const department = "$" + letterOf("department") + r;
      const key = `${company}&"|"&IF(${department}="${ALL_DEPARTMENTS}","",${department})`;
      sheet.getCell(letterOf("designation") + r).dataValidation =
        validation(`INDIRECT(IFERROR(VLOOKUP(${key},RoleMap,2,FALSE),"List_designation"))`, false);
    }
  }

  const guide = workbook.addWorksheet("How to fill");
  guide.columns = [{ header: "Column", key: "c", width: 28 }, { header: "How to fill it", key: "h", width: 110 }];
  guide.getRow(1).font = { bold: true };
  [
    ["Campaign name *", "Your own name for the campaign, e.g. Weekend shopping offer. Customers do not see it."],
    ["Module *", "Dropdown. The notification category in the app (Common / General, Products & E-commerce, Services…). It does not choose who receives it."],
    ["Category *", "Dropdown. Marketing (employees can opt out), Engagement, or Announcement (company news; no offers or prices)."],
    ["Announcement type", "Dropdown. Only for Announcement rows. Announcements use the Common / General module."],
    ["Opens (tap destination)", "Dropdown. The screen that opens when the employee taps the notification. Blank = the module's default screen."],
    ["Destination Item Name", `Dropdown that follows Opens: Service details lists services, Product details lists products, and so on, shown as "Name [#ID]". For screens like Home or Shop home choose ${NO_ITEM} or leave it blank. Every list is also on the "Destination items" sheet.`],
    ["Destination ID", "Leave blank: the ID comes from the item you picked. If you fill it, it must match the item."],
    ["English title * / English message *", "Title up to 255 characters, message up to 1000."],
    ["Audience", `Dropdown. ${scopeGlobal ? "All companies" : "My assigned companies"}, or Selected companies (then fill Company). Blank = ${scopeGlobal ? "All companies" : "My assigned companies"}, or Selected companies when Company is filled.`],
    ["Company", "Dropdown of the companies you may send to. Several: Company A [#1]; Company B [#2]."],
    ["Department / Designation", `Dropdowns from your employees' records. Blank or ${ALL_DEPARTMENTS} / ${ALL_DESIGNATIONS} = everyone. Several: Sales; Marketing. The upload checks they exist in the chosen companies (and departments).`],
    ["Send date * / Send time *", "Each row has its own schedule: YYYY-MM-DD and HH:MM in 24 hours, e.g. 2027-01-05 and 16:30. At least 5 minutes from now. Plan a whole month: one row per send."],
    ["Expiry date / Expiry time", "Optional. After this moment the campaign is no longer delivered. Date only = 23:59 that day. Allow at least 10 minutes after sending."],
    ["Timezone", `Blank = ${DEFAULT_TIMEZONE}. Dates and times are read in this timezone.`],
    ["After upload", "Nothing is sent on upload. Every row is checked and shown in a preview where you can fix it; confirm to create and schedule. Recipients are counted again when each campaign is sent."],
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

module.exports = {
  COLUMNS, EXPORT_COLUMNS, MAX_ROWS, ENTITY_LISTS, NO_ITEM, lists, columnFor, parseDate, parseTime, readRows, rowInput,
  rowToBody, campaignToRow, buildWorkbook, toCsv, examples, exampleDate, itemLabel,
};
