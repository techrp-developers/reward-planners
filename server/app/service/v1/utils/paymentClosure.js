// Safe closure of unpaid service orders (abandoned payment expiry and manager cancellation).
//
// A Razorpay order cannot be cancelled: once created it stays payable, and its amount already
// deducts the coins reserved at Place Order. So an unpaid parent order is closed in three steps:
//   1. claim    lock the parent, record a 'closing' row in service_payment_closures. From now on
//               create-order refuses new or reused payment attempts (SERVICE_PAYMENT_CLOSED).
//   2. reconcile ask Razorpay for every payment on every Razorpay order of the parent. Captured
//               (matching amount) -> the order is finalised as paid, never expired. Authorized /
//               created / recent attempt / API error -> uncertain, retried later (never treated as
//               failed). Captured with a different amount or refunded -> manual review.
//   3. close    only when Razorpay shows nothing payable in progress: re-lock, re-check unpaid,
//               cancel the items, release the coin reservation exactly once, state 'expired'.
// A payment captured after closing (late callback) goes through latePaymentGate() inside the
// normal finaliser: for an expired order it re-reserves the same coins and reopens the order
// (or, if that is not possible, keeps it closed and flags it for review/refund). Nothing is
// deleted; every step writes service_order_events.
const M = require('./serviceMoney');
const { pricingPresentationReady } = require('./serviceReadinessSchema');
const { bookingSchemaReady } = require('./serviceBookingSchema');
const { liveBlocked } = require('../../../../utils/razorpayModeGuard');

/**
 * Reconciliation client for the real Razorpay SDK. Outside production with live keys it never
 * calls Razorpay (local/staging must not use live credentials, even read-only): fetches fail with
 * RAZORPAY_LIVE_BLOCKED, which reconciliation reports as 'unknown', and closing is refused before
 * anything is claimed.
 */
function reconciliationClient(client, env = process.env) {
  if (!liveBlocked(env)) return client;
  const blocked = async () => { throw Object.assign(new Error('Razorpay live keys are not used outside production.'), { code: 'RAZORPAY_LIVE_BLOCKED' }); };
  return { liveBlocked: true, orders: { fetchPayments: blocked } };
}

const CLOSED_FOR_PAYMENT = ['closing', 'expired', 'review'];

/** Expiry policy from the environment. Automatic expiry runs only when fully configured. */
function expiryPolicy(env = process.env) {
  const problems = [];
  const enabled = env.SERVICE_UNPAID_EXPIRY_ENABLED === 'true';
  const minutes = Number(env.SERVICE_UNPAID_EXPIRY_MINUTES);
  const validMinutes = Number.isSafeInteger(minutes) && minutes >= 15 && minutes <= 60 * 24 * 30;
  if (enabled && !validMinutes) problems.push('SERVICE_UNPAID_EXPIRY_MINUTES must be a whole number of minutes from 15 to 43200 (approved business policy).');
  const from = env.SERVICE_UNPAID_EXPIRY_FROM ? new Date(env.SERVICE_UNPAID_EXPIRY_FROM) : null;
  if (enabled && (!from || Number.isNaN(from.getTime()))) problems.push('SERVICE_UNPAID_EXPIRY_FROM must be an ISO date-time; older orders are only closed after manual review.');
  const grace = Number(env.SERVICE_UNPAID_PAYMENT_GRACE_MINUTES || 30);
  const maxAttempts = Number(env.SERVICE_UNPAID_RECONCILE_MAX_ATTEMPTS || 12);
  const latePolicy = env.SERVICE_LATE_PAYMENT_POLICY === 'review' ? 'review' : 'reopen';
  return {
    enabled: enabled && !problems.length, requested: enabled, problems,
    minutes: validMinutes ? minutes : null, from: from && !Number.isNaN(from.getTime()) ? from : null,
    graceMinutes: Number.isSafeInteger(grace) && grace >= 0 ? grace : 30,
    maxAttempts: Number.isSafeInteger(maxAttempts) && maxAttempts > 0 ? maxAttempts : 12,
    latePolicy,
  };
}

