// Service page content of an In-House service, edited from Service Master.
// Common content is stored once per service; a variant either inherits it or keeps its
// own override for that section (see utils/serviceContentResolver for the storage map).
// Nothing is copied between variants: saving common content changes only the service-level
// rows, and every inheriting variant picks it up at read time. Custom variant rows are
// never touched by a common save. Documents stay managed in the Documents tab; this model
// only previews the effective documents per variant.
const P = require('../utils/managerPolicy');
const R = require('../utils/serviceContentResolver');
const { resolveDocuments } = require('../utils/serviceBookingForm');
const { customVariantIds } = require('../utils/serviceDocumentModes');

const EDITABLE = Object.keys(R.SECTIONS); // description, included, journey, important, faq
const MAX_ITEMS = 50;
const strings = value => (Array.isArray(value) ? value : []).map(item => String(item ?? '').trim()).filter(Boolean);
const clean = (value, label, max = 1000) => { const text = String(value ?? '').trim(); if (text.length > max) throw P.invalid(`${label} is longer than ${max} characters.`); return text; };
const lines = (value, label) => { const list = strings(value); if (list.length > MAX_ITEMS) throw P.invalid(`${label}: at most ${MAX_ITEMS} items.`); return list.map((item, i) => clean(item, `${label} item ${i + 1}`)); };
const marks = list => list.map(() => '?').join(',');

/** Rows (variant types, parsed content) of one section -> the editor's shape. */
function toValue(section, rows) {
  const of = type => rows.filter(row => row.section_type === type && !R.isEmpty(row.content));
  if (section === 'description') { const row = rows.find(r => r.section_type === 'description'); return { text: row ? String(row.content ?? '') : '' }; }
  if (section === 'included') return { features: strings(of('features')[0]?.content), details: strings(of('details')[0]?.content) };
  if (section === 'journey') {
    const row = of('journey')[0];
    const steps = (Array.isArray(row?.content) ? row.content : []).map(step => Array.isArray(step) ? { title: String(step[0] ?? ''), text: String(step[1] ?? '') } : { title: String(step?.title ?? step ?? ''), text: String(step?.text ?? step?.description ?? '') });
    return { title: row?.title || '', steps };
  }
  if (section === 'faq') {
    const row = of('faq')[0];
    return { title: row?.title || '', items: (Array.isArray(row?.content) ? row.content : []).map(item => ({ question: String(item?.question ?? ''), answer: String(item?.answer ?? '') })) };
  }
  const when = of('when_required')[0];
  return {
    when_required: when ? { title: when.title || '', lines: strings(when.content) } : null,
    paragraphs: of('paragraph').map(row => ({ title: row.title || '', lines: strings(row.content) })),
  };
}

