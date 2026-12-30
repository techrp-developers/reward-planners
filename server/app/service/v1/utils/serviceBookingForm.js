// Booking form engine for paid service bookings (pure: no database, unit-tested).
//
// A form definition is versioned per service (service_booking_form_versions.definition):
//   { fields: Field[], settings: { address_requirement, allow_someone_else } }
// Field: { key, label, input_type, placeholder?, help_text?, options?: [{value,label}],
//          is_required, visible_when?: Rule, required_when?: Rule, validation?: {...},
//          prefill?: 'name'|'mobile'|'email', variant_ids?: number[] | null, sort_order, is_active }
// Rule: { field, op: 'equals'|'not_equals'|'in'|'not_in'|'filled'|'empty', value? }
//
// A field with variant_ids applies only to those variants. When a variant-scoped field
// has the same key as a common field it overrides it for those variants.
// Enquiry forms (service_enquiry_fields) are a separate system and are not touched here.

const INPUT_TYPES = ['text', 'number', 'email', 'mobile', 'date', 'dropdown', 'radio', 'checkbox', 'textarea'];
const OPTION_TYPES = new Set(['dropdown', 'radio']);
const RULE_OPS = ['equals', 'not_equals', 'in', 'not_in', 'filled', 'empty'];
const PREFILL = { name: 'name', mobile: 'phone', email: 'email' }; // field.prefill -> customer column
const FORMATS = {
  pincode: { re: /^[1-9][0-9]{5}$/, message: 'Enter a valid 6-digit PIN code.' },
  pan: { re: /^[A-Z]{5}[0-9]{4}[A-Z]$/, message: 'Enter a valid PAN (e.g. ABCDE1234F).' },
  gstin: { re: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, message: 'Enter a valid GSTIN.' },
  vehicle_number: { re: /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/, message: 'Enter a valid vehicle registration number.' },
};
const ADDRESS_REQUIREMENTS = ['billing', 'service_location'];
const RELATIONSHIPS = ['spouse', 'parent', 'child', 'sibling', 'relative', 'friend', 'colleague', 'other'];
// Never collected through a booking form: credentials and payment instruments.
const FORBIDDEN = /(password|passcode|\botp\b|one[\s_-]?time|cvv|cvc|card[\s_-]?number|upi[\s_-]?pin|atm[\s_-]?pin|net[\s_-]?banking)/i;
// Allowed but flagged: collect only when the service really needs it.
const SENSITIVE = /(aadhaar|aadhar|uid\b|bank[\s_-]?account|account[\s_-]?number|ifsc|passport[\s_-]?number|voter|religion|caste|medical|health|biometric)/i;
const MAX_FIELDS = 40;

const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const str = (value, max) => (value == null ? '' : String(value)).trim().slice(0, max);
const ids = value => (Array.isArray(value) ? [...new Set(value.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))] : []);

function normaliseRule(rule, where, errors) {
  if (rule == null || rule === '') return null;
  if (typeof rule !== 'object' || !RULE_OPS.includes(rule.op) || !/^[a-z][a-z0-9_]{1,49}$/.test(String(rule.field || ''))) { errors.push(`${where}: condition needs a field and one of ${RULE_OPS.join(', ')}.`); return null; }
  const out = { field: rule.field, op: rule.op };
  if (['equals', 'not_equals'].includes(rule.op)) out.value = str(rule.value, 255);
  if (['in', 'not_in'].includes(rule.op)) { out.value = (Array.isArray(rule.value) ? rule.value : String(rule.value ?? '').split(',')).map(v => str(v, 255)).filter(Boolean); if (!out.value.length) errors.push(`${where}: list at least one value.`); }
  return out;
}

/**
 * Validates and cleans a manager-supplied definition. Returns { definition, errors, warnings }.
 * variantIds: the service's variant ids (variant scopes must reference them).
 */
