// Parses and validates the In-house Service Master workbook (tabs "Service pricing"
// and "Service information"). Columns are matched by header text, never position.
// Amount cells keep their meaning: blank (unknown), 0 (confirmed nil), "Enquiry",
// "At Actual". Nothing missing is assumed; problems are reported per row.
const XLSX = require('xlsx');
const M = require('./serviceMoney');
const { quoteLine, rateBp } = require('./servicePricing');

const PRICING_COLUMNS = {
  code: 'Service ID', name: 'Service Display Name', mrp: 'MRP excl. GST ₹', redemption: 'Reward Redemption Discount ₹',
  total_after: 'Total after Redemption ₹', gst_rate: 'GST Rate', gst_total: 'GST on Total ₹', govt_fee: 'Govt. / Statutory Fees ₹',
  follow_up_fee: 'Follow-up Fees incl. applicable GST ₹', payable: 'Amount Payable ₹', reward_gain: 'Reward Gain ₹',
  mps_listed: 'MPS Listed Price Reference ₹', mps_professional: 'MPS Professional Fee Reference ₹', mps_govt: 'MPS Govt. Fee Estimate Reference',
  input_status: 'Pricing Input Status',
};
const INFO_COLUMNS = {
  launch_priority: 'App Launch Priority', code: 'Service ID', original_name: 'Service Name (Original)', display_name: 'Service Display Name',
  category: 'Category', sub_category: 'Sub-Category', hsn_sac: 'HSN/SAC', provider_type: 'Primary Service Provider Type',
  provider_name: 'Service Provider Name', professional_role: 'Professional Eligibility / Role', authority: 'Regulatory / Government Authority',
  documents_required: 'Documents Required', process: 'Process / Workflow', tat: 'Indicative TAT', govt_fee_note: 'Government / Statutory Fee',
  fee_basis: 'Fee Basis / Pricing Model', gst_note: 'GST on Professional Fee', deliverable: 'Deliverable / Output',
  eligibility: 'Client Eligibility / Applicability', dependency: 'Dependency / Exception', renewal: 'Renewal / Recurrence',
  scope_included: 'Service Scope Included', scope_excluded: 'Excluded / Additional Scope', faq: 'FAQ', source: 'Source / Reference',
  research_status: 'Research Status', last_reviewed: 'Last Reviewed', internal_notes: 'Internal Notes', mandatory_documents: 'Mandatory Documents',
  conditional_documents: 'Conditional Documents', inputs: 'Information / Inputs', document_caveat: 'Document Caveat',
  customer_segment: 'Customer Segment', mps_source_row: 'MPS Source Row',
};
const CODE_PATTERN = /^[A-Z]{2}\d{3,5}$/;

const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const headerKey = value => norm(value).toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Classify an amount cell. */
function parseAmount(raw) {
  const text = norm(raw);
  if (!text) return { kind: 'blank', raw: text };
  if (/^enquiry$/i.test(text)) return { kind: 'enquiry', raw: text };
  if (/^at\s*actuals?$/i.test(text)) return { kind: 'at_actual', raw: text };
  const cleaned = text.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  if (/^\d+(\.\d+)?$/.test(cleaned)) {
    const [whole, fraction = ''] = cleaned.split('.');
    if (fraction.length > 2 && /[1-9]/.test(fraction.slice(2))) return { kind: 'invalid', raw: text, reason: 'more than two decimals' };
    const value = M.decimal(`${BigInt(whole)}.${fraction.slice(0, 2).padEnd(2, '0')}`);
    return { kind: 'amount', raw: text, value, zero: M.paise(value) === 0n };
  }
  return { kind: 'invalid', raw: text };
}

function parsePercent(raw) {
  const text = norm(raw).replace(/%$/, '').trim();
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return undefined;
  // xlsx may export 0.18 for a percentage-formatted cell.
  const pct = n <= 1 && !/%/.test(String(raw)) && n > 0 ? n * 100 : n;
  return pct.toFixed(2);
}