/** Validated editor value -> rows in variant types ({section_type,title,content}). Empty value -> []. */
function toRows(section, value = {}) {
  if (section === 'description') { const text = clean(value.text, 'Description', 20000); return text ? [{ section_type: 'description', title: null, content: text }] : []; }
  if (section === 'included') {
    const features = lines(value.features, "What's included"), details = lines(value.details, 'Service details');
    return [...features.length ? [{ section_type: 'features', title: null, content: features }] : [], ...details.length ? [{ section_type: 'details', title: null, content: details }] : []];
  }
  if (section === 'journey') {
    const steps = (Array.isArray(value.steps) ? value.steps : []).map((step, i) => [clean(step?.title, `Step ${i + 1} title`, 255), clean(step?.text, `Step ${i + 1} description`)]).filter(([title, text]) => title || text);
    if (steps.length > MAX_ITEMS) throw P.invalid(`How it works: at most ${MAX_ITEMS} steps.`);
    if (steps.some(([title]) => !title)) throw P.invalid('Every step needs a title.');
    return steps.length ? [{ section_type: 'journey', title: clean(value.title, 'How it works heading', 255) || null, content: steps }] : [];
  }
  if (section === 'faq') {
    const items = (Array.isArray(value.items) ? value.items : []).map((item, i) => ({ question: clean(item?.question, `Question ${i + 1}`, 500), answer: clean(item?.answer, `Answer ${i + 1}`, 3000) })).filter(item => item.question || item.answer);
    if (items.length > MAX_ITEMS) throw P.invalid(`FAQ: at most ${MAX_ITEMS} questions.`);
    if (items.some(item => !item.question || !item.answer)) throw P.invalid('Every FAQ needs both a question and an answer.');
    return items.length ? [{ section_type: 'faq', title: clean(value.title, 'FAQ heading', 255) || 'Frequently asked questions', content: items }] : [];
  }
  if (section === 'important') {
    const rows = [];
    const when = value.when_required ? lines(value.when_required.lines, 'When is it required') : [];
    if (when.length) rows.push({ section_type: 'when_required', title: clean(value.when_required.title, 'Heading', 255) || null, content: when });
    const paragraphs = Array.isArray(value.paragraphs) ? value.paragraphs : [];
    if (paragraphs.length > 20) throw P.invalid('Important information: at most 20 blocks.');
    for (const [i, block] of paragraphs.entries()) {
      const text = lines(block?.lines, `Block ${i + 1}`);
      if (text.length) rows.push({ section_type: 'paragraph', title: clean(block?.title, `Block ${i + 1} heading`, 255) || null, content: text });
    }
    return rows;
  }
  throw P.invalid('Unknown content section.');
}

/** Migration 20261212_02 widens the section enums; until it runs, content cannot be saved. */
async function schemaReady(conn) {
  const [rows] = await conn.execute(`SELECT TABLE_NAME AS t, COLUMN_TYPE AS c FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND COLUMN_NAME='section_type' AND TABLE_NAME IN ('service_sections','service_variant_sections')`);
  const type = name => String(rows.find(row => (row.t || row.TABLE_NAME) === name)?.c || '');
  return type('service_sections').includes("'common_features'") && type('service_variant_sections').includes("'description'");
}

