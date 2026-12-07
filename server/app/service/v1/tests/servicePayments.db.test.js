// Opt-in payment lifecycle tests against the LOCAL database (SERVICE_PAYMENT_DB_TEST=true).
// Run: npm run test:service-payments:db
//
// What is real and what is simulated:
//  - No Razorpay API call is made. The Razorpay client is replaced by a stub that throws if
//    used, so "app retry" proves no second Razorpay order is created.
//  - Razorpay checkout callbacks are SIMULATED: signatures are computed locally with the TEST
//    secret (RAZORPAY_TEST_SECRET_KEY), exactly as Razorpay test mode would sign them. This
//    is not a real test-mode transaction (the configured test key id is not a valid rzp_test_ key).
//  - Zero-payable settlement is tested in an isolated configuration: the flags are switched on
//    inside this process only and restored afterwards.
//  - Temporary customer, wallet, orders, Razorpay rows, events, invoices and reservations are
//    created for the run and deleted at the end. Existing orders are never touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '../../../..');
const stub = (relative, exports) => { const file = require.resolve(path.join(root, relative)); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

test('service payment lifecycle (simulated test-mode callbacks)', { skip: process.env.SERVICE_PAYMENT_DB_TEST !== 'true', timeout: 180000 }, async t => {
  require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.ok(process.env.RAZORPAY_TEST_SECRET_KEY, 'Razorpay TEST secret is required');
  assert.doesNotMatch(String(process.env.RAZORPAY_TEST_API_KEY || ''), /live/i, 'never a live key');
  process.env.RAZOR_API_KEY = process.env.RAZORPAY_TEST_API_KEY;
  process.env.RAZOR_SECRET_KEY = process.env.RAZORPAY_TEST_SECRET_KEY;
  const saved = { wallet: process.env.SERVICE_WALLET_SETTLEMENT_ENABLED, zero: process.env.SERVICE_ZERO_PAYABLE_ENABLED };

  stub('app/common/utils/notification.js', { notifyUser: async () => ({ id: 1 }) });
  stub('utils/nonBlocking.js', { runNonBlocking: () => {} });
  stub('app/service/v1/middlewares/razorpay.js', new Proxy({}, { get() { throw new Error('Razorpay API must not be called in tests'); } }));
  // Interrupted verification: the wallet step can be made to fail once, mid-transaction.
  const wallet = require(path.join(root, 'services/rewards/serviceWalletService.js'));
  let failNextConsume = false;
  stub('services/rewards/serviceWalletService.js', { ...wallet, consumeServiceCoins: async (...args) => { if (failNextConsume) { failNextConsume = false; throw new Error('simulated connection loss'); } return wallet.consumeServiceCoins(...args); } });

  const db = require('../../../../config/database');
  const orders = require('../controllers/serviceOrderController');
  const { generateInvoiceOnce } = require('../utils/paymentFinalizer');
  const call = async (handler, req) => {
    const out = { status: 200 };
    await handler.call(null, { params: {}, query: {}, body: {}, headers: {}, ...req }, {
      set() { return this; }, setHeader() { return this; }, status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; },
    });
    return out;
  };
  const q = async (sql, args = []) => (await db.query(sql, args))[0];
  const sign = (orderId, paymentId) => crypto.createHmac('sha256', process.env.RAZORPAY_TEST_SECRET_KEY).update(`${orderId}|${paymentId}`).digest('hex');

  const [variant] = await q(`SELECT v.id, v.service_id FROM service_variants v JOIN services s ON s.id=v.service_id
    WHERE v.status=1 AND s.status=1 AND s.publication_status='published' AND v.price>0 ORDER BY v.id LIMIT 1`);
  const stamp = Date.now();
  const user = (await q("INSERT INTO customer (name,email,phone,password,status,is_verified) VALUES ('Payment Test Customer',?, '9999912346','not-a-login',1,1)", [`payment-test-${stamp}@example.invalid`])).insertId;
  await q('INSERT INTO customer_wallet (user_id,balance) VALUES (?,500)', [user]);
  const customer = { user_id: user };
  const parents = [];
  const rzpOrders = [];
  const order = async (price, coins = 0) => {
    const parent = crypto.randomUUID(); parents.push(parent);
    await q("INSERT INTO service_orders (user_id,service_id,variant_id,price,reward_coins_used,parent_order_id,status,payment_status) VALUES (?,?,?,?,?,?,'pending_payment','pending')", [user, variant.service_id, variant.id, price, coins, parent]);
    return parent;
  };
  const razorpayOrder = async (parent, amount) => {
    const id = `order_svctest${crypto.randomBytes(5).toString('hex')}`; rzpOrders.push(id);
    await q("INSERT INTO razorpay_orders (razorpay_order_id,order_source,receipt,amount,status,ref_id,module) VALUES (?,'internal',?,?,'created',?,'service')", [id, parent, amount, parent]);
    return id;
  };
  const state = async parent => (await q('SELECT status, payment_status, payment_id, payment_method FROM service_orders WHERE parent_order_id=?', [parent]))[0];
  const events = async (parent, type) => Number((await q('SELECT COUNT(*) AS n FROM service_order_events WHERE parent_order_id=? AND event_type=?', [parent, type]))[0]?.n || 0);

  try {
    await t.test('app retry reuses the open Razorpay order (no second order is created)', async () => {
      const parent = await order(250);
      const rzp = await razorpayOrder(parent, '250.00');
      for (let i = 0; i < 2; i++) {
        const res = await call(orders.createPaymentOrder, { user: customer, body: { parent_order_id: parent } });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.data.orderId, rzp);
        assert.equal(res.body.data.amount, 25000, 'amount in paise from the saved order');
      }
    });

    await t.test('cancelled checkout and pending payment leave the order unpaid and payable', async () => {
      const parent = await order(250);
      await razorpayOrder(parent, '250.00');
      // Customer closes the Razorpay sheet: the app calls payment-status, nothing is verified.
      const status = await call(orders.paymentStatus, { user: customer, params: { parentOrderId: parent } });
      assert.equal(status.status, 200); assert.notEqual(status.body.payment_status, 'paid');
      assert.deepEqual(await state(parent), { status: 'pending_payment', payment_status: 'pending', payment_id: null, payment_method: null });
      const missing = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzpOrders.at(-1) } });
      assert.equal(missing.status, 400, 'incomplete callback (pending) is refused');
    });

    await t.test('failed payment (bad signature) changes nothing', async () => {
      const parent = await order(250);
      const rzp = await razorpayOrder(parent, '250.00');
      const res = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzp, razorpay_payment_id: `pay_svctest${stamp}a`, razorpay_signature: 'ab'.repeat(32) } });
      assert.equal(res.status, 400);
      assert.equal((await state(parent)).payment_status, 'pending');
      assert.equal((await q('SELECT status FROM razorpay_orders WHERE razorpay_order_id=?', [rzp]))[0].status, 'created');
    });

    await t.test('interrupted verification rolls back completely; the retry succeeds once', async () => {
      const parent = await order(250);
      const rzp = await razorpayOrder(parent, '250.00');
      const pay = `pay_svctest${stamp}b`;
      const body = { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: sign(rzp, pay) };
      failNextConsume = true;
      const broken = await call(orders.verifyPayment, { user: customer, body });
      assert.equal(broken.status, 500);
      assert.equal((await state(parent)).payment_status, 'pending', 'nothing half-written');
      assert.equal((await q('SELECT status FROM razorpay_orders WHERE razorpay_order_id=?', [rzp]))[0].status, 'created');
      const retry = await call(orders.verifyPayment, { user: customer, body });
      assert.equal(retry.status, 200, JSON.stringify(retry.body));
      assert.equal((await state(parent)).payment_status, 'paid');
      assert.equal((await state(parent)).payment_id, pay);
    });

    await t.test('duplicate and concurrent callbacks (app + webhook-style retry) finalise exactly once', async () => {
      const parent = await order(250);
      const rzp = await razorpayOrder(parent, '250.00');
      const pay = `pay_svctest${stamp}c`;
      const body = { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: sign(rzp, pay) };
      const results = await Promise.all([1, 2, 3].map(() => call(orders.verifyPayment, { user: customer, body })));
      assert.ok(results.every(r => r.status === 200), JSON.stringify(results.map(r => r.body)));
      assert.equal(await events(parent, 'payment_verified'), 1, 'one finalisation');
      const later = await call(orders.verifyPayment, { user: customer, body });
      assert.equal(later.status, 200); assert.equal(await events(parent, 'payment_verified'), 1);
      const [rp] = await q('SELECT status, razorpay_payment_id FROM razorpay_orders WHERE razorpay_order_id=?', [rzp]);
      assert.equal(rp.status, 'success'); assert.equal(rp.razorpay_payment_id, pay);
    });

    await t.test('invoice amount equals the saved order amount', async () => {
      const parent = parents.at(-1);
      const invoice = await generateInvoiceOnce(parent);
      const [row] = await q('SELECT total_amount FROM service_invoices WHERE parent_order_id=?', [parent]);
      assert.equal(Number(row.total_amount), 250);
      assert.equal(Number(invoice.total_amount), 250);
    });

    await t.test('zero-payable: disabled by default; nothing written', async () => {
      delete process.env.SERVICE_ZERO_PAYABLE_ENABLED;
      const parent = await order(100, 100);
      const res = await call(orders.settleZeroPayableOrder, { user: customer, body: { parent_order_id: parent } });
      assert.equal(res.status, 503); assert.equal(res.body.code, 'SERVICE_ZERO_PAYABLE_DISABLED');
      assert.equal((await state(parent)).payment_status, 'pending');
    });

    await t.test('wallet (isolated config): a failed attempt keeps coins reserved; a retry on the same Razorpay order settles once', async t2 => {
      process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = 'true';
      const { assertServiceSettlementReady } = require(path.join(root, 'services/rewards/serviceLedger.js'));
      try { await assertServiceSettlementReady(db); } catch (error) { t2.skip(`wallet settlement schema not ready locally (${error.code || error.message})`); return; }
      const { processEvent } = require('../utils/webhook');
      const parent = await order(250, 50);
      const conn = await db.getConnection();
      try { await conn.beginTransaction(); await wallet.reserveServiceCoins(conn, { parentOrderId: parent, userId: user, coins: 50 }); await conn.commit(); }
      finally { conn.release(); }
      const reservedBalance = Number((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance);
      const rzp = await razorpayOrder(parent, '200.00');
      // Razorpay reports a failed attempt; the order stays open for another attempt.
      await processEvent({ parsedBody: { event: 'payment.failed', payload: { payment: { entity: { id: `pay_svctest${stamp}f`, order_id: rzp } } } } });
      assert.equal((await q('SELECT status FROM service_wallet_reservations WHERE parent_order_id=?', [parent]))[0].status, 'reserved', 'coins stay reserved while the order can still be paid');
      assert.equal(Number((await q('SELECT SUM(reward_coins_used) AS c FROM service_orders WHERE parent_order_id=?', [parent]))[0].c), 50, 'the discount the Razorpay amount includes is kept');
      assert.equal(Number((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance), reservedBalance);
      // The customer retries inside the same Razorpay checkout and pays ₹200.
      const pay = `pay_svctest${stamp}g`;
      const paid = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: sign(rzp, pay) } });
      assert.equal(paid.status, 200, JSON.stringify(paid.body));
      assert.equal((await state(parent)).payment_status, 'paid');
      assert.equal((await q('SELECT status FROM service_wallet_reservations WHERE parent_order_id=?', [parent]))[0].status, 'consumed');
      assert.equal(Number((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance), reservedBalance, 'coins deducted exactly once');
      // A new create-order after a failure quotes the same amount (coins still applied).
      const second = await order(250, 50);
      const c2 = await db.getConnection();
      try { await c2.beginTransaction(); await wallet.reserveServiceCoins(c2, { parentOrderId: second, userId: user, coins: 50 }); await c2.commit(); } finally { c2.release(); }
      const rzp2 = await razorpayOrder(second, '200.00');
      await processEvent({ parsedBody: { event: 'payment.failed', payload: { payment: { entity: { id: `pay_svctest${stamp}h`, order_id: rzp2 } } } } });
      const before = await q('SELECT COUNT(*) AS n FROM razorpay_orders WHERE ref_id=?', [second]);
      const retry = await call(orders.createPaymentOrder, { user: customer, body: { parent_order_id: second } });
      assert.equal(retry.status, 500, 'a new Razorpay order would be created (the test stub refuses the API call)');
      assert.equal((await q('SELECT COUNT(*) AS n FROM razorpay_orders WHERE ref_id=?', [second]))[0].n, before[0].n);
      // Manager cancellation of the unpaid order is what releases the coins.
      const released = await (async () => { const c3 = await db.getConnection(); try { await c3.beginTransaction(); const r = await wallet.releaseServiceCoins(c3, second); await c3.commit(); return r; } finally { c3.release(); } })();
      assert.equal(released, true);
      delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
    });

    await t.test('zero-payable (isolated config): exactly once, no Razorpay order, no payment id, coins consumed once', async t2 => {
      process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = 'true';
      process.env.SERVICE_ZERO_PAYABLE_ENABLED = 'true';
      const { assertServiceSettlementReady } = require(path.join(root, 'services/rewards/serviceLedger.js'));
      try { await assertServiceSettlementReady(db); } catch (error) { t2.skip(`wallet settlement schema not ready locally (${error.code || error.message})`); return; }
      const nonZero = await order(250, 100);
      const refused = await call(orders.settleZeroPayableOrder, { user: customer, body: { parent_order_id: nonZero } });
      assert.equal(refused.status, 409); assert.equal(refused.body.code, 'SERVICE_PAYABLE_NOT_ZERO');

      const parent = await order(100, 100);
      const conn = await db.getConnection();
      try { await conn.beginTransaction(); await wallet.reserveServiceCoins(conn, { parentOrderId: parent, userId: user, coins: 100 }); await conn.commit(); }
      finally { conn.release(); }
      const balanceAfterReserve = Number((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance);
      const other = await call(orders.settleZeroPayableOrder, { user: { user_id: user + 999999 }, body: { parent_order_id: parent } });
      assert.equal(other.status, 404, 'only the owner can settle');
      const results = await Promise.all([1, 2].map(() => call(orders.settleZeroPayableOrder, { user: customer, body: { parent_order_id: parent } })));
      assert.ok(results.every(r => r.status === 200), JSON.stringify(results.map(r => r.body)));
      assert.equal(results.filter(r => r.body.data.already_settled === false).length, 1, 'settled exactly once');
      assert.ok(results.every(r => r.body.data.next_action), 'normal next action returned');
      const s = await state(parent);
      assert.equal(s.payment_status, 'paid'); assert.equal(s.payment_id, null, 'no fabricated payment id'); assert.equal(s.payment_method, 'zero_payable');
      assert.equal((await q('SELECT COUNT(*) AS n FROM razorpay_orders WHERE ref_id=?', [parent]))[0].n, 0, 'no ₹0 Razorpay order');
      assert.equal((await q('SELECT status FROM service_wallet_reservations WHERE parent_order_id=?', [parent]))[0].status, 'consumed');
      assert.equal(Number((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance), balanceAfterReserve, 'consuming does not deduct twice');
      assert.equal(await events(parent, 'zero_payable_settled'), 1);
      const invoice = await generateInvoiceOnce(parent);
      assert.equal(Number(invoice.total_amount), 0, 'invoice shows the coin discount and ₹0 payable');
    });
  } finally {
    if (saved.wallet === undefined) delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED; else process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = saved.wallet;
    if (saved.zero === undefined) delete process.env.SERVICE_ZERO_PAYABLE_ENABLED; else process.env.SERVICE_ZERO_PAYABLE_ENABLED = saved.zero;
    if (parents.length) {
      const invoices = await q('SELECT invoice_url FROM service_invoices WHERE parent_order_id IN (?)', [parents]);
      for (const { invoice_url: file } of invoices) if (file) fs.rmSync(path.join(root, 'uploads/service-invoices', path.basename(file)), { force: true });
      await q('DELETE FROM service_invoices WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM service_order_events WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM wallet_transactions WHERE user_id=?', [user]);
      await q('DELETE FROM service_wallet_reservations WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM razorpay_orders WHERE ref_id IN (?)', [parents]);
      await q('DELETE FROM service_orders WHERE parent_order_id IN (?)', [parents]);
    }
    await q('DELETE FROM customer_wallet WHERE user_id=?', [user]);
    await q('DELETE FROM customer WHERE user_id=?', [user]);
    await db.end();
  }
});
