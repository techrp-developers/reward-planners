// Simple bulk upload for Service Master: one row per variant (Category, Service, Variant,
// Price or Enquiry, MRP, GST, Description). Codes are generated automatically, new services
// are drafts and nothing is published. Rows that already exist are skipped, never overwritten.
const XLSX = require('xlsx');
const P = require('../utils/managerPolicy');
const { createServiceMasterModel } = require('./serviceMasterModel');
const { createWorkspaceModel } = require('./managerWorkspaceModel');

const COLUMNS = [
  ['category', 'Category'],
  ['service', 'Service name'],
  ['variant', 'Variant name'],
  ['mode', 'Pricing (Price / Enquiry)'],
  ['mrp', 'MRP ₹'],
  ['gst', 'Add GST (Yes / No)'],
  ['gst_type', 'GST type (Included / Extra)'],
  ['gst_rate', 'GST rate %'],
  ['description', 'Description'],
];
const HEADERS = COLUMNS.map(([, label]) => label);
const EXAMPLES = [
  ['Tax & Compliance', 'Income Tax Return', 'Salaried', 'Price', '999', 'Yes', 'Extra', '18', 'ITR filing for salaried individuals'],
  ['Tax & Compliance', 'Income Tax Return', 'Business', 'Price', '2499', 'Yes', 'Included', '18', ''],
  ['Tax & Compliance', 'GST Registration', 'Proprietorship', 'Price', '1499', 'No', '', '', 'Registration for a sole proprietor'],
  ['Legal', 'Succession Certificate', 'Standard', 'Enquiry', '', '', '', '', 'Price is shared after we review your case'],
];
const GUIDE = [
  ['Column', 'How to fill it'],
  ['Category', 'An existing In-House category name, exactly as in Service Master. Leave blank when you choose a category on the upload page.'],
  ['Service name', 'Required. Rows with the same service name become variants of one service.'],
  ['Variant name', 'Required, e.g. Salaried or Standard. A variant that already exists under the service is skipped.'],
  ['Pricing (Price / Enquiry)', 'Price = customers book and pay online. Enquiry = customers send an enquiry; leave MRP and GST blank.'],
  ['MRP ₹', 'Price rows only. The price in rupees, e.g. 999 or 1499.50.'],
  ['Add GST (Yes / No)', 'Price rows only. Yes adds GST using the next two columns; No means no GST (0%).'],
  ['GST type (Included / Extra)', 'When Add GST is Yes. Included = GST is inside the MRP. Extra = GST is added at checkout. Blank = Included.'],
  ['GST rate %', 'When Add GST is Yes, e.g. 18.'],
  ['Description', 'Optional. Leave blank to use the first variant\'s description (the common description).'],
  ['Codes', 'Not needed: service and variant codes are created automatically from the names (e.g. IT001).'],
  ['After upload', 'New services are saved as drafts. Review them in Service Master and publish when ready.'],
];

const squash = value => String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
/** Header text -> column key; accepts the template labels and short forms such as "MRP" or "GST rate". */
function columnFor(header) {
  const h = squash(header);
  if (!h) return null;
  if (h.startsWith('gsttype')) return 'gst_type';
  if (h.startsWith('gstrate')) return 'gst_rate';
  if (h.startsWith('addgst') || h === 'gst') return 'gst';
  if (h.startsWith('category')) return 'category';
  if (h.startsWith('service')) return 'service';
  if (h.startsWith('variant')) return 'variant';
  if (h.startsWith('pricing') || h === 'mode' || h === 'type') return 'mode';
  if (h.startsWith('mrp') || h === 'price') return 'mrp';
  if (h.startsWith('description')) return 'description';
  return null;
}

function readRows(buffer, fileName) {
  let workbook;
  try { workbook = XLSX.read(buffer, { type: 'buffer', raw: /\.csv$/i.test(fileName || '') }); }
  catch { throw P.invalid('The file could not be read. Upload the template as .xlsx or .csv.'); }
  const sheetName = workbook.SheetNames.find(name => squash(name) === 'services') || workbook.SheetNames[0];
  const grid = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '', raw: false, blankrows: false });
  if (!grid.length) throw P.invalid('The file is empty. Add one row per variant under the header row.');
  const keys = grid[0].map(columnFor);
  for (const required of ['service', 'variant']) if (!keys.includes(required)) throw P.invalid(`The header row needs a "${COLUMNS.find(([key]) => key === required)[1]}" column. Download the template to see the columns.`);
  return grid.slice(1).map((cells, index) => {
    const row = { row_number: index + 2 };
    keys.forEach((key, i) => { if (key) row[key] = String(cells[i] ?? '').trim(); });
    return row;
  }).filter(row => COLUMNS.some(([key]) => row[key]));
}

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const RATE = /^\d{1,3}(\.\d{1,2})?$/;
const lower = value => String(value || '').trim().toLowerCase();

