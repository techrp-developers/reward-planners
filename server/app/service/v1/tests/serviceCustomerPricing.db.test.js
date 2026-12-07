// Opt-in (SERVICE_PAYMENT_DB_TEST=true): customer-specific pricing in Cart and Review & Pay
// against the LOCAL database, with wallet settlement disabled (current state) and enabled
// inside this process only. No Razorpay call (client stubbed); temporary customer, cart,
// orders and reservations are deleted at the end. Run: npm run test:service-customer-pricing:db
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.resolve(__dirname, '../../../..');
const stub = (relative, exports) => { const file = require.resolve(path.join(root, relative)); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

test('cart and Review & Pay return customer-specific RP pricing identical to the catalogue and to Place Order', { skip: process.env.SERVICE_PAYMENT_DB_TEST !== 'true', timeout: 180000 }, async t => {
  require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const savedWallet = process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
  delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
  delete process.env.SERVICE_BOOKING_REQUIRED;
  stub('app/common/utils/notification.js', { notifyUser: async () => ({ id: 1 }) });
  stub('utils/nonBlocking.js', { runNonBlocking: () => {} });
  stub('app/service/v1/middlewares/razorpay.js', new Proxy({}, { get() { throw new Error('Razorpay API must not be called in tests'); } }));

  const db = require('../../../../config/database');
  const cart = require('../controllers/serviceCartController');
  const checkout = require('../controllers/serviceCheckoutController');
  const service = require('../controllers/serviceController');
  const call = async (handler, req) => {
    const out = { status: 200 };
    await handler.call(null, { params: {}, query: {}, body: {}, headers: {}, ...req }, {
      set() { return this; }, setHeader() { return this; }, status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; },
    });
    return out;
  };
  const q = async (sql, args = []) => (await db.query(sql, args))[0];

  // A live legacy variant with redemption configured (PAN-like); skipped if none exists.
  const [variant] = await q(`SELECT v.id, v.service_id FROM service_variants v JOIN services s ON s.id=v.service_id JOIN service_categories c ON c.id=s.category_id AND c.status=1
    WHERE v.status=1 AND s.status=1 AND s.publication_status='published' AND v.price>0 AND v.can_redeem_reward=1 AND v.redemption_value>=10
      AND NOT EXISTS (SELECT 1 FROM service_booking_form_versions f WHERE f.service_id=s.id) ORDER BY v.id LIMIT 1`);
  if (!variant) { t.skip('no live variant with redemption configured'); await db.end(); return; }
  const [place] = await q('SELECT country_id, state_id FROM customer_addresses WHERE status=1 LIMIT 1');
  const stamp = Date.now();
  const user = (await q("INSERT INTO customer (name,email,phone,password,status,is_verified) VALUES ('Pricing Test Customer',?, '9999912347','not-a-login',1,1)", [`pricing-test-${stamp}@example.invalid`])).insertId;
  const address = (await q("INSERT INTO customer_addresses (user_id,is_default,address1,city,zipcode,country_id,state_id,contact_name,contact_phone,status) VALUES (?,1,'1 Test Street','Pune','411001',?,?,'Pricing Test Customer','9999912347',1)", [user, place.country_id, place.state_id])).insertId;
  const customer = { user_id: user };
  const parents = [];

  try {
    const details = await call(service.getServiceDetails, { params: { id: variant.service_id } });
    const catalogue = () => details.body.data.variants.find(v => Number(v.id) === Number(variant.id)).customer_pricing;
    const added = await call(cart.addToCart, { user: customer, body: { service_id: variant.service_id, variant_id: variant.id } });
    assert.ok([200, 201].includes(added.status), JSON.stringify(added.body));

    await t.test('settlement disabled: no RP price anywhere, configured values kept apart', async () => {
      const items = await call(cart.getCart, { user: customer });
      assert.equal(items.status, 200);
      const line = items.body.data.individual_items[0];
      assert.equal(line.customer_pricing.payable, catalogue().payable);
      assert.equal(line.price_matches_catalogue, true);
      assert.equal(line.customer_pricing.price_display.rp_price, null);
      assert.ok(line.customer_pricing.price_display.configured.rp_redeem_coins > 0);
      assert.equal(items.body.data.pricing.rp_available, false);
      assert.equal(items.body.data.pricing.rp_price, null);
      const preview = await call(checkout.getCheckoutPreview, { user: customer, query: {} });
      assert.equal(preview.body.data.summary.rp.rp_available, false);
      assert.equal(String(preview.body.data.summary.final_payable_amount), String(Number(catalogue().payable)));
    });

    await t.test('settlement enabled (isolated): wallet-limited RP total equals the preview and the placed order', async t2 => {
      process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = 'true';
      const { assertServiceSettlementReady } = require(path.join(root, 'services/rewards/serviceLedger.js'));
      try { await assertServiceSettlementReady(db); } catch (error) { t2.skip(`wallet settlement schema not ready locally (${error.code || error.message})`); return; }
      const enabledDetails = await call(service.getServiceDetails, { params: { id: variant.service_id } });
      const display = enabledDetails.body.data.variants.find(v => Number(v.id) === Number(variant.id)).customer_pricing.price_display;
      assert.equal(display.rp_available, true);
      const walletCoins = Math.max(1, display.rp_redeem_coins - 5); // fewer coins than the variant allows
      await q('INSERT INTO customer_wallet (user_id,balance) VALUES (?,?) ON DUPLICATE KEY UPDATE balance=VALUES(balance)', [user, walletCoins]);

      const items = await call(cart.getCart, { user: customer });
      const pricing = items.body.data.pricing;
      assert.equal(pricing.rp_available, true);
      assert.equal(pricing.rp_redeem_coins, walletCoins, 'limited by this customer\'s wallet');
      assert.equal(pricing.rp_limited_by_wallet, true);
      assert.equal(pricing.payable_without_redemption, display.service_price);
      const expectedRp = (Number(display.service_price) - walletCoins).toFixed(2); // legacy: 1 coin = ₹1
      assert.equal(pricing.rp_price, expectedRp);

      const preview = await call(checkout.getCheckoutPreview, { user: customer, query: { redeem_coins: String(walletCoins) } });
      const summary = preview.body.data.summary;
      assert.equal(summary.rp.rp_price, expectedRp);
      assert.equal(summary.wallet_capabilities.redemption_enabled, true);
      assert.equal(summary.redeem_coins, walletCoins);
      assert.equal(Number(summary.final_payable_amount).toFixed(2), expectedRp, 'Review & Pay total = RP price');

      const placed = await call(checkout.addToCheckout, { user: customer, body: { address_id: address, redeem_coins: walletCoins, expected_payable: summary.final_payable_amount } });
      assert.equal(placed.status, 200, JSON.stringify(placed.body));
      parents.push(placed.body.data.parent_order_id);
      assert.equal(Number(placed.body.data.final_payable_amount).toFixed(2), expectedRp, 'order placed at the RP price');
      assert.equal(Number((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance), 0, 'coins reserved');
      assert.equal((await q('SELECT status FROM service_wallet_reservations WHERE parent_order_id=?', [parents[0]]))[0].status, 'reserved');
    });
  } finally {
    if (savedWallet === undefined) delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED; else process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = savedWallet;
    if (parents.length) {
      await q('DELETE FROM service_order_events WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM service_order_booking_details WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM service_wallet_reservations WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM service_orders WHERE parent_order_id IN (?)', [parents]);
    }
    await q('DELETE FROM service_booking_drafts WHERE user_id=?', [user]);
    await q('DELETE ci FROM service_cart_items ci JOIN service_cart c ON c.id=ci.cart_id WHERE c.user_id=?', [user]);
    await q('DELETE FROM service_cart WHERE user_id=?', [user]);
    await q('DELETE FROM wallet_transactions WHERE user_id=?', [user]);
    await q('DELETE FROM customer_wallet WHERE user_id=?', [user]);
    await q('DELETE FROM customer_addresses WHERE user_id=?', [user]);
    await q('DELETE FROM customer WHERE user_id=?', [user]);
    await db.end();
  }
});