function createServiceContentModel(db, { isSchemaReady = schemaReady } = {}) {
  async function transaction(work) {
    const conn = await db.getConnection();
    try { await conn.beginTransaction(); const result = await work(conn); await conn.commit(); return result; }
    catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  }
  /** One audit row: service, variant (null = common), section, previous and new content, inheritance change, manager; created_at = timestamp. */
  async function audit(conn, actor, serviceId, action, reason, before, after) {
    await conn.execute(`INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json)
      VALUES (?,'in_house','service_content',?,?,?,?,?)`, [actor, serviceId, action, String(reason || 'Service page content updated').slice(0, 500), JSON.stringify(before ?? null), JSON.stringify(after ?? null)]);
  }
  async function loadService(conn, serviceId, lock = false) {
    const [[service]] = await conn.execute(`SELECT id, name, description, service_scope FROM services WHERE id=?${lock ? ' FOR UPDATE' : ''}`, [serviceId]);
    if (!service) throw P.invalid('Service not found.', 404);
    if (service.service_scope !== 'in_house') throw P.invalid('This service is outside the In-House workspace.', 403);
    const [variants] = await conn.execute('SELECT id, variant_name, title, short_description, status FROM service_variants WHERE service_id=? ORDER BY id', [serviceId]);
    return { service, variants };
  }
  async function requireSchema(conn) {
    if (!(await isSchemaReady(conn))) throw P.invalid('Service page content needs database migration 20261212_02_service_common_content.sql.', 503);
  }
  async function variantRows(conn, variantId, types) {
    const [rows] = await conn.execute(`SELECT section_type, title, content, sort_order FROM service_variant_sections WHERE variant_id=? AND section_type IN (${marks(types)}) ORDER BY sort_order, id`, [variantId, ...types]);
    return rows.map(row => ({ ...row, content: R.parse(row.content) }));
  }
  async function commonRows(conn, serviceId, types) {
    const prefixed = types.map(R.commonType);
    const [rows] = await conn.execute(`SELECT section_type, title, content, sort_order FROM service_sections WHERE service_id=? AND section_type IN (${marks(prefixed)}) ORDER BY sort_order, id`, [serviceId, ...prefixed]);
    return rows.map(row => ({ section_type: row.section_type.replace(/^common_/, ''),title: row.title, content: R.parse(row.content), sort_order: row.sort_order }));
  }
  async function firstOrder(conn, table, key, id, types, current) {
    const order = current.length ? Math.min(...current.map(row => Number(row.sort_order) || 0)) : null;
    if (order != null) return order;
    const [[max]] = await conn.execute(`SELECT COALESCE(MAX(sort_order),0) AS last FROM ${table} WHERE ${key}=?`, [id]);
    return Number(max.last) + 1;
  }

  async function get(serviceId) {
    const { service, variants } = await loadService(db, serviceId);
    const ready = await isSchemaReady(db);
    const { common, resolved } = await R.loadResolved(db, service, variants.map(v => v.id));
    const [docs] = await db.execute('SELECT * FROM service_documents WHERE service_id=? ORDER BY sort_order, id', [serviceId]).catch(() => [[]]);
    const customizedVariants = await customVariantIds(db, serviceId);
    const commonValue = Object.fromEntries(EDITABLE.map(section => [section, section === 'description' ? { text: common.description } : toValue(section, common.rows)]));
    const commonConfigured = Object.fromEntries(EDITABLE.map(section => [section, section === 'description' ? Boolean(common.description.trim()) : common.rows.some(row => R.SECTIONS[section].includes(row.section_type) && !R.isEmpty(row.content))]));
    const [ownRows] = variants.length ? await db.execute(`SELECT variant_id, section_type, title, content FROM service_variant_sections WHERE variant_id IN (${marks(variants)})`, variants.map(v => v.id)) : [[]];
    return {
      schema_ready: ready,
      service: { id: service.id, name: service.name },
      variants: variants.map(v => ({ id: v.id, name: v.variant_name, title: v.title, short_description: v.short_description || '', status: Number(v.status) })),
      common: { value: commonValue, configured: commonConfigured },
      by_variant: Object.fromEntries(variants.map(v => {
        const item = resolved.get(Number(v.id));
        const own = ownRows.filter(row => Number(row.variant_id) === Number(v.id)).map(row => ({ ...row, content: R.parse(row.content) }));
        return [v.id, {
          sources: item.sources,
          // What this variant shows (the customer preview) and, for custom sections, the editable value.
          effective: Object.fromEntries(EDITABLE.map(section => [section, section === 'description' ? { text: item.description } : toValue(section, item.rows)])),
          custom: Object.fromEntries(EDITABLE.map(section => [section, item.sources[section] === 'custom' ? toValue(section, own.filter(row => R.SECTIONS[section].includes(row.section_type))) : null])),
          documents: resolveDocuments(docs, { variantId: v.id, answers: {}, custom_variant_ids: customizedVariants }).map(doc => ({ document_key: doc.document_key, document_name: doc.document_name, requirement: doc.requirement, requirement_type: doc.requirement_type, condition_note: doc.condition_note })),
        }];
      })),
    };
  }

  /**
   * body: { scope: 'common' | <variant id>, value, reason }
   * common  -> replaces the service-level rows only (inheriting variants follow automatically).
   * variant -> stores this variant's own rows ("Customize for this variant"). An empty value
   *            is kept as a marker row so the section stays intentionally empty for the variant.
   */
  async function save(serviceId, section, body = {}, actor) {
    if (!EDITABLE.includes(section)) throw P.invalid('Unknown content section.');
    const rows = toRows(section, body.value);
    const types = R.SECTIONS[section];
    return transaction(async conn => {
      await requireSchema(conn);
      const { service, variants } = await loadService(conn, serviceId, true);
      if (body.scope === 'common') {
        if (section === 'description') {
          const text = rows[0]?.content || '';
          await conn.execute('UPDATE services SET description=? WHERE id=?', [text, serviceId]);
          await audit(conn, actor, serviceId, 'content_common_description', body.reason, { service_id: service.id, variant_id: null, section, content: service.description }, { service_id: service.id, variant_id: null, section, content: text });
          return { section, scope: 'common' };
        }
        const before = await commonRows(conn, serviceId, types);
        let order = await firstOrder(conn, 'service_sections', 'service_id', serviceId, types, before);
        const prefixed = types.map(R.commonType);
        await conn.execute(`DELETE FROM service_sections WHERE service_id=? AND section_type IN (${marks(prefixed)})`, [serviceId, ...prefixed]);
        for (const row of rows) await conn.execute('INSERT INTO service_sections (service_id,section_type,title,content,sort_order,status) VALUES (?,?,?,?,?,1)', [serviceId, R.commonType(row.section_type), row.title, JSON.stringify(row.content), order++]);
        await audit(conn, actor, serviceId, `content_common_${section}`, body.reason, { service_id: service.id, variant_id: null, section, content: toValue(section, before) }, { service_id: service.id, variant_id: null, section, content: toValue(section, rows) });
        return { section, scope: 'common' };
      }
      const variant = variants.find(v => Number(v.id) === Number(body.scope));
      if (!variant) throw P.invalid('Choose a variant of this service.');
      const before = await variantRows(conn, variant.id, types);
      let order = await firstOrder(conn, 'service_variant_sections', 'variant_id', variant.id, types, before);
      const stored = rows.length ? rows : [{ section_type: types[0], title: null, content: section === 'description' ? '' : [] }];
      await conn.execute(`DELETE FROM service_variant_sections WHERE variant_id=? AND section_type IN (${marks(types)})`, [variant.id, ...types]);
      for (const row of stored) await conn.execute('INSERT INTO service_variant_sections (variant_id,section_type,title,content,sort_order) VALUES (?,?,?,?,?)', [variant.id, row.section_type, row.title, JSON.stringify(row.content), order++]);
      await audit(conn, actor, serviceId, `content_custom_${section}`, body.reason,
        { service_id: service.id, variant_id: variant.id, section, source: before.length ? 'custom' : 'inherited', content: before.length ? toValue(section, before) : null },
        { service_id: service.id, variant_id: variant.id, section, source: 'custom', content: toValue(section, rows), intentionally_empty: rows.length === 0 });
      return { section, scope: variant.id, source: 'custom' };
    });
  }

  /** body: { variant_id, reason } — removes the variant's own rows so it inherits common content again. */
  async function reset(serviceId, section, body = {}, actor) {
    if (!EDITABLE.includes(section)) throw P.invalid('Unknown content section.');
    const types = R.SECTIONS[section];
    return transaction(async conn => {
      await requireSchema(conn);
      const { service, variants } = await loadService(conn, serviceId, true);
      const variant = variants.find(v => Number(v.id) === Number(body.variant_id));
      if (!variant) throw P.invalid('Choose a variant of this service.');
      const before = await variantRows(conn, variant.id, types);
      if (!before.length) return { section, variant_id: variant.id, source: 'inherited', changed: false };
      await conn.execute(`DELETE FROM service_variant_sections WHERE variant_id=? AND section_type IN (${marks(types)})`, [variant.id, ...types]);
      await audit(conn, actor, serviceId, `content_reset_${section}`, body.reason,
        { service_id: service.id, variant_id: variant.id, section, source: 'custom', content: toValue(section, before) },
        { service_id: service.id, variant_id: variant.id, section, source: 'inherited', content: null });
      return { section, variant_id: variant.id, source: 'inherited', changed: true };
    });
  }

  return { get, save, reset };
}

module.exports = { createServiceContentModel, toRows, toValue, schemaReady, EDITABLE };
