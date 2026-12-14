// Unit tests (no database): approved MRP, RP price, GST inclusive/exclusive, bill breakdown and
// the unpaid-order expiry policy. Run: npm run test:service-pricing-model
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Never open the shared MySQL pool from a unit test (keeps the process free of open handles).
const dbFile = require.resolve(path.join(__dirname, '../../../../config/database'));
require.cache[dbFile] = { id: dbFile, filename: dbFile, loaded: true, exports: {} };

const { resolveConfig, quoteLine } = require('../utils/servicePricing');
const { pricingFromConfig, validApprovedMrp } = require('../utils/catalogPricing');
const { buildBill, finalizeLines } = require('../utils/checkoutPricing');
const { allocateRedeemedCoins } = require('../utils/serviceRewards');
const { expiryPolicy, expiresAt, reconciliationClient, reconcileRazorpay, closeUnpaidParent } = require('../utils/paymentClosure');

const ON = { redemption_enabled: true, earning_enabled: true };
const OFF = { redemption_enabled: false, earning_enabled: false, unavailable_reason: 'Reward points are not available for services right now.' };
const rewards = { can_redeem_reward: 1, redemption_type: 'fixed', redemption_value: '50.00', can_earn_reward: 1, earn_reward_type: 'fixed', earn_reward_value: '15.00' };
const display = (variant, capability = ON, offer = null) => pricingFromConfig(resolveConfig({}, variant), offer, capability, { variantId: 1, serviceId: 1 }).price_display;

test('approved example: MRP ₹300, regular payable ₹300, RP price ₹250 from a genuine 50-coin redemption', () => {
  const d = display({ pricing_mode: 'legacy', price: '300.00', approved_mrp: '300.00', ...rewards });
  assert.equal(d.mrp, '300.00');
  assert.equal(d.mrp_source, 'approved_mrp');
  assert.equal(d.service_price, '300.00');
  assert.equal(d.has_strike_through, false, 'MRP equal to the price is not a discount');
  assert.equal(d.discount_percent, null);
  assert.equal(d.price_comparison.type, 'none');
  assert.equal(d.rp_price, '250.00');
  assert.equal(d.rp_redeem_coins, 50);
  assert.equal(d.rp_benefit, '50.00');
  assert.deepEqual({ type: d.rp_comparison.type, is_promotion: d.rp_comparison.is_promotion }, { type: 'conditional_reward_redemption', is_promotion: false });
  assert.equal(d.earn_coins, 15);
});

test('approved MRP above the price is an approved comparison, not a promotion; RP stays separate', () => {
  const d = display({ pricing_mode: 'legacy', price: '300.00', approved_mrp: '350.00', ...rewards });
  assert.equal(d.has_strike_through, true);
  assert.equal(d.discount_source, 'approved_mrp');
  assert.equal(d.discount_percent, 14);
  assert.deepEqual(d.price_comparison, { type: 'approved_mrp', compare_price: '350.00', sale_price: '300.00', saving: '50.00', is_promotion: false });
  assert.equal(d.rp_price, '250.00');
});

test('a live offer is the only promotional comparison and blocks redemption', () => {
  const d = display({ pricing_mode: 'legacy', price: '300.00', ...rewards }, ON, { price: '270.00' });
  assert.equal(d.price_comparison.type, 'promotional_offer');
  assert.equal(d.price_comparison.is_promotion, true);
  assert.equal(d.discount_source, 'offer');
  assert.equal(d.mrp, '300.00');
  assert.equal(d.service_price, '270.00');
  assert.equal(d.rp_available, false);
  assert.equal(d.rp_comparison, null);
});

test('an approved MRP below the regular payable is ignored (never shown)', () => {
  const config = resolveConfig({}, { pricing_mode: 'legacy', price: '300.00', approved_mrp: '280.00' });
  assert.equal(validApprovedMrp(config, quoteLine(config)), null);
  assert.equal(display({ pricing_mode: 'legacy', price: '300.00', approved_mrp: '280.00', ...rewards }).mrp_source, 'regular_price');
});

test('historical original_price is never promoted to MRP', () => {
  const d = display({ pricing_mode: 'legacy', price: '250.00', original_price: '350.00', ...rewards });
  assert.equal(d.mrp, '250.00');
  assert.equal(d.mrp_source, 'regular_price');
  assert.equal(d.has_strike_through, false);
});