const toDate = value => (value instanceof Date ? value : new Date(String(value).replace(' ', 'T')));
/** Derived expiry time of a parent order (null when automatic expiry does not apply to it). */
function expiresAt(createdAt, policy = expiryPolicy()) {
  if (!policy.minutes || !policy.from || !createdAt) return null;
  const created = toDate(createdAt);
  if (Number.isNaN(created.getTime()) || created < policy.from) return null;
  return new Date(created.getTime() + policy.minutes * 60000);
}

async function event(conn, parentOrderId, type, { actorType = 'system', actorId = null, metadata = {} } = {}) {
  if (!(await bookingSchemaReady(conn))) return;
  await conn.execute('INSERT INTO service_order_events (parent_order_id,event_type,actor_type,actor_id,metadata) VALUES (?,?,?,?,?)',
    [parentOrderId, type, actorType, actorId, JSON.stringify(metadata)]);
}

async function transaction(db, work) {
  const conn = await db.getConnection();
  try { await conn.beginTransaction(); const result = await work(conn); await conn.commit(); return result; }
  catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}

/**
 * create-order guard (call inside the transaction that locked the parent's service_orders rows).
 * Refuses new and reused payment attempts once the order is being closed, closed or past its
 * expiry time.
 */
async function assertPaymentOpen(conn, parentOrderId, orders, policy = expiryPolicy()) {
  if (!(await pricingPresentationReady(conn))) return;
  const [[closure]] = await conn.execute('SELECT state FROM service_payment_closures WHERE parent_order_id=?', [parentOrderId]);
  if (closure && CLOSED_FOR_PAYMENT.includes(closure.state)) {
    throw M.failure('This order is no longer open for payment. Please place a new order.', 'SERVICE_PAYMENT_CLOSED', 409);
  }
  if (policy.enabled) {
    const created = orders.map(order => order.created_at).filter(Boolean).sort()[0];
    const expiry = expiresAt(created, policy);
    if (expiry && expiry <= new Date()) throw M.failure('The payment time for this order has ended. Please place a new order.', 'SERVICE_ORDER_EXPIRED', 409);
  }
}

const mask = id => (id ? `${String(id).slice(0, 10)}…` : null);
/**
 * Razorpay view of every payment attempt for the parent. Never throws for provider errors:
 * an unreachable provider is 'unknown' (uncertain), never a confirmed failure.
 */
async function reconcileRazorpay(db, parentOrderId, client, policy = expiryPolicy(), now = new Date()) {
  const [orders] = await db.execute("SELECT razorpay_order_id, amount, status, created_at FROM razorpay_orders WHERE ref_id=? AND module='service' ORDER BY id", [parentOrderId]);
  const result = { outcome: 'unpaid', payment: null, checked_at: now.toISOString(), razorpay_orders: [] };
  if (!orders.length) return result;
  let inProgress = false, review = null;
  for (const order of orders) {
    const created = toDate(order.created_at);
    if (!Number.isNaN(created.getTime()) && now - created < policy.graceMinutes * 60000) inProgress = true;
    let payments;
    try {
      const response = await client.orders.fetchPayments(order.razorpay_order_id);
      payments = Array.isArray(response?.items) ? response.items : [];
    } catch (error) {
      return { ...result, outcome: 'unknown', error: String(error?.error?.code || error.code || error.message || 'RAZORPAY_UNAVAILABLE').slice(0, 120) };
    }
    const expected = M.paise(order.amount);
    const seen = [];
    for (const payment of payments) {
      seen.push({ id: mask(payment.id), status: payment.status, amount: payment.amount });
      if (payment.status === 'captured') {
        if (payment.currency === 'INR' && BigInt(payment.amount) === expected && !result.payment) result.payment = { id: payment.id, order_id: order.razorpay_order_id };
        else if (!(payment.currency === 'INR' && BigInt(payment.amount) === expected)) review = 'captured_amount_mismatch';
      } else if (payment.status === 'refunded') review = review || 'refunded_payment_on_unpaid_order';
      else if (payment.status !== 'failed') inProgress = true; // created / authorized / pending
    }
    result.razorpay_orders.push({ razorpay_order_id: mask(order.razorpay_order_id), local_status: order.status, payments: seen });
  }
  if (result.payment) return { ...result, outcome: 'paid' };
  if (review) return { ...result, outcome: 'review', review_reason: review };
  if (inProgress) return { ...result, outcome: 'in_progress' };
  return result;
}

