// Opt-in test of the document configuration workflow against the LOCAL database
// (SERVICE_READINESS_DB_TEST=true). Run: npm run test:service-readiness:db
//
// Works only on a temporary, unpublished, inactive service created for the run (with a
// temporary customer and two temporary orders); every row it creates is deleted at the end.
// No existing service, document, draft or order is read for writing or modified.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

test('document workflow: draft, preview, approval, publish, history freeze, rollback', { skip: process.env.SERVICE_READINESS_DB_TEST !== 'true', timeout: 120000 }, async t => {
  require('dotenv').config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const db = require('../../../../config/database');
  const { resetReadinessSchemaCache } = require('../utils/serviceReadinessSchema');
  resetReadinessSchemaCache();
  const model = require('../models/serviceDocumentVersionModel').createDocumentVersionModel(db);
  const workspace = require('../models/managerWorkspaceModel').createWorkspaceModel(db);
  const q = async (sql, args = []) => (await db.query(sql, args))[0];

  const [category] = await q('SELECT id FROM service_categories ORDER BY id LIMIT 1');
  const [admin] = await q("SELECT user_id FROM eusers WHERE role='admin' ORDER BY user_id LIMIT 1");
  const [manager] = await q("SELECT user_id FROM eusers WHERE role='service_manager' ORDER BY user_id LIMIT 1");
  const stamp = Date.now();
  const service = (await q("INSERT INTO services (category_id,name,price,status,publication_status,service_scope) VALUES (?,?,0,0,'draft','in_house')", [category.id, `Doc workflow test ${stamp}`])).insertId;
  const v1 = (await q("INSERT INTO service_variants (service_id,variant_name,title,price,status) VALUES (?,'Basic','Basic',100,1)", [service])).insertId;
  const v2 = (await q("INSERT INTO service_variants (service_id,variant_name,title,price,status) VALUES (?,'Premium','Premium',200,1)", [service])).insertId;
  const live = async () => q('SELECT document_key, is_active, requirement_type FROM service_documents WHERE service_id=? ORDER BY document_key', [service]);
  await q("INSERT INTO service_documents (service_id,document_name,document_key,is_mandatory,is_expirable,requirement_type,sort_order) VALUES (?,'Aadhaar card','aadhaar_card',1,0,'mandatory',1),(?,'Old property tax receipt','old_property_tax_receipt',1,0,'mandatory',2)", [service, service]);
  const user = (await q("INSERT INTO customer (name,email,password,status) VALUES ('Doc Workflow Test',?, 'not-a-login',1)", [`doc-workflow-${stamp}@example.invalid`])).insertId;
  const oldParent = crypto.randomUUID(), newParent = crypto.randomUUID();
  const oldOrder = (await q("INSERT INTO service_orders (user_id,service_id,variant_id,price,parent_order_id,status,payment_status) VALUES (?,?,?,100,?,'documents_pending','paid')", [user, service, v1, oldParent])).insertId;
  const newOrder = (await q("INSERT INTO service_orders (user_id,service_id,variant_id,price,parent_order_id,status,payment_status) VALUES (?,?,?,100,?,'documents_pending','paid')", [user, service, v1, newParent])).insertId;
  const frozen = JSON.stringify([{ document_key: 'aadhaar_card', document_name: 'Aadhaar card', requirement: 'mandatory' }]);
  await q('INSERT INTO service_order_booking_details (service_order_id,parent_order_id,user_id,document_requirements) VALUES (?,?,?,?)', [newOrder, newParent, user, frozen]);

  try {
    const definition = [
      { document_key: 'aadhaar_card', document_name: 'Aadhaar card', requirement_type: 'mandatory', subject: 'applicant', sort_order: 1, requires_document_number: true, number_label: 'Aadhaar number' },
      { document_key: 'premium_form', document_name: 'Premium request form', requirement_type: 'mandatory', subject: 'order', applies_to_variant_ids: [v2], sort_order: 2 },
      { document_key: 'income_proof', document_name: 'Income proof', requirement_type: 'conditional', condition_note: 'Only when income must be shown', sort_order: 3 },
    ];

    await t.test('direct writes are refused once the workflow exists', async () => {
      await assert.rejects(workspace.saveDocument(service, null, { document_name: 'X', document_key: 'x_doc', reason: 'test' }, admin.user_id), e => e.code === 'DOCUMENT_PUBLICATION_REQUIRED');
    });

    let draft;
    await t.test('invalid drafts list every error; a valid draft changes nothing live', async () => {
      await assert.rejects(model.saveDraft(service, { definition: { documents: [{ document_key: 'Bad Key', requirement_type: 'sometimes' }, { document_key: 'aadhaar_card', document_name: 'A', requirement_type: 'conditional', applies_to_variant_ids: [999999] }] } }, admin.user_id),
        e => e.status === 422 && e.errors.length >= 4);
      const saved = await model.saveDraft(service, { definition: { documents: definition } }, admin.user_id);
      draft = saved.draft;
      assert.equal(draft.review_state, 'editing');
      assert.deepEqual((await live()).map(r => r.document_key), ['aadhaar_card', 'old_property_tax_receipt'], 'live documents untouched by a draft');
    });

    await t.test('effective documents preview per variant, draft vs live', async () => {
      const basic = await model.preview(service, { source: 'draft', variant_id: v1 });
      assert.deepEqual(basic.documents.map(d => d.document_key), ['aadhaar_card', 'income_proof']);
      assert.equal(basic.documents.find(d => d.document_key === 'income_proof').requirement, 'optional', 'a conditional document without a rule is optional with its note');
      assert.ok(basic.excluded.some(d => d.document_key === 'premium_form' && /variant/.test(d.reason)));
      const premium = await model.preview(service, { source: 'draft', variant_id: v2 });
      assert.ok(premium.documents.some(d => d.document_key === 'premium_form' && d.subject === 'order'));
      const current = await model.preview(service, { source: 'live', variant_id: v1 });
      assert.ok(current.documents.some(d => d.document_key === 'old_property_tax_receipt'));
    });

    await t.test('approval: publish needs approval; the submitter cannot approve their own change', async () => {
      await assert.rejects(model.publish(service, { reason: 'test', token: draft.token }, admin.user_id), e => e.code === 'DOCUMENT_APPROVAL_REQUIRED');
      const submitter = manager?.user_id || admin.user_id;
      draft = (await model.submit(service, { note: 'Correct mapping from approved sheet', token: draft.token }, submitter)).draft;
      assert.equal(draft.review_state, 'submitted');
      if (manager) await assert.rejects(model.approve(service, { token: draft.token }, manager.user_id, 'service_manager'), e => e.code === 'DOCUMENT_APPROVAL_SEPARATION');
      draft = (await model.approve(service, { token: draft.token, reason: 'Checked' }, admin.user_id, 'admin')).draft;
      assert.equal(draft.review_state, 'approved');
      await assert.rejects(model.publish(service, { reason: 'test', token: 'stale' }, admin.user_id), e => e.code === 'DOCUMENT_DRAFT_CHANGED');
    });

    await t.test('publish: future bookings only, older orders frozen first, retired rows kept', async () => {
      const out = await model.publish(service, { reason: 'Approved document correction', token: draft.token }, admin.user_id);
      assert.equal(out.version_no, 1);
      assert.deepEqual(out.retired, ['old_property_tax_receipt']);
      assert.deepEqual(out.added.sort(), ['income_proof', 'premium_form']);
      assert.equal(out.frozen_orders, 1, 'the order without a snapshot is frozen before the change');
      const [oldSnap] = await q('SELECT document_requirements FROM service_order_booking_details WHERE service_order_id=?', [oldOrder]);
      assert.ok(JSON.parse(oldSnap.document_requirements).some(d => d.document_key === 'old_property_tax_receipt'), 'older order still asks for what it was sold with');
      const [newSnap] = await q('SELECT document_requirements FROM service_order_booking_details WHERE service_order_id=?', [newOrder]);
      assert.equal(newSnap.document_requirements, frozen, 'existing snapshot unchanged');
      const rows = await live();
      assert.equal(rows.find(r => r.document_key === 'old_property_tax_receipt').is_active, 0, 'retired, not deleted');
      const [aadhaar] = await q("SELECT requires_document_number, number_label FROM service_documents WHERE service_id=? AND document_key='aadhaar_card'", [service]);
      assert.equal(aadhaar.requires_document_number, 1); assert.equal(aadhaar.number_label, 'Aadhaar number');
      assert.equal((await model.getConfig(service)).draft, null);
    });

    await t.test('history and rollback create a draft that needs approval again', async () => {
      const versions = await model.versions(service);
      assert.equal(versions.length, 1); assert.equal(versions[0].state, 'published');
      assert.ok(versions[0].before_publish.documents.some(d => d.document_key === 'old_property_tax_receipt'));
      const back = await model.rollback(service, versions[0].id, { reason: 'Rollback test', use: 'before_publish' }, admin.user_id);
      assert.equal(back.draft.review_state, 'editing');
      assert.ok(back.draft.definition.documents.some(d => d.document_key === 'old_property_tax_receipt'));
      assert.equal((await live()).find(r => r.document_key === 'old_property_tax_receipt').is_active, 0, 'rollback is not live until published');
    });
  } finally {
    const versionIds = (await q('SELECT id FROM service_document_versions WHERE service_id=?', [service])).map(r => r.id);
    if (versionIds.length) await q("DELETE FROM service_manager_audit_logs WHERE entity_type='service_document_versions' AND entity_id IN (?)", [versionIds]);
    await q('DELETE FROM service_document_versions WHERE service_id=?', [service]);
    await q('DELETE FROM service_order_booking_details WHERE parent_order_id IN (?)', [[oldParent, newParent]]);
    await q('DELETE FROM service_orders WHERE user_id=?', [user]);
    await q('DELETE FROM service_documents WHERE service_id=?', [service]);
    await q('DELETE FROM service_variants WHERE service_id=?', [service]);
    await q('DELETE FROM services WHERE id=?', [service]);
    await q('DELETE FROM customer WHERE user_id=?', [user]);
    await db.end();
  }
});
