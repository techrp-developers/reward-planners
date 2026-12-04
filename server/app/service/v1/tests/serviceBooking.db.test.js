// Opt-in end-to-end test of the paid booking journey against the LOCAL database
// (SERVICE_BOOKING_DB_TEST=true). Run: npm run test:service-booking:db
//
// Safety:
//  - Local database only; refuses NODE_ENV=production.
//  - Razorpay: only the TEST key pair is loaded (rzp_test_ prefix asserted). No Razorpay API
//    call is made — the Razorpay client module is replaced by a stub that throws if used,
//    and payment signatures are computed locally with the test secret.
//  - Notifications, e-mail/WhatsApp (runNonBlocking) and R2 uploads are stubbed.
//  - Works on a temporary customer created for the run; every row it creates is deleted at
//    the end (orders, booking details, events, documents, drafts, cart, form versions and the
//    temporary documents/audit rows). Existing services, prices and orders are not modified.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '../../../..');
const stub = (relative, exports) => { const file = require.resolve(path.join(root, relative)); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

test('paid booking journey: form, details, checkout, payment, documents, manager view', { skip: process.env.SERVICE_BOOKING_DB_TEST !== 'true', timeout: 180000 }, async t => {
  require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.match(String(process.env.RAZORPAY_TEST_API_KEY || ''), /^(rzp|razorpay)_test_/, 'Razorpay TEST credentials are required');
  assert.doesNotMatch(String(process.env.RAZORPAY_TEST_API_KEY), /live/i, 'never a live key');
  assert.ok(process.env.RAZORPAY_TEST_SECRET_KEY, 'Razorpay TEST secret is required');
  process.env.RAZOR_API_KEY = process.env.RAZORPAY_TEST_API_KEY;
  process.env.RAZOR_SECRET_KEY = process.env.RAZORPAY_TEST_SECRET_KEY;
  delete process.env.SERVICE_BOOKING_REQUIRED;

  const notifications = [], uploads = [];
  stub('app/common/utils/notification.js', { notifyUser: async (payload) => { notifications.push(payload); return { id: notifications.length }; } });
  stub('utils/nonBlocking.js', { runNonBlocking: () => {} });
  stub('utils/r2upload.js', { uploadToR2: async (_buffer, key) => { uploads.push(key); return key; } });
  stub('app/service/v1/middlewares/razorpay.js', new Proxy({}, { get() { throw new Error('Razorpay API must not be called in tests'); } }));

  const db = require('../../../../config/database');
  const { resetBookingSchemaCache } = require('../utils/serviceBookingSchema');
  resetBookingSchemaCache();
  const booking = require('../models/serviceBookingModel').createServiceBookingModel(db);
  const checkout = require('../controllers/serviceCheckoutController');
  const cart = require('../controllers/serviceCartController');
  const orders = require('../controllers/serviceOrderController');
  const docsPage = require('../controllers/serviceOrderDocumentController');
  const manager = require('../controllers/serviceOrderManagerController');
  const { updateManagerOrderStatus } = require('../utils/managerOrderStatus');

  // SERVICE_BOOKING_CAPTURE=<file> writes every response of this run (for the integration guide).
  const captured = [];
  const record = (label, input, status, body) => { if (process.env.SERVICE_BOOKING_CAPTURE) captured.push({ label, input, status, body: JSON.parse(JSON.stringify(body ?? null)) }); };
  for (const name of ['effectiveForm', 'saveDraft', 'getDraft', 'validateDraft', 'getFormConfig', 'saveFormDraft', 'publishForm', 'updateDocumentRules']) {
    const original = booking[name];
    booking[name] = async (...args) => {
      try { const data = await original(...args); record(`model.${name}`, args.slice(1), 200, { success: true, data }); return data; }
      catch (error) { record(`model.${name}`, args.slice(1), error.status || 500, { success: false, code: error.code, message: error.message, ...(error.items ? { data: { items: error.items } } : {}), ...(error.errors ? { errors: error.errors, warnings: error.warnings } : {}) }); throw error; }
    };
  }
  const call = async (handler, req) => {
    const out = { status: 200 };
    await handler.call(null, { params: {}, query: {}, body: {}, headers: {}, ...req }, {
      set() { return this; }, setHeader() { return this; }, status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; },
    });
    record(handler.name || 'handler', { params: req.params, query: req.query, body: req.body, files: req.files?.map(f => f.fieldname) }, out.status, out.body);
    return out;
  };
  const q = async (sql, args = []) => (await db.query(sql, args))[0];

  // ------------------------------------------------------------------ fixtures
  const [svc] = await q(`SELECT s.id, s.name FROM services s JOIN service_categories c ON c.id=s.category_id AND c.status=1
    WHERE s.status=1 AND s.publication_status='published' AND s.service_scope='in_house' AND s.pricing_mode<>'enquiry_only'
      AND NOT EXISTS (SELECT 1 FROM service_booking_form_versions f WHERE f.service_id=s.id)
      AND (SELECT COUNT(*) FROM service_variants v WHERE v.service_id=s.id AND v.status=1 AND COALESCE(v.pricing_mode,s.pricing_mode)<>'enquiry_only') >= 2
    ORDER BY s.id LIMIT 1`);
  if (!svc) { t.skip('no published multi-variant service without a booking form'); await db.end(); return; }
  const variants = await q(`SELECT v.id, v.price FROM service_variants v JOIN services s ON s.id=v.service_id WHERE v.service_id=? AND v.status=1 AND COALESCE(v.pricing_mode,s.pricing_mode)<>'enquiry_only' ORDER BY v.id LIMIT 2`, [svc.id]);
  const [other] = await q(`SELECT s.id, v.id AS variant_id FROM services s JOIN service_categories c ON c.id=s.category_id AND c.status=1 JOIN service_variants v ON v.service_id=s.id AND v.status=1
    WHERE s.id<>? AND s.status=1 AND s.publication_status='published' AND COALESCE(v.pricing_mode,s.pricing_mode)<>'enquiry_only' ORDER BY s.id, v.id LIMIT 1`, [svc.id]);
  const [enquiry] = await q(`SELECT s.id, v.id AS variant_id FROM services s JOIN service_categories c ON c.id=s.category_id AND c.status=1 JOIN service_variants v ON v.service_id=s.id AND v.status=1 WHERE s.status=1 AND s.publication_status='published' AND (s.pricing_mode='enquiry_only' OR v.pricing_mode='enquiry_only') LIMIT 1`);
  const [bundle] = await q(`SELECT b.id, (SELECT bi.id FROM service_bundle_items bi WHERE bi.bundle_id=b.id ORDER BY bi.sort_order, bi.id LIMIT 1) AS item_id FROM service_bundles b
    WHERE b.status=1 AND b.type='custom' AND NOT EXISTS (SELECT 1 FROM service_bundle_items bi JOIN services s ON s.id=bi.service_id JOIN service_variants v ON v.id=bi.variant_id
      LEFT JOIN service_categories c ON c.id=s.category_id WHERE bi.bundle_id=b.id AND (s.status<>1 OR v.status<>1 OR s.publication_status<>'published' OR c.status<>1 OR COALESCE(v.pricing_mode,s.pricing_mode)='enquiry_only' OR bi.is_required=1)) ORDER BY b.id LIMIT 1`);
  const [admin] = await q("SELECT user_id FROM eusers WHERE role='admin' ORDER BY user_id LIMIT 1");
  const [place] = await q('SELECT country_id, state_id FROM customer_addresses WHERE status=1 LIMIT 1');
  const stamp = Date.now();
  const user = (await q("INSERT INTO customer (name,email,phone,password,status,is_verified) VALUES ('Booking Test Customer',?, '9999912345','not-a-login',1,1)", [`booking-test-${stamp}@example.invalid`])).insertId;
  const address = (await q("INSERT INTO customer_addresses (user_id,is_default,address1,city,zipcode,country_id,state_id,contact_name,contact_phone,status) VALUES (?,1,'1 Test Street','Pune','411001',?,?,'Booking Test Customer','9999912345',1)", [user, place.country_id, place.state_id])).insertId;
  await q('INSERT INTO customer_wallet (user_id,balance) VALUES (?,500)', [user]);
  const startedAt = (await q('SELECT NOW() AS now'))[0].now;
  const tempDocs = [];
  const actor = admin.user_id;
  const customer = { user_id: user };
  const parents = new Set();

  const definition = (withEmployer = true) => ({
    settings: { address_requirement: 'billing', allow_someone_else: true },
    fields: [
      { key: 'income_source', label: 'Main income source', input_type: 'radio', options: [{ value: 'salary', label: 'Salary' }, { value: 'business', label: 'Business' }], is_required: true },
      ...(withEmployer ? [{ key: 'employer_name', label: 'Employer name', input_type: 'text', is_required: true, visible_when: { field: 'income_source', op: 'equals', value: 'salary' } }] : []),
      { key: 'gstin', label: 'GSTIN', input_type: 'text', validation: { format: 'gstin' }, required_when: { field: 'income_source', op: 'equals', value: 'business' } },
      { key: 'contact_email', label: 'Contact e-mail', input_type: 'email', prefill: 'email' },
      { key: 'premium_note', label: 'Premium plan note', input_type: 'textarea', variant_ids: [variants[1].id] },
    ],
  });

  try {
    await t.test('Service Master: draft, validation, publish; document booking rules', async () => {
      await assert.rejects(booking.saveFormDraft(svc.id, { definition: { fields: [{ key: 'bank_otp', label: 'OTP', input_type: 'text' }] } }, actor), e => e.status === 422 && /OTPs/.test(e.errors[0]));
      const saved = await booking.saveFormDraft(svc.id, { definition: definition() }, actor);
      assert.equal(saved.draft.state, 'draft');
      assert.equal((await booking.getFormConfig(svc.id)).published, null, 'nothing reaches customers before publishing');
      assert.deepEqual((await booking.effectiveForm(svc.id, variants[0].id, user)).fields, [], 'customers still see only applicant details');
      const published = await booking.publishForm(svc.id, { reason: 'Booking test form', token: saved.draft.token }, actor);
      assert.equal(published.version_no, 1);
      for (const [key, type] of [['bt_form16', 'optional'], ['bt_pan', 'mandatory']]) {
        tempDocs.push((await q("INSERT INTO service_documents (service_id,document_name,document_key,is_mandatory,is_expirable,requirement_type,sort_order) VALUES (?,?,?,?,0,?,900)", [svc.id, key === 'bt_pan' ? 'Test PAN copy' : 'Test Form 16', key, type === 'mandatory' ? 1 : 0, type])).insertId);
      }
      // Live rows change only through the approved document workflow (20261204_01/02).
      await assert.rejects(booking.updateDocumentRules(tempDocs[0], { requirement_type: 'optional', reason: 'Booking test' }, actor), e => e.status === 409 && e.code === 'DOCUMENT_PUBLICATION_REQUIRED');
      // Rules for the temporary fixture rows are set directly (test data only).
      await q("UPDATE service_documents SET requirement_type='conditional', is_mandatory=0, condition_rule=?, instructions='Upload Form 16 from your employer.' WHERE id=?", [JSON.stringify({ field: 'income_source', op: 'equals', value: 'salary' }), tempDocs[0]]);
      await q("UPDATE service_documents SET requires_document_number=1, number_label='PAN number' WHERE id=?", [tempDocs[1]]);
    });

    await t.test('effective form: variant override, prefill and enquiry-only refusal', async () => {
      const base = await booking.effectiveForm(svc.id, variants[0].id, user);
      assert.deepEqual(base.fields.map(f => f.key), ['income_source', 'employer_name', 'gstin', 'contact_email']);
      assert.equal(base.prefill.contact_email, `booking-test-${stamp}@example.invalid`);
      assert.deepEqual(base.applicant.options, ['self', 'someone_else']);
      assert.ok((await booking.effectiveForm(svc.id, variants[1].id, user)).fields.some(f => f.key === 'premium_note'));
      if (enquiry) {
        await assert.rejects(booking.effectiveForm(enquiry.id, enquiry.variant_id, user), e => e.code === 'SERVICE_ENQUIRY_ONLY');
        await assert.rejects(booking.saveDraft(user, { service_id: enquiry.id, variant_id: enquiry.variant_id, applicant_type: 'self' }), e => e.code === 'SERVICE_ENQUIRY_ONLY');
      }
    });

    let ref;
    await t.test('missing mandatory and conditional fields are saved as invalid and block Place Order', async () => {
      const draft = await booking.saveDraft(user, { source: 'buy_now', service_id: svc.id, variant_id: variants[0].id, applicant_type: 'self', answers: { income_source: 'salary' } });
      ref = draft.booking_ref;
      assert.equal(draft.status, 'invalid');
      assert.match(draft.errors.employer_name, /required/);
      const blocked = await call(checkout.buyNow, { user: customer, body: { service_id: svc.id, variant_id: variants[0].id, address_id: address, booking_ref: ref } });
      assert.equal(blocked.status, 409); assert.equal(blocked.body.code, 'BOOKING_DETAILS_INVALID');
      assert.ok(blocked.body.data.items[0].errors.employer_name);
      assert.equal((await q('SELECT COUNT(*) AS n FROM service_orders WHERE user_id=?', [user]))[0].n, 0, 'entering details never creates an order');
    });

    await t.test('with SERVICE_BOOKING_REQUIRED, details are mandatory for every item', async () => {
      process.env.SERVICE_BOOKING_REQUIRED = 'true';
      try {
        const res = await call(checkout.buyNow, { user: customer, body: { service_id: svc.id, variant_id: variants[0].id, address_id: address } });
        assert.equal(res.status, 409); assert.equal(res.body.code, 'BOOKING_DETAILS_REQUIRED');
      } finally { delete process.env.SERVICE_BOOKING_REQUIRED; }
    });

    let parent;
    await t.test('booking for someone else: edit, Review & Pay, price-change guard, Place Order snapshot', async () => {
      const edited = await booking.saveDraft(user, { booking_ref: ref, source: 'buy_now', service_id: svc.id, variant_id: variants[0].id, applicant_type: 'someone_else',
        applicant: { name: 'Applicant Person', mobile: '9876500001', relationship: 'parent' }, answers: { income_source: 'salary', employer_name: 'Acme Ltd', gstin: 'ignored-when-hidden?' } });
      assert.equal(edited.booking_ref, ref, 'same reference after going back to edit');
      assert.equal(edited.status, 'invalid', 'a visible field with a bad format is rejected');
      const fixed = await booking.saveDraft(user, { booking_ref: ref, source: 'buy_now', service_id: svc.id, variant_id: variants[0].id, applicant_type: 'someone_else',
        applicant: { name: 'Applicant Person', mobile: '9876500001', relationship: 'parent' }, answers: { income_source: 'salary', employer_name: 'Acme Ltd' } });
      assert.equal(fixed.status, 'complete');

      const preview = await call(checkout.getBuyNowPreview, { user: customer, query: { service_id: String(svc.id), variant_id: String(variants[0].id), booking_ref: ref } });
      assert.equal(preview.status, 200);
      const b = preview.body.data.booking;
      assert.equal(b.ready, true); assert.equal(b.required_address_type, 'billing');
      assert.equal(b.items[0].status, 'complete'); assert.equal(b.items[0].applicant.mobile, '••••••0001', 'Review & Pay shows masked applicant data');
      const payable = preview.body.data.summary?.final_payable_amount ?? preview.body.data.summary?.total ?? preview.body.data.final_payable_amount;
      assert.ok(payable !== undefined, 'preview exposes the server payable');

      const changed = await call(checkout.buyNow, { user: customer, body: { service_id: svc.id, variant_id: variants[0].id, address_id: address, booking_ref: ref, expected_payable: Number(payable) + 1 } });
      assert.equal(changed.status, 409); assert.equal(changed.body.code, 'SERVICE_PRICE_CHANGED');
      assert.equal((await q('SELECT COUNT(*) AS n FROM service_orders WHERE user_id=?', [user]))[0].n, 0);

      const placed = await call(checkout.buyNow, { user: customer, body: { service_id: svc.id, variant_id: variants[0].id, address_id: address, booking_ref: ref, expected_payable: payable } });
      assert.equal(placed.status, 200, JSON.stringify(placed.body));
      parent = placed.body.data.parent_order_id; parents.add(parent);
      const [snap] = await q('SELECT * FROM service_order_booking_details WHERE parent_order_id=?', [parent]);
      assert.equal(snap.booking_ref, ref); assert.equal(snap.applicant_type, 'someone_else'); assert.equal(snap.form_version_no, 1);
      assert.deepEqual(JSON.parse(snap.answers_json), { income_source: 'salary', employer_name: 'Acme Ltd' });
      const frozen = JSON.parse(snap.document_requirements);
      assert.equal(frozen.find(d => d.document_key === 'bt_form16').requirement, 'mandatory', 'conditional document matched the answer');
      assert.equal(frozen.find(d => d.document_key === 'bt_pan').requires_document_number, true);
      assert.equal((await q('SELECT COUNT(*) AS n FROM service_booking_drafts WHERE booking_ref=?', [ref]))[0].n, 0, 'draft consumed');
      assert.equal((await q("SELECT COUNT(*) AS n FROM service_order_events WHERE parent_order_id=? AND event_type='order_placed'", [parent]))[0].n, 1);
    });

    const rzpOrder = `order_bktest${stamp}`;
    await t.test('pending and failed payment leave the order unpaid', async () => {
      const pending = await call(orders.paymentStatus, { user: customer, params: { parentOrderId: parent } });
      assert.equal(pending.status, 200); assert.equal(pending.body.payment_status ?? pending.body.data?.payment_status, 'pending');
      const [order] = await q('SELECT final_payable_amount, price FROM service_orders WHERE parent_order_id=?', [parent]);
      await q("INSERT INTO razorpay_orders (razorpay_order_id, order_source, receipt, amount, status, ref_id, module) VALUES (?, 'service', ?, ?, 'created', ?, 'service')", [rzpOrder, `bktest_${stamp}`, Math.round(Number(order.final_payable_amount ?? order.price) * 100), parent]);
      const failed = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzpOrder, razorpay_payment_id: `pay_bktest${stamp}`, razorpay_signature: 'ab'.repeat(32) } });
      assert.equal(failed.status, 400);
      assert.equal((await q('SELECT status FROM service_orders WHERE parent_order_id=?', [parent]))[0].status, 'pending_payment');
    });

    await t.test('server-verified payment moves the order to documents_pending once (no duplicate finalisation)', async () => {
      const payment = `pay_bktest${stamp}`;
      const signature = crypto.createHmac('sha256', process.env.RAZORPAY_TEST_SECRET_KEY).update(`${rzpOrder}|${payment}`).digest('hex');
      const body = { razorpay_order_id: rzpOrder, razorpay_payment_id: payment, razorpay_signature: signature };
      const paid = await call(orders.verifyPayment, { user: customer, body });
      assert.equal(paid.status, 200, JSON.stringify(paid.body));
      assert.equal(paid.body.data.next_action, 'upload_documents');
      assert.equal(paid.body.data.status, 'documents_pending');
      assert.ok(paid.body.data.booking_references.length === 1);
      assert.ok(paid.body.data.documents_required >= 2);
      const again = await call(orders.verifyPayment, { user: customer, body });
      assert.equal(again.status, 200);
      assert.equal((await q("SELECT COUNT(*) AS n FROM service_order_events WHERE parent_order_id=? AND event_type='payment_verified'", [parent]))[0].n, 1);
      assert.equal(notifications.filter(n => n.type === 'service_order_paid' && n.reference_id === parent).length, 1);
    });

    await t.test('historical orders do not change when the form or document rules change', async () => {
      const before = (await q('SELECT form_snapshot, answers_json, document_requirements FROM service_order_booking_details WHERE parent_order_id=?', [parent]))[0];
      const saved = await booking.saveFormDraft(svc.id, { definition: definition(false) }, actor);
      await booking.publishForm(svc.id, { reason: 'Booking test v2', token: saved.draft.token }, actor);
      await q("UPDATE service_documents SET requirement_type='optional', condition_rule=NULL WHERE id=?", [tempDocs[0]]); // temporary fixture row
      const after = (await q('SELECT form_snapshot, answers_json, document_requirements, form_version_no FROM service_order_booking_details WHERE parent_order_id=?', [parent]))[0];
      assert.equal(after.form_snapshot, before.form_snapshot); assert.equal(after.answers_json, before.answers_json); assert.equal(after.document_requirements, before.document_requirements);
      assert.equal(after.form_version_no, 1);
      const page = await call(docsPage.getServiceParentOrderDocumentPage, { user: customer, params: { parentOrderId: parent } });
      assert.equal(page.status, 200);
      const form16 = JSON.stringify(page.body.data).includes('bt_form16');
      assert.ok(form16, 'the frozen conditional document is still requested');
    });

    const file = (name) => { const p = path.join(os.tmpdir(), `bktest-${stamp}-${name}.pdf`); fs.writeFileSync(p, '%PDF-1.4\n% booking test\n'); return { fieldname: name, path: p, originalname: `${name}.pdf`, mimetype: 'application/pdf', size: 24 }; };
    await t.test('documents: ownership, upload later (partial), document number, final submission', async () => {
      const stranger = await call(docsPage.getServiceParentOrderDocumentPage, { user: { user_id: 999999999 }, params: { parentOrderId: parent } });
      assert.equal(stranger.status, 404, 'another customer cannot see the documents');
      const page = await call(docsPage.getServiceParentOrderDocumentPage, { user: customer, params: { parentOrderId: parent } });
      const required = JSON.stringify(page.body.data);
      assert.ok(required.includes('"outstanding_mandatory"'));

      const partial = await call(orders.submitDocuments, { user: customer, params: { parentOrderId: parent }, body: { partial: 'true' }, files: [file('bt_form16')] });
      assert.equal(partial.status, 200, JSON.stringify(partial.body));
      assert.ok((partial.body.missing_documents || partial.body.data?.missing_documents || []).length >= 1);
      assert.equal((await q('SELECT status FROM service_orders WHERE parent_order_id=?', [parent]))[0].status, 'documents_pending', 'no processing while mandatory documents are outstanding');

      const noNumber = await call(orders.submitDocuments, { user: customer, params: { parentOrderId: parent }, body: {}, files: [file('bt_pan')] });
      assert.equal(noNumber.status, 400); assert.equal(noNumber.body.document_key, 'bt_pan');

      const { documents } = await require('../utils/serviceOrderRequirements').requirementsForParent(db, parent, { userId: user });
      const rest = documents.filter(d => d.requirement === 'mandatory' && d.document_key !== 'bt_form16').map(d => file(d.document_key));
      const body = { document_number_bt_pan: 'ABCDE1234F' };
      for (const d of documents) if (d.is_expirable) body[`expiry_date_${d.document_key}`] = '2099-12-31';
      const done = await call(orders.submitDocuments, { user: customer, params: { parentOrderId: parent }, body, files: rest });
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.equal((await q('SELECT status FROM service_orders WHERE parent_order_id=?', [parent]))[0].status, 'documents_uploaded');
      // Orders placed after migration 20261204_01 store uploads per applicant slot.
      const slotted = (await q('SELECT COUNT(*) AS n FROM service_order_document_slots WHERE parent_order_id=?', [parent]))[0].n > 0;
      const table = slotted ? 'service_order_document_slots' : 'parent_order_documents';
      assert.equal((await q(`SELECT document_number FROM ${table} WHERE parent_order_id=? AND document_key='bt_pan'`, [parent]))[0].document_number, 'ABCDE1234F');
      if (slotted) assert.equal((await q('SELECT COUNT(*) AS n FROM parent_order_documents WHERE parent_order_id=?', [parent]))[0].n, 0, 'slot uploads never write the shared legacy row');
    });

    await t.test('Service Manager: booking view, reject → additional documents, note, assignment, timeline', async () => {
      const details = await call(orders.adminOrderDetails, { user: { user_id: actor, role: 'admin' }, params: { parentOrderId: parent } });
      assert.equal(details.status, 200);
      const view = details.body.data.booking;
      assert.equal(view.items[0].applicant.name, 'Applicant Person');
      assert.deepEqual(view.items[0].answers.map(a => a.display), ['Salary', 'Acme Ltd']);
      const rejected = await call(manager.verifyDocument, { user: { user_id: actor }, params: { parentOrderId: parent, documentKey: 'bt_pan' }, body: { decision: 'rejected', reason: 'The copy is not readable.' } });
      assert.equal(rejected.status, 200, JSON.stringify(rejected.body)); assert.equal(rejected.body.data.reopened_orders, 1);
      assert.equal((await q('SELECT status FROM service_orders WHERE parent_order_id=?', [parent]))[0].status, 'documents_pending');
      assert.equal(notifications.filter(n => n.type === 'service_documents_required').length, 1);
      const page = await call(docsPage.getServiceParentOrderDocumentPage, { user: customer, params: { parentOrderId: parent } });
      assert.equal(page.body.data.can_submit ?? page.body.can_submit, false, 'a rejected mandatory document must be uploaded again');

      const reupload = await call(orders.submitDocuments, { user: customer, params: { parentOrderId: parent }, body: { document_number_bt_pan: 'ABCDE1234F' }, files: [file('bt_pan')] });
      assert.equal(reupload.status, 200, JSON.stringify(reupload.body));
      assert.equal((await q('SELECT status FROM service_orders WHERE parent_order_id=?', [parent]))[0].status, 'documents_uploaded');
      assert.equal((await call(manager.verifyDocument, { user: { user_id: actor }, params: { parentOrderId: parent, documentKey: 'bt_pan' }, body: { decision: 'verified' } })).status, 200);

      assert.equal((await call(manager.addNote, { user: { user_id: actor }, params: { parentOrderId: parent }, body: { note: 'Called the applicant.' } })).status, 200);
      const [order] = await q('SELECT id FROM service_orders WHERE parent_order_id=?', [parent]);
      const assigned = await call(manager.assign, { user: { user_id: actor }, params: { id: String(order.id) }, body: { user_id: actor } });
      assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
      const progressed = await updateManagerOrderStatus(db, actor, order.id, 'in_progress', {});
      assert.equal(progressed.changed, true);
      const timeline = (await call(orders.adminOrderDetails, { user: { user_id: actor, role: 'admin' }, params: { parentOrderId: parent } })).body.data.booking.timeline.map(e => e.event_type);
      for (const type of ['order_placed', 'payment_verified', 'documents_saved', 'documents_submitted', 'document_rejected', 'document_verified', 'note', 'assigned', 'status_changed']) assert.ok(timeline.includes(type), `timeline has ${type}`);
      const audit = JSON.stringify(await q('SELECT before_json, after_json, reason FROM service_manager_audit_logs WHERE created_at >= ? AND actor_id=?', [startedAt, actor]));
      assert.ok(!audit.includes('Applicant Person') && !audit.includes('9876500001') && !audit.includes('Acme'), 'no personal data in audit logs');
    });

    await t.test('multi-service cart: per-item details, variant change revalidation, redemption and checkout', { skip: !other && 'no second service' }, async () => {
      for (const [service_id, variant_id] of [[svc.id, variants[1].id], [other.id, other.variant_id]]) {
        const added = await call(cart.addToCart, { user: customer, body: { service_id, variant_id } });
        assert.ok([200, 201].includes(added.status), JSON.stringify(added.body));
      }
      const items = await q('SELECT ci.id, ci.service_id, ci.variant_id FROM service_cart_items ci JOIN service_cart c ON c.id=ci.cart_id WHERE c.user_id=? ORDER BY ci.id', [user]);
      assert.equal(items.length, 2);
      const first = await call(checkout.getCheckoutPreview, { user: customer, query: {} });
      assert.equal(first.status, 200);
      assert.deepEqual(first.body.data.booking.items.map(i => i.status), ['missing', 'missing']);

      const a = await booking.saveDraft(user, { source: 'cart', cart_item_id: items[0].id, service_id: items[0].service_id, variant_id: items[0].variant_id, applicant_type: 'self', answers: { income_source: 'business', gstin: '27ABCDE1234F1Z5', premium_note: 'Priority' } });
      assert.equal(a.status, 'complete', JSON.stringify(a.errors));
      await booking.saveDraft(user, { source: 'cart', cart_item_id: items[1].id, service_id: items[1].service_id, variant_id: items[1].variant_id, applicant_type: 'self', answers: {} });

      await q('UPDATE service_cart_items SET variant_id=? WHERE id=?', [variants[0].id, items[0].id]);
      const changed = await call(checkout.getCheckoutPreview, { user: customer, query: {} });
      assert.equal(changed.body.data.booking.items[0].code, 'BOOKING_VARIANT_CHANGED');
      assert.equal(changed.body.data.booking.ready, false);
      await q('UPDATE service_cart_items SET variant_id=? WHERE id=?', [items[0].variant_id, items[0].id]);

      // Review & Pay quotes reward-point redemption from the server.
      const withCoins = await call(checkout.getCheckoutPreview, { user: customer, query: { redeem_coins: '100' } });
      assert.equal(withCoins.body.data.booking.ready, true);
      const coinSummary = withCoins.body.data.summary;
      if (process.env.SERVICE_WALLET_SETTLEMENT_ENABLED === 'true') assert.ok(Number(coinSummary.redeem_coins) > 0, 'coins applied in the quote');
      else {
        // Disabled capability: the quote applies no coins and says why (never advertised).
        assert.equal(Number(coinSummary.redeem_coins), 0, 'no coins quoted while settlement is disabled');
        assert.equal(coinSummary.wallet_capabilities.redemption_enabled, false);
        assert.equal(coinSummary.max_redeem_coins, 0); assert.equal(coinSummary.earn_coins, 0);
        assert.ok(coinSummary.redemption_refused_reason);
      }
      if (process.env.SERVICE_WALLET_SETTLEMENT_ENABLED !== 'true') {
        // Existing gate (pending approval): Place Order with coins is refused before anything is written.
        const refused = await call(checkout.addToCheckout, { user: customer, body: { address_id: address, redeem_coins: 100, expected_payable: coinSummary.final_payable_amount } });
        assert.equal(refused.status, 503); assert.equal(refused.body.code, 'SERVICE_SETTLEMENT_DISABLED');
        assert.equal((await q('SELECT COUNT(*) AS n FROM service_cart_items ci JOIN service_cart c ON c.id=ci.cart_id WHERE c.user_id=?', [user]))[0].n, 2, 'cart preserved');
        assert.equal((await q('SELECT COUNT(*) AS n FROM service_booking_drafts WHERE user_id=? AND source=?', [user, 'cart']))[0].n, 2, 'booking details preserved');
      }
      const coins = process.env.SERVICE_WALLET_SETTLEMENT_ENABLED === 'true' ? 100 : 0;
      const preview = await call(checkout.getCheckoutPreview, { user: customer, query: { redeem_coins: String(coins) } });
      const payable = preview.body.data.summary.final_payable_amount ?? preview.body.data.summary.total;
      const placed = await call(checkout.addToCheckout, { user: customer, body: { address_id: address, redeem_coins: coins, expected_payable: payable } });
      assert.equal(placed.status, 200, JSON.stringify(placed.body));
      parents.add(placed.body.data.parent_order_id);
      const redeemed = placed.body.data.rewards.redeem_coins;
      assert.equal((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance, 500 - redeemed);
      const snaps = await q('SELECT booking_ref, applicant_type FROM service_order_booking_details WHERE parent_order_id=? ORDER BY service_order_id', [placed.body.data.parent_order_id]);
      assert.equal(snaps.length, 2); assert.ok(snaps.every(s => s.booking_ref && s.applicant_type === 'self'));
      assert.equal((await q('SELECT COUNT(*) AS n FROM service_cart_items ci JOIN service_cart c ON c.id=ci.cart_id WHERE c.user_id=?', [user]))[0].n, 0, 'cart cleared only after a successful Place Order');
    });

    await t.test('multi-applicant order: same document for two applicants stays separate', { skip: process.env.SERVICE_WALLET_SETTLEMENT_ENABLED === 'true' && 'wallet settlement on: cart redemption path differs' }, async () => {
      for (const variant of variants) {
        const added = await call(cart.addToCart, { user: customer, body: { service_id: svc.id, variant_id: variant.id } });
        assert.ok([200, 201].includes(added.status), JSON.stringify(added.body));
      }
      const items = await q('SELECT ci.id, ci.service_id, ci.variant_id FROM service_cart_items ci JOIN service_cart c ON c.id=ci.cart_id WHERE c.user_id=? ORDER BY ci.id', [user]);
      assert.equal(items.length, 2);
      const answers = { income_source: 'business', gstin: '27ABCDE1234F1Z5' };
      assert.equal((await booking.saveDraft(user, { source: 'cart', cart_item_id: items[0].id, service_id: svc.id, variant_id: items[0].variant_id, applicant_type: 'self', answers })).status, 'complete');
      assert.equal((await booking.saveDraft(user, { source: 'cart', cart_item_id: items[1].id, service_id: svc.id, variant_id: items[1].variant_id, applicant_type: 'someone_else',
        applicant: { name: 'Second Applicant', mobile: '9876500002', relationship: 'spouse' }, answers })).status, 'complete');
      const preview = await call(checkout.getCheckoutPreview, { user: customer, query: {} });
      const payable = preview.body.data.summary.final_payable_amount ?? preview.body.data.summary.total;
      const placed = await call(checkout.addToCheckout, { user: customer, body: { address_id: address, redeem_coins: 0, expected_payable: payable } });
      assert.equal(placed.status, 200, JSON.stringify(placed.body));
      const multi = placed.body.data.parent_order_id; parents.add(multi);
      const refs = await q('SELECT service_order_id, applicant_ref FROM service_order_booking_details WHERE parent_order_id=? ORDER BY service_order_id', [multi]);
      assert.equal(refs.length, 2); assert.ok(refs.every(r => /^[0-9a-f-]{36}$/.test(r.applicant_ref)));
      assert.notEqual(refs[0].applicant_ref, refs[1].applicant_ref, 'two applicants, two opaque references');

      // Pay (signature computed locally with the TEST secret; no Razorpay call).
      const total = (await q('SELECT SUM(COALESCE(final_payable_amount, price)) AS t FROM service_orders WHERE parent_order_id=?', [multi]))[0].t;
      const rzp = `order_bkmulti${stamp}`, pay = `pay_bkmulti${stamp}`;
      await q("INSERT INTO razorpay_orders (razorpay_order_id, order_source, receipt, amount, status, ref_id, module) VALUES (?, 'service', ?, ?, 'created', ?, 'service')", [rzp, `bkmulti_${stamp}`, Math.round(Number(total) * 100), multi]);
      const signature = crypto.createHmac('sha256', process.env.RAZORPAY_TEST_SECRET_KEY).update(`${rzp}|${pay}`).digest('hex');
      const paid = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: signature } });
      assert.equal(paid.status, 200, JSON.stringify(paid.body));
      assert.equal(paid.body.data.next_action, 'upload_documents');

      const page = await call(docsPage.getServiceParentOrderDocumentPage, { user: customer, params: { parentOrderId: multi } });
      assert.equal(page.status, 200);
      assert.equal(page.body.data.document_mode, 'applicant_slots');
      const pans = page.body.data.documents.filter(d => d.document_key === 'bt_pan');
      assert.equal(pans.length, 2, 'PAN requested once per applicant, not deduplicated by document_key');
      assert.ok(pans.every(d => d.shared_key && d.upload_field === d.slot_ref));
      assert.notEqual(pans[0].applicant.applicant_ref, pans[1].applicant.applicant_ref);
      const otherPan = pans.find(d => d.applicant.applicant_type === 'someone_else');
      const selfPan = pans.find(d => d.applicant.applicant_type === 'self');
      assert.equal(otherPan.applicant.name, 'Second Applicant');
      assert.ok(!JSON.stringify(page.body.data).includes('9876500002'), 'applicant mobile is not part of the document list');

      // An installed app that sends the shared document_key is refused (no overwrite).
      const legacy = await call(orders.submitDocuments, { user: customer, params: { parentOrderId: multi }, body: { partial: 'true', document_number_bt_pan: 'ABCDE1234F' }, files: [file('bt_pan')] });
      assert.equal(legacy.status, 409); assert.equal(legacy.body.code, 'DOCUMENT_SLOT_AMBIGUOUS');
      assert.equal((await q('SELECT COUNT(*) AS n FROM service_order_document_slots WHERE parent_order_id=? AND uploaded=1', [multi]))[0].n, 0);

      // New app: one file per slot, details keyed by slot_ref.
      const mandatory = page.body.data.documents.filter(d => d.is_mandatory);
      const body = {};
      for (const d of mandatory) {
        if (d.requires_document_number) body[`document_number_${d.slot_ref}`] = d.slot_ref === selfPan.slot_ref ? 'ABCDE1234F' : 'PQRST6789K';
        if (d.is_expirable) body[`expiry_date_${d.slot_ref}`] = '2099-12-31';
      }
      const done = await call(orders.submitDocuments, { user: customer, params: { parentOrderId: multi }, body, files: mandatory.map(d => file(d.slot_ref)) });
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.equal(done.body.data.status, 'documents_uploaded');
      const numbers = Object.fromEntries((await q("SELECT slot_ref, document_number FROM service_order_document_slots WHERE parent_order_id=? AND document_key='bt_pan'", [multi])).map(r => [r.slot_ref, r.document_number]));
      assert.equal(numbers[selfPan.slot_ref], 'ABCDE1234F'); assert.equal(numbers[otherPan.slot_ref], 'PQRST6789K');
      const selfFile = (await q('SELECT file_path FROM service_order_document_slots WHERE slot_ref=?', [selfPan.slot_ref]))[0].file_path;

      // Manager rejects only the second applicant's PAN: only that item reopens.
      const view = (await call(orders.adminOrderDetails, { user: { user_id: actor, role: 'admin' }, params: { parentOrderId: multi } })).body.data.booking;
      assert.equal(view.document_mode, 'applicant_slots');
      assert.equal(view.documents.filter(d => d.document_key === 'bt_pan').length, 2);
      const ambiguous = await call(manager.verifyDocument, { user: { user_id: actor }, params: { parentOrderId: multi, documentKey: 'bt_pan' }, body: { decision: 'rejected', reason: 'Unclear.' } });
      assert.equal(ambiguous.status, 409, 'manager must pick the applicant slot');
      const rejected = await call(manager.verifyDocument, { user: { user_id: actor }, params: { parentOrderId: multi, documentKey: otherPan.slot_ref }, body: { decision: 'rejected', reason: 'The copy is not readable.' } });
      assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
      const otherOrder = refs.find(r => r.applicant_ref === otherPan.applicant.applicant_ref).service_order_id;
      const selfOrder = refs.find(r => r.applicant_ref === selfPan.applicant.applicant_ref).service_order_id;
      assert.deepEqual(rejected.body.data.reopened_service_order_ids, [otherOrder]);
      const statuses = Object.fromEntries((await q('SELECT id, status FROM service_orders WHERE parent_order_id=?', [multi])).map(r => [r.id, r.status]));
      assert.equal(statuses[otherOrder], 'documents_pending'); assert.equal(statuses[selfOrder], 'documents_uploaded', 'the other applicant is not affected');
      const after = (await call(docsPage.getServiceParentOrderDocumentPage, { user: customer, params: { parentOrderId: multi } })).body.data;
      assert.deepEqual(after.outstanding_slots, [otherPan.slot_ref]);

      const re = await call(orders.submitDocuments, { user: customer, params: { parentOrderId: multi }, body: { [`document_number_${otherPan.slot_ref}`]: 'PQRST6789K' }, files: [file(otherPan.slot_ref)] });
      assert.equal(re.status, 200, JSON.stringify(re.body));
      assert.equal((await q('SELECT status FROM service_orders WHERE id=?', [otherOrder]))[0].status, 'documents_uploaded');
      assert.equal((await q('SELECT file_path FROM service_order_document_slots WHERE slot_ref=?', [selfPan.slot_ref]))[0].file_path, selfFile, "first applicant's file untouched");
      assert.ok(uploads.every(key => !key.includes('9876500002') && !key.includes('Second')), 'storage paths carry no personal data');
    });

    await t.test('custom bundle: booking details per selected item and price-change guard', { skip: !bundle && 'no fully live custom bundle' }, async () => {
      const [item] = await q('SELECT id, service_id, variant_id FROM service_bundle_items WHERE id=?', [bundle.item_id]);
      const d = await booking.saveDraft(user, { source: 'bundle', bundle_id: bundle.id, bundle_item_id: item.id, service_id: item.service_id, variant_id: item.variant_id, applicant_type: 'self', answers: item.service_id === svc.id ? { income_source: 'business', gstin: '27ABCDE1234F1Z5' } : {} });
      assert.equal(d.status, 'complete', JSON.stringify(d.errors));
      const preview = await call(checkout.getBuyNowBundlePreview, { user: customer, query: { bundle_id: String(bundle.id), selected_items: String(item.id), booking_ref: d.booking_ref } });
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      assert.equal(preview.body.data.booking.items[0].status, 'complete');
      const summary = preview.body.data.summary || preview.body.data;
      const payable = summary.final_payable_amount ?? summary.total;
      const wrong = await call(checkout.buyNowBundle, { user: customer, body: { bundle_id: bundle.id, selected_items: [item.id], address_id: address, booking_ref: d.booking_ref, expected_payable: Number(payable) + 5 } });
      assert.equal(wrong.status, 409); assert.equal(wrong.body.code, 'SERVICE_PRICE_CHANGED');
      const placed = await call(checkout.buyNowBundle, { user: customer, body: { bundle_id: bundle.id, selected_items: [item.id], address_id: address, booking_ref: d.booking_ref, expected_payable: payable } });
      assert.equal(placed.status, 200, JSON.stringify(placed.body));
      parents.add(placed.body.data.parent_order_id);
      const [snap] = await q('SELECT booking_ref FROM service_order_booking_details WHERE parent_order_id=?', [placed.body.data.parent_order_id]);
      assert.equal(snap.booking_ref, d.booking_ref);
    });
  } finally {
    // ---------------------------------------------------------------- cleanup (test rows only)
    const all = (await q('SELECT DISTINCT parent_order_id FROM service_orders WHERE user_id=?', [user])).map(r => r.parent_order_id);
    const orderIds = (await q('SELECT id FROM service_orders WHERE user_id=?', [user])).map(r => r.id);
    const docIds = all.length ? (await q('SELECT id FROM parent_order_documents WHERE parent_order_id IN (?)', [all])).map(r => r.id) : [];
    const slotIds = all.length ? (await q('SELECT id FROM service_order_document_slots WHERE parent_order_id IN (?)', [all]).catch(() => [])).map(r => r.id) : [];
    if (slotIds.length) await q("DELETE FROM service_manager_audit_logs WHERE created_at >= ? AND entity_type='service_order_document_slots' AND entity_id IN (?)", [startedAt, slotIds]);
    if (all.length) {
      for (const table of ['service_order_document_requirements', 'service_order_document_slots']) await q(`DELETE FROM ${table} WHERE parent_order_id IN (?)`, [all]).catch(() => {});
      for (const table of ['service_order_events', 'service_order_booking_details', 'parent_order_documents', 'service_wallet_reservations', 'service_invoices']) await q(`DELETE FROM ${table} WHERE parent_order_id IN (?)`, [all]);
      await q('DELETE FROM razorpay_orders WHERE ref_id IN (?)', [all]);
    }
    if (orderIds.length) {
      await q('DELETE FROM service_order_cancellation_timeline WHERE service_order_id IN (?)', [orderIds]);
      await q("DELETE FROM service_manager_audit_logs WHERE created_at >= ? AND entity_type IN ('orders','service_orders') AND entity_id IN (?)", [startedAt, orderIds]);
      await q('DELETE FROM wallet_transactions WHERE user_id=?', [user]).catch(() => {});
      await q('DELETE FROM service_orders WHERE user_id=?', [user]);
    }
    if (docIds.length) await q("DELETE FROM service_manager_audit_logs WHERE created_at >= ? AND entity_type='parent_order_documents' AND entity_id IN (?)", [startedAt, docIds]);
    await q('DELETE FROM service_booking_drafts WHERE user_id=?', [user]);
    await q('DELETE ci FROM service_cart_items ci JOIN service_cart c ON c.id=ci.cart_id WHERE c.user_id=?', [user]);
    await q('DELETE FROM service_cart WHERE user_id=?', [user]);
    await q('DELETE FROM service_booking_form_versions WHERE service_id=?', [svc.id]);
    await q("DELETE FROM service_manager_audit_logs WHERE created_at >= ? AND entity_type='service_booking_form' AND entity_id=?", [startedAt, svc.id]);
    if (tempDocs.length) {
      await q("DELETE FROM service_manager_audit_logs WHERE created_at >= ? AND entity_type='service_documents' AND entity_id IN (?)", [startedAt, tempDocs]);
      await q('DELETE FROM service_documents WHERE id IN (?)', [tempDocs]);
    }
    await q('DELETE FROM customer_addresses WHERE user_id=?', [user]);
    await q('DELETE FROM customer_wallet WHERE user_id=?', [user]);
    await q('DELETE FROM customer WHERE user_id=?', [user]);
    for (const f of fs.readdirSync(os.tmpdir()).filter(n => n.startsWith(`bktest-${stamp}-`))) fs.rmSync(path.join(os.tmpdir(), f), { force: true });
    if (process.env.SERVICE_BOOKING_CAPTURE) fs.writeFileSync(process.env.SERVICE_BOOKING_CAPTURE, JSON.stringify(captured, null, 2));
    await db.end();
  }
});