/**
 * Closes one unpaid parent order safely. reason: 'expiry' (cron) or 'manager_cancel'.
 * Returns { state, ... }; safe to call repeatedly (every step is idempotent).
 */
async function closeUnpaidParent(db, parentOrderId, { reason = 'expiry', actor = null, client, policy = expiryPolicy(), now = new Date(), finalize } = {}) {
  if (!['expiry', 'manager_cancel'].includes(reason)) throw M.failure('Unknown closure reason.', 'INVALID_CLOSURE_REASON', 400);
  if (!(await pricingPresentationReady(db))) throw M.failure('Migration 20261205_01 is required before unpaid orders can be closed.', 'SERVICE_CLOSURE_SCHEMA_REQUIRED', 503);
  if (!client) throw M.failure('A Razorpay client is required for reconciliation.', 'SERVICE_CLOSURE_CONFIG', 503);
  if (client.liveBlocked) {
    const [[attempts]] = await db.execute("SELECT COUNT(*) n FROM razorpay_orders WHERE ref_id=? AND module='service'", [parentOrderId]);
    if (Number(attempts.n)) throw M.failure('Razorpay cannot be checked in this environment (live keys outside production). Close this order where its payments can be reconciled.', 'RAZORPAY_LIVE_BLOCKED', 503);
  }
  const actorType = reason === 'manager_cancel' ? 'manager' : 'system';

  // 1. claim
  const claim = await transaction(db, async conn => {
    const [rows] = await conn.execute('SELECT id,user_id,status,payment_status,reward_coins_used,created_at FROM service_orders WHERE parent_order_id=? FOR UPDATE', [parentOrderId]);
    if (!rows.length) throw M.failure('Service order not found.', 'SERVICE_ORDER_NOT_FOUND', 404);
    const [[closure]] = await conn.execute('SELECT * FROM service_payment_closures WHERE parent_order_id=? FOR UPDATE', [parentOrderId]);
    if (rows.some(row => row.payment_status === 'paid')) return { skip: true, state: 'paid' };
    if (closure && closure.state !== 'closing') return { skip: true, state: closure.state };
    if (!rows.every(row => row.status === 'pending_payment')) return { skip: true, state: 'not_unpaid' };
    if (reason === 'expiry') {
      const expiry = expiresAt(rows.map(row => row.created_at).sort()[0], policy);
      if (!expiry || expiry > now) return { skip: true, state: 'not_expired' };
    }
    const coins = rows.reduce((sum, row) => sum + M.coins(row.reward_coins_used || 0), 0);
    if (closure) {
      await conn.execute('UPDATE service_payment_closures SET attempts=attempts+1 WHERE id=?', [closure.id]);
      return { id: closure.id, attempts: Number(closure.attempts) + 1, coins };
    }
    const [inserted] = await conn.execute("INSERT INTO service_payment_closures (parent_order_id,user_id,reason,state,requested_by,coins_reserved,attempts) VALUES (?,?,?,'closing',?,?,1)",
      [parentOrderId, rows[0].user_id, reason, actor, coins]);
    await event(conn, parentOrderId, 'payment_closing', { actorType, actorId: actor, metadata: { reason } });
    return { id: inserted.insertId, attempts: 1, coins };
  });
  if (claim.skip) return { state: claim.state, changed: false };

  // 2. reconcile (no transaction or lock held while calling the provider)
  const rec = await reconcileRazorpay(db, parentOrderId, client, policy, now);
  const saveRec = (conn, state, error = null) => conn.execute('UPDATE service_payment_closures SET state=?, reconciliation=?, last_error=?, resolved_at=IF(? IN (\'expired\',\'paid\'),NOW(),resolved_at) WHERE id=?',
    [state, JSON.stringify(rec), error, state, claim.id]);

  if (rec.outcome === 'paid') {
    if (typeof finalize !== 'function') throw M.failure('A finaliser is required to settle a recovered payment.', 'SERVICE_CLOSURE_CONFIG', 503);
    const affected = await transaction(db, async conn => {
      const done = await finalize({ conn, parentOrderId, paymentId: rec.payment.id, razorpayOrderId: rec.payment.order_id, rawResponse: { source: 'reconciliation', checked_at: rec.checked_at } });
      await saveRec(conn, 'paid');
      await event(conn, parentOrderId, 'payment_recovered', { actorType, actorId: actor, metadata: { source: 'reconciliation' } });
      return done;
    });
    return { state: 'paid', changed: true, recovered: true, affected, parent_order_id: parentOrderId };
  }
  if (rec.outcome !== 'unpaid') {
    const review = rec.outcome === 'review' || claim.attempts >= policy.maxAttempts;
    await transaction(db, conn => saveRec(conn, review ? 'review' : 'closing', String(rec.review_reason || rec.error || rec.outcome).slice(0, 255)));
    return { state: review ? 'review' : 'closing', changed: false, retry: !review, outcome: rec.outcome };
  }

  // 3. close: re-check under lock; a webhook may have finalised the order meanwhile.
  return transaction(db, async conn => {
    const [rows] = await conn.execute('SELECT id,status,payment_status FROM service_orders WHERE parent_order_id=? FOR UPDATE', [parentOrderId]);
    const [[closure]] = await conn.execute('SELECT state FROM service_payment_closures WHERE id=? FOR UPDATE', [claim.id]);
    if (closure.state !== 'closing' || rows.some(row => row.payment_status === 'paid') || !rows.every(row => row.status === 'pending_payment')) {
      if (closure.state === 'closing') await saveRec(conn, rows.some(row => row.payment_status === 'paid') ? 'paid' : 'review', 'order changed during closure');
      return { state: closure.state === 'closing' ? 'changed' : closure.state, changed: false };
    }
    await conn.execute("UPDATE service_orders SET status='cancelled', cancelled_at=NOW() WHERE parent_order_id=? AND status='pending_payment' AND COALESCE(payment_status,'pending')<>'paid'", [parentOrderId]);
    const { releaseServiceCoins } = require('../../../../services/rewards/serviceWalletService');
    const released = await releaseServiceCoins(conn, parentOrderId);
    await conn.execute('UPDATE service_payment_closures SET coins_released=? WHERE id=?', [released ? 1 : 0, claim.id]);
    await saveRec(conn, 'expired');
    await event(conn, parentOrderId, reason === 'expiry' ? 'payment_expired' : 'unpaid_order_cancelled', { actorType, actorId: actor, metadata: { coins_released: released ? claim.coins : 0 } });
    // A "payment incomplete" reminder for this order no longer applies.
    const { resolvePaymentReminder } = require('../../../../services/Todo/checkoutAbandonment');
    await resolvePaymentReminder(conn, 'service', parentOrderId, reason === 'expiry' ? 'expired' : 'cancelled');
    return { state: 'expired', changed: true, coins_released: released ? claim.coins : 0, parent_order_id: parentOrderId };
  });
}