function createBulkUploadModel(db, { serviceMaster = createServiceMasterModel(db), workspace = createWorkspaceModel(db, { serviceMaster }) } = {}) {
  function template(format = 'xlsx') {
    if (format === 'csv') {
      const csv = [HEADERS, ...EXAMPLES].map(row => row.map(cell => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(',')).join('\r\n');
      return { body: Buffer.from(`﻿${csv}\r\n`, 'utf8'), type: 'text/csv; charset=utf-8', fileName: 'service-bulk-upload.csv' };
    }
    const workbook = XLSX.utils.book_new();
    const services = XLSX.utils.aoa_to_sheet([HEADERS, ...EXAMPLES]);
    services['!cols'] = HEADERS.map(label => ({ wch: Math.max(14, label.length + 2) }));
    XLSX.utils.book_append_sheet(workbook, services, 'Services');
    const guide = XLSX.utils.aoa_to_sheet(GUIDE);
    guide['!cols'] = [{ wch: 28 }, { wch: 110 }];
    XLSX.utils.book_append_sheet(workbook, guide, 'How to fill');
    return { body: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: 'service-bulk-upload.xlsx' };
  }

  /** Checks every row; with commit=true also creates the valid ones. */
  async function upload({ buffer, fileName, categoryId, commit }, actor) {
    const rows = readRows(buffer, fileName);
    if (!rows.length) throw P.invalid('No rows to import. Add one row per variant under the header row.');
    if (rows.length > 1000) throw P.invalid('Upload at most 1000 rows at a time.');
    const [categories] = await db.query("SELECT id, name FROM service_categories WHERE service_scope='in_house'");
    const chosen = categoryId ? categories.find(row => Number(row.id) === Number(categoryId)) : null;
    if (categoryId && !chosen) throw P.invalid('Select an In-House category.');
    const byName = new Map(categories.map(row => [lower(row.name), row]));
    const [services] = await db.query("SELECT id, name, category_id FROM services WHERE service_scope='in_house'");
    const serviceKey = (categoryIdValue, name) => `${categoryIdValue}|${lower(name)}`;
    const existingServices = new Map(services.map(row => [serviceKey(row.category_id, row.name), row]));
    const [variants] = services.length ? await db.query('SELECT service_id, variant_name FROM service_variants WHERE service_id IN (?)', [services.map(row => row.id)]) : [[]];
    const existingVariants = new Set(variants.map(row => `${row.service_id}|${lower(row.variant_name)}`));
    const seen = new Set();

    const checked = rows.map(row => {
      const errors = [], warnings = [];
      const category = row.category ? byName.get(lower(row.category)) : chosen;
      if (row.category && !category) errors.push(`Category "${row.category}" was not found. Create it in Service Master or fix the name.`);
      else if (!category) errors.push('Enter the category, or choose one on the upload page.');
      else if (chosen && row.category && Number(category.id) !== Number(chosen.id)) warnings.push(`Uses the category in the file (${category.name}), not the one chosen on the page.`);
      if (!row.service) errors.push('Enter the service name.');
      else if (row.service.length > 255) errors.push('The service name is longer than 255 characters.');
      if (!row.variant) errors.push('Enter the variant name.');
      else if (row.variant.length > 255) errors.push('The variant name is longer than 255 characters.');
      const modeText = lower(row.mode);
      const mode = !modeText ? (row.mrp ? 'fixed_price' : 'enquiry_only')
        : ['price', 'fixed', 'fixed price', 'fixed_price', 'book', 'paid'].includes(modeText) ? 'fixed_price'
          : ['enquiry', 'enquiry only', 'enquiry_only', 'enquire', 'inquiry'].includes(modeText) ? 'enquiry_only' : null;
      if (!mode) errors.push('Pricing must be Price or Enquiry.');
      let price = null, gstRate = null, gstIncluded = null;
      if (mode === 'fixed_price') {
        const mrp = String(row.mrp || '').replace(/[₹,\s]/g, '');
        if (!mrp) errors.push('Enter the MRP for a Price row.');
        else if (!MONEY.test(mrp) || Number(mrp) <= 0) errors.push('MRP must be an amount in rupees greater than 0, with up to two decimals.');
        else price = Number(mrp).toFixed(2);
        const gstText = lower(row.gst);
        const addGst = gstText ? ['yes', 'y', 'true', '1'].includes(gstText) : Boolean(row.gst_rate);
        if (gstText && !['yes', 'y', 'true', '1', 'no', 'n', 'false', '0'].includes(gstText)) errors.push('Add GST must be Yes or No.');
        if (addGst) {
          const rate = String(row.gst_rate || '').replace(/[%\s]/g, '');
          if (!rate) errors.push('Enter the GST rate, or set Add GST to No.');
          else if (!RATE.test(rate) || Number(rate) <= 0 || Number(rate) > 100) errors.push('GST rate must be from 0.01 to 100.');
          else gstRate = Number(rate).toFixed(2);
          const typeText = lower(row.gst_type);
          if (typeText && !['included', 'include', 'inclusive', 'extra', 'exclusive', 'added'].includes(typeText)) errors.push('GST type must be Included or Extra.');
          gstIncluded = !['extra', 'exclusive', 'added'].includes(typeText);
        } else gstRate = '0.00';
      } else if (mode === 'enquiry_only' && (row.mrp || row.gst_rate)) warnings.push('Enquiry rows show no price: MRP and GST are ignored.');
      if ((row.description || '').length > 5000) errors.push('The description is longer than 5000 characters.');

      const entry = { row_number: row.row_number, category: category?.name || row.category || '', category_id: category ? Number(category.id) : null,
        service: row.service || '', variant: row.variant || '', pricing_mode: mode, price, gst_rate: gstRate, gst_included: gstIncluded,
        description: row.description || '', errors, warnings, status: 'invalid' };
      if (errors.length) return entry;
      const key = `${entry.category_id}|${lower(entry.service)}|${lower(entry.variant)}`;
      if (seen.has(key)) { errors.push('This service and variant appear twice in the file.'); return entry; }
      seen.add(key);
      const service = existingServices.get(serviceKey(entry.category_id, entry.service));
      if (service && existingVariants.has(`${service.id}|${lower(entry.variant)}`)) { entry.status = 'exists'; warnings.push('This variant already exists. It is skipped, not changed.'); }
      else entry.status = service ? 'new_variant' : 'new_service';
      entry.service_id = service ? Number(service.id) : null;
      return entry;
    });
    // Within the file, only the first row of a new service creates it; later rows add variants to it.
    const created = new Set();
    for (const entry of checked) {
      if (entry.status !== 'new_service') continue;
      const key = serviceKey(entry.category_id, entry.service);
      if (created.has(key)) entry.status = 'new_variant'; else created.add(key);
    }

    const summary = () => ({
      total: checked.length,
      new_services: checked.filter(row => row.status === 'new_service').length,
      new_variants: checked.filter(row => row.status === 'new_variant' || row.status === 'new_service').length,
      existing: checked.filter(row => row.status === 'exists').length,
      invalid: checked.filter(row => row.status === 'invalid').length,
      enquiry: checked.filter(row => row.pricing_mode === 'enquiry_only').length,
    });
    if (!commit) return { committed: false, summary: summary(), rows: checked };

    const reason = 'Bulk upload from Service Master';
    const serviceIds = new Map();
    for (const entry of checked) {
      if (entry.status !== 'new_service' && entry.status !== 'new_variant') continue;
      try {
        const key = serviceKey(entry.category_id, entry.service);
        let serviceId = entry.service_id || serviceIds.get(key);
        if (!serviceId) {
          const service = await workspace.save('services', null, { workspace: 'service_master', name: entry.service, category_id: String(entry.category_id), pricing_mode: entry.pricing_mode, reason }, actor);
          serviceId = Number(service.id);
          entry.service_code = service.service_code || null;
        }
        serviceIds.set(key, serviceId);
        const variant = await workspace.save('variants', null, {
          workspace: 'service_master', service_id: String(serviceId), variant_name: entry.variant, title: entry.variant,
          short_description: entry.description, ...(entry.description ? {} : { description_mode: 'common' }), reason,
        }, actor);
        entry.variant_id = Number(variant.id);
        entry.variant_code = variant.variant_code || null;
        const pricing = entry.pricing_mode === 'enquiry_only' ? { pricing_mode: 'enquiry_only' }
          : { pricing_mode: 'fixed_price', price: entry.price, gst_rate: entry.gst_rate, ...(entry.gst_included === null ? {} : { price_includes_gst: entry.gst_included ? 1 : 0 }) };
        await serviceMaster.updateVariantPricing(entry.variant_id, { ...pricing, reason, version: serviceMaster.rowVersion(variant), confirm_live_change: false }, actor);
        entry.result = 'created';
      } catch (error) {
        entry.result = 'failed';
        entry.errors.push(error.message || 'Could not be created.');
      }
    }
    return { committed: true, summary: { ...summary(), created: checked.filter(row => row.result === 'created').length, failed: checked.filter(row => row.result === 'failed').length }, rows: checked };
  }

  return { template, upload };
}

module.exports = { createBulkUploadModel, columnFor, readRows, HEADERS };
