// In-house Service Master: import, catalogue listing, pricing edits, preview,
// publication and pricing history. Every write is audited; pricing writes also
// go to service_pricing_history. Published services never change price silently:
// imports for them are staged and applied only when a manager publishes.
const crypto = require('node:crypto');
const P = require('../utils/managerPolicy');
const M = require('../utils/serviceMoney');
const Sheet = require('../utils/serviceMasterSheet');
const Map_ = require('../utils/serviceMasterMapping');
const { resolveConfig, quoteLine, catalogueFields, MODES, FEE_TYPES, rateBp } = require('../utils/servicePricing');
const { masterSchemaReady } = require('../utils/serviceMasterSchema');
const { pricingPresentationReady, walletCapability, rewardRuleCapability } = require('../utils/serviceReadinessSchema');
const { pricingFromConfig, validApprovedMrp } = require('../utils/catalogPricing');

const PRICING_FIELDS = ['price', 'original_price', 'pricing_mode', 'gst_rate', 'govt_fee', 'govt_fee_type', 'govt_fee_gst_applicable',
  'follow_up_fee', 'follow_up_fee_type', 'can_earn_reward', 'earn_reward_type', 'earn_reward_value', 'max_earn_reward',
  'can_redeem_reward', 'redemption_type', 'redemption_value', 'max_redemption_amount',
  'mps_listed_price_reference', 'mps_professional_fee_reference', 'mps_govt_fee_reference', 'pricing_input_status', 'sheet_payable_reference',
  'approved_mrp', 'price_includes_gst'];
const SERVICE_MASTER_FIELDS = ['service_code', 'sub_category', 'hsn_sac', 'gst_rate', 'customer_segment', 'fee_basis', 'tat_text', 'provider_type', 'provider_name'];
const MASTER_LIST_FIELDS = new Set(['service_name', 'category_id', 'category_name', 'provider_name', 'provider_type', 'service_pricing_mode',
  'service_pricing_version', 'service_gst_rate', 'hsn_sac', 'service_code', 'publication_status', 'service_status', 'service_scope', 'updated_epoch', 'staged_changes']);
const json = value => (value == null ? null : JSON.stringify(value));
const parse = value => { if (value == null || typeof value === 'object') return value; try { return JSON.parse(value); } catch { return null; } };
const pick = (row, keys) => Object.fromEntries(keys.filter(key => row && key in row).map(key => [key, row[key]]));
const REWARD_FIELDS = ['can_earn_reward', 'earn_reward_type', 'earn_reward_value', 'max_earn_reward', 'can_redeem_reward', 'redemption_type', 'redemption_value', 'max_redemption_amount'];

/** Customer-facing reward terms of a variant: earn and redeem, each null when switched off. */
function rewardTerms(row) {
  const amount = value => (value === null || value === undefined || value === '' ? null : Number(value));
  return {
    earn: Number(row?.can_earn_reward) === 1 ? [row.earn_reward_type || 'fixed', amount(row.earn_reward_value), amount(row.max_earn_reward)] : null,
    redeem: Number(row?.can_redeem_reward) === 1 ? [row.redemption_type || 'fixed', amount(row.redemption_value), amount(row.max_redemption_amount)] : null,
  };
}
/** True when next shows a reward that was not live (switched on, or different terms). Switching off never needs approval. */
function rewardTermsChanged(baseline, next) {
  const before = rewardTerms(baseline), after = rewardTerms(next);
  return ['earn', 'redeem'].some(kind => after[kind] !== null && JSON.stringify(after[kind]) !== JSON.stringify(before[kind]));
}

