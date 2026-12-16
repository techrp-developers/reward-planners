// Zero-payable settlement: an order whose payable is exactly ₹0.00 (fully covered by reward
// coins) is confirmed without a Razorpay order and without a payment id.
//
// Gates (all must hold; nothing is written otherwise):
//   SERVICE_ZERO_PAYABLE_ENABLED=true        (business approval switch, off by default)
//   service wallet settlement ready           (coins are consumed by the same ledger)
//   the caller owns every line, every line is pending_payment and unpaid
//   the server-computed payable (price - coins, in paise) is exactly 0
//   every service/variant is still active
// Exactly once: the lines are locked FOR UPDATE and finalizePaidServiceOrder only moves
// pending_payment rows; a repeated call after success returns already_settled.
const M = require('./serviceMoney');
const { zeroPayableEnabled } = require('./serviceReadinessSchema');
const { finalizePaidServiceOrder } = require('./paymentFinalizer');
const { bookingSchemaReady } = require('./serviceBookingSchema');

const fail = (message, code, status) => M.failure(message, code, status);

/**
 * Runs inside the caller's transaction. Returns { settled, already_settled, payable }.
 * Throws a coded error (status 4xx/503) when settlement is not allowed.
 */
async function settleZeroPayable(conn, { parentOrderId, userId }) {
  if (!zeroPayableEnabled()) throw fail('Zero-payable settlement is not enabled.', 'SERVICE_ZERO_PAYABLE_DISABLED', 503);
  const { assertServiceSettlementReady } = require('../../../../services/rewards/serviceLedger');
  await assertServiceSettlementReady(conn);
  if (!parentOrderId) throw fail('parent_order_id required', 'VALIDATION_ERROR', 400);

  const [orders] = await conn.execute(
    `SELECT so.id, so.user_id, so.price, so.reward_coins_used, so.status, so.payment_status,
            v.status AS variant_status, s.status AS service_status
       FROM service_orders so
       LEFT JOIN service_variants v ON v.id = so.variant_id
       LEFT JOIN services s ON s.id = so.service_id
      WHERE so.parent_order_id = ?
      FOR UPDATE`,
    [parentOrderId],
  );
  if (!orders.length || orders.some(order => Number(order.user_id) !== Number(userId))) throw fail('Order not found', 'SERVICE_ORDER_NOT_FOUND', 404);
  if (orders.every(order => order.payment_status === 'paid')) return { settled: false, already_settled: true, payable: '0.00' };
  if (orders.some(order => order.payment_status === 'paid' || order.status !== 'pending_payment')) throw fail('Order is not payable', 'SERVICE_ORDER_NOT_PAYABLE', 409);

  const payable = orders.reduce((sum, order) => sum + M.paise(M.payable(order.price, order.reward_coins_used || 0)), 0n);
  if (payable !== 0n) throw fail(`This order has ₹${M.decimal(payable)} to pay. Use the normal payment flow.`, 'SERVICE_PAYABLE_NOT_ZERO', 409);
  if (orders.some(order => Number(order.variant_status) !== 1 || Number(order.service_status) !== 1)) throw fail('A service in this order is no longer available.', 'SERVICE_UNAVAILABLE', 409);

  // An open Razorpay order for this parent would mean a payable amount was quoted earlier.
  const [[open]] = await conn.execute("SELECT id FROM razorpay_orders WHERE ref_id=? AND module='service' AND status IN ('created','pending') LIMIT 1", [parentOrderId]);
  if (open) throw fail('A payment is already open for this order. Complete or wait for it instead.', 'SERVICE_PAYMENT_IN_PROGRESS', 409);

  // No Razorpay order, no payment id: payment_method records how it was settled.
  const affected = await finalizePaidServiceOrder({ conn, parentOrderId, paymentId: null, razorpayOrderId: null, rawResponse: null });
  if (!affected) return { settled: false, already_settled: true, payable: '0.00' };
  await conn.execute("UPDATE service_orders SET payment_method='zero_payable' WHERE parent_order_id=? AND payment_status='paid' AND payment_id IS NULL", [parentOrderId]);
  if (await bookingSchemaReady(conn)) {
    await conn.execute("INSERT INTO service_order_events (parent_order_id,event_type,actor_type,metadata) VALUES (?,'zero_payable_settled','customer',?)", [parentOrderId, JSON.stringify({ lines: orders.length })]);
  }
  return { settled: true, already_settled: false, payable: '0.00' };
}

module.exports = { settleZeroPayable };
