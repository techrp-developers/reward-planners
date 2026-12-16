const test = require('node:test');
const assert = require('node:assert/strict');
const { quoteLine, splitGst, resolveConfig, catalogueFields } = require('../utils/servicePricing');
const { allocateRedeemedCoins } = require('../utils/serviceRewards');
const { finalizeLines, pricingSummary } = require('../utils/checkoutPricing');

const fixed = (price, redeem, earn, extra = {}) => resolveConfig(
  { pricing_mode: 'fixed_price', gst_rate: '18.00', hsn_sac: '998232' },
  { price, can_redeem_reward: redeem > 0 ? 1 : 0, redemption_type: 'fixed', redemption_value: String(redeem),
    can_earn_reward: earn > 0 ? 1 : 0, earn_reward_type: 'fixed', earn_reward_value: String(earn), ...extra },
);
const IT002 = fixed('900.00', 300, 60);
const DP001 = fixed('140.00', 20, 10, { govt_fee_type: 'fixed', govt_fee: '109.00' });
const JP028 = fixed('12500.00', 500, 350, { govt_fee_type: 'at_actual', follow_up_fee_type: 'at_actual' });

test('IT002: full redemption 708.00, none 1062.00, reward gain 60', () => {
  const full = quoteLine(IT002, { redeemCoins: 300, treatment: 'discount' });
  assert.equal(full.taxable_amount, '600.00');
  assert.equal(full.gst_amount, '108.00');
  assert.equal(full.final_payable_amount, '708.00');
  assert.equal(full.order_price, '1008.00', 'order price = payable + redeemed coins');
  assert.equal(full.reward_gain, '60.00');
  assert.equal(full.payable_without_redemption, '1062.00');
  assert.equal(full.payable_with_max_redemption, '708.00');
  const none = quoteLine(IT002, { treatment: 'discount' });
  assert.equal(none.final_payable_amount, '1062.00');
});

test('IT002: partial redemption lowers taxable value proportionally', () => {
  const partial = quoteLine(IT002, { redeemCoins: 100, treatment: 'discount' });
  assert.equal(partial.taxable_amount, '800.00');
  assert.equal(partial.gst_amount, '144.00');
  assert.equal(partial.final_payable_amount, '944.00');
});

test('DP001: fixed government fee is added without GST', () => {
  const q = quoteLine(DP001, { redeemCoins: 20, treatment: 'discount' });
  assert.equal(q.gst_amount, '21.60');
  assert.equal(q.govt_fee, '109.00');
  assert.equal(q.final_payable_amount, '250.60');
});

test('government fee GST is applied only when flagged', () => {
  const taxed = resolveConfig({ pricing_mode: 'fixed_price', gst_rate: '18' }, { price: '100.00', govt_fee_type: 'fixed', govt_fee: '100.00', govt_fee_gst_applicable: 1 });
  assert.equal(quoteLine(taxed, { treatment: 'discount' }).final_payable_amount, '236.00');
});

test('JP028: At Actual fees are disclosed, never charged', () => {
  const q = quoteLine(JP028, { redeemCoins: 500, treatment: 'discount' });
  assert.equal(q.final_payable_amount, '14160.00');
  assert.equal(q.govt_fee, null);
  assert.equal(q.has_additional_fees, true);
  assert.match(q.additional_fee_notice, /actuals/);
});

test('GST rounds half-up to the paisa', () => {
  const q = quoteLine(fixed('845.00', 0, 0), { treatment: 'discount' });
  assert.equal(q.gst_amount, '152.10');
  const odd = quoteLine(fixed('0.05', 0, 0), { treatment: 'discount' });
  assert.equal(odd.gst_amount, '0.01'); // 0.009 -> 0.01
});

test('payment treatment taxes the full fee and lets coins pay part of the total', () => {
  const q = quoteLine(IT002, { redeemCoins: 300, treatment: 'payment' });
  assert.equal(q.taxable_amount, '900.00');
  assert.equal(q.gst_amount, '162.00');
  assert.equal(q.final_payable_amount, '762.00');
});

