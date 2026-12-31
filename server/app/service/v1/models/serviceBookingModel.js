// Service booking: versioned booking forms (Service Master), customer booking drafts before
// payment, and the immutable per-order snapshot written when an order is placed.
//
// Privacy: applicant data and answers are stored only in service_booking_drafts and
// service_order_booking_details, returned only to the owning customer and to authorised
// order managers, and never written to audit logs, events or application logs.
const crypto = require('node:crypto');
const P = require('../utils/managerPolicy');
const F = require('../utils/serviceBookingForm');
const { getPublicUrl } = require('../utils/serviceImage');
const { bookingSchemaReady, bookingEnforced, draftHours } = require('../utils/serviceBookingSchema');
const { liveServiceSql } = require('../utils/serviceMasterSchema');
const { readinessSchemaReady, activeDocumentsSql } = require('../utils/serviceReadinessSchema');
const Slots = require('../utils/serviceDocumentSlots');
const { customVariantIds, appliesToVariant } = require('../utils/serviceDocumentModes');

const json = value => (value == null ? null : JSON.stringify(value));
const parse = value => { if (value == null || typeof value === 'object') return value; try { return JSON.parse(value); } catch { return null; } };
const REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_DEFINITION = { fields: [], settings: { address_requirement: 'billing', allow_someone_else: true } };
const conflict = (message, code, extra = {}) => Object.assign(new Error(message), { status: 409, code, ...extra });

