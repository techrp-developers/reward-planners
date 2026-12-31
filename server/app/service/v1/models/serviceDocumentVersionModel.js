// Service document configuration: Draft -> Preview -> Publish -> History -> Rollback
// (migrations 20261204_01 + 20261204_02).
//
// service_documents stays the live table every existing reader uses. A manager edits a DRAFT
// definition (service_document_versions.definition); it is validated, previewed per variant
// and booking answers, and published by any authorised Service Manager or admin (no second-person approval).
// Publishing first freezes the live requirements of every order that has no snapshot yet
// (freezeLegacyRequirements), then updates/inserts/retires service_documents rows. Rows are
// retired (is_active = 0), never deleted, so historical orders and uploads keep their keys.
// Orders placed before publishing keep their frozen requirements; only later orders change.
const P = require('../utils/managerPolicy');
const F = require('../utils/serviceBookingForm');
const { readinessSchemaReady } = require('../utils/serviceReadinessSchema');
const { freezeLegacyRequirements } = require('../utils/serviceOrderRequirements');

const json = value => (value == null ? null : JSON.stringify(value));
const parse = value => { if (value == null || typeof value === 'object') return value; try { return JSON.parse(value); } catch { return null; } };
const REQUIREMENTS = ['mandatory', 'optional', 'conditional'];
const SUBJECTS = ['applicant', 'order'];
const KEY = /^[a-z][a-z0-9_]{0,99}$/;
const MAX_DOCUMENTS = 60;

/** Validates and normalises a document definition. Returns { documents, errors, warnings }. */
function normaliseDocuments(input, { variantIds = [], fieldKeys = [], activeVariants = [] } = {}) {
  const errors = [], warnings = [];
  const list = Array.isArray(input?.documents) ? input.documents : Array.isArray(input) ? input : null;
  if (!list) return { documents: [], errors: ['documents must be a list.'], warnings };
  if (list.length > MAX_DOCUMENTS) errors.push(`At most ${MAX_DOCUMENTS} documents per service.`);
  const known = new Set(variantIds.map(Number)), keys = new Set(), names = new Set(), fields = new Set(fieldKeys);
  const rawCustomIds = Array.isArray(input?.custom_variant_ids) ? input.custom_variant_ids : [];
  const custom_variant_ids = [...new Set(rawCustomIds.map(Number))].sort((a, b) => a - b);
  if (custom_variant_ids.some(id => !known.has(id))) errors.push('Choose customized variants of this service only.');
  const text = (value, max) => { const out = String(value ?? '').trim(); return out ? out.slice(0, max) : null; };
  const documents = list.slice(0, MAX_DOCUMENTS).map((raw, index) => {
    const where = `Document ${index + 1}`;
    const doc = {
      document_key: String(raw?.document_key ?? '').trim(),
      document_name: text(raw?.document_name, 255),
      document_type: text(raw?.document_type, 50),
      subject: SUBJECTS.includes(raw?.subject) ? raw.subject : 'applicant',
      requirement_type: raw?.requirement_type,
      condition_rule: null,
      condition_note: text(raw?.condition_note, 500),
      applies_to_variant_ids: null,
      instructions: text(raw?.instructions, 500),
      requires_document_number: Boolean(raw?.requires_document_number),
      number_label: text(raw?.number_label, 100),
      is_expirable: Boolean(raw?.is_expirable),
      sort_order: Number.isInteger(Number(raw?.sort_order)) ? Number(raw.sort_order) : index,
    };
    if (!KEY.test(doc.document_key)) errors.push(`${where}: the key must start with a letter and use lowercase letters, numbers or underscores.`);
    else if (keys.has(doc.document_key)) errors.push(`${where}: the key ${doc.document_key} is used twice.`);
    keys.add(doc.document_key);
    if (!doc.document_name) errors.push(`${where}: a document name is required.`);
    else {
      const name = doc.document_name.toLowerCase();
      if (names.has(name)) warnings.push(`${where}: another document is also called "${doc.document_name}". Check for a duplicate.`);
      names.add(name);
    }
    if (!REQUIREMENTS.includes(doc.requirement_type)) errors.push(`${where}: requirement must be mandatory, optional or conditional.`);
    if (raw?.condition_rule) {
      const rule = F.normaliseRule(parse(raw.condition_rule), `${where} condition`, errors);
      doc.condition_rule = rule || null;
      if (rule && fields.size && !fields.has(rule.field)) warnings.push(`${where}: the condition uses "${rule.field}", which is not a field of the published booking form. It will never match until that field is published.`);
      if (rule && !fields.size) warnings.push(`${where}: the service has no published booking form, so this condition cannot match yet.`);
    }
    if (doc.requirement_type === 'conditional' && !doc.condition_rule && !doc.condition_note) errors.push(`${where}: a conditional document needs a condition rule or a condition note.`);
    if (doc.requirement_type !== 'conditional') doc.condition_rule = null;
    if (raw?.is_common === true) doc.is_common = true;
    const scope = parse(raw?.applies_to_variant_ids);
    if (Array.isArray(scope) && scope.length) {
      const ids = [...new Set(scope.map(Number))];
      if (ids.some(id => !known.has(id))) errors.push(`${where}: choose variants of this service only.`);
      doc.applies_to_variant_ids = ids.sort((a, b) => a - b);
    }
    if (doc.requires_document_number && !doc.number_label) doc.number_label = `${doc.document_name || 'Document'} number`;
    if (!doc.requires_document_number) doc.number_label = null;
    return doc;
  });
  for (const variant of activeVariants) {
    const customized = custom_variant_ids.includes(Number(variant.id));
    const covered = documents.some(doc => customized
      ? Array.isArray(doc.applies_to_variant_ids) && doc.applies_to_variant_ids.includes(Number(variant.id))
      : !doc.applies_to_variant_ids || doc.applies_to_variant_ids.includes(Number(variant.id)));
    if (!covered) warnings.push(`Variant ${variant.id} ${variant.title}: no documents would be requested after publishing.`);
  }
  return { documents: documents.sort((a, b) => a.sort_order - b.sort_order), custom_variant_ids, errors, warnings };
}