function feeFrom(cell, label, errors) {
  switch (cell.kind) {
    case 'amount': return cell.zero ? { type: 'none', amount: '0.00' } : { type: 'fixed', amount: cell.value };
    case 'at_actual': return { type: 'at_actual', amount: null };
    case 'enquiry': return { type: 'enquiry', amount: null };
    case 'blank': errors.push(`${label} is blank. Enter 0 where confirmed nil; blank means unknown.`); return { type: 'none', amount: null };
    default: errors.push(`${label} "${cell.raw}" is not a valid amount.`); return { type: 'none', amount: null };
  }
}

function slugKey(text, used) {
  let key = norm(text).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'document';
  if (!/^[a-z]/.test(key)) key = `doc_${key}`;
  let candidate = key, n = 2;
  while (used.has(candidate)) candidate = `${key}_${n++}`;
  used.add(candidate);
  return candidate;
}

const splitList = text => norm(text).split(/;\s*/).map(item => item.trim().replace(/[.;,]+$/, '')).filter(Boolean);

/** "Form 16, if salaried" => { name: "Form 16", condition: "if salaried" } */
function splitCondition(item) {
  const match = item.match(/^(.*?)(?:,\s*|\s+)((?:if|where|when|for)\s.+)$/i);
  return match && match[1].trim() ? { name: match[1].trim(), condition: match[2].trim() } : { name: item, condition: null };
}

function parseDocuments(mandatoryText, conditionalText) {
  const docs = [];
  for (const item of splitList(mandatoryText)) {
    const { name, condition } = splitCondition(item);
    docs.push({ document_name: name, requirement_type: condition ? 'conditional' : 'mandatory', condition_note: condition });
  }
  for (const item of splitList(conditionalText)) {
    const { name, condition } = splitCondition(item);
    if (docs.some(doc => doc.document_name.toLowerCase() === name.toLowerCase())) continue;
    docs.push({ document_name: name, requirement_type: 'conditional', condition_note: condition || 'Required when applicable to the customer\'s case' });
  }
  const used = new Set();
  return docs.map((doc, index) => ({ ...doc, document_name: doc.document_name.replace(/^./, c => c.toUpperCase()).slice(0, 255), document_key: slugKey(doc.document_name, used), sort_order: index + 1 }));
}

/** "Q1. ...? answer Q2. ..." or "Q1. ...? A1. ..." => [{question, answer}] */
function parseFaq(text) {
  const body = String(text ?? '').replace(/^\s*FAQ\s*/i, '');
  const parts = body.split(/(?:^|\s)Q\d+\.\s*/).map(part => part.trim()).filter(Boolean);
  const faqs = [];
  for (const part of parts) {
    const q = part.indexOf('?');
    if (q < 0) continue;
    const question = norm(part.slice(0, q + 1));
    const answer = norm(part.slice(q + 1).replace(/^\s*A\d+\.\s*/, ''));
    if (question && answer) faqs.push({ question, answer });
  }
  return faqs;
}

function buildContent(info, warnings) {
  const variantSections = [];
  const features = [info.deliverable && `Deliverable: ${info.deliverable}`, info.scope_included && `Included: ${info.scope_included}`].filter(Boolean);
  if (features.length) variantSections.push({ section_type: 'features', title: 'What you get', content: features });
  const details = [
    info.authority && `Authority: ${info.authority}`, info.tat && `Processing time: ${info.tat}`,
    info.govt_fee_note && `Government / statutory fee: ${info.govt_fee_note}`, info.fee_basis && `Fee basis: ${info.fee_basis}`,
    info.gst_note && `GST: ${info.gst_note}`, info.renewal && `Renewal: ${info.renewal}`,
    info.professional_role && `Handled by: ${info.professional_role}`,
  ].filter(Boolean);
  if (details.length) variantSections.push({ section_type: 'details', title: 'Service details', content: details });
  const eligibility = [info.eligibility, info.customer_segment && `Customer segment: ${info.customer_segment}`].filter(Boolean);
  if (eligibility.length) variantSections.push({ section_type: 'when_required', title: 'Who can apply', content: eligibility });
  if (info.process) {
    if (info.process.includes('->')) {
      variantSections.push({ section_type: 'journey', title: 'How it works', content: info.process.split('->').map(step => [norm(step).replace(/\.+$/, '').replace(/^./, c => c.toUpperCase()), '']).filter(step => step[0]) });
    } else {
      warnings.push('Process / Workflow has no step arrows (→); it was kept as text. Check whether this column holds a document list instead of a workflow.');
      variantSections.push({ section_type: 'paragraph', title: 'Process', content: [info.process] });
    }
  }
  if (info.scope_excluded) variantSections.push({ section_type: 'paragraph', title: 'Not included', content: [info.scope_excluded] });
  const notes = [info.dependency, info.document_caveat].filter(Boolean);
  if (notes.length) variantSections.push({ section_type: 'paragraph', title: 'Important notes', content: notes });
  if (info.inputs) variantSections.push({ section_type: 'paragraph', title: 'Information we will need', content: splitList(info.inputs) });
  const faqs = parseFaq(info.faq);
  if (info.faq && !faqs.length) warnings.push('FAQ text could not be split into questions and answers; it was not imported.');
  return { variant_sections: variantSections, faqs, documents: parseDocuments(info.mandatory_documents, info.conditional_documents) };
}

