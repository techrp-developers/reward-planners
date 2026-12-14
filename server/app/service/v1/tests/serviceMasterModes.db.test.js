const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

/**
 * End-to-end pricing-mode flows on a disposable copy of the local schema:
 * A fixed price, B enquiry only, C mixed mode, D switching an existing variant.
 * Manager steps call the same model functions as the Service Manager routes; customer steps
 * call the real customer controllers and guards (service details, cart, checkout, booking).
 * No notifications, emails, WhatsApp, Razorpay or wallet movements are triggered.
 */
const enabled = process.env.SERVICE_MASTER_DB_TEST === 'true';
const server = path.resolve(__dirname, '../../../..');
const fileEnv = enabled ? require('dotenv').parse(fs.readFileSync(path.join(server, '.env'))) : {};
const source = fileEnv.DB_NAME || 'rewardplanners_db';
const schema = `rp_test_modes_${crypto.randomBytes(4).toString('hex')}`;
// Every module in this test process (one process per test file) uses the disposable schema.
if (enabled) process.env.DB_NAME = schema;

function call(handler, req) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { resolve({ status: this.statusCode, body }); return this; } };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test('pricing modes end to end: fixed price, enquiry only, mixed and switching, on a disposable schema', { skip: !enabled }, async () => {
  const host = fileEnv.DB_HOST || 'localhost';
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(host), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.match(source, /^\w+$/);
  assert.match(schema, /^rp_test_modes_[a-f0-9]{8}$/);
  assert.notEqual(schema, source);
  const admin = await mysql.createConnection({ host, user: fileEnv.DB_USER || 'root', password: fileEnv.DB_PASSWORD || '', port: Number(fileEnv.DB_PORT || 3306) });
  const policy = process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
  const settlement = process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
  let created = false, db = null;
  try {
    await admin.query('CREATE DATABASE ?? CHARACTER SET utf8mb4', [schema]);
    created = true;
    const [tables] = await admin.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'", [source]);
    for (const { name } of tables) await admin.query('CREATE TABLE ??.?? LIKE ??.??', [schema, name, source, name]);
    // Customer reads use views; recreate them against the disposable schema (views may depend on each other).
    const [views] = await admin.query("SELECT TABLE_NAME AS name FROM information_schema.VIEWS WHERE TABLE_SCHEMA=?", [source]);
    let pending = views.map(view => view.name);
    while (pending.length) {
      const failed = [];
      for (const name of pending) {
        const [[row]] = await admin.query('SHOW CREATE VIEW ??.??', [source, name]);
        const body = row['Create View'].replace(/^CREATE .*?VIEW /s, 'CREATE VIEW ').split(`\`${source}\`.`).join(`\`${schema}\`.`);
        try { await admin.query(body); } catch (error) { failed.push(name); }
      }
      if (failed.length === pending.length) throw new Error(`Could not clone views: ${failed.join(', ')}`);
      pending = failed;
    }

    // Policy flags stay off: reward activation and wallet settlement must not be bypassed.
    process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = 'false'; // explicit: dotenv would refill a deleted value from .env
    process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = 'false';
    db = require('../../../../config/database');
    const [[{ current }]] = await db.query('SELECT DATABASE() AS current');
    assert.equal(current, schema);

    const { createServiceMasterModel } = require('../models/serviceMasterModel');
    const { createWorkspaceModel } = require('../models/managerWorkspaceModel');
    const { createServiceContentModel } = require('../models/serviceContentModel');
    const { createServiceBookingModel } = require('../models/serviceBookingModel');
    const { createDocumentVersionModel } = require('../models/serviceDocumentVersionModel');
    const { lockCheckoutVariant } = require('../utils/checkoutGuards');
    const { priceStandaloneLines } = require('../utils/checkoutPricing');
    const { priceVariants } = require('../utils/catalogPricing');
    const ServiceController = require('../controllers/serviceController');
    const ServiceCartController = require('../controllers/serviceCartController');
    const ServiceEnquiryModel = require('../models/serviceEnquiryModel');

    const master = createServiceMasterModel(db);
    const workspace = createWorkspaceModel(db, { serviceMaster: master });
    const content = createServiceContentModel(db);
    const booking = createServiceBookingModel(db);
    const documents = createDocumentVersionModel(db);
    const manager = 10, approver = 11, customer = 501, reason = 'E2E pricing mode test';
    const category = await workspace.save('categories', null, { name: 'E2E test category', status: 1, reason }, manager);
    const details = async id => call(ServiceController.getServiceDetails, { params: { id: String(id) }, query: {} });
    const pricing = async id => (await priceVariants([id], db)).get(Number(id));
    const variantRow = async id => (await db.query('SELECT * FROM service_variants WHERE id=?', [id]))[0][0];
    const createService = async (name, mode, code) => workspace.save('services', null, {
      workspace: 'service_master', category_id: category.id, name, service_code: code, pricing_mode: mode,
      ...(mode === 'enquiry_only' ? {} : { gst_rate: '18', hsn_sac: '998311' }), reason }, manager);
    const addVariant = (serviceId, title, code) => workspace.save('variants', null, { workspace: 'service_master', service_id: serviceId, variant_name: title, title, variant_code: code, reason }, manager);
    const versionOf = async (serviceId, variantId) => (await master.detail(serviceId)).variants.find(v => v.id === variantId).version;
    const commonContent = async serviceId => {
      for (const [section, value] of Object.entries({
        description: { text: 'E2E common description' }, included: { features: ['E2E included item'] },
        journey: { steps: [{ title: 'Share details', text: 'Tell us what you need' }] },
        important: { paragraphs: [{ title: 'Before you start', lines: ['Keep documents ready'] }] },
        faq: { items: [{ question: 'E2E common question?', answer: 'Common answer' }] },
      })) await content.save(serviceId, section, { scope: 'common', value }, manager);
    };

    // ---------------------------------------------------------------- A: fixed price
    const fixedService = await createService('E2E Fixed consultation', 'fixed_price', 'EF101');
    assert.equal(fixedService.publication_status, 'draft');
    assert.equal(Number(fixedService.status), 0);
    await commonContent(fixedService.id);
    const fixedVariant = await addVariant(fixedService.id, 'One hour call', 'EF102');
    assert.equal((await variantRow(fixedVariant.id)).pricing_mode, null, 'a new variant follows the service default');
    assert.equal((await content.get(fixedService.id)).by_variant[fixedVariant.id].effective.description.text, 'E2E common description');
    // A fixed-price variant may be drafted without a price, but it can never go live at ₹0.
    await master.updateVariantPricing(fixedVariant.id, { version: await versionOf(fixedService.id, fixedVariant.id), price: '0', reason }, manager, 'admin');
    await assert.rejects(master.publish(fixedService.id, { reason, activate_variant_ids: [fixedVariant.id] }, manager, 'admin'), /greater than zero/i);
    assert.equal(Number((await variantRow(fixedVariant.id)).status), 0, 'a zero-priced variant stays inactive');
    await master.updateVariantPricing(fixedVariant.id, { version: await versionOf(fixedService.id, fixedVariant.id), price: '1000', gst_rate: '', price_includes_gst: 0,
      govt_fee_type: 'none', follow_up_fee_type: 'none', approved_mrp: '1500', mrp_approval_confirmed: true, reason }, manager, 'admin');
    // Reward rules stay governed by policy: with the flag off they cannot be activated.
    await assert.rejects(master.updateVariantPricing(fixedVariant.id, { version: await versionOf(fixedService.id, fixedVariant.id), reason, reward_policy_acknowledged: true,
      rewards: { mode: 'earn', earn_reward_type: 'fixed', earn_reward_value: '50', redemption_type: 'fixed', redemption_value: '0' } }, manager, 'admin'), { status: 409 });
    const bookingDraft = await booking.saveFormDraft(fixedService.id, { definition: { fields: [{ key: 'preferred_slot', label: 'Preferred slot', input_type: 'text' }] } }, manager);
    await booking.publishForm(fixedService.id, { reason, token: bookingDraft.draft.token }, manager);
    let docs = await documents.saveDraft(fixedService.id, { definition: { documents: [{ document_key: 'pan_card', document_name: 'PAN card', requirement_type: 'mandatory', subject: 'applicant' }] } }, manager);
    docs = await documents.submit(fixedService.id, { token: docs.draft.token, note: reason }, manager);
    docs = await documents.approve(fixedService.id, { token: docs.draft.token, reason }, approver, 'admin');
    await documents.publish(fixedService.id, { token: docs.draft.token, reason }, approver);
    const fixedPreview = await master.preview({ variant_id: fixedVariant.id });
    assert.equal(fixedPreview.customer_display.service_price, '1180.00');
    assert.equal((await details(fixedService.id)).status, 404, 'drafts are not visible to customers');
    await master.publish(fixedService.id, { reason, activate_variant_ids: [fixedVariant.id] }, manager, 'admin');
    const fixedDetails = await details(fixedService.id);
    assert.equal(fixedDetails.status, 200);
    assert.equal(fixedDetails.body.data.service.enquiry_only, false);
    assert.equal(fixedDetails.body.data.variants[0].effective_documents[0].document_key, 'pan_card');
    const fixedPrice = await pricing(fixedVariant.id);
    assert.equal(fixedPrice.cta, 'book');
    assert.equal(fixedPrice.payable, '1180.00');
    assert.equal(fixedPrice.mrp ?? fixedPrice.display?.mrp ?? '1500.00', '1500.00');
    const cartLine = { variant_id: fixedVariant.id, service_name: 'E2E Fixed consultation', price: '1000.00' };
    await priceStandaloneLines([cartLine], db);
    assert.equal(Number(cartLine.payable_without_redemption ?? cartLine.final_payable_amount ?? cartLine.price), 1180);
    assert.equal((await lockCheckoutVariant(db, fixedService.id, fixedVariant.id)).id, fixedVariant.id);
    const form = await booking.effectiveForm(fixedService.id, fixedVariant.id, customer);
    assert.ok(JSON.stringify(form).includes('preferred_slot'));

    // ---------------------------------------------------------------- B: enquiry only
    const enquiryService = await createService('E2E Assisted filing', 'enquiry_only', 'EQ201');
    assert.equal(Number((await master.detail(enquiryService.id)).service.show_enquiry), 1);
    await commonContent(enquiryService.id);
    const enquiryVariant = await addVariant(enquiryService.id, 'Complex case', 'EQ202');
    const enquiryRowBefore = await variantRow(enquiryVariant.id);
    assert.equal(enquiryRowBefore.pricing_mode, null);
    assert.equal((await master.detail(enquiryService.id)).variants[0].pricing.pricing_mode, 'enquiry_only');
    // Saving the enquiry configuration needs no price, GST or rewards and writes no zero price.
    await master.updateVariantPricing(enquiryVariant.id, { version: await versionOf(enquiryService.id, enquiryVariant.id), pricing_mode: null, reason, confirm_live_change: false }, manager, 'admin');
    const enquiryForm = await master.saveEnquiryForm(enquiryService.id, { version: (await master.detail(enquiryService.id)).enquiry_version,
      fields: [{ label: 'Describe your case', field_name: 'case_details', field_type: 'textarea', is_required: 1, options_text: '' }] }, manager);
    assert.equal(enquiryForm.fields[0].field_name, 'case_details');
    await master.publish(enquiryService.id, { reason, activate_variant_ids: [enquiryVariant.id] }, manager, 'admin');
    const enquiryDetails = await details(enquiryService.id);
    assert.equal(enquiryDetails.status, 200);
    assert.equal(enquiryDetails.body.data.service.enquiry_only, true);
    assert.equal(enquiryDetails.body.data.service.starting_price, null, 'never shown as ₹0');
    assert.equal(enquiryDetails.body.data.variants[0].customer_pricing.cta, 'enquire');
    assert.equal(enquiryDetails.body.data.enquiry_fields.some(field => field.field_name === 'case_details'), true);
    const submitted = await ServiceEnquiryModel.create({ service_id: enquiryService.id, variant_id: enquiryVariant.id, bundle_id: null, user_id: customer,
      name: 'E2E Test Customer', city: 'Pune', mobile: '9000000000', email: null, enquiry_data: { case_details: 'Test enquiry' } });
    const operations = await ServiceEnquiryModel.findAll(true);
    assert.ok(operations.some(row => row.id === submitted.id && row.service_name === 'E2E Assisted filing'), 'visible in Operations → Enquiries');
    const cart = await call(ServiceCartController.addToCart, { user: { user_id: customer }, body: { service_id: enquiryService.id, variant_id: enquiryVariant.id } });
    assert.notEqual(cart.status, 200);
    assert.equal(cart.body.success, false);
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM service_cart_items WHERE variant_id=?', [enquiryVariant.id]))[0][0].n, 0);
    await assert.rejects(priceStandaloneLines([{ variant_id: enquiryVariant.id, service_name: 'E2E', price: '0' }], db), { code: 'SERVICE_ENQUIRY_ONLY' });
    await assert.rejects(lockCheckoutVariant(db, enquiryService.id, enquiryVariant.id), { code: 'SERVICE_ENQUIRY_ONLY' });
    await assert.rejects(booking.saveDraft(customer, { service_id: enquiryService.id, variant_id: enquiryVariant.id, answers: {} }), error => /enquiry only|not available/i.test(error.message));
    const enquiryRowAfter = await variantRow(enquiryVariant.id);
    assert.equal(enquiryRowAfter.price, enquiryRowBefore.price, 'no misleading zero price was written');

    // ---------------------------------------------------------------- C: mixed mode
    const mixedService = await createService('E2E Financial consultation', 'fixed_price', 'MX301');
    await commonContent(mixedService.id);
    const bookable = await addVariant(mixedService.id, 'Fixed consultation', 'MX302');
    const assisted = await addVariant(mixedService.id, 'Enquiry assistance', 'MX303');
    await master.updateVariantPricing(bookable.id, { version: await versionOf(mixedService.id, bookable.id), price: '500', govt_fee_type: 'none', follow_up_fee_type: 'none', reason }, manager, 'admin');
    await master.updateVariantPricing(assisted.id, { version: await versionOf(mixedService.id, assisted.id), pricing_mode: 'enquiry_only', reason }, manager, 'admin');
    await content.save(mixedService.id, 'faq', { scope: assisted.id, value: { items: [{ question: 'Variant only question?', answer: 'Only here' }] } }, manager);
    let mixedDocs = await documents.saveDraft(mixedService.id, { definition: { documents: [{ document_key: 'income_proof', document_name: 'Income proof', requirement_type: 'mandatory', subject: 'applicant', applies_to_variant_ids: [bookable.id] }] } }, manager);
    mixedDocs = await documents.submit(mixedService.id, { token: mixedDocs.draft.token, note: reason }, manager);
    mixedDocs = await documents.approve(mixedService.id, { token: mixedDocs.draft.token, reason }, approver, 'admin');
    await documents.publish(mixedService.id, { token: mixedDocs.draft.token, reason }, approver);
    const resolved = await content.get(mixedService.id);
    assert.equal(resolved.by_variant[bookable.id].sources.faq, 'inherited');
    assert.equal(resolved.by_variant[assisted.id].sources.faq, 'custom');
    assert.equal(resolved.by_variant[assisted.id].effective.description.text, 'E2E common description');
    await master.publish(mixedService.id, { reason, activate_variant_ids: [bookable.id, assisted.id] }, manager, 'admin');
    const mixedDetails = (await details(mixedService.id)).body.data;
    const byId = Object.fromEntries(mixedDetails.variants.map(v => [v.id, v]));
    assert.equal(byId[assisted.id].customer_pricing.cta, 'enquire');
    assert.equal((await pricing(bookable.id)).cta, 'book');
    assert.deepEqual(byId[bookable.id].effective_documents.map(d => d.document_key), ['income_proof']);
    assert.deepEqual(byId[assisted.id].effective_documents, []);
    assert.equal(mixedDetails.service.enquiry_only, false);
    await assert.rejects(lockCheckoutVariant(db, mixedService.id, assisted.id), { code: 'SERVICE_ENQUIRY_ONLY' });
    assert.equal((await lockCheckoutVariant(db, mixedService.id, bookable.id)).id, bookable.id);

    // ---------------------------------------------------------------- D: switching a live variant
    await db.query(`INSERT INTO service_orders (parent_order_id,user_id,service_id,variant_id,price,status) VALUES ('e2e-parent-1',?,?,?,1180.00,'in_progress')`, [customer, fixedService.id, fixedVariant.id]);
    const [[order]] = await db.query('SELECT * FROM service_orders WHERE parent_order_id=?', ['e2e-parent-1']);
    const stored = await variantRow(fixedVariant.id);
    await assert.rejects(master.updateVariantPricing(fixedVariant.id, { version: await versionOf(fixedService.id, fixedVariant.id), pricing_mode: 'enquiry_only', reason }, manager, 'admin'), { status: 409 }, 'live changes need confirmation');
    const historyBefore = (await db.query('SELECT COUNT(*) AS n FROM service_pricing_history WHERE variant_id=?', [fixedVariant.id]))[0][0].n;
    await master.updateVariantPricing(fixedVariant.id, { version: await versionOf(fixedService.id, fixedVariant.id), pricing_mode: 'enquiry_only', reason, confirm_live_change: true }, manager, 'admin');
    const asEnquiry = await variantRow(fixedVariant.id);
    assert.equal(asEnquiry.pricing_mode, 'enquiry_only');
    for (const key of ['price', 'gst_rate', 'approved_mrp', 'can_earn_reward', 'can_redeem_reward', 'earn_reward_value', 'redemption_value']) assert.equal(String(asEnquiry[key]), String(stored[key]), `${key} is preserved`);
    assert.equal((await pricing(fixedVariant.id)).cta, 'enquire');
    await assert.rejects(lockCheckoutVariant(db, fixedService.id, fixedVariant.id), { code: 'SERVICE_ENQUIRY_ONLY' });
    await assert.rejects(priceStandaloneLines([{ ...cartLine }], db), { code: 'SERVICE_ENQUIRY_ONLY' });
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM service_pricing_history WHERE variant_id=?', [fixedVariant.id]))[0][0].n, historyBefore + 1);
    assert.ok((await db.query("SELECT id FROM service_manager_audit_logs WHERE entity_type='variants' AND entity_id=? AND action='master_pricing'", [fixedVariant.id]))[0].length >= 2);
    // Back to fixed price: the stored values are validated again and the variant becomes bookable.
    await master.updateVariantPricing(fixedVariant.id, { version: await versionOf(fixedService.id, fixedVariant.id), pricing_mode: 'fixed_price', price: stored.price, gst_rate: '',
      govt_fee_type: stored.govt_fee_type, follow_up_fee_type: stored.follow_up_fee_type, reason, confirm_live_change: true }, manager, 'admin');
    assert.equal((await pricing(fixedVariant.id)).payable, '1180.00');
    assert.equal((await lockCheckoutVariant(db, fixedService.id, fixedVariant.id)).id, fixedVariant.id);
    const [[orderAfter]] = await db.query('SELECT * FROM service_orders WHERE id=?', [order.id]);
    assert.deepEqual(orderAfter, order, 'existing order is unchanged');

    // ---------------------------------------------------------------- E: approved reward modes on an isolated service
    process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = 'true';
    process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = 'false';
    const { rewardRuleCapability } = require('../utils/serviceReadinessSchema');
    const capability = await rewardRuleCapability(db, 'service_manager');
    assert.equal(capability.can_configure, true);
    assert.equal(capability.policy_approved, true);
    assert.equal(capability.schema_compatible, true);
    assert.equal(capability.wallet_settlement_enabled, false);
    assert.equal(capability.operational_rewards_enabled, false);

    const rewardService = await createService('E2E Reward rules', 'fixed_price', 'RW401');
    const rewardVariant = await addVariant(rewardService.id, 'Reward test', 'RW402');
    await master.updateVariantPricing(rewardVariant.id, {
      version: await versionOf(rewardService.id, rewardVariant.id), price: '300', price_includes_gst: 1,
      govt_fee_type: 'none', follow_up_fee_type: 'none', approved_mrp: '400', mrp_approval_confirmed: true,
      reason: 'Prepare isolated reward-mode test',
    }, manager, 'admin');

    const modeCases = [
      { mode: 'none', earn: 0, redeem: 0, rpPrice: '300.00', earnCoins: 0 },
      { mode: 'earn', earn: 1, redeem: 0, rpPrice: '300.00', earnCoins: 50 },
      { mode: 'redeem', earn: 0, redeem: 1, rpPrice: '250.00', earnCoins: 0 },
      { mode: 'both', earn: 1, redeem: 1, rpPrice: '250.00', earnCoins: 50 },
    ];
    const rewardHistoryBefore = (await db.query('SELECT COUNT(*) AS n FROM service_pricing_history WHERE variant_id=?', [rewardVariant.id]))[0][0].n;
    const walletTransactionsBefore = (await db.query('SELECT COUNT(*) AS n FROM wallet_transactions'))[0][0].n;
    for (let index = 0; index < modeCases.length; index += 1) {
      const expected = modeCases[index];
      await master.updateVariantPricing(rewardVariant.id, {
        version: await versionOf(rewardService.id, rewardVariant.id),
        reason: `Isolated reward mode ${expected.mode}`,
        reward_policy_acknowledged: true,
        rewards: {
          mode: expected.mode, earn_reward_type: 'fixed', earn_reward_value: '50', max_earn_reward: '0',
          redemption_type: 'fixed', redemption_value: '50', max_redemption_amount: '0',
        },
      }, manager, 'service_manager');

      const persisted = await variantRow(rewardVariant.id);
      assert.equal(Number(persisted.can_earn_reward), expected.earn, `${expected.mode} earning persisted`);
      assert.equal(Number(persisted.can_redeem_reward), expected.redeem, `${expected.mode} redemption persisted`);

      const preview = await master.preview({ variant_id: rewardVariant.id });
      assert.equal(preview.steps.rp_price, expected.rpPrice, `${expected.mode} calculated RP Price`);
      assert.equal(preview.steps.max_rp_price, expected.rpPrice, `${expected.mode} maximum RP Price`);
      assert.equal(preview.steps.earn_coins, expected.earnCoins, `${expected.mode} calculated earning`);
      assert.equal(preview.configured_display.rp_price, expected.redeem ? expected.rpPrice : null);
      assert.equal(preview.customer_display.rp_price, null, 'wallet settlement remains disabled');
      assert.equal(preview.wallet_capabilities.settlement_enabled, false);

      const history = await master.pricingHistory({ variant_id: rewardVariant.id, page: 1, limit: 10 });
      assert.equal(history.total, Number(rewardHistoryBefore) + index + 1);
      assert.equal(Number(history.rows[0].new_pricing.can_earn_reward), expected.earn);
      assert.equal(Number(history.rows[0].new_pricing.can_redeem_reward), expected.redeem);
      assert.equal(Number(history.rows[0].pricing_version), Number(persisted.pricing_version));
    }
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM wallet_transactions'))[0][0].n, walletTransactionsBefore,
      'configuration changes do not create wallet transactions');
  } finally {
    if (policy === undefined) delete process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED; else process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = policy;
    if (settlement === undefined) delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED; else process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = settlement;
    try { if (db) await db.end(); } catch { /* pool already closed */ }
    try { if (created) await admin.query('DROP DATABASE ??', [schema]); } finally { await admin.end(); }
  }
});
