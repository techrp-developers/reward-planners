// Opt-in (SERVICE_PAYMENT_DB_TEST=true): the approved business example end to end on the real
// endpoints, against TEMPORARY fixtures (category, service, three variants, customer, address).
//   Approved MRP ₹300, regular payable ₹300, RP price ₹250 (50 coins), earn 15 coins on completion.
// Wallet settlement is enabled inside this process only; no Razorpay API call (stubbed);
// callbacks are signed with the TEST secret. Everything created is deleted at the end.
// Run: npm run test:service-rp-example:db
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '../../../..');
const stub = (relative, exports) => { const file = require.resolve(path.join(root, relative)); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

test('approved example: MRP ₹300 -> RP price ₹250, GST, earning, settlement and history', { skip: process.env.SERVICE_PAYMENT_DB_TEST !== 'true', timeout: 240000 }, async t => {
  require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.ok(process.env.RAZORPAY_TEST_SECRET_KEY, 'Razorpay TEST secret is required');
  process.env.RAZOR_SECRET_KEY = process.env.RAZORPAY_TEST_SECRET_KEY;
  const saved = { wallet: process.env.SERVICE_WALLET_SETTLEMENT_ENABLED, booking: process.env.SERVICE_BOOKING_REQUIRED, treatment: process.env.SERVICE_REDEMPTION_TAX_TREATMENT };
  delete process.env.SERVICE_BOOKING_REQUIRED;
  process.env.SERVICE_REDEMPTION_TAX_TREATMENT = 'discount';
  stub('app/common/utils/notification.js', { notifyUser: async () => ({ id: 1 }) });
  stub('utils/nonBlocking.js', { runNonBlocking: () => {} });
  const refuse = async () => { throw new Error('Razorpay API must not be called in tests'); };
  stub('app/service/v1/middlewares/razorpay.js', { orders: { create: refuse, fetchPayments: refuse, fetch: refuse }, payments: { fetch: refuse, refund: refuse } });

  const db = require('../../../../config/database');
  const { pricingPresentationReady } = require('../utils/serviceReadinessSchema');
  if (!(await pricingPresentationReady(db))) { t.skip('migration 20261205_01 not applied'); await db.end(); return; }
  process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = 'true';
  try { await require(path.join(root, 'services/rewards/serviceLedger.js')).assertServiceSettlementReady(db); }
  catch (error) { t.skip(`wallet settlement schema not ready (${error.code})`); await db.end(); return; }

  const service = require('../controllers/serviceController');
  const cart = require('../controllers/serviceCartController');
  const checkout = require('../controllers/serviceCheckoutController');
  const orders = require('../controllers/serviceOrderController');
  const { updateManagerOrderStatus } = require('../utils/managerOrderStatus');
  const diag = require('../models/serviceDiagnosticsModel').createDiagnosticsModel(db);
  const call = async (handler, req) => {
    const out = { status: 200 };
    await handler.call(null, { params: {}, query: {}, body: {}, headers: {}, ...req }, {
      set() { return this; }, setHeader() { return this; }, status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; },
    });
    return out;
  };
  const q = async (sql, args = []) => (await db.query(sql, args))[0];
  const sign = (orderId, paymentId) => crypto.createHmac('sha256', process.env.RAZORPAY_TEST_SECRET_KEY).update(`${orderId}|${paymentId}`).digest('hex');
  const stamp = Date.now();
  const rewards = "can_earn_reward=1, earn_reward_type='fixed', earn_reward_value=15, can_redeem_reward=1, redemption_type='fixed', redemption_value=50";

  const category = (await q("INSERT INTO service_categories (name,status,service_scope) VALUES (?,1,'in_house')", [`RP example ${stamp}`])).insertId;
  const serviceId = (await q(`INSERT INTO services (category_id,name,description,price,status,show_enquiry,service_scope,pricing_mode,publication_status,hsn_sac,gst_rate)
    VALUES (?,?,'Temporary test service',300,1,0,'in_house','legacy','published','998311',NULL)`, [category, `RP example service ${stamp}`])).insertId;
  const variant = async (title, sql, args = []) => (await q(`INSERT INTO service_variants SET service_id=?, variant_name=?, title=?, status=1, ${rewards}, ${sql}`, [serviceId, title, title, ...args])).insertId;
  const legacy = await variant('Legacy 300', "pricing_mode='legacy', price=300, approved_mrp=300, mrp_approved_at=NOW()");
  const inclusive = await variant('Inclusive 300', "pricing_mode='fixed_price', price=300, price_includes_gst=1, gst_rate=18");
  const exclusive = await variant('Exclusive 254.24 + govt fee', "pricing_mode='fixed_price', price=254.24, price_includes_gst=0, gst_rate=18, govt_fee_type='fixed', govt_fee=107");
  const [place] = await q('SELECT country_id, state_id FROM customer_addresses WHERE status=1 LIMIT 1');
  const user = (await q("INSERT INTO customer (name,email,phone,password,status,is_verified) VALUES ('RP Example Customer',?, '9999912349','not-a-login',1,1)", [`rp-example-${stamp}@example.invalid`])).insertId;
  const address = (await q("INSERT INTO customer_addresses (user_id,is_default,address1,city,zipcode,country_id,state_id,contact_name,contact_phone,status) VALUES (?,1,'1 Test Street','Pune','411001',?,?,'RP Example Customer','9999912349',1)", [user, place.country_id, place.state_id])).insertId;
  await q('INSERT INTO customer_wallet (user_id,balance) VALUES (?,1000)', [user]);
  const [manager] = await q('SELECT user_id FROM eusers ORDER BY user_id LIMIT 1');
  const customer = { user_id: user };
  const parents = [];
  const balance = async () => Number((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance);
  const setBalance = value => q('UPDATE customer_wallet SET balance=? WHERE user_id=?', [value, user]);
  const clearCart = () => q('DELETE ci FROM service_cart_items ci JOIN service_cart c ON c.id=ci.cart_id WHERE c.user_id=?', [user]);
  const add = async id => { const r = await call(cart.addToCart, { user: customer, body: { service_id: serviceId, variant_id: id } }); assert.ok([200, 201].includes(r.status), JSON.stringify(r.body)); };
  const display = async id => (await call(service.getServiceDetails, { params: { id: serviceId } })).body.data.variants.find(v => Number(v.id) === id).customer_pricing.price_display;

  try {
    await t.test('catalogue: approved MRP ₹300, service price ₹300, RP price ₹250, earn 15 — identical on details and category', async () => {
      const d = await display(legacy);
      assert.deepEqual({ mrp: d.mrp, src: d.mrp_source, svc: d.service_price, strike: d.has_strike_through, rp: d.rp_price, coins: d.rp_redeem_coins, benefit: d.rp_benefit, earn: d.earn_coins, promo: d.price_comparison.is_promotion, rpPromo: d.rp_comparison.is_promotion },
        { mrp: '300.00', src: 'approved_mrp', svc: '300.00', strike: false, rp: '250.00', coins: 50, benefit: '50.00', earn: 15, promo: false, rpPromo: false });
      const inc = await display(inclusive);
      assert.deepEqual([inc.service_price, inc.rp_price, inc.rp_benefit, inc.mrp_source], ['300.00', '250.00', '50.00', 'regular_price']);
      const exc = await display(exclusive);
      assert.deepEqual([exc.service_price, exc.rp_price, exc.rp_benefit], ['407.00', '348.00', '59.00'], 'GST added once on the fee; fixed government fee added once');
      const list = await call(service.getServicesByCategory, { params: { categoryId: category } });
      const row = (list.body.data.services || list.body.data).find(s => Number(s.id) === serviceId);
      assert.equal(row.representative_variant.variant_id, legacy, 'cheapest purchasable variant (lowest id on a tie)');
      assert.equal(row.customer_pricing.price_display.mrp, d.mrp, 'MRP and RP of the same representative variant');
      assert.equal(row.customer_pricing.price_display.rp_price, d.rp_price);
      assert.equal(row.purchasable_variant_count, 3);
    });

    await t.test('cart and Review & Pay: ₹300 without coins, ₹250 with 50 coins; GST bill; Razorpay amount = accepted payable; earn on completion only', async () => {
      await clearCart(); await add(legacy);
      const items = await call(cart.getCart, { user: customer });
      assert.equal(items.body.data.pricing.rp_price, '250.00');
      assert.equal(items.body.data.bill.totals.final_payable, '300.00');
      assert.equal(items.body.data.bill.missing_tax_configuration.length, 1, 'legacy price has no GST rate: reported, not invented');
      const none = await call(checkout.getCheckoutPreview, { user: customer, query: {} });
      assert.equal(Number(none.body.data.summary.final_payable_amount), 300);
      const preview = await call(checkout.getCheckoutPreview, { user: customer, query: { redeem_coins: '50', address_id: String(address) } });
      const s = preview.body.data.summary;
      assert.equal(Number(s.final_payable_amount), 250);
      assert.deepEqual([s.bill.totals.service_price, s.bill.totals.rp_coins, s.bill.totals.rp_benefit, s.bill.totals.final_payable, s.bill.totals.earn_coins], ['300.00', 50, '50.00', '250.00', 15]);
      const before = await balance();
      const placed = await call(checkout.addToCheckout, { user: customer, body: { address_id: address, redeem_coins: 50, expected_payable: s.final_payable_amount } });
      assert.equal(placed.status, 200, JSON.stringify(placed.body));
      const parent = placed.body.data.parent_order_id; parents.push(parent);
      assert.equal(await balance(), before - 50, 'coins reserved');
      // Real create-order handler; only the Razorpay SDK call is stubbed in-process (no network,
      // no credentials), so the test proves the exact amount the handler sends to Razorpay.
      const gateway = require('../middlewares/razorpay');
      const realCreate = gateway.orders.create;
      let sent = null;
      gateway.orders.create = async options => { sent = options; return { id: `order_rpexample${stamp}`, amount: options.amount, currency: options.currency }; };
      let created;
      try { created = await call(orders.createPaymentOrder, { user: customer, body: { parent_order_id: parent } }); }
      finally { gateway.orders.create = realCreate; }
      assert.equal(created.status, 200, created.body?.message);
      assert.deepEqual([sent.amount, sent.currency, created.body.data.amount], [25000, 'INR', 25000], 'Razorpay receives exactly the accepted ₹250.00 in paise');
      const rzp = created.body.data.orderId;
      const pay = `pay_rpexample${stamp}`;
      const verified = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: sign(rzp, pay) } });
      assert.equal(verified.status, 200, JSON.stringify(verified.body));
      assert.deepEqual(verified.body.data.rewards, { coins_used: 50, coins_to_earn: 15, earn_event: 'service_completion' }, 'Booking Successful shows coins used and coins to earn');
      const details = await call(orders.getOrderDetails, { user: customer, params: { parentOrderId: parent } });
      assert.deepEqual([Number(details.body.data.total_amount), details.body.data.rewards.used, details.body.data.rewards.earned], [250, 50, 15], 'Order Details: paid ₹250, 50 coins used, 15 to earn');
      assert.equal(await balance(), before - 50, 'consumed once, no second deduction');
      const [order] = await q('SELECT id, status, payment_status, price, reward_coins_used, reward_coins_earned FROM service_orders WHERE parent_order_id=?', [parent]);
      assert.deepEqual([order.payment_status, Number(order.price), Number(order.reward_coins_used), Number(order.reward_coins_earned)], ['paid', 300, 50, 15], 'historical record keeps price, coins and promised reward');
      assert.equal(Number((await q("SELECT COUNT(*) AS n FROM wallet_transactions WHERE user_id=? AND reason_code='SERVICE_REWARD'", [user]))[0].n), 0, 'nothing earned before completion');
      assert.equal(order.status, 'payment_done', 'fixture service has no mandatory documents');
      for (const next of ['in_progress', 'completed', 'completed']) await updateManagerOrderStatus(db, manager.user_id, order.id, next, { inHouseOnly: true });
      assert.equal(await balance(), before - 50 + 15, 'earned exactly once at completion (repeated completion credits nothing)');
      assert.equal(Number((await q("SELECT COUNT(*) AS n FROM wallet_transactions WHERE user_id=? AND reason_code='SERVICE_REWARD'", [user]))[0].n), 1);
    });

    await t.test('insufficient wallet balance: RP price limited to the coins the customer has', async () => {
      await clearCart(); await add(legacy); await setBalance(20);
      const items = await call(cart.getCart, { user: customer });
      assert.deepEqual([items.body.data.pricing.rp_redeem_coins, items.body.data.pricing.rp_price, items.body.data.pricing.rp_limited_by_wallet], [20, '280.00', true]);
      const preview = await call(checkout.getCheckoutPreview, { user: customer, query: { redeem_coins: '50' } });
      assert.equal(preview.body.data.summary.redeem_coins, 20);
      assert.equal(Number(preview.body.data.summary.final_payable_amount), 280);
      await setBalance(0);
      const empty = await call(cart.getCart, { user: customer });
      assert.equal(empty.body.data.pricing.rp_available, false);
      assert.equal(empty.body.data.pricing.rp_unavailable_reason, 'Not enough reward points in your wallet.');
    });

    await t.test('multiple services, partial redemption: coins allocated once across lines, never the sum of maxima', async () => {
      await clearCart(); await add(legacy); await add(inclusive); await setBalance(70);
      const items = await call(cart.getCart, { user: customer });
      assert.deepEqual([items.body.data.pricing.payable_without_redemption, items.body.data.pricing.rp_redeem_coins, items.body.data.pricing.rp_price], ['600.00', 70, '530.00']);
      const preview = await call(checkout.getCheckoutPreview, { user: customer, query: { redeem_coins: '70', address_id: String(address) } });
      const bill = preview.body.data.summary.bill;
      assert.equal(bill.totals.final_payable, '530.00');
      assert.equal(bill.totals.rp_coins, 70);
      const taxed = bill.lines.find(line => line.variant_id === inclusive);
      assert.equal(taxed.gst_rate, '18.00');
      assert.equal(taxed.gst_inclusive, true);
      assert.ok(Number(taxed.gst_amount) > 0);
    });

    await t.test('GST-exclusive variant with a fixed government fee: bill shows each component once', async () => {
      await clearCart(); await add(exclusive); await setBalance(1000);
      const preview = await call(checkout.getCheckoutPreview, { user: customer, query: { redeem_coins: '50' } });
      const line = preview.body.data.summary.bill.lines[0];
      assert.deepEqual([line.service_price, line.taxable_amount, line.gst_amount, line.govt_fee, line.final_payable, line.rp_benefit], ['407.00', '204.24', '36.76', '107.00', '348.00', '59.00']);
    });

    await t.test('Pricing Consistency Audit: every surface matches; approved MRP valid', async () => {
      const audit = await diag.pricingAudit({ variantId: legacy, actor: user });
      assert.equal(audit.result, 'match', JSON.stringify(audit.surfaces.filter(s => s.status === 'mismatch')));
      assert.equal(audit.mrp.status, 'valid');
      // A manager saves an approved MRP of ₹350 in Service Master: customers see it at once.
      const master = require('../models/serviceMasterModel').createServiceMasterModel(db);
      const editing = (await master.detail(serviceId)).variants.find(v => Number(v.id) === legacy);
      await master.updateVariantPricing(legacy, { version: editing.version, reason: 'Approved MRP (test)', approved_mrp: '350.00', mrp_approval_confirmed: true, confirm_live_change: true }, manager.user_id);
      const shown = await display(legacy);
      assert.deepEqual([shown.mrp, shown.has_strike_through, shown.discount_source, shown.service_price, shown.rp_price, shown.earn_coins], ['350.00', true, 'approved_mrp', '300.00', '250.00', 15]);
      const listing = (await call(service.getServicesByCategory, { params: { categoryId: category } })).body.data;
      assert.ok(JSON.stringify(listing).includes('"mrp":"350.00"'), 'category listing updated without a restart');
      assert.equal((await diag.pricingAudit({ variantId: legacy, actor: user })).result, 'match');
    });
  } finally {
    for (const [key, value] of Object.entries({ SERVICE_WALLET_SETTLEMENT_ENABLED: saved.wallet, SERVICE_BOOKING_REQUIRED: saved.booking, SERVICE_REDEMPTION_TAX_TREATMENT: saved.treatment })) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (parents.length) {
      const ids = (await q('SELECT id FROM service_orders WHERE parent_order_id IN (?)', [parents])).map(r => r.id);
      if (ids.length) await q("DELETE FROM service_manager_audit_logs WHERE entity_type='orders' AND entity_id IN (?)", [ids]);
      for (const table of ['service_order_events', 'service_order_booking_details', 'service_invoices', 'service_wallet_reservations', 'service_payment_closures', 'razorpay_orders']) {
        await q(`DELETE FROM ${table} WHERE ${table === 'razorpay_orders' ? 'ref_id' : 'parent_order_id'} IN (?)`, [parents]).catch(() => {});
      }
      await q('DELETE FROM service_orders WHERE parent_order_id IN (?)', [parents]);
    }
    await q('DELETE FROM service_booking_drafts WHERE user_id=?', [user]).catch(() => {});
    await clearCart(); await q('DELETE FROM service_cart WHERE user_id=?', [user]);
    await q('DELETE FROM wallet_transactions WHERE user_id=?', [user]);
    await q('DELETE FROM customer_wallet WHERE user_id=?', [user]);
    await q('DELETE FROM customer_addresses WHERE user_id=?', [user]);
    await q('DELETE FROM customer WHERE user_id=?', [user]);
    await q("DELETE FROM service_manager_audit_logs WHERE entity_type='variants' AND entity_id IN (SELECT id FROM service_variants WHERE service_id=?)", [serviceId]);
    await q('DELETE FROM service_pricing_history WHERE service_id=?', [serviceId]);
    await q('DELETE FROM service_variants WHERE service_id=?', [serviceId]);
    await q('DELETE FROM services WHERE id=?', [serviceId]);
    await q('DELETE FROM service_categories WHERE id=?', [category]);
    await db.end();
  }
});