/**
 * Called by finalizePaidServiceOrder (inside its transaction) before anything is written.
 * Returns null for a normal open order, { proceed:true } when a late payment reopened an
 * expired order, or { proceed:false } when the payment must be reviewed (order stays closed).
 */
async function latePaymentGate(conn, parentOrderId, { paymentId = null, policy = expiryPolicy() } = {}) {
  if (!(await pricingPresentationReady(conn))) return null;
  const [rows] = await conn.execute('SELECT id,user_id,status,payment_status,reward_coins_used FROM service_orders WHERE parent_order_id=? FOR UPDATE', [parentOrderId]);
  if (!rows.length || rows.some(row => row.payment_status === 'paid')) return null;
  const [[closure]] = await conn.execute('SELECT * FROM service_payment_closures WHERE parent_order_id=? FOR UPDATE', [parentOrderId]);
  if (!rows.every(row => row.status === 'cancelled')) {
    // Paid while being closed: the closure ends as paid; the order is finalised normally.
    if (['closing', 'review'].includes(closure?.state)) await conn.execute("UPDATE service_payment_closures SET state='paid', late_payment_id=?, resolved_at=NOW() WHERE id=?", [paymentId, closure.id]);
    return null;
  }
  if (!paymentId) return { proceed: false, review: true, reason: 'closed_order' }; // zero-payable on a closed order

  const coins = rows.reduce((sum, row) => sum + M.coins(row.reward_coins_used || 0), 0);
  let reason = null;
  if (!closure || closure.reason !== 'expiry') reason = 'order_was_cancelled';
  else if (policy.latePolicy !== 'reopen') reason = 'late_payment_policy_review';
  else if (coins > 0) {
    // The payment was made at the price with coins: take the same coins again, exactly once.
    const [[reservation]] = await conn.execute('SELECT id,user_id,coins,status FROM service_wallet_reservations WHERE parent_order_id=? FOR UPDATE', [parentOrderId]);
    if (!reservation) reason = 'coins_without_reservation';
    else if (reservation.status === 'released') {
      try {
        await require('../../../../services/rewards/serviceLedger').assertServiceSettlementReady(conn);
        const [taken] = await conn.execute('UPDATE customer_wallet SET balance=balance-? WHERE user_id=? AND balance>=?', [reservation.coins, reservation.user_id, reservation.coins]);
        if (taken.affectedRows !== 1) reason = 'insufficient_wallet_balance';
        else await conn.execute("UPDATE service_wallet_reservations SET status='reserved', released_at=NULL WHERE id=? AND status='released'", [reservation.id]);
      } catch (error) { reason = error.code === 'SERVICE_SETTLEMENT_DISABLED' ? 'wallet_settlement_disabled' : 'wallet_unavailable'; }
    } else if (reservation.status !== 'reserved') reason = `reservation_${reservation.status}`;
  }

  let closureId = closure?.id;
  if (!closureId) {
    const [inserted] = await conn.execute("INSERT INTO service_payment_closures (parent_order_id,user_id,reason,state,coins_reserved) VALUES (?,?,'late_payment','review',?)", [parentOrderId, rows[0].user_id, coins]);
    closureId = inserted.insertId;
  }
  if (!reason) {
    await conn.execute("UPDATE service_orders SET status='pending_payment', cancelled_at=NULL WHERE parent_order_id=? AND status='cancelled'", [parentOrderId]);
    await conn.execute("UPDATE service_payment_closures SET state='reopened', late_payment_id=?, coins_released=0, resolved_at=NOW() WHERE id=?", [paymentId, closureId]);
    await event(conn, parentOrderId, 'late_payment_accepted', { metadata: { coins_reclaimed: coins } });
    return { proceed: true, reopened: true };
  }
  await conn.execute("UPDATE service_payment_closures SET state='review', late_payment_id=?, last_error=? WHERE id=?", [paymentId, reason, closureId]);
  await event(conn, parentOrderId, 'late_payment_review', { metadata: { reason } });
  return { proceed: false, review: true, reason };
}