function normaliseDefinition(input, { variantIds = [] } = {}) {
  const errors = [], warnings = [];
  const raw = input && typeof input === 'object' ? input : {};
  const settings = {
    address_requirement: ADDRESS_REQUIREMENTS.includes(raw.settings?.address_requirement) ? raw.settings.address_requirement : 'billing',
    allow_someone_else: raw.settings?.allow_someone_else !== false,
  };
  const list = Array.isArray(raw.fields) ? raw.fields : [];
  if (list.length > MAX_FIELDS) errors.push(`A booking form can have at most ${MAX_FIELDS} fields.`);
  const known = new Set(variantIds.map(Number));
  const scopes = new Map(); // key -> [variant scope strings] for duplicate detection
  const fields = list.slice(0, MAX_FIELDS).map((field, index) => {
    const where = `Field ${index + 1}${field?.label ? ` (${str(field.label, 60)})` : ''}`;
    const key = str(field?.key, 50);
    if (!/^[a-z][a-z0-9_]{1,49}$/.test(key)) errors.push(`${where}: the field key must start with a letter and use lowercase letters, numbers and underscores (2–50).`);
    if (['applicant_type', 'applicant', 'name', 'mobile', 'email', 'relationship'].includes(key)) errors.push(`${where}: "${key}" is reserved for the applicant details, which every booking already collects.`);
    const label = str(field?.label, 120);
    if (!label) errors.push(`${where}: a label is required.`);
    if (FORBIDDEN.test(`${key} ${label}`)) errors.push(`${where}: booking forms must never ask for passwords, OTPs, PINs or card details.`);
    else if (SENSITIVE.test(`${key} ${label}`)) warnings.push(`${where}: this looks like sensitive personal data. Collect it only if the service cannot be delivered without it; prefer a document upload.`);
    const type = INPUT_TYPES.includes(field?.input_type) ? field.input_type : (errors.push(`${where}: choose an input type (${INPUT_TYPES.join(', ')}).`), 'text');
    let options = null;
    if (OPTION_TYPES.has(type) || (type === 'checkbox' && Array.isArray(field.options) && field.options.length)) {
      options = (Array.isArray(field.options) ? field.options : []).map(option => typeof option === 'object' && option ? { value: str(option.value ?? option.label, 100), label: str(option.label ?? option.value, 120) } : { value: str(option, 100), label: str(option, 120) }).filter(option => option.value);
      if (OPTION_TYPES.has(type) && options.length < 2) errors.push(`${where}: add at least two options.`);
      if (new Set(options.map(option => option.value)).size !== options.length) errors.push(`${where}: option values must be unique.`);
    }
    const v = field?.validation && typeof field.validation === 'object' ? field.validation : {};
    const validation = {};
    for (const name of ['min', 'max', 'min_length', 'max_length']) if (v[name] !== undefined && v[name] !== null && v[name] !== '') { const n = Number(v[name]); if (!Number.isFinite(n)) errors.push(`${where}: ${name} must be a number.`); else validation[name] = n; }
    if (v.format) { if (FORMATS[v.format]) validation.format = v.format; else errors.push(`${where}: unsupported format "${v.format}".`); }
    if (v.min_date) validation.min_date = ['today'].includes(v.min_date) || /^\d{4}-\d{2}-\d{2}$/.test(v.min_date) ? v.min_date : (errors.push(`${where}: min_date must be YYYY-MM-DD or "today".`), undefined);
    if (v.max_date) validation.max_date = ['today'].includes(v.max_date) || /^\d{4}-\d{2}-\d{2}$/.test(v.max_date) ? v.max_date : (errors.push(`${where}: max_date must be YYYY-MM-DD or "today".`), undefined);
    for (const k of Object.keys(validation)) if (validation[k] === undefined) delete validation[k];
    const variant_ids = field?.variant_ids == null || (Array.isArray(field.variant_ids) && !field.variant_ids.length) ? null : ids(field.variant_ids);
    if (variant_ids) for (const variantId of variant_ids) if (known.size && !known.has(variantId)) errors.push(`${where}: variant ${variantId} does not belong to this service.`);
    const scope = variant_ids ? variant_ids.slice().sort((a, b) => a - b).join(',') : '*';
    if (key) { const seen = scopes.get(key) || []; if (seen.includes(scope)) errors.push(`${where}: the key "${key}" is already used for the same variants.`); scopes.set(key, [...seen, scope]); }
    const prefill = field?.prefill && PREFILL[field.prefill] ? field.prefill : null;
    if (field?.prefill && !prefill) errors.push(`${where}: prefill can only map to name, mobile or email.`);
    return {
      key, label, input_type: type, placeholder: str(field?.placeholder, 120) || null, help_text: str(field?.help_text, 300) || null,
      options, is_required: Boolean(field?.is_required), visible_when: normaliseRule(field?.visible_when, `${where} visibility`, errors),
      required_when: normaliseRule(field?.required_when, `${where} conditional requirement`, errors), validation,
      prefill, variant_ids, sort_order: Number.isFinite(Number(field?.sort_order)) ? Number(field.sort_order) : index, is_active: field?.is_active !== false && field?.is_active !== 0,
    };
  });
  const keys = new Set(fields.map(field => field.key));
  for (const field of fields) for (const [name, rule] of [['visibility', field.visible_when], ['requirement', field.required_when]]) {
    if (rule && !keys.has(rule.field)) errors.push(`Field "${field.key}": the ${name} condition refers to "${rule.field}", which is not in this form.`);
    if (rule && rule.field === field.key) errors.push(`Field "${field.key}": a field cannot depend on itself.`);
  }
  return { definition: { fields: fields.sort((a, b) => a.sort_order - b.sort_order), settings }, errors, warnings };
}