function segment(value) {
  const v = norm(value).toLowerCase();
  if (v === 'individual') return 'individual';
  if (v === 'both') return 'both';
  if (['business', 'corporate', 'company'].includes(v)) return 'business';
  return null;
}

/** Map header row to field names; returns { map, missing }. */
function mapHeaders(rowKeys, columns) {
  const byKey = new Map(rowKeys.map(key => [headerKey(key), key]));
  const map = {}, missing = [];
  for (const [field, header] of Object.entries(columns)) {
    const found = byKey.get(headerKey(header));
    if (found) map[field] = found; else missing.push(header);
  }
  return { map, missing };
}

// Core catalogue columns (name, title, description, document_name …) are latin1 in the
// current database. Typographic punctuation is converted to plain equivalents; any other
// character latin1 cannot hold is reported instead of being stored as "?".
const LATIN1_SAFE = [[/[‐-―−]/g, '-'], [/→/g, '->'], [/[‘’‚′]/g, "'"], [/[“”„″]/g, '"'],
  [/…/g, '...'], [/[•●▪]/g, '-'], [/₹/g, 'Rs.'], [/[   ]/g, ' '], [/×/g, 'x']];
function latin1Safe(text) { let out = String(text ?? ''); for (const [pattern, replacement] of LATIN1_SAFE) out = out.replace(pattern, replacement); return out; }
const unsupported = text => [...new Set([...String(text)].filter(ch => ch.codePointAt(0) > 0xff))];
function pick(row, map) { return Object.fromEntries(Object.entries(map).map(([field, key]) => [field, latin1Safe(norm(row[key]))])); }

function findSheet(workbook, name) {
  const target = headerKey(name);
  return workbook.SheetNames.find(sheet => headerKey(sheet) === target);
}

/** Read a workbook buffer (xlsx/csv). CSV = single pricing tab. */
function readWorkbook(buffer, fileName = '') {
  const workbook = XLSX.read(buffer, { type: 'buffer', raw: false, cellDates: false });
  const pricingName = findSheet(workbook, 'Service pricing') || (workbook.SheetNames.length === 1 ? workbook.SheetNames[0] : null);
  const infoName = findSheet(workbook, 'Service information');
  if (!pricingName) throw M.failure('The workbook has no "Service pricing" tab.', 'SERVICE_IMPORT_FORMAT', 400);
  const rows = name => XLSX.utils.sheet_to_json(workbook.Sheets[name], { defval: '', raw: false });
  return { fileName, pricing: rows(pricingName), information: infoName ? rows(infoName) : null };
}

/**
 * Normalise and validate every row. Returns { records, fileErrors }.
 * mode 'full' requires the information tab; 'pricing_only' ignores it.
 */
