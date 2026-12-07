// Opt-in (SERVICE_PAYMENT_DB_TEST=true): abandoned-payment expiry, manager cancellation and late
// payments against the LOCAL database. Run: npm run test:service-payment-closure:db
//
// - No Razorpay API call: the client is a scripted stub (orders.create throws; fetchPayments
//   returns what each scenario needs). Callbacks are signed locally with the TEST secret.
// - Wallet settlement and the expiry policy are switched on inside this process only.
// - Closures are run per temporary parent order (never the sweep), so existing local orders are
//   never touched. All fixtures are deleted at the end.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '../../../..');
const stub = (relative, exports) => { const file = require.resolve(path.join(root, relative)); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

test('unpaid service order closure: reconciliation, exactly-once release, late payments', { skip: process.env.SERVICE_PAYMENT_DB_TEST !== 'true', timeout: 240000 }, async t => {
  require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.ok(process.env.RAZORPAY_TEST_SECRET_KEY, 'Razorpay TEST secret is required');
  process.env.RAZOR_API_KEY = process.env.RAZORPAY_TEST_API_KEY;
  process.env.RAZOR_SECRET_KEY = process.env.RAZORPAY_TEST_SECRET_KEY;
  const saved = Object.fromEntries(['SERVICE_WALLET_SETTLEMENT_ENABLED', 'SERVICE_UNPAID_EXPIRY_ENABLED', 'SERVICE_UNPAID_EXPIRY_MINUTES', 'SERVICE_UNPAID_EXPIRY_FROM', 'SERVICE_UNPAID_PAYMENT_GRACE_MINUTES', 'SERVICE_LATE_PAYMENT_POLICY'].map(key => [key, process.env[key]]));

  // Scripted Razorpay: payments per Razorpay order id; a function value can delay or throw.
  const script = new Map();
  const client = {
    orders: {
      create: async () => { throw new Error('Razorpay orders.create must not be called in tests'); },
      fetchPayments: async id => { const value = script.get(id); if (typeof value === 'function') return value(); return { items: value || [] }; },
    },
  };
  stub('app/common/utils/notification.js', { notifyUser: async () => ({ id: 1 }) });
  stub('utils/nonBlocking.js', { runNonBlocking: () => {} });
  stub('app/service/v1/middlewares/razorpay.js', client);

  const db = require('../../../../config/database');
  const { pricingPresentationReady } = require('../utils/serviceReadinessSchema');
  if (!(await pricingPresentationReady(db))) { t.skip('migration 20261205_01 not applied locally'); await db.end(); return; }
  process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = 'true';
  const { assertServiceSettlementReady } = require(path.join(root, 'services/rewards/serviceLedger.js'));
  try { await assertServiceSettlementReady(db); } catch (error) { t.skip(`wallet settlement schema not ready (${error.code})`); await db.end(); return; }

  Object.assign(process.env, { SERVICE_UNPAID_EXPIRY_ENABLED: 'true', SERVICE_UNPAID_EXPIRY_MINUTES: '60', SERVICE_UNPAID_PAYMENT_GRACE_MINUTES: '30', SERVICE_LATE_PAYMENT_POLICY: 'reopen',
    SERVICE_UNPAID_EXPIRY_FROM: new Date(Date.now() - 6 * 3600000).toISOString() });
  const closure = require('../utils/paymentClosure');
  const wallet = require(path.join(root, 'services/rewards/serviceWalletService.js'));
  const { finalizePaidServiceOrder } = require('../utils/paymentFinalizer');
  const orders = require('../controllers/serviceOrderController');
  const call = async (handler, req) => {
    const out = { status: 200 };
    await handler.call(null, { params: {}, query: {}, body: {}, headers: {}, ...req }, {
      set() { return this; }, setHeader() { return this; }, status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; },
    });
    return out;
  };
  const q = async (sql, args = []) => (await db.query(sql, args))[0];
  const sign = (orderId, paymentId) => crypto.createHmac('sha256', process.env.RAZORPAY_TEST_SECRET_KEY).update(`${orderId}|${paymentId}`).digest('hex');
  const close = (parent, options = {}) => closure.closeUnpaidParent(db, parent, { reason: 'expiry', client, finalize: finalizePaidServiceOrder, ...options });

  const [variant] = await q(`SELECT v.id, v.service_id FROM service_variants v JOIN services s ON s.id=v.service_id
    WHERE v.status=1 AND s.status=1 AND s.publication_status='published' AND v.price>0 ORDER BY v.id LIMIT 1`);
  const stamp = Date.now();
  const user = (await q("INSERT INTO customer (name,email,phone,password,status,is_verified) VALUES ('Closure Test Customer',?, '9999912348','not-a-login',1,1)", [`closure-test-${stamp}@example.invalid`])).insertId;
  await q('INSERT INTO customer_wallet (user_id,balance) VALUES (?,1000)', [user]);
  const customer = { user_id: user };
  const parents = [];
  let seq = 0;
  /** Unpaid parent created `ageMinutes` ago with `coins` reserved and one Razorpay attempt. */
  const unpaid = async ({ price = 300, coins = 50, ageMinutes = 180, attemptAgeMinutes = ageMinutes } = {}) => {
    const parent = crypto.randomUUID(); parents.push(parent);
    await q(`INSERT INTO service_orders (user_id,service_id,variant_id,price,reward_coins_used,parent_order_id,status,payment_status,created_at)
      VALUES (?,?,?,?,?,?,'pending_payment','pending',NOW() - INTERVAL ? MINUTE)`, [user, variant.service_id, variant.id, price, coins, parent, ageMinutes]);
    if (coins) { const c = await db.getConnection(); try { await c.beginTransaction(); await wallet.reserveServiceCoins(c, { parentOrderId: parent, userId: user, coins }); await c.commit(); } finally { c.release(); } }
    const rzp = `order_svcclose${stamp}${++seq}`;
    await q(`INSERT INTO razorpay_orders (razorpay_order_id,order_source,receipt,amount,status,ref_id,module,created_at)
      VALUES (?,'internal',?,?,'created',?,'service',NOW() - INTERVAL ? MINUTE)`, [rzp, parent, (price - coins).toFixed(2), parent, attemptAgeMinutes]);
    return { parent, rzp, amountPaise: (price - coins) * 100 };
  };
  const balance = async () => Number((await q('SELECT balance FROM customer_wallet WHERE user_id=?', [user]))[0].balance);
  const reservation = async parent => (await q('SELECT status FROM service_wallet_reservations WHERE parent_order_id=?', [parent]))[0]?.status;
  const orderState = async parent => (await q('SELECT status, payment_status FROM service_orders WHERE parent_order_id=?', [parent]))[0];
  const closureState = async parent => (await q('SELECT state, coins_released, late_payment_id, last_error FROM service_payment_closures WHERE parent_order_id=?', [parent]))[0];
  const events = async (parent, type) => Number((await q('SELECT COUNT(*) AS n FROM service_order_events WHERE parent_order_id=? AND event_type=?', [parent, type]))[0].n);
  const failed = id => ({ id, status: 'failed', amount: 0, currency: 'INR' });

  try {
    await t.test('abandoned order: Razorpay shows only a failed attempt -> expired, coins released exactly once', async () => {
      const { parent, rzp } = await unpaid();
      script.set(rzp, [failed(`pay_x${stamp}a`)]);
      const before = await balance();
      const [first, second] = await Promise.all([close(parent), close(parent)]);
      assert.ok([first, second].every(r => ['expired', 'closing'].includes(r.state)), 'two concurrent closes both finish safely');
      const again = await close(parent);
      assert.equal(again.state, 'expired');
      assert.equal(await balance(), before + 50, 'coins returned once');
      assert.equal(await reservation(parent), 'released');
      assert.equal((await orderState(parent)).status, 'cancelled');
      assert.equal((await orderState(parent)).payment_status, 'pending', 'history kept: not marked paid or deleted');
      assert.equal(await events(parent, 'payment_expired'), 1);
      const retry = await call(orders.createPaymentOrder, { user: customer, body: { parent_order_id: parent } });
      assert.equal(retry.status, 409);
      assert.equal(retry.body.code, 'SERVICE_PAYMENT_CLOSED', 'no new payment attempt for a closed order');
    });

    await t.test('captured payment found during reconciliation -> confirmed as paid, never expired', async () => {
      const { parent, rzp, amountPaise } = await unpaid();
      script.set(rzp, [failed(`pay_x${stamp}b1`), { id: `pay_x${stamp}b2`, status: 'captured', amount: amountPaise, currency: 'INR' }]);
      const before = await balance();
      const result = await close(parent);
      assert.equal(result.state, 'paid');
      assert.equal((await orderState(parent)).payment_status, 'paid');
      assert.equal(await reservation(parent), 'consumed');
      assert.equal(await balance(), before, 'no release, no second deduction');
      assert.equal((await closureState(parent)).state, 'paid');
    });

    await t.test('authorized / provider error are uncertain: never released; new attempts blocked; review after the attempt limit', async () => {
      const { parent, rzp, amountPaise } = await unpaid();
      script.set(rzp, [{ id: `pay_x${stamp}c`, status: 'authorized', amount: amountPaise, currency: 'INR' }]);
      const before = await balance();
      assert.equal((await close(parent)).state, 'closing');
      assert.equal(await reservation(parent), 'reserved');
      assert.equal((await call(orders.createPaymentOrder, { user: customer, body: { parent_order_id: parent } })).body.code, 'SERVICE_PAYMENT_CLOSED');
      script.set(rzp, () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); });
      const unknown = await close(parent);
      assert.equal(unknown.state, 'closing');
      assert.equal(unknown.outcome, 'unknown');
      assert.equal(await balance(), before);
      const limited = await close(parent, { policy: { ...closure.expiryPolicy(), maxAttempts: 3 } });
      assert.equal(limited.state, 'review', 'flagged for manual review instead of guessing');
      assert.equal(await reservation(parent), 'reserved');
    });

    await t.test('captured with a different amount -> review, nothing released or finalised', async () => {
      const { parent, rzp } = await unpaid();
      script.set(rzp, [{ id: `pay_x${stamp}d`, status: 'captured', amount: 100, currency: 'INR' }]);
      assert.equal((await close(parent)).state, 'review');
      assert.equal((await orderState(parent)).status, 'pending_payment');
      assert.equal(await reservation(parent), 'reserved');
    });

    await t.test('recent payment attempt (inside the grace period) is not expired yet', async () => {
      const { parent, rzp } = await unpaid({ ageMinutes: 180, attemptAgeMinutes: 5 });
      script.set(rzp, []);
      assert.equal((await close(parent)).state, 'closing');
      assert.equal(await reservation(parent), 'reserved');
    });

    await t.test('order not yet past its expiry time is left alone; historical orders are not automatic', async () => {
      const young = await unpaid({ ageMinutes: 10 });
      assert.equal((await close(young.parent)).state, 'not_expired');
      const old = await unpaid({ ageMinutes: 60 * 24 * 3 });
      assert.equal((await close(old.parent)).state, 'not_expired', 'created before SERVICE_UNPAID_EXPIRY_FROM: manual review only');
      const candidates = await closure.expiryCandidates(db);
      assert.ok(!candidates.includes(young.parent) && !candidates.includes(old.parent));
    });

    await t.test('late payment after expiry: coins re-reserved, order reopened and paid once', async () => {
      const { parent, rzp } = await unpaid();
      script.set(rzp, []);
      assert.equal((await close(parent)).state, 'expired');
      const afterRelease = await balance();
      const pay = `pay_x${stamp}e`;
      const res = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: sign(rzp, pay) } });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal((await orderState(parent)).payment_status, 'paid');
      assert.equal(await reservation(parent), 'consumed');
      assert.equal(await balance(), afterRelease - 50, 'the same coins taken again, once');
      assert.equal((await closureState(parent)).state, 'reopened');
      assert.equal(await events(parent, 'late_payment_accepted'), 1);
      const duplicate = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: sign(rzp, pay) } });
      assert.equal(duplicate.status, 200);
      assert.equal(await balance(), afterRelease - 50, 'duplicate callback changes nothing');
    });

    await t.test('late payment when the coins are no longer available: kept for review, never confirmed silently', async () => {
      const { parent, rzp } = await unpaid({ coins: 50 });
      script.set(rzp, []);
      assert.equal((await close(parent)).state, 'expired');
      const keep = await balance();
      await q('UPDATE customer_wallet SET balance=10 WHERE user_id=?', [user]); // customer spent the coins meanwhile
      const pay = `pay_x${stamp}f`;
      const res = await call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: sign(rzp, pay) } });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'SERVICE_LATE_PAYMENT_REVIEW');
      assert.equal((await orderState(parent)).status, 'cancelled');
      assert.equal(await balance(), 10, 'wallet untouched');
      const c = await closureState(parent);
      assert.deepEqual([c.state, c.late_payment_id, c.last_error], ['review', pay, 'insufficient_wallet_balance']);
      assert.equal((await q('SELECT status, razorpay_payment_id FROM razorpay_orders WHERE razorpay_order_id=?', [rzp]))[0].razorpay_payment_id, pay, 'payment recorded for refund/reconciliation');
      await q('UPDATE customer_wallet SET balance=? WHERE user_id=?', [keep, user]);
    });

    await t.test('concurrent expiry and payment callback: exactly one consistent outcome', async () => {
      for (let round = 0; round < 3; round++) {
        const { parent, rzp } = await unpaid();
        const before = await balance();
        // Razorpay still shows no payment when reconciliation runs, while the callback lands.
        script.set(rzp, () => new Promise(resolve => setTimeout(() => resolve({ items: [] }), 40 * round)));
        const pay = `pay_x${stamp}g${round}`;
        const [closed, verified] = await Promise.all([
          close(parent),
          call(orders.verifyPayment, { user: customer, body: { razorpay_order_id: rzp, razorpay_payment_id: pay, razorpay_signature: sign(rzp, pay) } }),
        ]);
        assert.ok(['expired', 'paid', 'closing', 'changed'].includes(closed.state), closed.state);
        assert.equal(verified.status, 200, JSON.stringify(verified.body));
        assert.equal((await orderState(parent)).payment_status, 'paid', 'the customer who paid gets the order');
        assert.equal(await reservation(parent), 'consumed');
        assert.equal(await balance(), before, 'coins deducted exactly once whatever the order of events');
      }
    });

    await t.test('manager cancellation of an unpaid order goes through reconciliation', async () => {
      const paid = await unpaid();
      script.set(paid.rzp, [{ id: `pay_x${stamp}h`, status: 'captured', amount: paid.amountPaise, currency: 'INR' }]);
      const [{ id: paidItem }] = await q('SELECT id FROM service_orders WHERE parent_order_id=?', [paid.parent]);
      // The fulfilment status route never cancels an unpaid order (no unreconciled release).
      const legacy = await call(orders.updateOrderStatus, { user: { user_id: user, role: 'admin' }, params: { id: String(paidItem) }, body: { status: 'cancelled' } });
      assert.equal(legacy.status, 409, JSON.stringify(legacy.body));
      assert.equal((await orderState(paid.parent)).status, 'pending_payment');
      // Dashboard action (POST /service-manager/unpaid-orders/:parent/close): a captured payment wins.
      const managerClose = parent => close(parent, { reason: 'manager_cancel', actor: user });
      assert.equal((await managerClose(paid.parent)).state, 'paid');
      assert.equal((await orderState(paid.parent)).payment_status, 'paid');
      const open = await unpaid({ ageMinutes: 5 });
      script.set(open.rzp, [failed(`pay_x${stamp}i`)]);
      const before = await balance();
      assert.equal((await managerClose(open.parent)).state, 'closing', 'attempt created 5 minutes ago is still inside the grace period');
      assert.equal(await balance(), before);
      await q('UPDATE razorpay_orders SET created_at = NOW() - INTERVAL 2 HOUR WHERE razorpay_order_id=?', [open.rzp]);
      const ok = await managerClose(open.parent);
      assert.equal(ok.state, 'expired', 'a manager may close before the expiry time once Razorpay shows nothing payable');
      assert.equal((await orderState(open.parent)).status, 'cancelled');
      assert.equal(await balance(), before + 50);
      assert.equal(await events(open.parent, 'unpaid_order_cancelled'), 1);
    });

    await t.test('scheduled sweep with the proposed policy (30 min, 15 min grace, late payment -> review)', async t2 => {
      const proposed = closure.expiryPolicy({ SERVICE_UNPAID_EXPIRY_ENABLED: 'true', SERVICE_UNPAID_EXPIRY_MINUTES: '30', SERVICE_UNPAID_PAYMENT_GRACE_MINUTES: '15',
        SERVICE_LATE_PAYMENT_POLICY: 'review', SERVICE_UNPAID_EXPIRY_FROM: new Date(Date.now() - 50 * 60000).toISOString() });
      assert.deepEqual([proposed.enabled, proposed.minutes, proposed.graceMinutes, proposed.latePolicy], [true, 30, 15, 'review']);
      const abandoned = await unpaid({ ageMinutes: 40 });          // past 30 min, attempt past 15 min grace, nothing paid
      const uncertain = await unpaid({ ageMinutes: 40 });          // Razorpay unreachable
      const recent = await unpaid({ ageMinutes: 20 });             // not yet 30 minutes old
      const historical = await unpaid({ ageMinutes: 120 });        // placed before SERVICE_UNPAID_EXPIRY_FROM
      script.set(abandoned.rzp, [failed(`pay_sweep${stamp}a`)]);
      script.set(uncertain.rzp, () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); });
      const candidates = await closure.expiryCandidates(db, proposed, new Date(), 100);
      if (candidates.some(parent => !parents.includes(parent))) { t2.skip('a non-fixture local order is inside the sweep window; not sweeping real orders'); return; }
      assert.deepEqual(new Set(candidates), new Set([abandoned.parent, uncertain.parent]), 'only orders older than 30 minutes and placed after the start date');
      const before = await balance();
      const result = await closure.runExpirySweep(db, { client: closure.reconciliationClient(client), finalize: finalizePaidServiceOrder, policy: proposed, logger: { error() {} } });
      const states = Object.fromEntries(result.processed.map(row => [row.parent_order_id, row.state]));
      assert.equal(states[abandoned.parent], 'expired');
      assert.equal(states[uncertain.parent], 'closing', 'uncertain payment: order kept open, retried later');
      assert.equal((await orderState(uncertain.parent)).status, 'pending_payment');
      assert.equal(await reservation(uncertain.parent), 'reserved', 'coins stay reserved while the payment is uncertain');
      assert.equal(await balance(), before + 50, 'only the abandoned order returns its coins');
      assert.equal(await closureState(recent.parent), undefined);
      assert.equal(await closureState(historical.parent), undefined, 'historical orders are never swept');
      const repeat = await closure.runExpirySweep(db, { client: closure.reconciliationClient(client), finalize: finalizePaidServiceOrder, policy: proposed, logger: { error() {} } });
      assert.ok(!repeat.processed.some(row => row.parent_order_id === abandoned.parent), 'an expired order is not processed again');
      assert.equal(await balance(), before + 50, 'released exactly once');
    });

    await t.test('read-only unpaid-order report', async () => {
      const report = await closure.unpaidReport(db);
      assert.equal(report.policy.enabled, true);
      assert.ok(report.orders.every(row => !('user_id' in row) && !('email' in row)), 'no personal data');
      assert.ok(report.orders.some(row => row.closure?.state === 'review'));
    });
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (parents.length) {
      await q('DELETE FROM service_payment_closures WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM service_order_events WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM service_invoices WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM service_wallet_reservations WHERE parent_order_id IN (?)', [parents]);
      await q('DELETE FROM razorpay_orders WHERE ref_id IN (?)', [parents]);
      await q('DELETE FROM service_orders WHERE parent_order_id IN (?)', [parents]);
    }
    await q("DELETE FROM service_manager_audit_logs WHERE actor_id=? AND entity_type='orders'", [user]);
    await q('DELETE FROM wallet_transactions WHERE user_id=?', [user]);
    await q('DELETE FROM customer_wallet WHERE user_id=?', [user]);
    await q('DELETE FROM customer WHERE user_id=?', [user]);
    await db.end();
  }
});