/** Active fields that apply to a variant, variant overrides replacing common fields with the same key. */
function effectiveFields(definition, variantId) {
  const fields = (definition?.fields || []).filter(field => field.is_active !== false);
  const forVariant = fields.filter(field => field.variant_ids && field.variant_ids.map(Number).includes(Number(variantId)));
  const overridden = new Set(forVariant.map(field => field.key));
  return [...fields.filter(field => !field.variant_ids && !overridden.has(field.key)), ...forVariant].sort((a, b) => a.sort_order - b.sort_order);
}

function ruleMatches(rule, values) {
  if (!rule) return true;
  const value = values[rule.field];
  const filled = !(value === undefined || value === null || value === '' || value === false || (Array.isArray(value) && !value.length));
  const list = Array.isArray(value) ? value.map(String) : [String(value ?? '')];
  switch (rule.op) {
    case 'filled': return filled;
    case 'empty': return !filled;
    case 'equals': return list.includes(String(rule.value));
    case 'not_equals': return !list.includes(String(rule.value));
    case 'in': return list.some(item => rule.value.includes(item));
    case 'not_in': return !list.some(item => rule.value.includes(item));
    default: return false;
  }
}

const today = (now = new Date()) => new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10); // IST date
function coerce(field, raw, now) {
  if (raw === undefined || raw === null || raw === '') return { value: null };
  const s = typeof raw === 'string' ? raw.trim() : raw;
  const v = field.validation || {};
  switch (field.input_type) {
    case 'number': {
      if (typeof s === 'boolean' || s === '' || !Number.isFinite(Number(s))) return { error: 'Enter a number.' };
      const n = Number(s);
      if (v.min !== undefined && n < v.min) return { error: `Must be at least ${v.min}.` };
      if (v.max !== undefined && n > v.max) return { error: `Must be at most ${v.max}.` };
      return { value: n };
    }
    case 'email': return /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$/.test(String(s)) ? { value: String(s).toLowerCase() } : { error: 'Enter a valid email address.' };
    case 'mobile': { const digits = String(s).replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''); return /^[6-9]\d{9}$/.test(digits) ? { value: digits } : { error: 'Enter a valid 10-digit mobile number.' }; }
    case 'date': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s)) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) return { error: 'Enter a valid date (YYYY-MM-DD).' };
      const min = v.min_date === 'today' ? today(now) : v.min_date, max = v.max_date === 'today' ? today(now) : v.max_date;
      if (min && s < min) return { error: v.min_date === 'today' ? 'The date cannot be in the past.' : `The date must be on or after ${min}.` };
      if (max && s > max) return { error: v.max_date === 'today' ? 'The date cannot be in the future.' : `The date must be on or before ${max}.` };
      return { value: s };
    }
    case 'dropdown': case 'radio':
      return field.options.some(option => option.value === String(s)) ? { value: String(s) } : { error: 'Choose one of the listed options.' };
    case 'checkbox':
      if (field.options && field.options.length) {
        const chosen = (Array.isArray(s) ? s : [s]).map(String);
        if (chosen.some(item => !field.options.some(option => option.value === item))) return { error: 'Choose from the listed options.' };
        return { value: [...new Set(chosen)] };
      }
      if (s === true || s === 'true' || s === 1 || s === '1' || s === 'on') return { value: true };
      if (s === false || s === 'false' || s === 0 || s === '0') return { value: false };
      return { error: 'Tick or untick this box.' };
    default: {
      const text = String(s);
      if (/[<>]/.test(text)) return { error: 'Remove < and > characters.' };
      const max = v.max_length ?? (field.input_type === 'textarea' ? 2000 : 255);
      if (text.length > max) return { error: `Use at most ${max} characters.` };
      if (v.min_length && text.length < v.min_length) return { error: `Use at least ${v.min_length} characters.` };
      if (v.format) { const upper = text.toUpperCase().replace(/\s+/g, ''); if (!FORMATS[v.format].re.test(upper)) return { error: FORMATS[v.format].message }; return { value: upper }; }
      return { value: text };
    }
  }
}