test('redemption above the eligible maximum is refused', () => {
  assert.throws(() => quoteLine(IT002, { redeemCoins: 301, treatment: 'discount' }), { code: 'SERVICE_REDEMPTION_LIMIT' });
});

test('insufficient wallet balance redeems only what the customer holds', () => {
  const item = { price: 1062, rewards: quoteLine(IT002, { treatment: 'discount' }).rewards, pricing_config: IT002 };
  const allocation = allocateRedeemedCoins([item], 300, 120);
  assert.equal(allocation.redeem_coins, 120);
});

test('offers disable redemption and price GST on the offer fee', () => {
  const q = quoteLine(IT002, { offerPrice: '800.00', treatment: 'discount' });
  assert.equal(q.max_reward_redemption, '0.00');
  assert.equal(q.promo_discount, '100.00');
  assert.equal(q.final_payable_amount, '944.00');
});

test('fractional reward gain is reported, coins stay whole', () => {
  const q = quoteLine(fixed('1000.00', 155, 84.5), { treatment: 'discount' });
  assert.equal(q.reward_gain, '84.50');
  assert.equal(q.reward_fraction_pending, true);
  assert.equal(q.reward_coins, 84);
});

test('legacy pricing is unchanged: price is final and coins deduct 1:1', () => {
  const legacy = resolveConfig({ pricing_mode: 'legacy' }, { price: '850.00', can_redeem_reward: 1, redemption_type: 'fixed', redemption_value: '200' });
  const q = quoteLine(legacy, { redeemCoins: 200 });
  assert.equal(q.final_payable_amount, '650.00');
  assert.equal(q.order_price, '850.00');
  assert.equal(q.gst_amount, null);
});

test('enquiry-only services cannot be quoted; catalogue shows no price', () => {
  const enquiry = resolveConfig({ pricing_mode: 'enquiry_only' }, { price: '0.00' });
  assert.throws(() => quoteLine(enquiry), { code: 'SERVICE_ENQUIRY_ONLY' });
  const fields = catalogueFields(enquiry);
  assert.equal(fields.final_payable_amount, null);
  assert.equal(fields.show_enquiry, 1);
});

test('variant pricing mode overrides the service (mixed legacy + fixed services)', () => {
  const config = resolveConfig({ pricing_mode: 'legacy', gst_rate: null }, { pricing_mode: 'fixed_price', gst_rate: '18.00', price: '900.00' });
  assert.equal(config.pricing_mode, 'fixed_price');
  assert.equal(quoteLine(config, { treatment: 'discount' }).final_payable_amount, '1062.00');
});

test('GST split: intra-state CGST+SGST, inter-state IGST, unknown never guessed', () => {
  assert.deepEqual(splitGst('108.01', { supplierState: 'Maharashtra', customerState: 'maharashtra' }), { cgst_amount: '54.00', sgst_amount: '54.01', igst_amount: '0.00', supply_type: 'intra_state' });
  assert.equal(splitGst('108.00', { supplierState: 'Maharashtra', customerState: 'Karnataka' }).igst_amount, '108.00');
  assert.equal(splitGst('108.00', { supplierState: null, customerState: 'Goa' }).supply_type, 'unknown');
});

test('checkout invariant: order price − coins = amount charged, for mixed carts', () => {
  const lines = [
    { pricing_config: IT002, price: 1062, quantity: 1, redeem_coins: 300 },
    { price: 850, quantity: 1, redeem_coins: 200 }, // legacy line
  ];
  finalizeLines(lines);
  assert.equal(lines[0].price - lines[0].redeem_coins, lines[0].final_price);
  assert.equal(lines[0].final_price, 708);
  assert.equal(lines[1].final_price, 650);
  const summary = pricingSummary(lines);
  assert.equal(summary.payable_total, 1358);
  assert.equal(summary.tax_breakdown.gst_amount, '108.00');
});