function createServiceBookingModel(db) {
  async function ready(conn = db) {
    if (!(await bookingSchemaReady(conn))) throw P.invalid('Service booking migration 20261203_01 is required. Ask your administrator to run it.', 503);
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
  async function event(conn, { parentOrderId, orderId = null, type, actorType, actorId = null, note = null, metadata = null }) {
    await conn.execute('INSERT INTO service_order_events (parent_order_id,service_order_id,event_type,actor_type,actor_id,note,metadata) VALUES (?,?,?,?,?,?,?)',
      [parentOrderId, orderId, type, actorType, actorId, note ? String(note).slice(0, 1000) : null, json(metadata)]);
  }

  // ------------------------------------------------------------------ form versions (manager)
  async function serviceRow(conn, serviceId) {
    const [[service]] = await conn.query('SELECT id,name,pricing_mode,publication_status FROM services WHERE id=?', [serviceId]);
    if (!service) throw P.invalid('Service not found.', 404);
    const [variants] = await conn.query('SELECT id,title,variant_name,variant_code,status,pricing_mode FROM service_variants WHERE service_id=? ORDER BY id', [serviceId]);
    return { service, variants };
  }
  const formRow = row => !row ? null : { id: row.id, version_no: row.version_no, state: row.state, definition: parse(row.definition) || EMPTY_DEFINITION, note: row.note, updated_at: row.updated_at, published_at: row.published_at, token: String(new Date(row.updated_at).getTime()) };
  async function publishedForm(conn, serviceId) {
    const [[row]] = await conn.query("SELECT * FROM service_booking_form_versions WHERE service_id=? AND state='published' ORDER BY version_no DESC LIMIT 1", [serviceId]);
    return formRow(row);
  }
  async function draftForm(conn, serviceId, lock = false) {
    const [[row]] = await conn.query(`SELECT * FROM service_booking_form_versions WHERE service_id=? AND state='draft' ORDER BY id DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [serviceId]);
    return formRow(row);
  }

  async function getFormConfig(serviceId) {
    await ready();
    const { service, variants } = await serviceRow(db, serviceId);
    const [documents] = await db.query(`SELECT * FROM service_documents WHERE service_id=?${await activeDocumentsSql(db)} ORDER BY sort_order,id`, [serviceId]);
    const [[orders]] = await db.query('SELECT COUNT(*) AS n FROM service_order_booking_details d JOIN service_orders o ON o.id=d.service_order_id WHERE o.service_id=?', [serviceId]);
    return {
      service, variants, input_types: F.INPUT_TYPES, rule_ops: F.RULE_OPS, formats: Object.keys(F.FORMATS), prefill: Object.keys(F.PREFILL), address_requirements: F.ADDRESS_REQUIREMENTS,
      published: await publishedForm(db, serviceId), draft: await draftForm(db, serviceId), documents: documents.map(doc => ({ ...doc, condition_rule: parse(doc.condition_rule), applies_to_variant_ids: parse(doc.applies_to_variant_ids) })),
      orders_with_snapshot: Number(orders.n),
      enquiry_only: variants.length
        ? variants.every(variant => (variant.pricing_mode || service.pricing_mode) === 'enquiry_only')
        : service.pricing_mode === 'enquiry_only',
    };
  }

  async function saveFormDraft(serviceId, body, actor) {
    await ready();
    return transaction(async conn => {
      const { variants } = await serviceRow(conn, serviceId);
      const { definition, errors, warnings } = F.normaliseDefinition(body.definition, { variantIds: variants.map(v => v.id) });
      if (errors.length) throw Object.assign(P.invalid(errors[0], 422), { errors, warnings });
      const draft = await draftForm(conn, serviceId, true);
      if (draft && body.token && body.token !== draft.token) throw P.invalid('Someone else changed this draft. Reload before saving.', 409);
      const live = await publishedForm(conn, serviceId);
      let id = draft?.id;
      if (draft) await conn.query('UPDATE service_booking_form_versions SET definition=?, updated_by=? WHERE id=?', [json(definition), actor, draft.id]);
      else id = (await conn.query("INSERT INTO service_booking_form_versions (service_id,state,definition,based_on_version_id,created_by,updated_by) VALUES (?,'draft',?,?,?,?)", [serviceId, json(definition), live?.id || null, actor, actor]))[0].insertId;
      // Field configuration only (no customer data) is safe to audit.
      await audit(conn, actor, 'service_booking_form', serviceId, 'draft_save', 'Booking form draft saved', null, { version_id: id, fields: definition.fields.length });
      return { draft: await draftForm(conn, serviceId), warnings };
    });
  }

  async function publishForm(serviceId, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const { variants } = await serviceRow(conn, serviceId);
      const draft = await draftForm(conn, serviceId, true);
      if (!draft) throw P.invalid('There is no draft to publish.', 409);
      if (body.token && body.token !== draft.token) throw P.invalid('Someone else changed this draft. Reload before publishing.', 409);
      const { definition, errors, warnings } = F.normaliseDefinition(draft.definition, { variantIds: variants.map(v => v.id) });
      if (errors.length) throw Object.assign(P.invalid(errors[0], 422), { errors, warnings });
      const [[{ next }]] = await conn.query('SELECT COALESCE(MAX(version_no),0)+1 AS next FROM service_booking_form_versions WHERE service_id=?', [serviceId]);
      await conn.query("UPDATE service_booking_form_versions SET state='superseded' WHERE service_id=? AND state='published'", [serviceId]);
      await conn.query("UPDATE service_booking_form_versions SET state='published', version_no=?, definition=?, note=?, published_by=?, published_at=NOW(), updated_by=? WHERE id=?", [Number(next), json(definition), reason, actor, actor, draft.id]);
      await audit(conn, actor, 'service_booking_form', serviceId, 'publish', reason, null, { version_id: draft.id, version_no: Number(next), fields: definition.fields.length });
      return { version_no: Number(next), warnings };
    });
  }

  async function discardFormDraft(serviceId, body, actor) {
    await ready();
    return transaction(async conn => {
      const draft = await draftForm(conn, serviceId, true);
      if (!draft) return { discarded: false };
      await conn.query("UPDATE service_booking_form_versions SET state='discarded', updated_by=? WHERE id=?", [actor, draft.id]);
      await audit(conn, actor, 'service_booking_form', serviceId, 'draft_discard', P.text(body.reason || 'Draft discarded', 'Reason', 500), null, { version_id: draft.id });
      return { discarded: true };
    });
  }

  async function formVersions(serviceId) {
    await ready();
    const [rows] = await db.query(`SELECT v.id,v.version_no,v.state,v.note,v.published_at,v.updated_at,u.name AS published_by_name
      FROM service_booking_form_versions v LEFT JOIN eusers u ON u.user_id=v.published_by WHERE v.service_id=? AND v.state IN ('published','superseded') ORDER BY v.version_no DESC LIMIT 50`, [serviceId]);
    return rows;
  }

  async function restoreFormVersion(serviceId, versionId, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [[old]] = await conn.query("SELECT * FROM service_booking_form_versions WHERE id=? AND service_id=? AND state IN ('published','superseded')", [versionId, serviceId]);
      if (!old) throw P.invalid('Form version not found.', 404);
      const draft = await draftForm(conn, serviceId, true);
      if (draft) await conn.query("UPDATE service_booking_form_versions SET state='discarded' WHERE id=?", [draft.id]);
      const live = await publishedForm(conn, serviceId);
      const [result] = await conn.query("INSERT INTO service_booking_form_versions (service_id,state,definition,based_on_version_id,note,created_by,updated_by) VALUES (?,'draft',?,?,?,?,?)", [serviceId, old.definition, live?.id || null, `Restored from version ${old.version_no}`, actor, actor]);
      await audit(conn, actor, 'service_booking_form', serviceId, 'restore_to_draft', reason, null, { from_version: old.version_no, version_id: result.insertId });
      return { draft_id: result.insertId };
    });
  }

  /**
   * Booking rules on a service document: variant scope, a condition on booking answers,
   * instructions and a document-number requirement. Existing orders keep their frozen
   * requirements; only orders placed afterwards use the new rules.
   */
  async function updateDocumentRules(documentId, body, actor) {
    await ready();
    // After 20261204_01/02 documents change only through the approved publication workflow.
    await require('./serviceDocumentVersionModel').assertNoDirectDocumentWrites(db);
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [[doc]] = await conn.query('SELECT * FROM service_documents WHERE id=? FOR UPDATE', [documentId]);
      if (!doc) throw P.invalid('Document not found.', 404);
      const { variants } = await serviceRow(conn, doc.service_id);
      const known = new Set(variants.map(v => Number(v.id)));
      const next = {};
      if ('requirement_type' in body) {
        if (!['mandatory', 'conditional', 'optional'].includes(body.requirement_type)) throw P.invalid('Requirement must be mandatory, conditional or optional.');
        next.requirement_type = body.requirement_type;
        if (body.requirement_type !== 'conditional') next.is_mandatory = body.requirement_type === 'mandatory' ? 1 : 0;
      }
      if ('applies_to_variant_ids' in body) {
        const list = body.applies_to_variant_ids == null ? [] : (Array.isArray(body.applies_to_variant_ids) ? body.applies_to_variant_ids : []).map(Number);
        if (list.some(id => !known.has(id))) throw P.invalid('Choose variants of this service only.');
        next.applies_to_variant_ids = list.length ? json([...new Set(list)]) : null;
      }
      if ('condition_rule' in body) {
        if (body.condition_rule == null || body.condition_rule === '') next.condition_rule = null;
        else {
          const errors = [];
          const rule = F.normaliseRule(body.condition_rule, 'Condition', errors);
          if (errors.length || !rule) throw P.invalid(errors[0] || 'Invalid condition.');
          next.condition_rule = json(rule);
        }
      }
      if ('instructions' in body) next.instructions = P.text(body.instructions ?? '', 'Instructions', 500, false) || null;
      if ('requires_document_number' in body) next.requires_document_number = body.requires_document_number ? 1 : 0;
      if ('number_label' in body) next.number_label = P.text(body.number_label ?? '', 'Number label', 100, false) || null;
      const type = next.requirement_type || doc.requirement_type;
      if (type === 'conditional' && !(next.condition_rule ?? doc.condition_rule) && !doc.condition_note) throw P.invalid('A conditional document needs a condition rule or a condition note.');
      if (!Object.keys(next).length) throw P.invalid('Nothing to change.');
      await conn.query(`UPDATE service_documents SET ${Object.keys(next).map(k => `${k}=?`).join(',')} WHERE id=?`, [...Object.values(next), documentId]);
      const before = Object.fromEntries(Object.keys(next).map(k => [k, doc[k]]));
      await audit(conn, actor, 'service_documents', documentId, 'booking_rules', reason, before, next);
      const [[after]] = await conn.query('SELECT * FROM service_documents WHERE id=?', [documentId]);
      return { ...after, condition_rule: parse(after.condition_rule), applies_to_variant_ids: parse(after.applies_to_variant_ids) };
    });
  }

  // ------------------------------------------------------------------ customer side
  async function profile(conn, userId) {
    const [[row]] = await conn.query('SELECT name,email,phone FROM customer WHERE user_id=?', [userId]);
    return row || {};
  }
  /** Live (customer-visible, bookable) variant, or a 404/409 explaining why not. */
  async function liveVariant(conn, serviceId, variantId) {
    const [[row]] = await conn.query(`SELECT s.id AS service_id, s.name AS service_name, s.pricing_mode AS service_pricing_mode, v.id AS variant_id, v.title, v.pricing_mode,
      COALESCE(NULLIF(v.image_url, ''), s.service_image) AS image_url
      FROM services s JOIN service_variants v ON v.service_id=s.id AND v.status=1
      WHERE s.id=? AND v.id=? AND ${await liveServiceSql(conn, 's')}`, [serviceId, variantId]);
    if (!row) throw P.invalid('This service option is not available.', 404);
    if ((row.pricing_mode || row.service_pricing_mode) === 'enquiry_only') throw conflict(`${row.service_name} is available on enquiry only. Submit an enquiry instead.`, 'SERVICE_ENQUIRY_ONLY');
    return row;
  }
  async function formFor(conn, serviceId) {
    const form = await publishedForm(conn, serviceId);
    return form ? { id: form.id, version_no: form.version_no, definition: form.definition } : { id: null, version_no: null, definition: EMPTY_DEFINITION };
  }

  /** Effective booking form for a variant, with the signed-in customer's prefill values. */
  async function effectiveForm(serviceId, variantId, userId) {
    await ready();
    const variant = await liveVariant(db, P.id(serviceId), P.id(variantId));
    const form = await formFor(db, variant.service_id);
    const fields = F.effectiveFields(form.definition, variant.variant_id).map(({ variant_ids, is_active, ...field }) => field);
    const me = userId ? await profile(db, userId) : {};
    const [docs] = await db.query(`SELECT * FROM service_documents WHERE service_id=?${await activeDocumentsSql(db)}`, [variant.service_id]);
    const customizedVariants = await customVariantIds(db, variant.service_id);
    const applicableDocs = docs.filter(doc => appliesToVariant(doc, variant.variant_id, customizedVariants));
    return {
      service_id: variant.service_id, variant_id: variant.variant_id, service_name: variant.service_name, variant_title: variant.title,
      image_url: getPublicUrl(variant.image_url),
      form_version: form.version_no, settings: form.definition.settings,
      applicant: { options: form.definition.settings.allow_someone_else ? ['self', 'someone_else'] : ['self'], relationships: F.RELATIONSHIPS, self: { name: me.name || null, mobile: me.phone || null, email: me.email || null } },
      fields, prefill: F.prefillValues(fields, me),
      // Documents preview: what will be asked for after payment (conditional ones depend on answers).
      documents_preview: F.resolveDocuments(docs, { variantId: variant.variant_id, answers: {}, custom_variant_ids: customizedVariants }).concat(
        applicableDocs.filter(doc => doc.requirement_type === 'conditional' && parse(doc.condition_rule)?.field).map(doc => ({ document_key: doc.document_key, document_name: doc.document_name, requirement: 'conditional', condition_note: doc.condition_note || null }))),
    };
  }

  function evaluate(form, variantId, input, me) {
    const fields = F.effectiveFields(form.definition, variantId);
    const applicant = F.validateApplicant(input, { profile: me, settings: form.definition.settings });
    const answers = F.validateAnswers(fields, input.answers);
    const errors = { ...applicant.errors, ...answers.errors };
    return { valid: !Object.keys(errors).length, errors, applicant: applicant.applicant || null, answers: answers.answers };
  }

  async function ownedTarget(conn, userId, body) {
    const source = ['buy_now', 'cart', 'bundle'].includes(body.source) ? body.source : 'buy_now';
    const target = { source, service_id: P.id(body.service_id), variant_id: P.id(body.variant_id), cart_item_id: null, bundle_id: null, bundle_item_id: null };
    if (source === 'cart') {
      target.cart_item_id = P.id(body.cart_item_id);
      const [[item]] = await conn.query('SELECT ci.id,ci.service_id,ci.variant_id,ci.bundle_id FROM service_cart_items ci JOIN service_cart c ON c.id=ci.cart_id WHERE ci.id=? AND c.user_id=?', [target.cart_item_id, userId]);
      if (!item) throw P.invalid('This cart item was not found in your cart.', 404);
      if (Number(item.service_id) !== target.service_id || Number(item.variant_id) !== target.variant_id) throw conflict('The service option in your cart changed. Review the booking details again.', 'BOOKING_VARIANT_CHANGED');
      target.bundle_id = item.bundle_id || null;
    }
    if (source === 'bundle') {
      target.bundle_id = P.id(body.bundle_id); target.bundle_item_id = P.id(body.bundle_item_id);
      const [[item]] = await conn.query('SELECT bi.id FROM service_bundle_items bi JOIN service_bundles b ON b.id=bi.bundle_id AND b.status=1 WHERE bi.id=? AND bi.bundle_id=? AND bi.service_id=? AND bi.variant_id=?', [target.bundle_item_id, target.bundle_id, target.service_id, target.variant_id]);
      if (!item) throw P.invalid('This service is not part of the selected bundle.', 404);
    }
    return target;
  }

  const draftView = (row, { full = true } = {}) => row && {
    booking_ref: row.booking_ref, source: row.source, service_id: row.service_id, variant_id: row.variant_id,
    cart_item_id: row.cart_item_id, bundle_id: row.bundle_id, bundle_item_id: row.bundle_item_id,
    status: row.validation_state === 'valid' ? 'complete' : row.validation_state, errors: parse(row.validation_errors) || {},
    applicant: full ? parse(row.applicant_json) : F.maskApplicant(parse(row.applicant_json)),
    answers: full ? parse(row.answers_json) || {} : undefined, expires_at: row.expires_at,
  };

  async function cleanup(conn = db) {
    // Expired drafts never became orders; consumed drafts were deleted when the order was placed.
    const [result] = await conn.query('DELETE FROM service_booking_drafts WHERE expires_at < NOW() LIMIT 500');
    return result.affectedRows;
  }

  /** Create or update booking details. Never creates an order. Incomplete details are kept so the customer can come back. */
  async function saveDraft(userId, body) {
    await ready();
    await cleanup().catch(() => {});
    return transaction(async conn => {
      const target = await ownedTarget(conn, userId, body);
      await liveVariant(conn, target.service_id, target.variant_id);
      let existing = null;
      if (body.booking_ref) {
        if (!REF.test(String(body.booking_ref))) throw P.invalid('Invalid booking reference.');
        [[existing]] = await conn.query('SELECT * FROM service_booking_drafts WHERE booking_ref=? AND user_id=? AND expires_at>NOW() FOR UPDATE', [body.booking_ref, userId]);
        if (!existing) throw P.invalid('These booking details expired. Enter them again.', 404);
      } else if (target.cart_item_id) {
        [[existing]] = await conn.query('SELECT * FROM service_booking_drafts WHERE cart_item_id=? AND user_id=? FOR UPDATE', [target.cart_item_id, userId]);
      }
      const form = await formFor(conn, target.service_id);
      const result = evaluate(form, target.variant_id, body, await profile(conn, userId));
      const state = result.valid ? 'valid' : 'invalid';
      const values = [target.source, target.service_id, target.variant_id, target.cart_item_id, target.bundle_id, target.bundle_item_id, form.id,
        result.applicant?.applicant_type || 'self', json(result.applicant), json(result.answers), state, json(result.errors), draftHours()];
      let ref = existing?.booking_ref;
      if (existing) await conn.query(`UPDATE service_booking_drafts SET source=?,service_id=?,variant_id=?,cart_item_id=?,bundle_id=?,bundle_item_id=?,form_version_id=?,applicant_type=?,applicant_json=?,answers_json=?,validation_state=?,validation_errors=?,expires_at=NOW() + INTERVAL ? HOUR WHERE id=?`, [...values, existing.id]);
      else { ref = crypto.randomUUID(); await conn.query(`INSERT INTO service_booking_drafts (source,service_id,variant_id,cart_item_id,bundle_id,bundle_item_id,form_version_id,applicant_type,applicant_json,answers_json,validation_state,validation_errors,expires_at,booking_ref,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NOW() + INTERVAL ? HOUR,?,?)`, [...values, ref, userId]); }
      const [[row]] = await conn.query('SELECT * FROM service_booking_drafts WHERE booking_ref=?', [ref]);
      return { ...draftView(row), form_version: form.version_no };
    });
  }

  async function getDraft(userId, ref) {
    await ready();
    if (!REF.test(String(ref))) throw P.invalid('Invalid booking reference.');
    const [[row]] = await db.query('SELECT * FROM service_booking_drafts WHERE booking_ref=? AND user_id=? AND expires_at>NOW()', [ref, userId]);
    if (!row) throw P.invalid('Booking details not found or expired.', 404);
    return draftView(row);
  }

  async function deleteDraft(userId, ref) {
    await ready();
    if (!REF.test(String(ref))) throw P.invalid('Invalid booking reference.');
    const [result] = await db.query('DELETE FROM service_booking_drafts WHERE booking_ref=? AND user_id=?', [ref, userId]);
    return { deleted: result.affectedRows > 0 };
  }

  /** Re-checks a draft against the CURRENT published form, variant and availability. */
  async function revalidate(conn, userId, row, expected) {
    const errors = {};
    if (expected && (Number(row.service_id) !== Number(expected.service_id) || Number(row.variant_id) !== Number(expected.variant_id))) return { valid: false, errors: { variant_id: 'The selected service option changed. Review the booking details again.' }, code: 'BOOKING_VARIANT_CHANGED' };
    try { await liveVariant(conn, row.service_id, row.variant_id); } catch (error) { return { valid: false, errors: { service: error.message }, code: error.code || 'SERVICE_UNAVAILABLE' }; }
    const form = await formFor(conn, row.service_id);
    const applicant = parse(row.applicant_json) || {};
    const result = evaluate(form, row.variant_id, { applicant_type: applicant.applicant_type, applicant, answers: parse(row.answers_json) || {} }, await profile(conn, userId));
    Object.assign(errors, result.errors);
    return { valid: result.valid, errors, form, applicant: result.applicant, answers: result.answers, code: result.valid ? null : 'BOOKING_DETAILS_INVALID' };
  }

  async function validateDraft(userId, ref) {
    await ready();
    const [[row]] = await db.query('SELECT * FROM service_booking_drafts WHERE booking_ref=? AND user_id=? AND expires_at>NOW()', [ref, userId]);
    if (!row) throw P.invalid('Booking details not found or expired.', 404);
    const result = await revalidate(db, userId, row);
    await db.query('UPDATE service_booking_drafts SET validation_state=?, validation_errors=?, form_version_id=? WHERE id=?', [result.valid ? 'valid' : 'invalid', json(result.errors), result.form?.id ?? row.form_version_id, row.id]);
    return { booking_ref: ref, valid: result.valid, status: result.valid ? 'complete' : 'invalid', errors: result.errors, code: result.code, form_version: result.form?.version_no ?? null };
  }

  // ------------------------------------------------------------------ checkout integration
  /** Stable identity of a checkout line, matching a draft. */
  const lineKey = line => line.cart_item_id ? `cart:${line.cart_item_id}` : line.bundle_item_id ? `bundle_item:${line.bundle_item_id}` : `variant:${line.variant_id}`;
  const draftKey = row => row.source === 'cart' ? `cart:${row.cart_item_id}` : row.source === 'bundle' ? `bundle_item:${row.bundle_item_id}` : `variant:${row.variant_id}`;
  const refsFrom = value => (Array.isArray(value) ? value : String(value || '').split(',')).map(v => String(v).trim()).filter(v => REF.test(v)).slice(0, 50);

  /**
   * Booking status for checkout lines (preview and place order).
   * lines: [{ service_id, variant_id, cart_item_id?, bundle_item_id?, service_name }]
   * Returns { enforced, ready, address_requirement, items: [...], drafts: Map(key -> {row, result}) }.
   */
  async function forCheckout(conn, userId, lines, { refs } = {}) {
    if (!(await bookingSchemaReady(conn))) return { enforced: false, ready: true, available: false, address_requirement: 'billing', items: [], drafts: new Map() };
    const wanted = refsFrom(refs);
    const cartIds = lines.map(line => line.cart_item_id).filter(Boolean);
    const clauses = [], params = [userId];
    if (wanted.length) { clauses.push('booking_ref IN (?)'); params.push(wanted); }
    if (cartIds.length) { clauses.push('cart_item_id IN (?)'); params.push(cartIds); }
    const [rows] = clauses.length ? await conn.query(`SELECT * FROM service_booking_drafts WHERE user_id=? AND expires_at>NOW() AND (${clauses.join(' OR ')}) ORDER BY updated_at DESC`, params) : [[]];
    const byKey = new Map();
    for (const row of rows) if (!byKey.has(draftKey(row))) byKey.set(draftKey(row), row);
    const items = [], drafts = new Map();
    let address = 'billing';
    for (const line of lines) {
      const key = lineKey(line), row = byKey.get(key);
      const form = await formFor(conn, line.service_id);
      if (form.definition.settings.address_requirement === 'service_location') address = 'service_location';
      const base = { key, service_id: Number(line.service_id), variant_id: Number(line.variant_id), cart_item_id: line.cart_item_id || null, bundle_item_id: line.bundle_item_id || null, service_name: line.service_name || null, form_version: form.version_no, has_form_fields: F.effectiveFields(form.definition, line.variant_id).length > 0 };
      if (!row) { items.push({ ...base, status: 'missing', booking_ref: null, applicant: null, errors: {} }); continue; }
      const result = await revalidate(conn, userId, row, line);
      drafts.set(key, { row, result });
      items.push({ ...base, status: result.valid ? 'complete' : 'invalid', booking_ref: row.booking_ref, applicant: F.maskApplicant(result.applicant || parse(row.applicant_json)), errors: result.errors, code: result.code });
    }
    const enforced = bookingEnforced();
    const complete = items.every(item => item.status === 'complete');
    const noneInvalid = items.every(item => item.status !== 'invalid');
    return { available: true, enforced, ready: enforced ? complete : noneInvalid, address_requirement: address, items, drafts };
  }

  /** Throws 409 when booking details are missing (enforced) or invalid (always). */
  function assertCheckoutReady(booking) {
    if (booking.ready) return;
    const blocking = booking.items.filter(item => item.status === 'invalid' || (booking.enforced && item.status === 'missing'));
    const missing = blocking.some(item => item.status === 'missing');
    throw conflict(missing ? 'Add the booking details for every service before paying.' : 'Some booking details need attention. Review them before paying.', missing ? 'BOOKING_DETAILS_REQUIRED' : 'BOOKING_DETAILS_INVALID',
      { items: blocking.map(({ key, service_id, variant_id, cart_item_id, bundle_item_id, service_name, booking_ref, status, errors }) => ({ key, service_id, variant_id, cart_item_id, bundle_item_id, service_name, booking_ref, status, errors })) });
  }

  /**
   * Writes the immutable booking snapshot for each placed order and consumes the drafts.
   * placed: [{ order: {id}, line }] ; called inside the place-order transaction.
   */
  async function snapshotOrders(conn, { userId, parentOrderId, placed, booking }) {
    if (!booking?.available) return;
    const slotsReady = await readinessSchemaReady(conn);
    const slotEntries = [];
    for (const { order, line } of placed) {
      const entry = booking.drafts.get(lineKey(line));
      const valid = entry?.result?.valid;
      const answers = valid ? entry.result.answers : {};
      const [docs] = await conn.query(`SELECT * FROM service_documents WHERE service_id=?${await activeDocumentsSql(conn)}`, [line.service_id]);
      const customizedVariants = await customVariantIds(conn, line.service_id);
      const documents = F.resolveDocuments(docs, { variantId: line.variant_id, answers, custom_variant_ids: customizedVariants });
      const form = valid ? entry.result.form : await formFor(conn, line.service_id);
      await conn.query(`INSERT INTO service_order_booking_details (service_order_id,parent_order_id,user_id,booking_ref,form_version_id,form_version_no,form_snapshot,applicant_type,applicant_json,answers_json,document_requirements)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [order.id, parentOrderId, userId, valid ? entry.row.booking_ref : null, form.id, form.version_no,
        json(F.effectiveFields(form.definition, line.variant_id)), valid ? entry.result.applicant.applicant_type : null,
        valid ? json(entry.result.applicant) : null, valid ? json(answers) : null, json(documents)]);
      if (valid) await conn.query('DELETE FROM service_booking_drafts WHERE id=?', [entry.row.id]);
      slotEntries.push({ orderId: order.id, serviceId: line.service_id, variantId: line.variant_id, applicant: valid ? entry.result.applicant : null, documents });
    }
    if (slotsReady) {
      // Applicant-scoped upload slots: identical document keys for different applicants never share a slot.
      const refs = await Slots.createSlots(conn, parentOrderId, slotEntries);
      for (const [orderId, applicantRef] of refs) await conn.query('UPDATE service_order_booking_details SET applicant_ref=? WHERE service_order_id=?', [applicantRef, orderId]);
    }
    await event(conn, { parentOrderId, type: 'order_placed', actorType: 'customer', actorId: userId, metadata: { items: placed.length, with_booking_details: placed.filter(p => booking.drafts.get(lineKey(p.line))?.result?.valid).length } });
  }

  return {
    ready, event, getFormConfig, saveFormDraft, publishForm, discardFormDraft, formVersions, restoreFormVersion, updateDocumentRules,
    effectiveForm, saveDraft, getDraft, deleteDraft, validateDraft, cleanup,
    forCheckout, assertCheckoutReady, snapshotOrders, lineKey,
  };
}

module.exports = { createServiceBookingModel };