/** Current closure row (or null) for API responses. */
async function closureFor(conn, parentOrderId) {
  if (!(await pricingPresentationReady(conn))) return null;
  const [[row]] = await conn.execute('SELECT state, reason, late_payment_id, last_error FROM service_payment_closures WHERE parent_order_id=?', [parentOrderId]);
  return row || null;
}

/**
 * Unpaid parents eligible for automatic expiry (created after SERVICE_UNPAID_EXPIRY_FROM and
 * past their expiry time), plus closures still being retried.
 */
async function expiryCandidates(db, policy = expiryPolicy(), now = new Date(), limit = 25) {
  if (!policy.enabled) return [];
  const cutoff = new Date(now.getTime() - policy.minutes * 60000);
  const [rows] = await db.query(`SELECT so.parent_order_id FROM service_orders so
      LEFT JOIN service_payment_closures c ON c.parent_order_id=so.parent_order_id
    WHERE so.parent_order_id IS NOT NULL AND (c.id IS NULL OR c.state='closing')
    GROUP BY so.parent_order_id
    HAVING SUM(so.status<>'pending_payment')=0 AND SUM(COALESCE(so.payment_status,'pending')='paid')=0
       AND MIN(so.created_at) >= ? AND MIN(so.created_at) <= ?
    ORDER BY MIN(so.created_at) LIMIT ?`, [policy.from, cutoff, limit]);
  return rows.map(row => row.parent_order_id);
}

/**
 * Read-only list of unpaid parent orders and closures for the manager dashboard. No provider
 * call and no personal data (order reference, amounts, coins, local payment-attempt status).
 */