test('wallet settlement disabled: no RP price, configured values only under configured', () => {
  const d = display({ pricing_mode: 'legacy', price: '300.00', approved_mrp: '300.00', ...rewards }, OFF);
  assert.equal(d.rp_available, false);
  assert.equal(d.rp_price, null);
  assert.equal(d.earn_coins, 0);
  assert.equal(d.rp_unavailable_reason, OFF.unavailable_reason);
  assert.deepEqual(d.configured, { rp_price: '250.00', rp_redeem_coins: 50, rp_benefit: '50.00', earn_coins: 15, approved_mrp: '300.00' });
});

test('GST-inclusive fixed price: 50 coins lower the payable by exactly ₹50; GST is back-calculated, never added twice', () => {
  const config = resolveConfig({}, { pricing_mode: 'fixed_price', price: '300.00', price_includes_gst: 1, gst_rate: '18.00', ...rewards });
  const none = quoteLine(config, { treatment: 'discount' });
  assert.equal(none.final_payable_amount, '300.00');
  assert.equal(none.taxable_amount, '254.24');
  assert.equal(none.gst_amount, '45.76');
  const rp = quoteLine(config, { redeemCoins: 50, treatment: 'discount' });
  assert.equal(rp.final_payable_amount, '250.00');
  assert.equal(rp.taxable_amount, '211.86');
  assert.equal(rp.gst_amount, '38.14');
  assert.equal(rp.tax_inclusive, true);
  const payment = quoteLine(config, { redeemCoins: 50, treatment: 'payment' });
  assert.equal(payment.final_payable_amount, '250.00');
  assert.equal(payment.gst_amount, '45.76', 'coins as a payment method do not reduce GST');
});

test('GST-exclusive fixed price: GST added once; discount treatment lowers taxable value (₹59 for 50 coins at 18%)', () => {
  const config = resolveConfig({}, { pricing_mode: 'fixed_price', price: '254.24', gst_rate: '18.00', ...rewards });
  const none = quoteLine(config, { treatment: 'discount' });
  assert.equal(none.final_payable_amount, '300.00');
  assert.equal(quoteLine(config, { redeemCoins: 50, treatment: 'discount' }).final_payable_amount, '241.00');
  assert.equal(quoteLine(config, { redeemCoins: 50, treatment: 'payment' }).final_payable_amount, '250.00');
});

test('fixed government fee and follow-up fee are added once and shown in the bill', () => {
  const config = resolveConfig({}, { pricing_mode: 'fixed_price', price: '300.00', price_includes_gst: 1, gst_rate: '18.00', govt_fee_type: 'fixed', govt_fee: '107.00', follow_up_fee_type: 'at_actual', ...rewards });
  const q = quoteLine(config, { treatment: 'discount' });
  assert.equal(q.final_payable_amount, '407.00');
  assert.equal(q.has_additional_fees, true);
  assert.match(q.additional_fee_notice, /Follow-up fees/);
});

test('bill: partial redemption across two lines, legacy line reported as missing GST configuration', () => {
  const fixed = resolveConfig({}, { pricing_mode: 'fixed_price', price: '300.00', price_includes_gst: 1, gst_rate: '18.00', ...rewards });
  const q = quoteLine(fixed, { treatment: 'discount' });
  const items = [
    { variant_id: 1, service_name: 'Inclusive service', pricing_config: fixed, price: Number(q.payable_without_redemption), regular_price: 300, rewards: q.rewards, quantity: 1 },
    { variant_id: 2, service_name: 'Legacy service', price: 250, rewards: { max_redeem_coins: 50, earn_coins: 0 }, quantity: 1 },
  ];
  const allocation = allocateRedeemedCoins(items, 70, 70); // wallet has 70 of the 100 allowed
  allocation.items.forEach((line, i) => { items[i].redeem_coins = line.redeem_coins; items[i].final_price = line.final_price; });
  process.env.SERVICE_REDEMPTION_TAX_TREATMENT = 'discount';
  finalizeLines(items);
  const bill = buildBill(items, { supplierState: 'Maharashtra', customerState: 'Maharashtra' });
  assert.equal(bill.totals.service_price, '550.00');
  assert.equal(bill.totals.rp_coins, 70);
  assert.equal(bill.totals.rp_benefit, '70.00');
  assert.equal(bill.totals.final_payable, '480.00');
  assert.equal(bill.lines[0].cgst_amount, '19.07');
  assert.equal(bill.lines[0].sgst_amount, '19.07');
  assert.equal(bill.tax_complete, false);
  assert.equal(bill.missing_tax_configuration.length, 1);
  assert.equal(bill.missing_tax_configuration[0].variant_id, 2);
  assert.equal(bill.rp_is_promotion, false);
});