function normaliseWorkbook({ pricing, information }, mode = 'full') {
  const fileErrors = [];
  if (!pricing.length) fileErrors.push('The pricing tab has no data rows.');
  const priceHeaders = mapHeaders(Object.keys(pricing[0] || {}), PRICING_COLUMNS);
  if (priceHeaders.missing.length) fileErrors.push(`Pricing tab is missing columns: ${priceHeaders.missing.join(', ')}.`);
  let infoByCode = new Map();
  if (mode === 'full') {
    if (!information) fileErrors.push('Full import needs the "Service information" tab. Use pricing-only mode for a price update.');
    else {
      const infoHeaders = mapHeaders(Object.keys(information[0] || {}), INFO_COLUMNS);
      if (infoHeaders.missing.length) fileErrors.push(`Information tab is missing columns: ${infoHeaders.missing.join(', ')}.`);
      else infoByCode = new Map(information.map(row => pick(row, infoHeaders.map)).filter(row => row.code).map(row => [row.code.toUpperCase(), row]));
    }
  }
  if (fileErrors.length) return { records: [], fileErrors };

  const seen = new Map();
  const records = pricing.map((row, index) => {
    const p = pick(row, priceHeaders.map);
    const code = p.code.toUpperCase();
    const errors = [], warnings = [];
    if (!code) errors.push('Service ID is blank.');
    else if (!CODE_PATTERN.test(code)) errors.push(`Service ID "${p.code}" must look like IT002 or DP001.`);
    if (code) seen.set(code, (seen.get(code) || 0) + 1);
    if (!p.name) errors.push('Service Display Name is blank.');

    const mrp = parseAmount(p.mrp), redemption = parseAmount(p.redemption), payable = parseAmount(p.payable), gain = parseAmount(p.reward_gain);
    const enquiry = mrp.kind === 'enquiry';
    const gst = parsePercent(p.gst_rate);
    if (gst === undefined) errors.push(`GST Rate "${p.gst_rate}" is not a percentage.`);
    else if (gst === null && !enquiry) errors.push('GST Rate is blank.');
    else if (gst !== null) { try { rateBp(gst); } catch (error) { errors.push(error.message); } }

    const pricingFields = {
      pricing_mode: enquiry ? 'enquiry_only' : 'fixed_price', gst_rate: gst ?? null,
      price: null, redemption: null, reward_gain: null,
      govt_fee_type: 'none', govt_fee: null, follow_up_fee_type: 'none', follow_up_fee: null,
      sheet_payable: payable.kind === 'amount' ? payable.value : null,
      mps_listed_price_reference: parseAmount(p.mps_listed).kind === 'amount' ? parseAmount(p.mps_listed).value : null,
      mps_professional_fee_reference: parseAmount(p.mps_professional).kind === 'amount' ? parseAmount(p.mps_professional).value : null,
      mps_govt_fee_reference: p.mps_govt || null,
      pricing_input_status: p.input_status || null,
    };
    if (enquiry) {
      for (const [label, cell] of [['Reward Redemption Discount', redemption], ['Amount Payable', payable]]) {
        if (!['enquiry', 'blank'].includes(cell.kind)) warnings.push(`${label} has a value on an enquiry-only service; it was ignored.`);
      }
      pricingFields.govt_fee_type = parseAmount(p.govt_fee).kind === 'enquiry' ? 'enquiry' : 'none';
      pricingFields.follow_up_fee_type = parseAmount(p.follow_up_fee).kind === 'enquiry' ? 'enquiry' : 'none';
    } else {
      if (mrp.kind !== 'amount') errors.push(`MRP "${p.mrp || '(blank)'}" must be an amount or "Enquiry".`);
      else pricingFields.price = mrp.value;
      if (redemption.kind !== 'amount') errors.push('Reward Redemption Discount must be an amount (0 if none).');
      else {
        pricingFields.redemption = redemption.value;
        if (M.paise(redemption.value) % 100n) errors.push('Reward Redemption Discount must be whole rupees: 1 coin redeems ₹1.');
        if (mrp.kind === 'amount' && M.paise(redemption.value) > M.paise(mrp.value)) errors.push('Reward Redemption Discount cannot exceed MRP.');
      }
      if (gain.kind !== 'amount') errors.push('Reward Gain must be an amount (0 if none).');
      else {
        pricingFields.reward_gain = gain.value;
        if (M.paise(gain.value) % 100n) warnings.push(`Reward Gain ₹${gain.value} is fractional. Wallet coins are whole numbers, so this service cannot be published until the rounding policy is approved.`);
      }
      const govt = feeFrom(parseAmount(p.govt_fee), 'Govt. / Statutory Fees', errors);
      const follow = feeFrom(parseAmount(p.follow_up_fee), 'Follow-up Fees', errors);
      Object.assign(pricingFields, { govt_fee_type: govt.type, govt_fee: govt.amount, follow_up_fee_type: follow.type, follow_up_fee: follow.amount });
    }

    let check = null;
    if (!errors.length && !enquiry) {
      check = recompute(pricingFields);
      if (payable.kind !== 'amount') errors.push('Amount Payable is not a number.');
      else if (check.with_max !== payable.value) errors.push(`Amount Payable mismatch: sheet ₹${payable.value}, calculated ₹${check.with_max}.`);
      const totalAfter = parseAmount(p.total_after), gstTotal = parseAmount(p.gst_total);
      if (totalAfter.kind === 'amount' && totalAfter.value !== check.taxable) errors.push(`Total after Redemption mismatch: sheet ₹${totalAfter.value}, calculated ₹${check.taxable}.`);
      if (gstTotal.kind === 'amount' && gstTotal.value !== check.gst) errors.push(`GST on Total mismatch: sheet ₹${gstTotal.value}, calculated ₹${check.gst}.`);
    }

    let info = null, content = null;
    if (mode === 'full') {
      info = infoByCode.get(code) || null;
      if (!info) errors.push('No matching row in the Service information tab.');
      else {
        if (info.display_name && p.name && info.display_name !== p.name) warnings.push(`Display name differs between tabs ("${p.name}" vs "${info.display_name}"); the pricing tab name is used.`);
        if (!info.category) errors.push('Category is blank.');
        if (info.hsn_sac && !/^\d{4,8}$/.test(info.hsn_sac)) errors.push(`HSN/SAC "${info.hsn_sac}" must be 4–8 digits.`);
        if (!info.hsn_sac && !enquiry) errors.push('HSN/SAC is required for GST invoicing.');
        if (!segment(info.customer_segment)) warnings.push(`Customer Segment "${info.customer_segment}" is not Individual/Business/Both; it was left empty.`);
        content = buildContent(info, warnings);
      }
    }
    const bad = unsupported([...Object.values(p), ...Object.values(info || {})].join(' '));
    if (bad.length) errors.push(`Contains characters the catalogue database cannot store yet: ${bad.join(' ')}. Replace them or approve converting the service tables to utf8mb4.`);
    return {
      row_number: index + 2, code, name: p.name, pricing: pricingFields, check,
      info: info && { ...info, customer_segment_value: segment(info.customer_segment) }, content,
      errors, warnings,
    };
  });
  for (const record of records) if (seen.get(record.code) > 1) record.errors.push(`Service ID ${record.code} appears ${seen.get(record.code)} times.`);
  return { records, fileErrors };
}