async function unpaidReport(db, policy = expiryPolicy(), now = new Date()) {
  const ready = await pricingPresentationReady(db);
  const [rows] = await db.query(`SELECT so.parent_order_id, MIN(so.order_ref) AS order_ref, MIN(so.created_at) AS created_at, COUNT(*) AS items,
      SUM(so.price) AS gross, SUM(so.reward_coins_used) AS coins, GROUP_CONCAT(DISTINCT so.status) AS statuses, GROUP_CONCAT(DISTINCT COALESCE(so.payment_status,'pending')) AS payment_statuses,
      (SELECT r.status FROM service_wallet_reservations r WHERE r.parent_order_id=so.parent_order_id) AS reservation,
      (SELECT GROUP_CONCAT(z.status ORDER BY z.id) FROM razorpay_orders z WHERE z.ref_id=so.parent_order_id AND z.module='service') AS payment_attempts
      ${ready ? ', MAX(c.state) AS closure_state, MAX(c.reason) AS closure_reason, MAX(c.last_error) AS closure_note, MAX(c.attempts) AS closure_attempts' : ''}
    FROM service_orders so ${ready ? 'LEFT JOIN service_payment_closures c ON c.parent_order_id=so.parent_order_id' : ''}
    WHERE so.parent_order_id IS NOT NULL
    GROUP BY so.parent_order_id
    HAVING (SUM(so.status<>'pending_payment')=0 AND SUM(COALESCE(so.payment_status,'pending')='paid')=0)${ready ? " OR MAX(c.state) IN ('closing','review')" : ''}
    ORDER BY MIN(so.created_at) DESC LIMIT 500`);
  const list = rows.map(row => {
    const expiry = expiresAt(row.created_at, policy);
    return { parent_order_id: row.parent_order_id, order_ref: row.order_ref, created_at: row.created_at, items: Number(row.items),
      payable: M.decimal(M.paise(String(row.gross || 0)) - BigInt(Number(row.coins || 0)) * 100n), coins_used: Number(row.coins || 0),
      reservation: row.reservation || null, payment_attempts: row.payment_attempts ? row.payment_attempts.split(',') : [],
      statuses: row.statuses, payment_statuses: row.payment_statuses,
      closure: row.closure_state ? { state: row.closure_state, reason: row.closure_reason, note: row.closure_note, attempts: Number(row.closure_attempts || 0) } : null,
      expires_at: expiry ? expiry.toISOString() : null, expired: Boolean(expiry && expiry <= now),
      automatic: Boolean(expiry), needs_manual_review: !expiry };
  });
  return {
    policy: { enabled: policy.enabled, requested: policy.requested, problems: policy.problems, minutes: policy.minutes, from: policy.from ? policy.from.toISOString() : null, late_payment_policy: policy.latePolicy, grace_minutes: policy.graceMinutes },
    schema_ready: ready,
    totals: { orders: list.length, coins_reserved: list.filter(row => row.reservation === 'reserved').reduce((sum, row) => sum + row.coins_used, 0), under_review: list.filter(row => row.closure?.state === 'review').length },
    orders: list,
  };
}

/** One sweep of the scheduled job. */
async function runExpirySweep(db, { client, finalize, policy = expiryPolicy(), now = new Date(), limit = 25, logger = console } = {}) {
  if (!policy.enabled) return { enabled: false, problems: policy.problems, processed: [] };
  const processed = [];
  for (const parentOrderId of await expiryCandidates(db, policy, now, limit)) {
    try { processed.push({ parent_order_id: parentOrderId, ...(await closeUnpaidParent(db, parentOrderId, { reason: 'expiry', client, policy, now, finalize })) }); }
    catch (error) { logger.error?.(`[service unpaid expiry] ${mask(parentOrderId)} failed: ${error.code || error.message}`); processed.push({ parent_order_id: parentOrderId, state: 'error', error: error.code || 'ERROR' }); }
  }
  return { enabled: true, processed };
}

module.exports = { reconciliationClient, expiryPolicy, expiresAt, assertPaymentOpen, reconcileRazorpay, closeUnpaidParent, latePaymentGate, closureFor, expiryCandidates, runExpirySweep, unpaidReport, CLOSED_FOR_PAYMENT };