/**
 * Validates the applicant block. Booking "for myself" uses the account's own details
 * (profile values win, so the applicant cannot silently differ); "someone else" needs a
 * name and mobile. The authenticated customer always remains the order owner.
 */
function validateApplicant(input, { profile = {}, settings = {} } = {}) {
  const errors = {};
  const type = input?.applicant_type === 'someone_else' ? 'someone_else' : input?.applicant_type === 'self' || input?.applicant_type == null ? 'self' : null;
  if (!type) return { errors: { applicant_type: 'Choose Myself or Someone else.' } };
  if (type === 'someone_else' && settings.allow_someone_else === false) return { errors: { applicant_type: 'This service can only be booked for yourself.' } };
  const a = input?.applicant && typeof input.applicant === 'object' ? input.applicant : {};
  const self = type === 'self';
  // For myself, account values win and the client value is used only when the profile lacks it.
  const pick = (field, own) => coerce({ input_type: field }, self ? (own || a[field]) : a[field]);
  const name = str(self ? (profile.name || a.name) : a.name, 120);
  if (!name || name.length < 2) errors['applicant.name'] = 'Enter the applicant\'s full name.';
  else if (/[<>0-9]/.test(name)) errors['applicant.name'] = 'Use letters only in the name.';
  const mobile = pick('mobile', profile.phone);
  if (mobile.error || !mobile.value) errors['applicant.mobile'] = mobile.error || 'Enter the applicant\'s mobile number.';
  const email = pick('email', profile.email);
  if (email.error) errors['applicant.email'] = email.error;
  let relationship = null;
  if (type === 'someone_else') {
    relationship = RELATIONSHIPS.includes(a.relationship) ? a.relationship : null;
    if (!relationship) errors['applicant.relationship'] = `Choose the applicant's relationship to you (${RELATIONSHIPS.join(', ')}).`;
  }
  return { errors, applicant: { applicant_type: type, name, mobile: mobile.value || null, email: email.value || null, relationship } };
}

/**
 * Validates answers against the effective fields. Hidden fields are dropped (their values
 * are never stored); conditional requirements are evaluated on the submitted values.
 * Returns { valid, errors: {key: message}, answers, visible_keys }.
 */