/** Engine-based check of a sheet row: payable with max redemption, taxable, GST. */
function recompute(fields) {
  const config = {
    pricing_mode: 'fixed_price', pricing_version: 1, price: fields.price, gst_rate: fields.gst_rate,
    govt_fee_type: fields.govt_fee_type, govt_fee: fields.govt_fee, follow_up_fee_type: fields.follow_up_fee_type, follow_up_fee: fields.follow_up_fee,
    govt_fee_gst_applicable: false,
    rewards: variantRewards(fields),
  };
  const coins = Number(M.paise(fields.redemption || '0') / 100n);
  const quote = quoteLine(config, { redeemCoins: coins, treatment: 'discount' });
  return { with_max: quote.final_payable_amount, without: quote.payable_without_redemption, taxable: quote.taxable_amount, gst: quote.gst_amount, quote };
}

/** Sheet reward columns => existing variant reward fields (fixed coins). */
function variantRewards(fields) {
  const redeem = fields.redemption && M.paise(fields.redemption) > 0n;
  const earn = fields.reward_gain && M.paise(fields.reward_gain) > 0n;
  return {
    can_redeem_reward: redeem ? 1 : 0, redemption_type: 'fixed', redemption_value: fields.redemption || '0.00', max_redemption_amount: null,
    can_earn_reward: earn ? 1 : 0, earn_reward_type: 'fixed', earn_reward_value: fields.reward_gain || '0.00', max_earn_reward: null,
  };
}

module.exports = { PRICING_COLUMNS, INFO_COLUMNS, parseAmount, parsePercent, parseFaq, parseDocuments, readWorkbook, normaliseWorkbook, recompute, variantRewards };