// Membership alone cannot distinguish shared and private documents when every variant is customized.
function restoreCommonFlags(rows, definition) {
  const shared = new Set((definition?.documents || []).filter(doc => doc.is_common).map(doc => doc.document_key));
  return rows.map(doc => shared.has(doc.document_key) ? { ...doc, is_common: true } : doc);
}

/** Live service_documents rows -> definition entries. */
const fromRow = row => ({
  document_key: row.document_key, document_name: row.document_name, document_type: row.document_type || null,
  subject: row.subject === 'order' ? 'order' : 'applicant',
  requirement_type: row.requirement_type || (Number(row.is_mandatory) ? 'mandatory' : 'optional'),
  condition_rule: parse(row.condition_rule) || null, condition_note: row.condition_note || null,
  applies_to_variant_ids: parse(row.applies_to_variant_ids) || null, instructions: row.instructions || null,
  requires_document_number: Boolean(Number(row.requires_document_number)), number_label: row.number_label || null,
  is_expirable: Boolean(Number(row.is_expirable)), sort_order: Number(row.sort_order || 0),
});

const conflict = (message, code) => Object.assign(new Error(message), { status: 409, code });

function createDocumentVersionModel(db) {
  async function ready(conn = db) {
    if (!(await readinessSchemaReady(conn))) throw P.invalid('Service readiness migrations 20261204_01 and 20261204_02 are required. Ask your administrator to run them.', 503);
  }
  async function transaction(work) {
    const conn = await db.getConnection();
    try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; }
    catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  }
  const audit = (conn, actor, id, action, reason, before, after) => conn.execute(
    `INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json) VALUES (?,'in_house','service_document_versions',?,?,?,?,?)`,
    [actor, id, action, String(reason).slice(0, 500), json(before), json(after) ?? '{}']);

  async function serviceRow(conn, serviceId, lock = false) {
    const [[service]] = await conn.query(`SELECT id,name,pricing_mode,publication_status,service_scope FROM services WHERE id=?${lock ? ' FOR UPDATE' : ''}`, [serviceId]);
    if (!service) throw P.invalid('Service not found.', 404);
    const [variants] = await conn.query('SELECT id,title,variant_name,variant_code,status FROM service_variants WHERE service_id=? ORDER BY id', [serviceId]);
    return { service, variants };
  }
  /** Fields of the published booking form (conditions are evaluated against these answers). */
  async function formFields(conn, serviceId) {
    const [[row]] = await conn.query("SELECT definition FROM service_booking_form_versions WHERE service_id=? AND state='published' ORDER BY version_no DESC LIMIT 1", [serviceId]).catch(() => [[null]]);
    return (parse(row?.definition)?.fields || []).filter(field => field.is_active !== false)
      .map(field => ({ key: field.key, label: field.label, input_type: field.input_type, options: field.options || null, variant_ids: field.variant_ids || null }));
  }
  async function liveDocuments(conn, serviceId) {
    const [rows] = await conn.query('SELECT * FROM service_documents WHERE service_id=? AND is_active=1 ORDER BY sort_order,id', [serviceId]);
    return rows.map(fromRow);
  }
  const versionRow = row => !row ? null : {
    id: row.id, version_no: row.version_no, state: row.state, review_state: row.review_state, source: row.source, note: row.note,
    definition: parse(row.definition) || { documents: [] },
    created_by: row.created_by, updated_by: row.updated_by, updated_by_name: row.updated_by_name || null,
    submitted_by: row.submitted_by, submitted_by_name: row.submitted_by_name || null, submitted_at: row.submitted_at,
    approved_by: row.approved_by, approved_by_name: row.approved_by_name || null, approved_at: row.approved_at,
    published_by_name: row.published_by_name || null, published_at: row.published_at, updated_at: row.updated_at,
    token: `${row.id}:${new Date(row.updated_at).getTime()}:${row.review_state}`,
  };
  const VERSION_SQL = `SELECT v.*, uu.name AS updated_by_name, us.name AS submitted_by_name, ua.name AS approved_by_name, up.name AS published_by_name
    FROM service_document_versions v LEFT JOIN eusers uu ON uu.user_id=v.updated_by LEFT JOIN eusers us ON us.user_id=v.submitted_by
    LEFT JOIN eusers ua ON ua.user_id=v.approved_by LEFT JOIN eusers up ON up.user_id=v.published_by`;
  async function draftRow(conn, serviceId, lock = false) {
    const [[row]] = await conn.query(`${lock ? 'SELECT * FROM service_document_versions v' : VERSION_SQL} WHERE v.service_id=? AND v.state='draft' ORDER BY v.id DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [serviceId]);
    return versionRow(row);
  }
  const checkToken = (draft, token) => { if (token && token !== draft.token) throw conflict('Someone else changed this draft. Reload before continuing.', 'DOCUMENT_DRAFT_CHANGED'); };

  async function getConfig(serviceId) {
    await ready();
    const { service, variants } = await serviceRow(db, serviceId);
    const fields = await formFields(db, serviceId);
    const live = await liveDocuments(db, serviceId);
    const [[published]] = await db.query(`${VERSION_SQL} WHERE v.service_id=? AND v.state='published' ORDER BY v.version_no DESC LIMIT 1`, [serviceId]);
    const [[frozen]] = await db.query('SELECT COUNT(*) AS n FROM service_order_booking_details d JOIN service_orders o ON o.id=d.service_order_id WHERE o.service_id=? AND d.document_requirements IS NOT NULL', [serviceId]);
    const [[unfrozen]] = await db.query('SELECT COUNT(*) AS n FROM service_orders o LEFT JOIN service_order_booking_details d ON d.service_order_id=o.id WHERE o.service_id=? AND d.id IS NULL', [serviceId]);
    const draft = await draftRow(db, serviceId);
    const publishedVersion = versionRow(published);
    return {
      service, variants, condition_fields: fields, rule_ops: F.RULE_OPS, requirement_types: REQUIREMENTS, subjects: SUBJECTS,
      live: {
        version_no: publishedVersion?.version_no ?? null,
        documents: restoreCommonFlags(live, publishedVersion?.definition),
        custom_variant_ids: Array.isArray(publishedVersion?.definition?.custom_variant_ids) ? publishedVersion.definition.custom_variant_ids : [],
      },
      draft: draft && { ...draft, validation: normaliseDocuments(draft.definition, { variantIds: variants.map(v => v.id), fieldKeys: fields.map(f => f.key), activeVariants: variants.filter(v => Number(v.status) === 1) }) },
      orders_with_frozen_requirements: Number(frozen.n),
      // Older orders without a snapshot are frozen automatically before the next publish.
      orders_to_freeze_on_publish: Number(unfrozen.n),
    };
  }

  /** Saves (creates) the draft. Any edit returns the review to 'editing'. */
  async function saveDraft(serviceId, body, actor, { source = null, note = null, conn: outer = null } = {}) {
    await ready();
    const work = async conn => {
      const { variants } = await serviceRow(conn, serviceId);
      const fields = await formFields(conn, serviceId);
      const { documents, custom_variant_ids, errors, warnings } = normaliseDocuments(body.definition ?? body, { variantIds: variants.map(v => v.id), fieldKeys: fields.map(f => f.key), activeVariants: variants.filter(v => Number(v.status) === 1) });
      if (errors.length) throw Object.assign(P.invalid(errors[0], 422), { errors, warnings });
      const draft = await draftRow(conn, serviceId, true);
      if (draft) checkToken(draft, body.token);
      const definition = json({ documents, custom_variant_ids });
      let id = draft?.id;
      if (draft) {
        await conn.query(`UPDATE service_document_versions SET definition=?, updated_by=?, review_state='editing', submitted_by=NULL, submitted_at=NULL, approved_by=NULL, approved_at=NULL,
          source=COALESCE(?,source), note=COALESCE(?,note) WHERE id=?`, [definition, actor, source, note, draft.id]);
      } else {
        id = (await conn.query("INSERT INTO service_document_versions (service_id,state,definition,note,source,created_by,updated_by) VALUES (?,'draft',?,?,?,?,?)", [serviceId, definition, note, source, actor, actor]))[0].insertId;
      }
      await audit(conn, actor, id, 'draft_save', note || 'Document draft saved', null, { service_id: serviceId, documents: documents.length, source });
      return { draft: await draftRow(conn, serviceId), warnings };
    };
    return outer ? work(outer) : transaction(work);
  }

  async function submit(serviceId, body, actor) {
    await ready();
    return transaction(async conn => {
      const { variants } = await serviceRow(conn, serviceId);
      const draft = await draftRow(conn, serviceId, true);
      if (!draft) throw conflict('There is no draft to submit.', 'DOCUMENT_DRAFT_MISSING');
      checkToken(draft, body.token);
      const { errors, warnings } = normaliseDocuments(draft.definition, { variantIds: variants.map(v => v.id), fieldKeys: (await formFields(conn, serviceId)).map(f => f.key), activeVariants: variants.filter(v => Number(v.status) === 1) });
      if (errors.length) throw Object.assign(P.invalid(errors[0], 422), { errors, warnings });
      const note = P.text(body.note, 'What changed and why (for the approver)', 500);
      await conn.query("UPDATE service_document_versions SET review_state='submitted', submitted_by=?, submitted_at=NOW(), note=? WHERE id=?", [actor, note, draft.id]);
      await audit(conn, actor, draft.id, 'submit_for_approval', note, null, { service_id: serviceId });
      return { draft: await draftRow(conn, serviceId), warnings };
    });
  }

  /** Optional review step kept for older clients; publishing does not depend on it. */
  async function approve(serviceId, body, actor) {
    await ready();
    return transaction(async conn => {
      const draft = await draftRow(conn, serviceId, true);
      if (!draft || draft.review_state !== 'submitted') throw conflict('Only a submitted draft can be approved.', 'DOCUMENT_DRAFT_NOT_SUBMITTED');
      checkToken(draft, body.token);
      const reason = P.text(body.reason || 'Approved', 'Approval note', 500);
      await conn.query("UPDATE service_document_versions SET review_state='approved', approved_by=?, approved_at=NOW() WHERE id=?", [actor, draft.id]);
      await audit(conn, actor, draft.id, 'approve', reason, null, { service_id: serviceId });
      return { draft: await draftRow(conn, serviceId) };
    });
  }

  async function reject(serviceId, body, actor) {
    await ready();
    return transaction(async conn => {
      const draft = await draftRow(conn, serviceId, true);
      if (!draft || !['submitted', 'approved'].includes(draft.review_state)) throw conflict('Only a submitted or approved draft can be sent back.', 'DOCUMENT_DRAFT_NOT_SUBMITTED');
      const reason = P.text(body.reason, 'Reason', 500);
      await conn.query("UPDATE service_document_versions SET review_state='editing', approved_by=NULL, approved_at=NULL WHERE id=?", [draft.id]);
      await audit(conn, actor, draft.id, 'send_back', reason, null, { service_id: serviceId });
      return { draft: await draftRow(conn, serviceId) };
    });
  }

  /** Applies the draft to service_documents (future bookings only). Any authorised Service Manager may publish. */
  async function publish(serviceId, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const { variants } = await serviceRow(conn, serviceId, true);
      const draft = await draftRow(conn, serviceId, true);
      if (!draft) throw conflict('There is no draft to publish.', 'DOCUMENT_DRAFT_MISSING');
      checkToken(draft, body.token);
      const { documents, custom_variant_ids, errors } = normaliseDocuments(draft.definition, { variantIds: variants.map(v => v.id), fieldKeys: (await formFields(conn, serviceId)).map(f => f.key) });
      if (errors.length) throw Object.assign(P.invalid(errors[0], 422), { errors });

      // 1. Older orders without a snapshot keep exactly what they were asked for.
      const frozen = await freezeLegacyRequirements(conn, serviceId);
      // 2. Apply the definition; retire (never delete) rows that are no longer required.
      const [rows] = await conn.query('SELECT * FROM service_documents WHERE service_id=? ORDER BY is_active DESC, id DESC FOR UPDATE', [serviceId]);
      const before = rows.filter(row => Number(row.is_active) === 1).map(row => ({ id: row.id, ...fromRow(row) }));
      const [[previousPublished]] = await conn.query("SELECT definition FROM service_document_versions WHERE service_id=? AND state='published' ORDER BY version_no DESC LIMIT 1", [serviceId]);
      const previousDefinition = parse(previousPublished?.definition) || {};
      const byKey = new Map();
      for (const row of rows) if (!byKey.has(row.document_key)) byKey.set(row.document_key, row);
      const summary = { added: [], updated: [], retired: [], reactivated: [] };
      for (const doc of documents) {
        const values = [doc.document_name, doc.requirement_type === 'mandatory' ? 1 : 0, doc.is_expirable ? 1 : 0, doc.requirement_type, doc.condition_note, doc.sort_order,
          json(doc.applies_to_variant_ids), json(doc.condition_rule), doc.instructions, doc.requires_document_number ? 1 : 0, doc.number_label, doc.document_type, doc.subject];
        const row = byKey.get(doc.document_key);
        if (row) {
          await conn.query(`UPDATE service_documents SET document_name=?, is_mandatory=?, is_expirable=?, requirement_type=?, condition_note=?, sort_order=?, applies_to_variant_ids=?,
            condition_rule=?, instructions=?, requires_document_number=?, number_label=?, document_type=?, subject=?, is_active=1 WHERE id=?`, [...values, row.id]);
          (Number(row.is_active) ? summary.updated : summary.reactivated).push(doc.document_key);
        } else {
          await conn.query(`INSERT INTO service_documents (document_name,is_mandatory,is_expirable,requirement_type,condition_note,sort_order,applies_to_variant_ids,condition_rule,instructions,
            requires_document_number,number_label,document_type,subject,is_active,service_id,document_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`, [...values, serviceId, doc.document_key]);
          summary.added.push(doc.document_key);
        }
      }
      const keep = new Set(documents.map(doc => doc.document_key));
      for (const row of rows) {
        if (Number(row.is_active) === 1 && !keep.has(row.document_key)) {
          await conn.query('UPDATE service_documents SET is_active=0 WHERE id=?', [row.id]);
          summary.retired.push(row.document_key);
        }
      }
      const [[{ next }]] = await conn.query('SELECT COALESCE(MAX(version_no),0)+1 AS next FROM service_document_versions WHERE service_id=?', [serviceId]);
      await conn.query("UPDATE service_document_versions SET state='superseded' WHERE service_id=? AND state='published'", [serviceId]);
      await conn.query(`UPDATE service_document_versions SET state='published', version_no=?, definition=?, before_publish=?, published_by=?, published_at=NOW(), updated_by=?,
        note=CONCAT(COALESCE(note,''), IF(note IS NULL OR note='', '', ' | '), ?) WHERE id=?`, [Number(next), json({ documents, custom_variant_ids }), json({
          documents: restoreCommonFlags(before, previousDefinition),
          custom_variant_ids: Array.isArray(previousDefinition.custom_variant_ids) ? previousDefinition.custom_variant_ids : [],
        }), actor, actor, reason, draft.id]);
      await audit(conn, actor, draft.id, 'publish', reason, { documents: before.map(doc => doc.document_key) }, { service_id: serviceId, version_no: Number(next), ...summary, frozen_orders: frozen });
      return { version_no: Number(next), ...summary, frozen_orders: frozen };
    });
  }

  async function discard(serviceId, body, actor) {
    await ready();
    return transaction(async conn => {
      const draft = await draftRow(conn, serviceId, true);
      if (!draft) return { discarded: false };
      checkToken(draft, body.token);
      await conn.query("UPDATE service_document_versions SET state='discarded', updated_by=? WHERE id=?", [actor, draft.id]);
      await audit(conn, actor, draft.id, 'discard', P.text(body.reason || 'Draft discarded', 'Reason', 500), null, { service_id: serviceId });
      return { discarded: true };
    });
  }

  async function versions(serviceId) {
    await ready();
    const [rows] = await db.query(`${VERSION_SQL} WHERE v.service_id=? AND v.state IN ('published','superseded') ORDER BY v.version_no DESC LIMIT 50`, [serviceId]);
    return rows.map(row => { const v = versionRow(row); return { ...v, documents: v.definition.documents?.length || 0, before_publish: parse(row.before_publish) }; });
  }

  /** Rollback = a new draft from an earlier published version; it is reviewed and published again. */
  async function rollback(serviceId, versionId, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [[old]] = await conn.query("SELECT * FROM service_document_versions WHERE id=? AND service_id=? AND state IN ('published','superseded')", [versionId, serviceId]);
      if (!old) throw P.invalid('Document version not found.', 404);
      const draft = await draftRow(conn, serviceId, true);
      if (draft) await conn.query("UPDATE service_document_versions SET state='discarded', updated_by=? WHERE id=?", [actor, draft.id]);
      const definition = body.use === 'before_publish' ? old.before_publish : old.definition;
      if (!definition) throw P.invalid('That version has no earlier configuration to restore.', 409);
      const [result] = await conn.query("INSERT INTO service_document_versions (service_id,state,definition,note,source,created_by,updated_by) VALUES (?,'draft',?,?,?,?,?)",
        [serviceId, definition, `Rollback to version ${old.version_no}${body.use === 'before_publish' ? ' (configuration before it)' : ''}: ${reason}`, `rollback:v${old.version_no}`, actor, actor]);
      await audit(conn, actor, result.insertId, 'rollback_to_draft', reason, null, { service_id: serviceId, from_version: old.version_no });
      return { draft: await draftRow(conn, serviceId) };
    });
  }

  /**
   * Effective Documents Preview: what a customer booking this variant with these answers would
   * be asked for, from the draft or from the live configuration. Explains every exclusion.
   */
  async function preview(serviceId, body = {}) {
    await ready();
    const { variants } = await serviceRow(db, serviceId);
    const variantId = body.variant_id == null || body.variant_id === '' ? null : Number(body.variant_id);
    if (variantId != null && !variants.some(v => Number(v.id) === variantId)) throw P.invalid('Choose a variant of this service.');
    const source = body.source === 'draft' ? 'draft' : 'live';
    let docs;
    let custom_variant_ids = [];
    if (source === 'draft') {
      const draft = await draftRow(db, serviceId);
      if (!draft) throw P.invalid('There is no draft to preview.', 404);
      docs = draft.definition.documents || [];
      custom_variant_ids = Array.isArray(draft.definition.custom_variant_ids) ? draft.definition.custom_variant_ids : [];
    } else {
      docs = await liveDocuments(db, serviceId);
      const [[published]] = await db.query("SELECT definition FROM service_document_versions WHERE service_id=? AND state='published' ORDER BY version_no DESC LIMIT 1", [serviceId]);
      const definition = parse(published?.definition) || {};
      custom_variant_ids = Array.isArray(definition.custom_variant_ids) ? definition.custom_variant_ids : [];
    }
    const answers = body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers) ? body.answers : {};
    const effective = F.resolveDocuments(docs.map(doc => ({ ...doc, is_mandatory: doc.requirement_type === 'mandatory' ? 1 : 0 })), { variantId, answers, custom_variant_ids });
    const included = new Set(effective.map(doc => doc.document_key));
    const excluded = docs.filter(doc => !included.has(doc.document_key)).map(doc => ({
      document_key: doc.document_key, document_name: doc.document_name,
      reason: custom_variant_ids.includes(variantId) && !Array.isArray(doc.applies_to_variant_ids)
        ? 'Replaced by this variant’s customized document list.'
        : Array.isArray(doc.applies_to_variant_ids) && doc.applies_to_variant_ids.length && !doc.applies_to_variant_ids.includes(variantId)
          ? 'Not used for this variant.' : 'The booking answers do not meet its condition.',
    }));
    return { source, variant_id: variantId, answers, documents: effective, excluded, condition_fields: await formFields(db, serviceId) };
  }

  /**
   * Document names already used by any service (e.g. Aadhaar card, PAN card), most used first.
   * Reusing one keeps its key, so an applicant's upload is shared across their services.
   */
  async function suggestions(query = {}) {
    const search = P.text(query.search ?? '', 'Search', 100, false);
    const [rows] = await db.query(`SELECT document_key, MAX(document_name) AS document_name, MAX(document_type) AS document_type, MAX(subject) AS subject,
        MAX(instructions) AS instructions, COUNT(DISTINCT service_id) AS used_by
      FROM service_documents WHERE is_active=1 AND document_key IS NOT NULL AND document_key<>'' ${search ? 'AND document_name LIKE ?' : ''}
      GROUP BY document_key ORDER BY used_by DESC, document_name LIMIT 200`, search ? [`%${search}%`] : []);
    return rows.map(row => ({ document_key: row.document_key, document_name: row.document_name, document_type: row.document_type || null,
      subject: SUBJECTS.includes(row.subject) ? row.subject : 'applicant', instructions: row.instructions || null, used_by: Number(row.used_by) }));
  }

  return { getConfig, saveDraft, submit, approve, reject, publish, discard, versions, rollback, preview, liveDocuments, ready, suggestions };
}

/** Direct writes to live document rows bypass approval once the workflow exists. */
async function assertNoDirectDocumentWrites(conn) {
  if (await readinessSchemaReady(conn)) {
    throw Object.assign(new Error('Document requirements are changed through Service Master > Documents: save a draft, preview and publish.'), { status: 409, code: 'DOCUMENT_PUBLICATION_REQUIRED' });
  }
}

module.exports = { createDocumentVersionModel, normaliseDocuments, assertNoDirectDocumentWrites, fromRow };