function validateAnswers(fields, input, { now = new Date() } = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const errors = {}, values = {}, answers = {}, visible = [];
  // First pass: coerce every known field so conditions can read clean values.
  for (const field of fields) { const result = coerce(field, raw[field.key], now); if (!result.error) values[field.key] = result.value; }
  for (const field of fields) {
    if (!ruleMatches(field.visible_when, values)) continue;
    visible.push(field.key);
    const result = coerce(field, raw[field.key], now);
    const required = field.is_required || (field.required_when ? ruleMatches(field.required_when, values) : false);
    const empty = result.value === null || result.value === undefined || result.value === false || (Array.isArray(result.value) && !result.value.length);
    if (result.error) errors[field.key] = result.error;
    else if (required && empty) errors[field.key] = `${field.label} is required.`;
    else if (!empty || result.value === false) answers[field.key] = result.value;
  }
  return { valid: !Object.keys(errors).length, errors, answers, visible_keys: visible };
}

/** Values to prefill for the signed-in customer (never other people's data). */
function prefillValues(fields, profile = {}) {
  const out = {};
  for (const field of fields) if (field.prefill && profile[PREFILL[field.prefill]]) out[field.key] = String(profile[PREFILL[field.prefill]]);
  return out;
}

/**
 * Document requirements for one order, frozen at order time.
 * docs: service_documents rows; answers: validated booking answers.
 * condition_rule (JSON Rule) on a 'conditional' document makes it mandatory when the rule
 * matches and drops it when it does not. A conditional document without a rule keeps its
 * existing is_mandatory flag and shows its condition note, exactly as before.
 */
function resolveDocuments(docs, { variantId, answers = {}, custom_variant_ids = [] } = {}) {
  const parse = value => { if (value == null || typeof value === 'object') return value; try { return JSON.parse(value); } catch { return null; } };
  const usesCustomDocuments = (Array.isArray(custom_variant_ids) ? custom_variant_ids : []).map(Number).includes(Number(variantId));
  const out = [];
  for (const doc of docs) {
    if (doc.is_active !== undefined && Number(doc.is_active) === 0) continue; // retired (migration 20261204_01)
    const scope = parse(doc.applies_to_variant_ids);
    if (usesCustomDocuments && !Array.isArray(scope)) continue;
    if (Array.isArray(scope) && scope.length && !scope.map(Number).includes(Number(variantId))) continue;
    const type = doc.requirement_type || (Number(doc.is_mandatory) ? 'mandatory' : 'optional');
    const rule = parse(doc.condition_rule);
    let requirement = type === 'mandatory' ? 'mandatory' : 'optional';
    if (type === 'conditional' && rule && rule.field) { if (!ruleMatches(rule, answers)) continue; requirement = 'mandatory'; }
    else if (type === 'conditional' && Number(doc.is_mandatory)) requirement = 'mandatory'; // legacy flag kept as-is
    out.push({
      document_key: doc.document_key, document_name: doc.document_name, requirement, requirement_type: type,
      condition_note: doc.condition_note || null, instructions: doc.instructions || null,
      is_expirable: Boolean(Number(doc.is_expirable)), requires_document_number: Boolean(Number(doc.requires_document_number)),
      number_label: doc.number_label || null, sort_order: Number(doc.sort_order || 0),
      subject: doc.subject === 'order' ? 'order' : 'applicant', document_type: doc.document_type || null,
    });
  }
  return out.sort((a, b) => a.sort_order - b.sort_order || a.document_name.localeCompare(b.document_name));
}

/** Masks personal data for summaries and lists (full values are shown only on the order view). */
function maskApplicant(applicant) {
  if (!applicant) return null;
  const mobile = applicant.mobile ? `${'•'.repeat(6)}${String(applicant.mobile).slice(-4)}` : null;
  const email = applicant.email ? String(applicant.email).replace(/^(.).*(@.*)$/, '$1•••$2') : null;
  return { applicant_type: applicant.applicant_type, name: applicant.name, mobile, email, relationship: applicant.relationship || null };
}

module.exports = {
  INPUT_TYPES, RULE_OPS, FORMATS, ADDRESS_REQUIREMENTS, RELATIONSHIPS, PREFILL,
  normaliseDefinition, normaliseRule, effectiveFields, ruleMatches, validateAnswers, validateApplicant, prefillValues, resolveDocuments, maskApplicant, fail,
};
