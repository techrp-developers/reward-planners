const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createWorkspaceModel } = require('../models/managerWorkspaceModel');
const { createServiceMasterModel } = require('../models/serviceMasterModel');
const { createServiceContentModel } = require('../models/serviceContentModel');
const { createServiceBookingModel } = require('../models/serviceBookingModel');
const { createDocumentVersionModel } = require('../models/serviceDocumentVersionModel');
const { lockCheckoutVariant } = require('../utils/checkoutGuards');

test('Service Master draft, variants, common content, mixed pricing and publication on a disposable schema', {
  skip: process.env.SERVICE_MASTER_DB_TEST !== 'true',
}, async () => {
  const server = path.resolve(__dirname, '../../../..');
  const fileEnv = require('dotenv').parse(fs.readFileSync(path.join(server, '.env')));
  const env = { ...fileEnv, ...process.env };
  const host = env.DB_HOST || 'localhost';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host));
  assert.notEqual(env.NODE_ENV, 'production');
  const source = env.DB_NAME || 'rewardplanners_db';
  const schema = `rp_test_master_${crypto.randomBytes(4).toString('hex')}`;
  assert.match(source, /^\w+$/);
  assert.match(schema, /^rp_test_master_[a-f0-9]{8}$/);
  assert.notEqual(schema, source);
  const conn = await mysql.createConnection({ host, user: env.DB_USER || 'root', password: env.DB_PASSWORD || '', port: Number(env.DB_PORT || 3306), dateStrings: true });
  const db = {
    query: conn.query.bind(conn), execute: conn.execute.bind(conn),
    getConnection: async () => ({
      query: conn.query.bind(conn), execute: conn.execute.bind(conn), beginTransaction: conn.beginTransaction.bind(conn),
      commit: conn.commit.bind(conn), rollback: conn.rollback.bind(conn), release() {},
    }),
  };
  const reason = 'Isolated Service Master workflow test';
  const policy = process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
  let created = false;
  try {
    await conn.query('CREATE DATABASE ?? CHARACTER SET utf8mb4', [schema]);
    created = true;
    const tables = ['eusers', 'service_categories', 'services', 'service_variants', 'service_sections', 'service_variant_sections',
      'service_documents', 'service_enquiry_fields', 'service_manager_audit_logs', 'service_master_staging',
      'service_import_batches', 'service_pricing_history', 'service_orders', 'service_invoices', 'parent_order_documents',
      'service_booking_form_versions', 'service_booking_drafts', 'service_order_booking_details', 'service_order_events',
      'service_document_versions', 'service_order_document_slots', 'service_order_document_requirements', 'service_support_contacts', 'service_trust_claims'];
    for (const table of tables) await conn.query('CREATE TABLE ??.?? LIKE ??.??', [schema, table, source, table]);
    await conn.query('USE ??', [schema]);
    await conn.query("ALTER TABLE service_sections MODIFY section_type ENUM('faq','support','info_cards','paragraph','banner','custom') NOT NULL");
    await conn.query("ALTER TABLE service_variant_sections MODIFY section_type ENUM('features','details','when_required','journey','trust_stats','paragraph') NOT NULL");
    const migration = fs.readFileSync(path.join(server, 'migrations/20261212_02_service_common_content.sql'), 'utf8');
    const statements = migration.split('\n').filter(line => !line.startsWith('--')).join('\n').split(';').map(sql => sql.trim()).filter(Boolean);
    await conn.query("INSERT INTO service_sections (service_id,section_type,title,content) VALUES (700,'faq','Existing FAQ','[]')");
    await conn.query("INSERT INTO service_variant_sections (variant_id,section_type,title,content) VALUES (701,'details','Existing details','[]')");
    for (const statement of statements) await conn.query(statement);
    assert.deepEqual((await conn.query('SELECT section_type,title,content FROM service_sections WHERE service_id=700'))[0],
      [{ section_type: 'faq', title: 'Existing FAQ', content: '[]' }]);
    assert.deepEqual((await conn.query('SELECT section_type,title,content FROM service_variant_sections WHERE variant_id=701'))[0],
      [{ section_type: 'details', title: 'Existing details', content: '[]' }]);

    const master = createServiceMasterModel(db);
    const workspace = createWorkspaceModel(db, { serviceMaster: master });
    const content = createServiceContentModel(db);
    const category = await workspace.save('categories', null, { name: 'Test category', status: 1, reason }, 10);
    const form = { category_id: category.id, name: 'Test service', estimated_days: '', service_code: 'TS001',
      workspace: 'service_master', pricing_mode: 'fixed_price', gst_rate: '18', hsn_sac: '9983', reason };
    const service = await workspace.save('services', null, form, 10, 'public/test-service.webp');
    const [external] = await conn.query("INSERT INTO services (category_id,name,price,status,service_scope) VALUES (?,'External service',100,1,'partner')", [category.id]);
    await assert.rejects(master.detail(external.insertId, { inHouseOnly: true }), { status: 404 });
    assert.equal(service.publication_status, 'draft');
    assert.equal(Number(service.status), 0);
    assert.equal((await master.list({ view: 'services' })).rows[0].variant_count, 0);
    let detail = await master.detail(service.id);
    await workspace.save('services', service.id, { ...form, name: 'Updated test service', version: detail.service.version }, 10);
    assert.equal((await master.list({ view: 'services' })).total, 1);
    assert.equal((await master.detail(service.id)).service.service_image, 'public/test-service.webp');

    for (const [section, value] of Object.entries({
      description: { text: 'Common description' }, included: { features: ['Included item'] },
      journey: { steps: [{ title: 'Apply', text: 'Submit details' }] },
      important: { paragraphs: [{ title: 'Before applying', lines: ['Review your details'] }] },
      faq: { items: [{ question: 'How long?', answer: 'One day' }] },
    })) await content.save(service.id, section, { scope: 'common', value }, 10);
    const variantForm = { workspace: 'service_master', service_id: service.id, variant_name: 'Standard', title: 'Standard', reason };
    const fixed = await workspace.save('variants', null, { ...variantForm, variant_code: 'TS002' }, 10);
    const enquiry = await workspace.save('variants', null, { ...variantForm, variant_name: 'Custom', title: 'Custom', variant_code: 'TS003' }, 10);
    assert.equal(Number(fixed.status), 0);
    assert.equal((await content.get(service.id)).by_variant[fixed.id].effective.description.text, 'Common description');
    await content.save(service.id, 'faq', { scope: enquiry.id, value: { items: [] } }, 10);
    const resolved = await content.get(service.id);
    assert.equal(resolved.by_variant[fixed.id].sources.faq, 'inherited');
    assert.equal(resolved.by_variant[enquiry.id].sources.faq, 'custom');
    assert.deepEqual(resolved.by_variant[enquiry.id].effective.faq.items, []);

    detail = await master.detail(service.id);
    const version = id => detail.variants.find(item => item.id === id).version;
    await workspace.save('variants', fixed.id, { ...variantForm, title: 'Updated standard', version: version(fixed.id) }, 10);
    detail = await master.detail(service.id);
    assert.equal(detail.variants.length, 2);
    await master.updateVariantPricing(fixed.id, { version: version(fixed.id), pricing_mode: 'fixed_price', price: '100', reason }, 10, 'admin');
    await master.updateVariantPricing(enquiry.id, { version: version(enquiry.id), pricing_mode: 'enquiry_only', reason }, 10, 'admin');
    const saved = await master.saveEnquiryForm(service.id, { version: detail.enquiry_version,
      fields: [{ label: 'Which option?', field_name: 'requested_option', field_type: 'select', is_required: 1, options_text: 'Basic\nDetailed' }],
    }, 10);
    assert.deepEqual(JSON.parse(saved.fields[0].options), ['Basic', 'Detailed']);
    await assert.rejects(master.saveEnquiryForm(service.id, { version: detail.enquiry_version, fields: [] }, 10), { status: 409 });
    const booking = createServiceBookingModel(db);
    assert.equal((await booking.getFormConfig(service.id)).enquiry_only, false);
    const bookingForm = await booking.saveFormDraft(service.id, { definition: {
      fields: [{ key: 'reference', label: 'Booking reference', input_type: 'text', variant_ids: [fixed.id] }],
    } }, 10);
    assert.deepEqual(bookingForm.draft.definition.fields[0].variant_ids, [fixed.id]);
    const documents = createDocumentVersionModel(db);
    const docDraft = await documents.saveDraft(service.id, { definition: { documents: [
      { document_key: 'tax_proof', document_name: 'Tax proof', requirement_type: 'mandatory', subject: 'applicant', applies_to_variant_ids: [fixed.id] },
    ] } }, 10);
    await assert.rejects(documents.publish(service.id, { reason, token: docDraft.draft.token }, 10), { code: 'DOCUMENT_APPROVAL_REQUIRED' });
    const submitted = await documents.submit(service.id, { token: docDraft.draft.token, note: reason }, 10);
    const approved = await documents.approve(service.id, { token: submitted.draft.token, reason }, 11, 'admin');
    await documents.publish(service.id, { token: approved.draft.token, reason }, 11);
    const withDocuments = await content.get(service.id);
    assert.deepEqual(withDocuments.by_variant[fixed.id].documents.map(document => document.document_key), ['tax_proof']);
    assert.deepEqual(withDocuments.by_variant[enquiry.id].documents, []);
    assert.equal((await master.preview({ variant_id: enquiry.id })).pricing_mode, 'enquiry_only');
    assert.equal((await master.preview({ variant_id: fixed.id })).customer_display.service_price, '118.00');

    process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = 'false';
    await master.publish(service.id, { reason, activate_variant_ids: [fixed.id, enquiry.id] }, 10, 'admin');
    await assert.rejects(lockCheckoutVariant(conn, service.id, enquiry.id), { code: 'SERVICE_ENQUIRY_ONLY' });
    assert.equal((await lockCheckoutVariant(conn, service.id, fixed.id)).id, fixed.id);
    assert.equal((await master.list({ view: 'services', pricing_mode: 'mixed' })).rows[0].price_from, '118.00');
    await conn.query("UPDATE service_variants SET can_earn_reward=1,earn_reward_type='fixed',earn_reward_value=50 WHERE id=?", [fixed.id]);
    await content.save(service.id, 'description', { scope: 'common', value: { text: 'Updated common description' } }, 10);
    await master.publish(service.id, { reason }, 10, 'admin');
    detail = await master.detail(service.id);
    await assert.rejects(master.updateVariantPricing(fixed.id, { version: version(fixed.id), reason, confirm_live_change: true,
      reward_policy_acknowledged: true, rewards: { mode: 'earn', earn_reward_type: 'fixed', earn_reward_value: '100',
        redemption_type: 'fixed', redemption_value: '0' } }, 10, 'admin'), { status: 409 });
    await conn.query('INSERT INTO service_master_staging (batch_id,code,service_id,variant_id,payload,created_by) VALUES (?,?,?,?,?,?)',
      [1, 'TS002', service.id, fixed.id, JSON.stringify({ variant: { earn_reward_value: '100.00' } }), 10]);
    await assert.rejects(master.publish(service.id, { reason, reward_policy_acknowledged: true }, 10, 'admin'), { status: 409 });
    assert.equal((await master.detail(service.id)).variants.find(variant => variant.id === fixed.id).staged.length, 1);
  } finally {
    if (policy === undefined) delete process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
    else process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = policy;
    try { if (created) await conn.query('DROP DATABASE ??', [schema]); } finally { await conn.end(); }
  }
});