function createServiceMasterModel(db) {
  async function ready() {
    if (!(await masterSchemaReady(db))) throw P.invalid('Service Master migration 20261201_01 is required. Ask your administrator to run it.', 503);
  }
  async function transaction(work) {
    const conn = await db.getConnection();
    try { await conn.beginTransaction(); const result = await work(conn); await conn.commit(); return result; }
    catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  }
  async function audit(conn, actor, entity, id, action, reason, before, after) {
    await conn.execute(`INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json)
      VALUES (?,'in_house',?,?,?,?,?,?)`, [actor, entity, id, action, String(reason).slice(0, 500), json(before), json(after) ?? '{}']);
  }
  async function history(conn, { serviceId, variantId, before, after, version, actor, reason, source }) {
    await conn.execute(`INSERT INTO service_pricing_history (service_id,variant_id,old_pricing,new_pricing,pricing_version,changed_by,change_reason,source)
      VALUES (?,?,?,?,?,?,?,?)`, [serviceId, variantId, json(before), json(after), version, actor, String(reason).slice(0, 500), source]);
  }

  // ---------------------------------------------------------------- pricing views
  function configFor(service, variant) { return resolveConfig(service, variant); }
  function quoteSummary(service, variant) {
    const config = configFor(service, variant);
    try {
      const fields = catalogueFields(config);
      return { ...fields, error: null };
    } catch (error) { return { pricing_mode: config.pricing_mode, error: error.message }; }
  }

  async function categoryRows(conn = db) {
    const [rows] = await conn.query("SELECT id,name,service_scope,status FROM service_categories WHERE service_scope='in_house' OR service_scope IS NULL ORDER BY sort_order,name");
    return rows;
  }

  // --------------------------------------------------------------- list / detail
  async function list(query) {
    await ready();
    if (query.view === 'services') return listServices(query);
    const { page, limit } = P.page(query);
    const mrpSupported = await pricingPresentationReady(db);
    const where = ["(s.service_scope='in_house' OR (s.service_scope IS NULL AND EXISTS (SELECT 1 FROM service_variants cv WHERE cv.service_id=s.id AND cv.variant_code IS NOT NULL)))"], args = [];
    if (query.search) { where.push('(s.name LIKE ? OR v.title LIKE ? OR v.variant_code=? OR s.service_code=?)'); const q = P.text(query.search, 'Search', 100); args.push(`%${q}%`, `%${q}%`, q.toUpperCase(), q.toUpperCase()); }
    if (query.category_id) { where.push('s.category_id=?'); args.push(P.id(query.category_id)); }
    if (query.service_id) { where.push('s.id=?'); args.push(P.id(query.service_id)); }
    if (query.pricing_mode) { if (!MODES.includes(query.pricing_mode)) throw P.invalid('Unknown pricing type.'); where.push('COALESCE(v.pricing_mode,s.pricing_mode)=?'); args.push(query.pricing_mode); }
    if (query.publication_status) { if (!['draft', 'published', 'archived'].includes(query.publication_status)) throw P.invalid('Unknown publication status.'); where.push('s.publication_status=?'); args.push(query.publication_status); }
    if (query.staged === '1') where.push("EXISTS (SELECT 1 FROM service_master_staging st WHERE st.variant_id=v.id AND st.status='pending')");
    const sorts = { code: 'COALESCE(v.variant_code,s.service_code) IS NULL, COALESCE(v.variant_code,s.service_code)', name: 's.name, v.id', updated: 'GREATEST(COALESCE(s.updated_at,0),COALESCE(v.updated_at,0)) DESC', recent: 's.id DESC, v.id' };
    const order = sorts[query.sort] || sorts.code;
    const from = `FROM service_variants v JOIN services s ON s.id=v.service_id LEFT JOIN service_categories c ON c.id=s.category_id WHERE ${where.join(' AND ')}`;
    const [[count]] = await db.query(`SELECT COUNT(*) AS total ${from}`, args);
    const [rows] = await db.query(`SELECT v.*, s.name AS service_name, s.category_id, c.name AS category_name, s.provider_name, s.provider_type,
        s.pricing_mode AS service_pricing_mode, s.pricing_version AS service_pricing_version, s.gst_rate AS service_gst_rate, s.hsn_sac, s.service_code,
        s.publication_status, s.status AS service_status, s.service_scope, UNIX_TIMESTAMP(GREATEST(COALESCE(s.updated_at,0),COALESCE(v.updated_at,0))) AS updated_epoch,
        (SELECT COUNT(*) FROM service_master_staging st WHERE st.variant_id=v.id AND st.status='pending') AS staged_changes
      ${from} ORDER BY ${order} LIMIT ${limit} OFFSET ${(page - 1) * limit}`, args);
    return {
      page, limit, total: Number(count.total), mrp_supported: mrpSupported,
      rows: rows.map(row => {
        const service = { pricing_mode: row.service_pricing_mode, pricing_version: row.service_pricing_version, gst_rate: row.service_gst_rate, hsn_sac: row.hsn_sac, service_code: row.service_code };
        return {
          variant_id: row.id, service_id: row.service_id, code: row.variant_code || row.service_code, service_name: row.service_name, variant_title: row.title,
          variant_name: row.variant_name, category_id: row.category_id, category_name: row.category_name, provider: row.provider_name || row.provider_type,
          publication_status: row.publication_status, service_status: row.service_status, needs_classification: row.service_scope !== 'in_house', variant_status: row.status,
          staged_changes: Number(row.staged_changes), updated_at: row.updated_epoch ? new Date(Number(row.updated_epoch) * 1000).toISOString() : null,
          version: rowVersion(Object.fromEntries(Object.entries(row).filter(([key]) => !MASTER_LIST_FIELDS.has(key)))),
          raw_price: row.price, original_price: row.original_price, approved_mrp: row.approved_mrp ?? null,
          price_includes_gst: Number(row.price_includes_gst || 0),
          can_earn_reward: Number(row.can_earn_reward || 0), earn_reward_type: row.earn_reward_type, earn_reward_value: row.earn_reward_value,
          max_earn_reward: row.max_earn_reward, can_redeem_reward: Number(row.can_redeem_reward || 0),
          redemption_type: row.redemption_type, redemption_value: row.redemption_value, max_redemption_amount: row.max_redemption_amount,
          ...quoteSummary(service, row),
        };
      }),
    };
  }

  async function listServices(query) {
    const { page, limit } = P.page(query);
    const where = ["s.service_scope='in_house'"], args = [];
    const pricingMode = 'COALESCE(v.pricing_mode,s.pricing_mode)';
    const modeCount = `(SELECT COUNT(DISTINCT ${pricingMode}) FROM service_variants v WHERE v.service_id=s.id)`;
    if (query.search) {
      const search = P.text(query.search, 'Search', 100);
      where.push('(s.name LIKE ? OR s.service_code=? OR EXISTS (SELECT 1 FROM service_variants v WHERE v.service_id=s.id AND (v.title LIKE ? OR v.variant_code=?)))');
      args.push(`%${search}%`, search.toUpperCase(), `%${search}%`, search.toUpperCase());
    }
    if (query.category_id) { where.push('s.category_id=?'); args.push(P.id(query.category_id)); }
    if (query.publication_status) {
      if (!['draft', 'published', 'archived'].includes(query.publication_status)) throw P.invalid('Unknown publication status.');
      where.push('s.publication_status=?'); args.push(query.publication_status);
    }
    if (query.pricing_mode === 'mixed') where.push(`${modeCount}>1`);
    else if (query.pricing_mode) {
      if (!MODES.includes(query.pricing_mode)) throw P.invalid('Unknown pricing type.');
      where.push(`${modeCount}<=1 AND COALESCE((SELECT ${pricingMode} FROM service_variants v WHERE v.service_id=s.id LIMIT 1),s.pricing_mode)=?`);
      args.push(query.pricing_mode);
    }
    const scope = `FROM services s LEFT JOIN service_categories c ON c.id=s.category_id WHERE ${where.join(' AND ')}`;
    const order = { code: 's.service_code IS NULL, s.service_code, s.id', updated: 's.updated_at DESC, s.id DESC' }[query.sort] || 's.name, s.id';
    const [[count]] = await db.query(`SELECT COUNT(*) AS total ${scope}`, args);
    const [services] = await db.query(`SELECT s.id,s.name,s.service_code,s.service_image,s.pricing_mode,s.pricing_version,s.gst_rate,s.hsn_sac,
      s.publication_status,c.name AS category_name,
      CASE WHEN NULLIF(TRIM(s.description),'') IS NULL THEN 0 ELSE 1 END AS has_description,
      EXISTS(SELECT 1 FROM service_master_staging st WHERE st.service_id=s.id AND st.status='pending') AS has_staging ${scope}
      ORDER BY ${order} LIMIT ${limit} OFFSET ${(page - 1) * limit}`, args);
    if (!services.length) return { rows: [], total: Number(count.total), page, limit };
    const [variants] = await db.query('SELECT * FROM service_variants WHERE service_id IN (?)', [services.map(service => service.id)]);
    const byService = variants.reduce((groups, variant) => {
      const group = groups.get(variant.service_id) || [];
      group.push(variant);
      groups.set(variant.service_id, group);
      return groups;
    }, new Map());
    const rows = services.map(service => {
      const options = byService.get(service.id) || [];
      const modes = new Set(options.map(variant => variant.pricing_mode || service.pricing_mode));
      const prices = options
        .filter(variant => service.publication_status === 'draft' || Number(variant.status) === 1)
        .map(variant => quoteSummary(service, variant).payable_without_redemption)
        .filter(price => price != null && M.paise(price) > 0n);
      return { ...service, variant_count: options.length, pricing_mode: modes.size > 1 ? 'mixed' : modes.values().next().value || service.pricing_mode,
        price_from: prices.reduce((lowest, price) => lowest == null || M.paise(price) < M.paise(lowest) ? price : lowest, null),
        rewards_configured: options.some(variant => Number(variant.can_earn_reward) === 1 || Number(variant.can_redeem_reward) === 1) };
    });
    return { rows, total: Number(count.total), page, limit };
  }

  async function detail(serviceId, { inHouseOnly = false } = {}) {
    await ready();
    const [[service]] = await db.query(`SELECT s.*, c.name AS category_name FROM services s LEFT JOIN service_categories c ON c.id=s.category_id WHERE s.id=? AND (s.service_scope='in_house' OR (?=0 AND s.service_scope IS NULL AND EXISTS (SELECT 1 FROM service_variants cv WHERE cv.service_id=s.id AND cv.variant_code IS NOT NULL)))`, [serviceId, Number(inHouseOnly)]);
    if (!service) throw P.invalid('In-House service not found.', 404);
    const { category_name: _category, ...plainService } = service;
    const [variants] = await db.query('SELECT * FROM service_variants WHERE service_id=? ORDER BY id', [serviceId]);
    const [sections] = await db.query('SELECT * FROM service_sections WHERE service_id=? ORDER BY sort_order,id', [serviceId]);
    const [variantSections] = await db.query('SELECT * FROM service_variant_sections WHERE variant_id IN (SELECT id FROM service_variants WHERE service_id=?) ORDER BY variant_id,sort_order,id', [serviceId]);
    const [documents] = await db.query('SELECT * FROM service_documents WHERE service_id=? ORDER BY sort_order,id', [serviceId]);
    const [fields] = await db.query('SELECT * FROM service_enquiry_fields WHERE service_id=? ORDER BY sort_order,id', [serviceId]);
    const [staged] = await db.query("SELECT * FROM service_master_staging WHERE service_id=? AND status='pending' ORDER BY id", [serviceId]);
    const [[orders]] = await db.query('SELECT COUNT(*) AS total FROM service_orders WHERE service_id=?', [serviceId]);
    return {
      service: { ...service, master_meta: parse(service.master_meta), version: rowVersion(plainService), needs_classification: service.service_scope !== 'in_house' },
      variants: variants.map(variant => ({
        ...variant, version: rowVersion(variant), pricing: quoteSummary(service, variant),
        staged: staged.filter(row => Number(row.variant_id) === Number(variant.id)).map(row => ({ ...row, payload: parse(row.payload) })),
        sections: variantSections.filter(row => Number(row.variant_id) === Number(variant.id)).map(row => ({ ...row, content: parse(row.content) })),
      })),
      sections: sections.map(row => ({ ...row, content: parse(row.content) })),
      documents, enquiry_fields: fields, enquiry_version: rowVersion(fields), order_count: Number(orders.total),
    };
  }
  const rowVersion = row => crypto.createHash('sha1').update(JSON.stringify(row, (_key, value) => (value instanceof Date ? value.toISOString() : value))).digest('hex');

  async function saveEnquiryForm(serviceId, body, actor) {
    await ready();
    if (!Array.isArray(body.fields) || body.fields.length > 50) throw P.invalid('Use up to 50 enquiry fields.');
    return transaction(async conn => {
      const [[service]] = await conn.query("SELECT id FROM services WHERE id=? AND service_scope='in_house' FOR UPDATE", [serviceId]);
      if (!service) throw P.invalid('In-House service not found.', 404);
      const [before] = await conn.query('SELECT * FROM service_enquiry_fields WHERE service_id=? ORDER BY sort_order,id FOR UPDATE', [serviceId]);
      if (rowVersion(before) !== body.version) throw P.invalid('The enquiry form changed. Refresh before saving.', 409);
      const ids = new Set();
      const names = new Set();
      for (const [index, field] of body.fields.entries()) {
        const id = field.id == null ? null : P.id(field.id);
        const label = P.text(field.label, 'Field label', 255);
        const name = P.text(field.field_name, 'Field key', 255);
        const type = field.field_type;
        if (!/^[a-z][a-z0-9_]*$/i.test(name) || names.has(name.toLowerCase())) throw P.invalid('Use unique field keys that start with a letter and contain only letters, numbers and underscores.');
        if (!['text','number','select','textarea'].includes(type)) throw P.invalid('Choose a supported enquiry field type.');
        names.add(name.toLowerCase());
        let options = null;
        if (type === 'select') {
          const existing = before.find(row => row.id === id);
          if (existing?.field_type === 'select' && field.options_text === existing.options) options = existing.options;
          else {
            const choices = P.text(field.options_text, 'Dropdown choices', 4000).split(/\r?\n/).map(choice => choice.trim()).filter(Boolean);
            if (new Set(choices).size !== choices.length) throw P.invalid('Dropdown choices must be unique.');
            options = JSON.stringify(choices);
          }
        }
        const values = [label, name, type, options, P.status(field.is_required), index];
        if (id === null) {
          await conn.query('INSERT INTO service_enquiry_fields (label,field_name,field_type,options,is_required,sort_order,service_id) VALUES (?,?,?,?,?,?,?)', [...values, serviceId]);
        } else {
          if (ids.has(id) || !before.some(row => row.id === id)) throw P.invalid('Choose enquiry fields from this service.');
          ids.add(id);
          await conn.query('UPDATE service_enquiry_fields SET label=?,field_name=?,field_type=?,options=?,is_required=?,sort_order=? WHERE service_id=? AND id=?', [...values, serviceId, id]);
        }
      }
      const removed = before.filter(row => !ids.has(row.id));
      if (removed.length) await conn.query('DELETE FROM service_enquiry_fields WHERE service_id=? AND id IN (?)', [serviceId, removed.map(row => row.id)]);
      const [after] = await conn.query('SELECT * FROM service_enquiry_fields WHERE service_id=? ORDER BY sort_order,id', [serviceId]);
      await audit(conn, actor, 'services', serviceId, 'enquiry_form_update', 'Updated the enquiry form in Service Master', before, after);
      return { fields: after, version: rowVersion(after) };
    });
  }

  // -------------------------------------------------------------- manual editing
  function validatePricing(body, current = {}) {
    const mode = body.pricing_mode ?? current.pricing_mode ?? null;
    if (mode !== null && !MODES.includes(mode)) throw P.invalid('Pricing type must be legacy, fixed_price or enquiry_only.');
    const out = {};
    if ('pricing_mode' in body) out.pricing_mode = body.pricing_mode || null;
    for (const key of ['price', 'original_price']) if (key in body) out[key] = P.money(body[key]);
    if ('gst_rate' in body) { out.gst_rate = body.gst_rate === '' || body.gst_rate == null ? null : (rateBp(String(body.gst_rate)), Number(body.gst_rate).toFixed(2)); }
    for (const [type, amount, label] of [['govt_fee_type', 'govt_fee', 'Government fee'], ['follow_up_fee_type', 'follow_up_fee', 'Follow-up fee']]) {
      if (type in body) { if (!FEE_TYPES.includes(body[type])) throw P.invalid(`${label} type must be none, fixed, at_actual or enquiry.`); out[type] = body[type]; }
      if (amount in body) out[amount] = body[amount] === '' || body[amount] == null ? null : P.money(body[amount]);
      const finalType = out[type] ?? current[type];
      const finalAmount = amount in out ? out[amount] : current[amount];
      if (finalType === 'fixed' && finalAmount == null) throw P.invalid(`${label} amount is required when the fee is fixed.`);
    }
    if ('govt_fee_gst_applicable' in body) out.govt_fee_gst_applicable = P.status(body.govt_fee_gst_applicable);
    // Approved MRP: customer-facing comparison price, same basis as the payable (GST + fixed fees).
    if ('approved_mrp' in body) out.approved_mrp = body.approved_mrp === '' || body.approved_mrp == null ? null : P.money(body.approved_mrp);
    if ('price_includes_gst' in body) out.price_includes_gst = P.status(body.price_includes_gst);
    for (const key of ['mps_listed_price_reference', 'mps_professional_fee_reference']) if (key in body) out[key] = body[key] === '' || body[key] == null ? null : P.money(body[key]);
    if ('mps_govt_fee_reference' in body) out.mps_govt_fee_reference = P.text(body.mps_govt_fee_reference ?? '', 'MPS govt fee reference', 50, false) || null;
    if ('rewards' in body) Object.assign(out, P.rewards(body.rewards));
    if (out.original_price !== undefined && out.price !== undefined && M.paise(out.price) > M.paise(out.original_price)) throw P.invalid('Price cannot exceed the regular price.');
    return out;
  }

  async function serviceFields(conn, body, before = {}) {
      const data = {};
      if ('name' in body) data.name = P.text(body.name, 'Service name');
      if ('description' in body) data.description = P.text(body.description ?? '', 'Description', 20000, false);
      if ('category_id' in body) {
        data.category_id = P.id(body.category_id);
        const [[category]] = await conn.query("SELECT id FROM service_categories WHERE id=? AND service_scope='in_house'", [data.category_id]);
        if (!category) throw P.invalid('Select an In-House category.');
      }
      if ('service_code' in body) data.service_code = body.service_code ? codeOf(body.service_code) : null;
      if ('hsn_sac' in body) { data.hsn_sac = body.hsn_sac ? String(body.hsn_sac).trim() : null; if (data.hsn_sac && !/^\d{4,8}$/.test(data.hsn_sac)) throw P.invalid('HSN/SAC must be 4–8 digits.'); }
      if ('gst_rate' in body) data.gst_rate = body.gst_rate === '' || body.gst_rate == null ? null : (rateBp(String(body.gst_rate)), Number(body.gst_rate).toFixed(2));
      if ('customer_segment' in body) { if (body.customer_segment && !['individual', 'business', 'both'].includes(body.customer_segment)) throw P.invalid('Customer segment must be individual, business or both.'); data.customer_segment = body.customer_segment || null; }
      for (const [key, label, max] of [['sub_category', 'Sub-category', 150], ['fee_basis', 'Fee basis', 100], ['tat_text', 'Indicative TAT', 255], ['provider_type', 'Provider type', 150], ['provider_name', 'Provider name', 150]]) {
        if (key in body) data[key] = P.text(body[key] ?? '', label, max, false) || null;
      }
      if ('estimated_days' in body) data.estimated_days = body.estimated_days === '' || body.estimated_days == null ? null : P.integer(body.estimated_days, 3650);
      if ('sort_order' in body) data.sort_order = P.integer(body.sort_order);
      for (const key of ['is_featured', 'is_popular', 'is_recommended', 'show_enquiry']) if (key in body) data[key] = P.status(body[key]);
      if ('pricing_mode' in body) {
        if (!MODES.includes(body.pricing_mode)) throw P.invalid('Unknown pricing type.');
        if (before.publication_status === 'published' && body.pricing_mode !== before.pricing_mode && ![true, 'true'].includes(body.confirm_live_change)) {
          throw P.invalid('This service is live. Confirm the pricing-type change; it changes what customers pay immediately.', 409);
        }
        data.pricing_mode = body.pricing_mode;
        if (body.pricing_mode === 'enquiry_only') data.show_enquiry = 1;
      }
      return data;
  }

  async function updateService(serviceId, body, actor, imagePath) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [[before]] = await conn.query(`SELECT * FROM services s WHERE s.id=? AND (s.service_scope='in_house' OR (s.service_scope IS NULL AND EXISTS (SELECT 1 FROM service_variants cv WHERE cv.service_id=s.id AND cv.variant_code IS NOT NULL))) FOR UPDATE`, [serviceId]);
      if (!before) throw P.invalid('In-House service not found.', 404);
      if (body.version !== rowVersion(before)) throw P.invalid('This service changed. Refresh before saving.', 409);
      const data = await serviceFields(conn, body, before);
      if (imagePath) data.service_image = imagePath;
      const keys = Object.keys(data);
      if (!keys.length) throw P.invalid('Nothing to update.');
      const pricingChanged = ['gst_rate', 'pricing_mode'].some(key => key in data && String(data[key]) !== String(before[key]));
      if (pricingChanged && before.publication_status === 'published' && ![true, 'true'].includes(body.confirm_live_change)) {
        throw P.invalid('Confirm the live pricing change before saving.', 409);
      }
      if (pricingChanged) data.pricing_version = Number(before.pricing_version) + 1;
      const allKeys = Object.keys(data);
      await conn.query(`UPDATE services SET ${allKeys.map(key => `${key}=?`).join(',')} WHERE id=?`, [...allKeys.map(key => data[key]), serviceId]);
      const [[after]] = await conn.query('SELECT * FROM services WHERE id=?', [serviceId]);
      await audit(conn, actor, 'services', serviceId, 'master_update', reason, before, after);
      if (pricingChanged) await history(conn, { serviceId, variantId: null, before: pick(before, ['pricing_mode', 'gst_rate', 'pricing_version']), after: pick(after, ['pricing_mode', 'gst_rate', 'pricing_version']), version: after.pricing_version, actor, reason, source: 'manager' });
      return { ...after, version: rowVersion(after) };
    });
  }

  async function updateVariantPricing(variantId, body, actor, role) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [[before]] = await conn.query(`SELECT v.* FROM service_variants v JOIN services s ON s.id=v.service_id WHERE v.id=? AND (s.service_scope='in_house' OR (s.service_scope IS NULL AND EXISTS (SELECT 1 FROM service_variants cv WHERE cv.service_id=s.id AND cv.variant_code IS NOT NULL))) FOR UPDATE`, [variantId]);
      if (!before) throw P.invalid('In-House variant not found.', 404);
      if (body.version !== rowVersion(before) && body.version !== JSON.stringify(before)) throw P.invalid('This variant changed. Refresh before saving.', 409);
      const [[service]] = await conn.query('SELECT * FROM services WHERE id=? FOR UPDATE', [before.service_id]);
      const data = validatePricing(body, before);
      const activeAfter = Number(data.can_earn_reward ?? before.can_earn_reward) === 1 || Number(data.can_redeem_reward ?? before.can_redeem_reward) === 1;
      const rewardConfigurationChanged = REWARD_FIELDS.some(key => key in data && String(data[key] ?? '') !== String(before[key] ?? ''));
      if (body.rewards && rewardConfigurationChanged && activeAfter) {
        const capability = await rewardRuleCapability(conn, role);
        if (!capability.can_configure) throw P.invalid(capability.reason || 'Reward-rule changes are not authorised.', 409);
        if (body.reward_policy_acknowledged !== true) throw P.invalid('Confirm that you are authorised to apply the approved reward configuration.', 409);
      }
      const live = service.publication_status === 'published' && Number(service.status) === 1 && Number(before.status) === 1;
      if (live && body.confirm_live_change !== true) throw P.invalid('This variant is live. Confirm that customers will see the new price immediately.', 409);
      if (('approved_mrp' in data || 'price_includes_gst' in data) && !(await pricingPresentationReady(conn))) {
        throw P.invalid('Pricing migration 20261205_01 is required for approved MRP and GST-inclusive prices. Ask your administrator to run it.', 503);
      }
      const next = { ...before, ...data };
      const quote = quoteSummary(service, next);
      if (quote.error && quote.pricing_mode !== 'enquiry_only') throw P.invalid(`Pricing is incomplete: ${quote.error}`);
      assertMrpConsistent(next, quote);
      const mrpChanged = 'approved_mrp' in data && String(data.approved_mrp ?? '') !== String(before.approved_mrp ?? '');
      if (mrpChanged && data.approved_mrp !== null && body.mrp_approval_confirmed !== true) {
        throw P.invalid('Confirm that this MRP is the approved regular comparison price for this variant. Customers will see it as the MRP.', 409);
      }
      if (mrpChanged) { data.mrp_approved_by = data.approved_mrp === null ? null : actor; data.mrp_approved_at = data.approved_mrp === null ? null : new Date(); }
      if (live) assertPublishable(service, [next]);
      data.pricing_version = Number(before.pricing_version) + 1;
      const keys = Object.keys(data);
      await conn.query(`UPDATE service_variants SET ${keys.map(key => `${key}=?`).join(',')} WHERE id=?`, [...keys.map(key => data[key]), variantId]);
      const [[after]] = await conn.query('SELECT * FROM service_variants WHERE id=?', [variantId]);
      await audit(conn, actor, 'variants', variantId, 'master_pricing', reason, before, after);
      await history(conn, { serviceId: before.service_id, variantId, before: pick(before, PRICING_FIELDS), after: pick(after, PRICING_FIELDS), version: after.pricing_version, actor, reason, source: 'manager' });
      return { ...after, version: rowVersion(after), pricing: quoteSummary(service, after) };
    });
  }

  /**
   * An approved MRP is compared with the regular payable on the same basis (GST and fixed fees
   * included), so it can never be lower than what the customer pays without an offer.
   */
  function assertMrpConsistent(variant, quote) {
    if (variant.approved_mrp == null || quote?.payable_without_redemption == null) return;
    if (M.paise(String(variant.approved_mrp)) < M.paise(quote.payable_without_redemption)) {
      throw P.invalid(`Approved MRP ₹${M.decimal(M.paise(String(variant.approved_mrp)))} is lower than the regular payable ₹${quote.payable_without_redemption} (GST and fixed fees included). Raise the MRP or clear it.`);
    }
  }

  /** Server-side preview for an unsaved form or a saved variant. */
  async function preview(body) {
    await ready();
    let service = {}, variant = {};
    if (body.variant_id) {
      const [[row]] = await db.query(`SELECT v.*, s.pricing_mode AS s_mode, s.gst_rate AS s_gst, s.hsn_sac, s.service_code, s.pricing_version AS s_version
        FROM service_variants v JOIN services s ON s.id=v.service_id WHERE v.id=? AND s.service_scope='in_house'`, [P.id(body.variant_id)]);
      if (!row) throw P.invalid('In-House variant not found.', 404);
      variant = row; service = { pricing_mode: row.s_mode, gst_rate: row.s_gst, hsn_sac: row.hsn_sac, service_code: row.service_code, pricing_version: row.s_version };
    }
    const overrides = validatePricing(body, variant);
    if (body.service_gst_rate !== undefined) service.gst_rate = body.service_gst_rate;
    if (body.service_pricing_mode) service.pricing_mode = body.service_pricing_mode;
    const config = resolveConfig(service, { ...variant, ...overrides });
    if (config.pricing_mode === 'enquiry_only') return { pricing_mode: 'enquiry_only', message: 'Enquiry-only services are not priced. Customers see Enquire Now.' };
    const offerPrice = body.offer_price ? P.money(body.offer_price) : null;
    const base = quoteLine(config, { offerPrice });
    const wallet = body.wallet_balance === undefined || body.wallet_balance === '' ? null : P.integer(body.wallet_balance);
    const maxCoins = base.rewards.max_redeem_coins;
    const eligibleCoins = wallet === null ? maxCoins : Math.min(maxCoins, wallet);
    const requested = body.requested_coins === undefined || body.requested_coins === '' || body.requested_coins === null ? null : P.integer(body.requested_coins);
    const applied = requested === null ? eligibleCoins : Math.min(eligibleCoins, requested);
    const withRedemption = quoteLine(config, { offerPrice, redeemCoins: applied });
    const maximumRedemption = quoteLine(config, { offerPrice, redeemCoins: eligibleCoins });
    const regular = offerPrice ? quoteLine(config) : base;
    const ids = { variantId: variant.id ? Number(variant.id) : null, serviceId: variant.service_id ? Number(variant.service_id) : null };
    const offer = offerPrice ? { price: offerPrice } : null;
    const capability = await walletCapability(db);
    // What customers see now (wallet capability applied) and what the configuration produces
    // once wallet settlement is enabled. Both come from the catalogue builder.
    const customerDisplay = pricingFromConfig(config, offer, capability, ids).price_display;
    const configuredDisplay = pricingFromConfig(config, offer, { redemption_enabled: true, earning_enabled: true }, ids).price_display;
    const approvedMrp = validApprovedMrp(config, regular);
    const warnings = [];
    if (config.approved_mrp != null && !approvedMrp) warnings.push(`Approved MRP ₹${config.approved_mrp} is lower than the regular payable ₹${regular.payable_without_redemption}; it will not be shown.`);
    if (base.reward_fraction_pending) warnings.push(`Reward gain ₹${base.reward_gain} is fractional; the wallet credits whole coins (${base.reward_coins}). Enter a whole amount or approve a rounding policy.`);
    if (config.pricing_mode === 'legacy') warnings.push('Legacy pricing: the price is treated as GST-inclusive but no GST rate is configured, so no tax breakdown can be shown. Switch to fixed price with a GST rate to show GST.');
    if (config.pricing_mode === 'fixed_price' && !config.price_includes_gst && base.rewards.max_redeem_coins > 0 && base.redemption_tax_treatment === 'discount') {
      warnings.push(`GST is added on top of the fee and coins reduce the taxable value, so ${base.rewards.max_redeem_coins} coins lower the payable by ₹${M.decimal(M.paise(base.payable_without_redemption) - M.paise(base.payable_with_max_redemption))} (coins + GST on them). Finance must approve this treatment.`);
    }
    const benefit = M.decimal(M.paise(base.final_payable_amount) - M.paise(withRedemption.final_payable_amount));
    return {
      without_redemption: base, with_redemption: withRedemption,
      wallet_balance: wallet, applied_coins: applied,
      // Regular payable -> RP redemption benefit -> GST and fees -> RP price -> earn coins.
      steps: {
        approved_mrp: approvedMrp, mrp_shown: configuredDisplay.mrp, mrp_source: configuredDisplay.mrp_source,
        regular_payable: regular.payable_without_redemption,
        offer_payable: offerPrice ? base.payable_without_redemption : null,
        service_price: base.payable_without_redemption,
        requested_coins: requested, wallet_balance: wallet, actual_eligible_coins: applied,
        max_redeemable_coins: maxCoins, max_eligible_coins: eligibleCoins,
        rp_coins: applied, coin_value: base.coin_value, rp_benefit: benefit,
        gst_inclusive: Boolean(base.tax_inclusive), gst_rate: withRedemption.gst_rate, taxable_amount: withRedemption.taxable_amount, gst_amount: withRedemption.gst_amount,
        govt_fee_type: withRedemption.govt_fee_type, govt_fee: withRedemption.govt_fee, follow_up_fee_type: withRedemption.follow_up_fee_type, follow_up_fee: withRedemption.follow_up_fee,
        additional_fee_notice: withRedemption.additional_fee_notice,
        rp_price: withRedemption.final_payable_amount,
        max_rp_price: maximumRedemption.final_payable_amount,
        earn_coins: base.reward_coins, reward_fraction_pending: Boolean(base.reward_fraction_pending),
        redemption_tax_treatment: base.redemption_tax_treatment || null,
      },
      customer_display: customerDisplay, configured_display: configuredDisplay, wallet_capabilities: capability,
      warnings,
      note: !capability.redemption_enabled ? capability.unavailable_reason : wallet === null ? 'Example assumes enough wallet balance; this is a configured-price preview, not checkout eligibility.' : 'Preview redemption is limited by the example wallet balance; checkout revalidates the actual wallet and offers.',
    };
  }

  // ---------------------------------------------------------------- publishing
  function assertPublishable(service, variants) {
    const problems = [];
    if (service.service_scope !== 'in_house') problems.push('Classify this service as In-House first (Classification Review); the Service Master does not classify existing records automatically.');
    const active = variants.filter(variant => Number(variant.status) === 1);
    if (!active.length) problems.push('At least one active variant is required.');
    for (const variant of active) {
      const label = variant.variant_code || variant.title || `Variant #${variant.id}`;
      const config = resolveConfig(service, variant);
      if (config.pricing_mode === 'enquiry_only') { if (Number(service.show_enquiry) !== 1 && service.pricing_mode === 'enquiry_only') problems.push(`${label}: enquiry is disabled.`); continue; }
      if (config.pricing_mode === 'fixed_price') {
        if (!service.hsn_sac) problems.push(`${label}: HSN/SAC is required for GST invoices.`);
        if (!(M.paise(variant.price) > 0n)) problems.push(`${label}: professional fee must be greater than zero.`);
      }
      for (const [flag, value, cap, what] of [['can_earn_reward', 'earn_reward_value', 'max_earn_reward', 'Reward gain'], ['can_redeem_reward', 'redemption_value', 'max_redemption_amount', 'Redemption']]) {
        if (Number(variant[flag]) !== 1) continue;
        const type = flag === 'can_earn_reward' ? variant.earn_reward_type : variant.redemption_type;
        if (type === 'fixed' && M.paise(variant[value] || '0') % 100n) problems.push(`${label}: ${what} ₹${variant[value]} is fractional; wallet coins are whole numbers. Approve a rounding policy or enter a whole amount.`);
        if (variant[cap] != null && M.paise(variant[cap]) % 100n) problems.push(`${label}: ${what} cap must be whole coins.`);
      }
      try {
        const regular = quoteLine(config);
        if (variant.approved_mrp != null && M.paise(String(variant.approved_mrp)) < M.paise(regular.payable_without_redemption)) {
          problems.push(`${label}: approved MRP ₹${variant.approved_mrp} is lower than the regular payable ₹${regular.payable_without_redemption}.`);
        }
      } catch (error) { problems.push(`${label}: ${error.message}`); }
    }
    if (problems.length) throw Object.assign(P.invalid(`This service cannot be published yet: ${problems.join(' ')}`, 422), { problems });
  }

  /**
   * Reward terms each variant had live for customers. Published service: its active variants now.
   * Unpublished/archived service: the variant rows at the moment it last left 'published'
   * (from the audit trail: the first later variant audit row holds the row as it was then).
   * Map<variantId, row|null>; null = rewards were not live for that variant.
   */
  async function liveRewardBaseline(conn, service, variants) {
    const out = new Map(variants.map(variant => [Number(variant.id), null]));
    if (service.publication_status === 'published' && Number(service.status) === 1) {
      for (const variant of variants) if (Number(variant.status) === 1) out.set(Number(variant.id), variant);
      return out;
    }
    const [[left]] = await conn.query(`SELECT id, before_json FROM service_manager_audit_logs
      WHERE entity_type='services' AND entity_id=? AND action IN ('archive','unpublish') ORDER BY id DESC LIMIT 1`, [service.id]);
    const was = parse(left?.before_json);
    if (!left || was?.publication_status !== 'published' || Number(was?.status) !== 1) return out;
    for (const variant of variants) {
      const [[later]] = await conn.query("SELECT before_json FROM service_manager_audit_logs WHERE entity_type='variants' AND entity_id=? AND id>? ORDER BY id LIMIT 1", [variant.id, left.id]);
      const then = parse(later?.before_json) || variant;
      if (Number(then.status) === 1) out.set(Number(variant.id), then);
    }
    return out;
  }

  async function publish(serviceId, body, actor, role) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [[service]] = await conn.query(`SELECT * FROM services s WHERE s.id=? AND (s.service_scope='in_house' OR (s.service_scope IS NULL AND EXISTS (SELECT 1 FROM service_variants cv WHERE cv.service_id=s.id AND cv.variant_code IS NOT NULL))) FOR UPDATE`, [serviceId]);
      if (!service) throw P.invalid('In-House service not found.', 404);
      if (service.publication_status === 'archived' && body.restore !== true) throw P.invalid('Restore this archived service explicitly before publishing.', 409);
      const [variants] = await conn.query('SELECT * FROM service_variants WHERE service_id=? FOR UPDATE', [serviceId]);
      const [staged] = await conn.query("SELECT * FROM service_master_staging WHERE service_id=? AND status='pending' ORDER BY id FOR UPDATE", [serviceId]);
      // Apply staged values in memory first, validate, then write.
      const nextService = { ...service, publication_status: 'published', status: 1 };
      const nextVariants = variants.map(variant => ({ ...variant }));
      for (const row of staged) {
        const payload = parse(row.payload) || {};
        Object.assign(nextService, payload.service || {});
        const target = nextVariants.find(variant => Number(variant.id) === Number(row.variant_id));
        if (target) Object.assign(target, payload.variant || {}, payload.activate ? { status: 1 } : {});
      }
      if (body.activate_variant_ids !== undefined) {
        if (!Array.isArray(body.activate_variant_ids) || body.activate_variant_ids.length > nextVariants.length) throw P.invalid('Choose variants from this service.');
        for (const id of new Set(body.activate_variant_ids.map(P.id))) {
          const variant = nextVariants.find(item => Number(item.id) === id);
          if (!variant) throw P.invalid('Choose variants from this service.');
          if (Number(variant.status) !== 1 && resolveConfig(nextService, variant).pricing_mode !== 'enquiry_only' && M.paise(variant.price) <= 0n) {
            throw P.invalid(`${variant.title}: save a selling price greater than zero before publishing.`, 409);
          }
          variant.status = 1;
        }
      }
      assertPublishable(nextService, nextVariants);
      // Approval is needed only when publishing makes customers see reward terms that were not
      // live before: a reward newly switched on, or a changed type/value/cap. Republishing an
      // archived/unpublished service with the reward terms it had when it was last live, or a
      // content-only change, is not a new activation.
      const baseline = await liveRewardBaseline(conn, service, variants);
      const activatesRewards = nextVariants.some(variant => Number(variant.status) === 1 && rewardTermsChanged(baseline.get(Number(variant.id)) || null, variant));
      if (activatesRewards) {
        const capability = await rewardRuleCapability(conn, role);
        if (!capability.can_configure) throw P.invalid(capability.reason || 'Reward-rule activation is not authorised.', 409);
        if (body.reward_policy_acknowledged !== true) throw P.invalid('Publishing activates reward earning/redemption. Confirm you are authorised to apply the approved reward values.', 409);
      }

      const serviceKeys = Object.keys(nextService).filter(key => ['pricing_mode', 'gst_rate', 'hsn_sac', 'show_enquiry', ...SERVICE_MASTER_FIELDS].includes(key) && String(nextService[key]) !== String(service[key]));
      const pricingVersion = Number(service.pricing_version) + (serviceKeys.some(key => ['pricing_mode', 'gst_rate'].includes(key)) ? 1 : 0);
      const sets = ['publication_status=?', 'status=1', 'pricing_version=?', ...serviceKeys.map(key => `${key}=?`)];
      await conn.query(`UPDATE services SET ${sets.join(',')} WHERE id=?`, ['published', pricingVersion, ...serviceKeys.map(key => nextService[key]), serviceId]);
      for (const variant of nextVariants) {
        const old = variants.find(item => item.id === variant.id);
        const keys = [...PRICING_FIELDS, 'status', 'variant_code'].filter(key => key in variant && String(variant[key]) !== String(old[key]));
        if (!keys.length) continue;
        const pricing = keys.some(key => PRICING_FIELDS.includes(key));
        const version = Number(old.pricing_version) + (pricing ? 1 : 0);
        await conn.query(`UPDATE service_variants SET ${keys.map(key => `${key}=?`).join(',')}, pricing_version=? WHERE id=?`, [...keys.map(key => variant[key]), version, variant.id]);
        if (pricing) await history(conn, { serviceId, variantId: variant.id, before: pick(old, PRICING_FIELDS), after: pick(variant, PRICING_FIELDS), version, actor, reason, source: 'publish' });
      }
      for (const row of staged) { const payload = parse(row.payload) || {}; if (payload.shared_content) await mergeSharedContent(conn, serviceId, payload.shared_content); }
      // services.price is the customer "from" price shown in legacy listings.
      const fromPrices = nextVariants.filter(variant => Number(variant.status) === 1).map(variant => {
        const config = resolveConfig(nextService, variant);
        if (config.pricing_mode === 'enquiry_only') return null;
        return config.pricing_mode === 'legacy' ? M.paise(variant.price) : M.paise(catalogueFields(config).payable_without_redemption);
      }).filter(value => value !== null);
      if (fromPrices.length) await conn.query('UPDATE services SET price=? WHERE id=?', [M.decimal(fromPrices.reduce((a, b) => (b < a ? b : a))), serviceId]);
      if (staged.length) await conn.query("UPDATE service_master_staging SET status='applied', applied_by=?, applied_at=NOW() WHERE service_id=? AND status='pending'", [actor, serviceId]);
      // A category created by import stays hidden until it has a live service.
      await conn.query("UPDATE service_categories SET status=1 WHERE id=? AND status=0 AND service_scope='in_house'", [service.category_id]);
      const [[after]] = await conn.query('SELECT * FROM services WHERE id=?', [serviceId]);
      await audit(conn, actor, 'services', serviceId, 'publish', reason, service, { ...after, applied_staging: staged.map(row => row.id) });
      return { service: after, applied_staging: staged.length };
    });
  }

  async function setPublication(serviceId, target, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    if (!['draft', 'archived'].includes(target)) throw P.invalid('Unknown publication change.');
    return transaction(async conn => {
      const [[service]] = await conn.query(`SELECT * FROM services s WHERE s.id=? AND (s.service_scope='in_house' OR (s.service_scope IS NULL AND EXISTS (SELECT 1 FROM service_variants cv WHERE cv.service_id=s.id AND cv.variant_code IS NOT NULL))) FOR UPDATE`, [serviceId]);
      if (!service) throw P.invalid('In-House service not found.', 404);
      await conn.query('UPDATE services SET publication_status=?, status=0 WHERE id=?', [target, serviceId]);
      const [[after]] = await conn.query('SELECT * FROM services WHERE id=?', [serviceId]);
      await audit(conn, actor, 'services', serviceId, target === 'draft' ? 'unpublish' : 'archive', reason, service, after);
      return after; // records are never hard-deleted; orders keep their snapshots
    });
  }

  async function discardStaging(serviceId, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [rows] = await conn.query("SELECT * FROM service_master_staging WHERE service_id=? AND status='pending' FOR UPDATE", [serviceId]);
      await conn.query("UPDATE service_master_staging SET status='discarded', applied_by=?, applied_at=NOW() WHERE service_id=? AND status='pending'", [actor, serviceId]);
      await audit(conn, actor, 'services', serviceId, 'discard_staged_pricing', reason, { staged: rows.map(row => row.id) }, { discarded: rows.length });
      return { discarded: rows.length };
    });
  }

  async function pricingHistory(query) {
    await ready();
    const { page, limit } = P.page(query); const where = ['1=1'], args = [];
    if (query.service_id) { where.push('h.service_id=?'); args.push(P.id(query.service_id)); }
    if (query.variant_id) { where.push('h.variant_id=?'); args.push(P.id(query.variant_id)); }
    const [[count]] = await db.query(`SELECT COUNT(*) AS total FROM service_pricing_history h WHERE ${where.join(' AND ')}`, args);
    const [rows] = await db.query(`SELECT h.*, s.name AS service_name, v.title AS variant_title, v.variant_code, u.name AS actor_name, UNIX_TIMESTAMP(h.created_at) AS created_epoch
      FROM service_pricing_history h JOIN services s ON s.id=h.service_id LEFT JOIN service_variants v ON v.id=h.variant_id LEFT JOIN eusers u ON u.user_id=h.changed_by
      WHERE ${where.join(' AND ')} ORDER BY h.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, args);
    return { page, limit, total: Number(count.total), rows: rows.map(row => ({ ...row, old_pricing: parse(row.old_pricing), new_pricing: parse(row.new_pricing), created_at: new Date(Number(row.created_epoch) * 1000).toISOString() })) };
  }

  // -------------------------------------------------------------------- import
  const codeOf = value => { const code = String(value).trim().toUpperCase(); if (!/^[A-Z]{2}\d{3,5}$/.test(code)) throw P.invalid('Service code must look like IT002 or DP001.'); return code; };

  async function plan(records, mode, conn = db) {
    const [bound] = await conn.query(`SELECT v.id, v.service_id, v.variant_code, v.title, v.variant_name, v.status, v.pricing_version, ${PRICING_FIELDS.map(key => `v.${key}`).join(',')},
        s.name AS service_name, s.publication_status, s.pricing_mode AS service_pricing_mode, s.gst_rate AS service_gst_rate, s.service_scope, s.status AS service_status
      FROM service_variants v JOIN services s ON s.id=v.service_id`);
    const byCode = new Map(bound.filter(row => row.variant_code).map(row => [row.variant_code, row]));
    const [pending] = await conn.query("SELECT variant_id, payload FROM service_master_staging WHERE status='pending'");
    const pendingByVariant = new Map(pending.map(row => [Number(row.variant_id), parse(row.payload)]));
    const planned = new Map();
    for (const record of records) {
      const entry = { code: record.code, row_number: record.row_number, name: record.name, errors: [...record.errors], warnings: [...record.warnings], pricing_mode: record.pricing.pricing_mode, check: record.check && { with_max: record.check.with_max, without: record.check.without, taxable: record.check.taxable, gst: record.check.gst }, sheet_payable: record.pricing.sheet_payable };
      let target = byCode.get(record.code);
      let action;
      if (target) action = 'update_existing';
      else if (Map_.EXISTING_VARIANTS[record.code]) {
        target = bound.find(row => Map_.variantMatches(Map_.EXISTING_VARIANTS[record.code], row) && !row.variant_code);
        if (target) action = 'bind_existing'; else entry.warnings.push('The mapped existing variant was not found (or is already bound); this code will be created as a new service.');
      }
      if (!action) {
        const parentCode = Map_.GROUPED_VARIANTS[record.code];
        if (parentCode) { action = 'new_variant'; entry.parent_code = parentCode; }
        else action = 'new_service';
      }
      if (mode === 'pricing_only' && !['update_existing', 'bind_existing'].includes(action)) entry.errors.push('Pricing-only updates can change only services already in the catalogue. Use a full import to add this code.');
      if (target) {
        if (target.service_scope && target.service_scope !== 'in_house') entry.errors.push('The matched service is not In-House; it will not be changed.');
        Object.assign(entry, { service_id: target.service_id, variant_id: target.id, service_name: target.service_name, variant_title: target.title, publication_status: target.publication_status });
        const current = { ...target, ...(pendingByVariant.get(Number(target.id))?.variant || {}) };
        const currentMode = current.pricing_mode || target.service_pricing_mode;
        const nextVariant = variantPayload(record);
        entry.old_price = { pricing_mode: currentMode, price: target.price, payable: safePayable({ pricing_mode: target.service_pricing_mode, gst_rate: target.service_gst_rate }, target) };
        entry.new_price = { pricing_mode: record.pricing.pricing_mode, price: nextVariant.price, payable_without_redemption: record.check?.without ?? null, payable_with_max_redemption: record.check?.with_max ?? null };
        const same = PRICING_FIELDS.every(key => !(key in nextVariant) || String(nextVariant[key] ?? '') === String(current[key] ?? '')) && currentMode === record.pricing.pricing_mode;
        entry.change = same ? 'unchanged' : 'update';
        entry.will_stage = target.publication_status === 'published' && Number(target.service_status) === 1;
      } else entry.change = 'new';
      entry.action = action;
      if (record.pricing.pricing_mode === 'enquiry_only') entry.enquiry_only = true;
      entry.status = entry.errors.length ? 'invalid' : entry.change;
      planned.set(record.code, entry);
    }
    for (const entry of planned.values()) {
      if (entry.action !== 'new_variant') continue;
      const parent = planned.get(entry.parent_code);
      const parentBound = byCode.get(entry.parent_code);
      if (!parent && !parentBound) { entry.errors.push(`Grouped under ${entry.parent_code}, which is neither in this file nor in the catalogue.`); entry.status = 'invalid'; }
      else if (parent?.status === 'invalid') { entry.errors.push(`Parent ${entry.parent_code} has errors.`); entry.status = 'invalid'; }
    }
    return [...planned.values()];
  }
  function safePayable(service, variant) { try { return catalogueFields(resolveConfig(service, variant)).payable_without_redemption ?? null; } catch { return null; } }

  function variantPayload(record) {
    const p = record.pricing;
    if (p.pricing_mode === 'enquiry_only') {
      return { pricing_mode: 'enquiry_only', price: '0.00', original_price: '0.00', gst_rate: p.gst_rate, govt_fee_type: p.govt_fee_type, govt_fee: null, follow_up_fee_type: p.follow_up_fee_type, follow_up_fee: null,
        can_earn_reward: 0, can_redeem_reward: 0, mps_listed_price_reference: p.mps_listed_price_reference, mps_professional_fee_reference: p.mps_professional_fee_reference,
        mps_govt_fee_reference: p.mps_govt_fee_reference, pricing_input_status: p.pricing_input_status, sheet_payable_reference: null };
    }
    return {
      pricing_mode: 'fixed_price', price: p.price, original_price: p.price, gst_rate: p.gst_rate,
      govt_fee_type: p.govt_fee_type, govt_fee: p.govt_fee, govt_fee_gst_applicable: 0, follow_up_fee_type: p.follow_up_fee_type, follow_up_fee: p.follow_up_fee,
      ...Sheet.variantRewards(p),
      mps_listed_price_reference: p.mps_listed_price_reference, mps_professional_fee_reference: p.mps_professional_fee_reference,
      mps_govt_fee_reference: p.mps_govt_fee_reference, pricing_input_status: p.pricing_input_status, sheet_payable_reference: p.sheet_payable,
    };
  }

  function summarise(entries, fileErrors) {
    const count = predicate => entries.filter(predicate).length;
    return {
      total: entries.length, file_errors: fileErrors,
      new_services: count(e => e.status !== 'invalid' && e.action === 'new_service'), new_variants: count(e => e.status !== 'invalid' && e.action === 'new_variant'),
      updates: count(e => e.status === 'update'), unchanged: count(e => e.status === 'unchanged'),
      enquiry_only: count(e => e.enquiry_only), invalid: count(e => e.status === 'invalid'),
      duplicates: count(e => e.errors.some(msg => /appears \d+ times/.test(msg))), with_warnings: count(e => e.warnings.length),
      staged_for_publish: count(e => e.status !== 'invalid' && e.will_stage),
    };
  }

  async function validateImport({ buffer, fileName, mode }, actor) {
    await ready();
    if (!['full', 'pricing_only'].includes(mode)) throw P.invalid('Import mode must be full or pricing_only.');
    const sha = crypto.createHash('sha256').update(buffer).digest('hex');
    const { records, fileErrors } = Sheet.normaliseWorkbook(Sheet.readWorkbook(buffer, fileName), mode);
    const entries = await plan(records, mode);
    const summary = summarise(entries, fileErrors);
    const [[previous]] = await db.query("SELECT id, committed_at FROM service_import_batches WHERE file_sha256=? AND mode=? AND status='committed' ORDER BY id DESC LIMIT 1", [sha, mode]);
    if (previous) summary.previously_committed_batch = Number(previous.id);
    const [result] = await db.query('INSERT INTO service_import_batches (file_name,file_sha256,mode,status,summary_json,rows_json,created_by) VALUES (?,?,?,?,?,?,?)',
      [String(fileName || 'upload').slice(0, 255), sha, mode, fileErrors.length ? 'failed' : 'validated', json(summary), json({ records, entries }), actor]);
    return { batch_id: result.insertId, file_sha256: sha, mode, summary, rows: entries };
  }

  async function errorReport(batchId) {
    await ready();
    const [[batch]] = await db.query('SELECT * FROM service_import_batches WHERE id=?', [batchId]);
    if (!batch) throw P.invalid('Import batch not found.', 404);
    const { entries = [] } = parse(batch.rows_json) || {};
    const csv = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const lines = [['Row', 'Service ID', 'Name', 'Status', 'Action', 'Sheet payable', 'Calculated payable', 'Errors', 'Warnings'].map(csv).join(',')];
    for (const e of entries) lines.push([e.row_number, e.code, e.name, e.status, e.action, e.sheet_payable, e.check?.with_max, e.errors.join(' | '), e.warnings.join(' | ')].map(csv).join(','));
    return { fileName: `service-import-${batchId}-report.csv`, body: `﻿${lines.join('\r\n')}` };
  }

  async function commitImport(batchId, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [[batch]] = await conn.query('SELECT * FROM service_import_batches WHERE id=? FOR UPDATE', [batchId]);
      if (!batch) throw P.invalid('Import batch not found.', 404);
      if (batch.status === 'committed') throw P.invalid(`Batch #${batchId} was already committed.`, 409);
      if (batch.status !== 'validated') throw P.invalid('This file failed validation. Fix the file and upload it again.', 409);
      const { records } = parse(batch.rows_json);
      // Re-plan inside the transaction: the catalogue may have changed since preview.
      const entries = await plan(records, batch.mode, conn);
      const invalid = entries.filter(entry => entry.status === 'invalid');
      if (invalid.length && body.skip_invalid !== true) throw P.invalid(`${invalid.length} rows have errors. Fix them or confirm importing only the valid rows.`, 409);
      const byCode = new Map(records.map(record => [record.code, record]));
      const results = [];
      const serviceForCode = new Map();
      const ordered = [...entries.filter(e => e.action !== 'new_variant'), ...entries.filter(e => e.action === 'new_variant')];
      for (const entry of ordered) {
        if (entry.status === 'invalid') { results.push({ code: entry.code, result: 'skipped_invalid' }); continue; }
        const record = byCode.get(entry.code);
        const outcome = await applyEntry(conn, entry, record, batch, actor, reason, serviceForCode);
        results.push({ code: entry.code, ...outcome });
      }
      await conn.query("UPDATE service_import_batches SET status='committed', committed_at=NOW() WHERE id=?", [batchId]);
      await audit(conn, actor, 'import_batches', batchId, 'import_commit', reason, null, { mode: batch.mode, results });
      return { batch_id: batchId, results, summary: summarise(entries, []) };
    });
  }

  async function ensureCategory(conn, name, actor, reason) {
    const alias = Map_.CATEGORY_ALIASES[name.toLowerCase()];
    const [[existing]] = await conn.query('SELECT id, service_scope FROM service_categories WHERE LOWER(name)=LOWER(?) ORDER BY id LIMIT 1', [alias || name]);
    if (existing) return existing.id;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 200);
    const [result] = await conn.query("INSERT INTO service_categories (name,slug,service_scope,status,display_type,sort_order) VALUES (?,?,'in_house',0,'list',0)", [name.slice(0, 100), slug]);
    await audit(conn, actor, 'categories', result.insertId, 'import_create', reason, null, { name, status: 0, note: 'Activated when its first service is published.' });
    return result.insertId;
  }

  async function writeContent(conn, serviceId, variantId, record, { serviceLevel, shared = true }) {
    const { content, info } = record;
    if (!content) return;
    let order = 1;
    for (const section of content.variant_sections) {
      await conn.query('INSERT INTO service_variant_sections (variant_id,section_type,title,content,sort_order) VALUES (?,?,?,?,?)', [variantId, section.section_type, section.title, JSON.stringify(section.content), order++]);
    }
    if (serviceLevel) {
      if (content.faqs.length) await conn.query("INSERT INTO service_sections (service_id,section_type,title,content,sort_order,status) VALUES (?,'faq','Frequently asked questions',?,1,1)", [serviceId, JSON.stringify(content.faqs)]);
      for (const doc of content.documents) {
        await conn.query('INSERT INTO service_documents (service_id,document_name,document_key,is_mandatory,is_expirable,requirement_type,condition_note,sort_order) VALUES (?,?,?,?,0,?,?,?)',
          [serviceId, doc.document_name, doc.document_key, doc.requirement_type === 'mandatory' ? 1 : 0, doc.requirement_type, doc.condition_note, doc.sort_order]);
      }
      if (record.pricing.pricing_mode === 'enquiry_only' && info?.inputs) {
        let n = 1;
        const used = new Set();
        for (const label of String(info.inputs).split(/;\s*/).map(item => item.trim()).filter(Boolean)) {
          let field = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || `field_${n}`;
          while (used.has(field)) field = `${field}_${n}`;
          used.add(field);
          await conn.query("INSERT INTO service_enquiry_fields (service_id,label,field_name,field_type,options,is_required,sort_order) VALUES (?,?,?,'textarea',NULL,0,?)", [serviceId, label.slice(0, 255), field, n++]);
        }
      }
    } else if (shared) {
      // Grouped variant: add documents the parent does not already list, as conditional for this variant.
      await mergeSharedContent(conn, serviceId, { documents: content.documents, faqs: content.faqs, label: record.name });
    }
  }

  /** Adds a grouped variant's documents (as conditional) and FAQs to its parent service. */
  async function mergeSharedContent(conn, serviceId, { documents = [], faqs = [], label }) {
    const [existing] = await conn.query('SELECT LOWER(document_name) AS name, document_key FROM service_documents WHERE service_id=?', [serviceId]);
    const names = new Set(existing.map(row => row.name)), keys = new Set(existing.map(row => row.document_key));
    for (const doc of documents) {
      if (names.has(doc.document_name.toLowerCase())) continue;
      let key = doc.document_key, n = 2; while (keys.has(key)) key = `${doc.document_key}_${n++}`; keys.add(key);
      await conn.query("INSERT INTO service_documents (service_id,document_name,document_key,is_mandatory,is_expirable,requirement_type,condition_note,sort_order) VALUES (?,?,?,0,0,'conditional',?,?)",
        [serviceId, doc.document_name, key, `Required for ${label}${doc.condition_note ? ` (${doc.condition_note})` : ''}`.slice(0, 500), 100 + doc.sort_order]);
    }
    if (!faqs.length) return;
    const [[faq]] = await conn.query("SELECT id, content FROM service_sections WHERE service_id=? AND section_type='faq' ORDER BY id LIMIT 1", [serviceId]);
    if (faq) {
      const current = parse(faq.content) || [];
      const merged = [...current, ...faqs.filter(item => !current.some(old => old.question === item.question))];
      await conn.query('UPDATE service_sections SET content=? WHERE id=?', [JSON.stringify(merged), faq.id]);
    }
  }

  function serviceMasterValues(record, { singleCode }) {
    const info = record.info || {};
    return {
      service_code: singleCode ? record.code : null, sub_category: info.sub_category || null, hsn_sac: info.hsn_sac || null, gst_rate: record.pricing.gst_rate,
      customer_segment: info.customer_segment_value || null, fee_basis: info.fee_basis || null, tat_text: info.tat || null,
      provider_type: info.provider_type || null, provider_name: info.provider_name || null,
    };
  }
  const meta = record => json({ source: 'service_master', code: record.code, sheet: record.info ? Object.fromEntries(Object.entries(record.info).filter(([key]) => key !== 'customer_segment_value')) : null, pricing_sheet: record.pricing });

  async function applyEntry(conn, entry, record, batch, actor, reason, serviceForCode) {
    const variant = variantPayload(record);
    const isGroupRoot = Object.values(Map_.GROUPED_VARIANTS).includes(entry.code);
    if (entry.action === 'new_service') {
      const categoryId = await ensureCategory(conn, record.info.category, actor, reason);
      const master = serviceMasterValues(record, { singleCode: !isGroupRoot });
      const name = isGroupRoot && Map_.NEW_GROUP_NAMES[entry.code] ? Map_.NEW_GROUP_NAMES[entry.code] : record.name;
      const [created] = await conn.query(`INSERT INTO services (category_id,name,description,price,estimated_days,status,show_enquiry,sort_order,service_scope,pricing_mode,publication_status,master_meta,${Object.keys(master).join(',')})
        VALUES (?,?,?,?,NULL,0,?,?,'in_house',?,'draft',?,${Object.keys(master).map(() => '?').join(',')})`,
        [categoryId, name.slice(0, 255), record.info.deliverable || null, record.check?.without ?? '0.00', record.pricing.pricing_mode === 'enquiry_only' ? 1 : 0, Number(record.info.launch_priority) || 0,
          record.pricing.pricing_mode, meta(record), ...Object.values(master)]);
      const serviceId = created.insertId;
      const variantId = await insertVariant(conn, serviceId, record, variant, 1);
      await writeContent(conn, serviceId, variantId, record, { serviceLevel: true });
      serviceForCode.set(entry.code, serviceId);
      await audit(conn, actor, 'services', serviceId, 'import_create', reason, null, { code: entry.code, batch: batch.id, publication_status: 'draft' });
      await history(conn, { serviceId, variantId, before: null, after: variant, version: 1, actor, reason, source: 'import' });
      return { result: 'created_draft', service_id: serviceId, variant_id: variantId };
    }
    if (entry.action === 'new_variant') {
      const parentId = serviceForCode.get(entry.parent_code) || (await serviceIdForCode(conn, entry.parent_code));
      if (!parentId) return { result: 'skipped_parent_missing' };
      const [[parent]] = await conn.query('SELECT * FROM services WHERE id=? FOR UPDATE', [parentId]);
      const live = parent.publication_status === 'published' && Number(parent.status) === 1;
      if (parent.service_code) await conn.query('UPDATE services SET service_code=NULL WHERE id=?', [parentId]); // now multi-code: codes live on variants
      const variantId = await insertVariant(conn, parentId, record, live ? { ...variant } : variant, live ? 0 : 1);
      await writeContent(conn, parentId, variantId, record, { serviceLevel: false, shared: !live });
      if (live) await stage(conn, batch.id, entry.code, parentId, variantId, { activate: true, service: liveServicePatch(record), variant: {}, shared_content: { documents: record.content?.documents || [], faqs: record.content?.faqs || [], label: record.name } }, actor);
      await audit(conn, actor, 'variants', variantId, 'import_create', reason, null, { code: entry.code, batch: batch.id, hidden_until_publish: live });
      await history(conn, { serviceId: parentId, variantId, before: null, after: variant, version: 1, actor, reason, source: 'import' });
      return { result: live ? 'created_hidden_variant_staged' : 'created_draft_variant', service_id: parentId, variant_id: variantId };
    }
    // bind_existing / update_existing
    const [[target]] = await conn.query('SELECT * FROM service_variants WHERE id=? FOR UPDATE', [entry.variant_id]);
    const [[service]] = await conn.query('SELECT * FROM services WHERE id=? FOR UPDATE', [entry.service_id]);
    if (entry.action === 'bind_existing') await conn.query('UPDATE service_variants SET variant_code=? WHERE id=?', [entry.code, target.id]);
    // Descriptive master fields do not change what customers pay; store them now.
    if (batch.mode === 'full') {
      const [[siblings]] = await conn.query('SELECT COUNT(*) AS n FROM service_variants WHERE service_id=?', [service.id]);
      const master = serviceMasterValues(record, { singleCode: Number(siblings.n) === 1 && !service.service_code });
      const descriptive = Object.fromEntries(Object.entries(master).filter(([key, value]) => !['gst_rate'].includes(key) && value !== null && service[key] == null));
      if (service.service_code === entry.code) delete descriptive.service_code;
      if (service.master_meta == null) descriptive.master_meta = meta(record);
      const keys = Object.keys(descriptive);
      if (keys.length) await conn.query(`UPDATE services SET ${keys.map(key => `${key}=?`).join(',')} WHERE id=?`, [...Object.values(descriptive), service.id]);
    }
    if (entry.status === 'unchanged') return { result: entry.action === 'bind_existing' ? 'bound_unchanged' : 'unchanged', variant_id: target.id };
    const live = service.publication_status === 'published' && Number(service.status) === 1;
    if (live) {
      await stage(conn, batch.id, entry.code, service.id, target.id, { service: liveServicePatch(record), variant }, actor);
      await audit(conn, actor, 'variants', target.id, 'import_stage', reason, pick(target, PRICING_FIELDS), { code: entry.code, staged: variant });
      return { result: entry.action === 'bind_existing' ? 'bound_and_staged' : 'staged', variant_id: target.id };
    }
    const keys = Object.keys(variant);
    const version = Number(target.pricing_version) + 1;
    await conn.query(`UPDATE service_variants SET ${keys.map(key => `${key}=?`).join(',')}, pricing_version=? WHERE id=?`, [...keys.map(key => variant[key]), version, target.id]);
    if (record.info?.hsn_sac && !service.hsn_sac) await conn.query('UPDATE services SET hsn_sac=? WHERE id=?', [record.info.hsn_sac, service.id]);
    await audit(conn, actor, 'variants', target.id, 'import_update', reason, pick(target, PRICING_FIELDS), variant);
    await history(conn, { serviceId: service.id, variantId: target.id, before: pick(target, PRICING_FIELDS), after: variant, version, actor, reason, source: 'import' });
    return { result: 'updated_draft', variant_id: target.id };
  }
  // Existing services keep their service-level pricing_mode: each imported variant carries its own
  // mode, so unmapped legacy variants of the same service keep GST-inclusive pricing.
  const liveServicePatch = record => (record.info?.hsn_sac ? { hsn_sac: record.info.hsn_sac } : {});

  async function insertVariant(conn, serviceId, record, variant, status) {
    const columns = ['service_id', 'variant_name', 'title', 'short_description', 'status', 'variant_code', ...Object.keys(variant)];
    const values = [serviceId, 'Default', record.name.slice(0, 255), record.info?.deliverable || null, status, record.code, ...Object.values(variant)];
    const [result] = await conn.query(`INSERT INTO service_variants (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`, values);
    return result.insertId;
  }
  async function serviceIdForCode(conn, code) {
    const [[row]] = await conn.query('SELECT service_id FROM service_variants WHERE variant_code=? LIMIT 1', [code]);
    return row ? row.service_id : null;
  }
  async function stage(conn, batchId, code, serviceId, variantId, payload, actor) {
    await conn.query("UPDATE service_master_staging SET status='discarded', applied_by=?, applied_at=NOW() WHERE variant_id=? AND status='pending'", [actor, variantId]);
    await conn.query('INSERT INTO service_master_staging (batch_id,code,service_id,variant_id,payload,created_by) VALUES (?,?,?,?,?,?)', [batchId, code, serviceId, variantId, json(payload), actor]);
  }

  async function batches(query) {
    await ready();
    const { page, limit } = P.page(query);
    const [[count]] = await db.query('SELECT COUNT(*) AS total FROM service_import_batches');
    const [rows] = await db.query(`SELECT b.id,b.file_name,b.mode,b.status,b.summary_json,b.created_at,b.committed_at,u.name AS actor_name FROM service_import_batches b
      LEFT JOIN eusers u ON u.user_id=b.created_by ORDER BY b.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`);
    return { page, limit, total: Number(count.total), rows: rows.map(row => ({ ...row, summary: parse(row.summary_json), summary_json: undefined })) };
  }

  return { ready, list, detail, serviceFields, rowVersion, updateService, updateVariantPricing, saveEnquiryForm, preview, publish, setPublication, discardStaging, pricingHistory, validateImport, commitImport, errorReport, batches, categoryRows, assertPublishable, plan };
}

module.exports = { createServiceMasterModel, PRICING_FIELDS, rewardTermsChanged };