test('bill shows approved MRP, MRP saving and earn coins; earn coins only while earning is enabled', () => {
  const { customerBill } = require('../utils/customerCheckoutPricing');
  const variant = { pricing_mode: 'fixed_price', price: '300.00', price_includes_gst: 1, gst_rate: '18.00', approved_mrp: '400.00', ...rewards };
  const fixed = resolveConfig({}, variant);
  const q = quoteLine(fixed, { treatment: 'discount' });
  const lines = () => [
    { variant_id: 1, service_name: 'Inclusive service', pricing_config: fixed, price: Number(q.payable_without_redemption), regular_price: 300, rewards: q.rewards, quantity: 1,
      customer_pricing: { price_display: display(variant) } },
    { variant_id: 2, service_name: 'Legacy service', price: 250, rewards: { max_redeem_coins: 0, earn_coins: 0 }, quantity: 1 },
  ];
  process.env.SERVICE_REDEMPTION_TAX_TREATMENT = 'discount';
  const on = customerBill(lines(), ON);
  assert.equal(on.lines[0].mrp, '400.00');
  assert.equal(on.lines[0].mrp_saving, '100.00');
  assert.equal(on.lines[1].mrp, null, 'no approved MRP: nothing is invented');
  assert.equal(on.totals.service_price, '550.00');
  assert.equal(on.totals.mrp, '650.00', 'lines without an MRP count at their service price');
  assert.equal(on.totals.mrp_saving, '100.00');
  assert.equal(on.totals.earn_coins_configured, 15);
  assert.equal(on.totals.earn_coins, 15);
  assert.equal(on.earning_enabled, true);
  const off = customerBill(lines(), OFF);
  assert.equal(off.totals.earn_coins, 0, 'earning is not promised while service settlement is disabled');
  assert.equal(off.totals.earn_coins_configured, 15);
  assert.equal(off.earning_enabled, false);
  const noMrp = customerBill(lines().map(line => ({ ...line, customer_pricing: undefined })), ON);
  assert.equal(noMrp.totals.mrp, null);
  assert.equal(noMrp.totals.mrp_saving, null);
});

test('expiry policy: off by default, requires approved minutes and a start date; older orders are never automatic', () => {
  assert.equal(expiryPolicy({}).enabled, false);
  const incomplete = expiryPolicy({ SERVICE_UNPAID_EXPIRY_ENABLED: 'true' });
  assert.equal(incomplete.enabled, false);
  assert.equal(incomplete.problems.length, 2);
  const policy = expiryPolicy({ SERVICE_UNPAID_EXPIRY_ENABLED: 'true', SERVICE_UNPAID_EXPIRY_MINUTES: '120', SERVICE_UNPAID_EXPIRY_FROM: '2026-12-05T00:00:00+05:30' });
  assert.equal(policy.enabled, true);
  assert.equal(policy.latePolicy, 'reopen');
  assert.equal(expiresAt('2026-10-12 11:53:18', policy), null, 'historical order: manual review only');
  assert.equal(expiresAt('2026-12-06T10:00:00+05:30', policy).toISOString(), '2026-12-06T06:30:00.000Z');
});

test('reconciliation never calls Razorpay with live keys outside production; closing is refused before any claim', async () => {
  let calls = 0;
  const real = { orders: { fetchPayments: async () => { calls += 1; return { items: [] }; } } };
  const live = { RAZOR_API_KEY: 'rzp_live_x', NODE_ENV: 'development' };
  assert.equal(reconciliationClient(real, { RAZOR_API_KEY: 'rzp_test_x', NODE_ENV: 'development' }), real);
  assert.equal(reconciliationClient(real, { ...live, NODE_ENV: 'production' }), real);
  const guarded = reconciliationClient(real, live);
  assert.equal(guarded.liveBlocked, true);
  const writes = [];
  const db = { execute: async (sql) => { writes.push(sql); return /COUNT/.test(sql) ? [[{ n: 1 }]] : [[{ razorpay_order_id: 'order_TEST1234', amount: '300.00', status: 'created', created_at: new Date(0) }]]; } };
  const result = await reconcileRazorpay(db, 'parent', guarded);
  assert.equal(result.outcome, 'unknown');
  assert.equal(result.error, 'RAZORPAY_LIVE_BLOCKED');
  assert.equal(calls, 0, 'the live account is never called');
  require('../utils/serviceReadinessSchema').resetPricingPresentationCache();
  await assert.rejects(closeUnpaidParent({ ...db, query: async (_sql, [names]) => [names.map(name => ({ name }))], getConnection: async () => { throw new Error('must not claim'); } }, 'parent', { reason: 'manager_cancel', client: guarded }),
    error => error.code === 'RAZORPAY_LIVE_BLOCKED');
  assert.equal(writes.some(sql => /INSERT|UPDATE/i.test(sql)), false, 'nothing is written');
});
