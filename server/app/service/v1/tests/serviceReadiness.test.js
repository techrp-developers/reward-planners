// Unit tests (no database) for the service readiness changes: customer pricing contract,
// legacy field alignment, Razorpay live-key guard, support phone validation, content
// de-duplication and the zero-payable switch.
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveConfig } = require('../utils/servicePricing');
const { pricingFromConfig, startingPrice, discountPercent, alignLegacyListingFields, alignLegacyVariantFields } = require('../utils/catalogPricing');
const { rewardRuleCapability } = require('../utils/serviceReadinessSchema');
const { assertRazorpayMoneyMovementAllowed, razorpayMode } = require('../../../../utils/razorpayModeGuard');
const { normalisePhone } = require('../models/serviceSupportTrustModel');
const { dedupeList, dedupeSections } = require('../utils/serviceDetailEnrichment');

const on = { settlement_enabled: true, redemption_enabled: true, earning_enabled: true, unavailable_reason: null };
const off = { settlement_enabled: false, redemption_enabled: false, earning_enabled: false, unavailable_reason: 'Reward points are not available for services right now.' };
const legacy = (price, extra = {}) => resolveConfig({ pricing_mode: 'legacy' }, { price, can_redeem_reward: 1, redemption_type: 'fixed', redemption_value: '50', can_earn_reward: 1, earn_reward_type: 'fixed', earn_reward_value: '25', ...extra });
const fixed = (price, extra = {}) => resolveConfig({ pricing_mode: 'fixed_price', gst_rate: '18.00', hsn_sac: '998232' }, { price, can_redeem_reward: 0, can_earn_reward: 0, ...extra });

test('reward-rule approval is separate from wallet settlement and requires role, policy and compatible schema', async () => {
  const savedPolicy = process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
  const savedSettlement = process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
  const conn = { execute: async sql => sql.includes('COLUMN_TYPE')
    ? [[{ COLUMN_TYPE: "enum('ORDER_REWARD','SERVICE_REWARD','SERVICE_REDEEM','SERVICE_REFUND')" }]]
    : [[{ NON_UNIQUE: 0, columns_in_index: 'user_id,transaction_type,reason_code,reference_id' }]] };
  try {
    process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = 'true';
    delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
    const manager = await rewardRuleCapability(conn, 'service_manager');
    assert.equal(manager.can_configure, true);
    assert.equal(manager.wallet_settlement_enabled, false);
    assert.equal(manager.operational_rewards_enabled, false);
    assert.equal((await rewardRuleCapability(conn, 'customer')).can_configure, false);

    process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = 'false';
    assert.equal((await rewardRuleCapability(conn, 'admin')).can_configure, false);

    process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = 'true';
    const incompatible = { execute: async sql => sql.includes('COLUMN_TYPE')
      ? [[{ COLUMN_TYPE: "enum('ORDER_REWARD')" }]]
      : [[{ NON_UNIQUE: 1, columns_in_index: 'user_id,transaction_type,reason_code,reference_id' }]] };
    const blocked = await rewardRuleCapability(incompatible, 'admin');
    assert.equal(blocked.can_configure, false);
    assert.equal(blocked.schema_compatible, false);
  } finally {
    if (savedPolicy === undefined) delete process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
    else process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED = savedPolicy;
    if (savedSettlement === undefined) delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
    else process.env.SERVICE_WALLET_SETTLEMENT_ENABLED = savedSettlement;
  }
});

test('customer pricing: legacy without offer has no strike-through and decimal-string amounts', () => {
  const p = pricingFromConfig(legacy('250.00'), null, off, { variantId: 14, serviceId: 1 });
  assert.equal(p.contract, 'customer_pricing.v1');
  assert.equal(p.payable, '250.00'); assert.equal(p.regular_payable, '250.00');
  assert.equal(p.has_offer, false); assert.equal(p.compare_at_price, null); assert.equal(p.discount_percent, null); assert.equal(p.offer_payable, null);
  assert.equal(p.purchasable, true); assert.equal(p.cta, 'book');
});

test('customer pricing: a live offer gives compare-at price and whole-percent discount (rounded down)', () => {
  const p = pricingFromConfig(legacy('350.00'), { price: '250.00', contentId: 7, campaignId: 3 }, off, { variantId: 1 });
  assert.equal(p.payable, '250.00'); assert.equal(p.regular_payable, '350.00'); assert.equal(p.compare_at_price, '350.00');
  assert.equal(p.discount_percent, 28); assert.deepEqual(p.offer, { content_id: 7, campaign_id: 3 });
  assert.equal(discountPercent('300.00', '300.00'), null);
});

test('customer pricing: an offer above the regular price is ignored', () => {
  const p = pricingFromConfig(legacy('250.00'), { price: '400.00' }, off, {});
  assert.equal(p.has_offer, false); assert.equal(p.payable, '250.00');
});

test('customer pricing: fixed-price GST is included in payable, the same as checkout', () => {
  const p = pricingFromConfig(fixed('900.00'), null, off, {});
  assert.equal(p.payable, '1062.00'); assert.equal(p.gst_amount, '162.00'); assert.equal(p.professional_fee, '900.00');
});

test('customer pricing: rewards are advertised only when the wallet capability is enabled', () => {
  const disabled = pricingFromConfig(legacy('300.00'), null, off, {});
  assert.equal(disabled.rewards.configured_earn_coins, 25); assert.equal(disabled.rewards.earn_coins, 0);
  assert.equal(disabled.rewards.configured_max_redeem_coins, 50); assert.equal(disabled.rewards.max_redeem_coins, 0);
  assert.equal(disabled.max_reward_redemption, '0.00'); assert.equal(disabled.payable_with_max_redemption, '300.00');
  assert.ok(disabled.rewards.unavailable_reason);
  const enabled = pricingFromConfig(legacy('300.00'), null, on, {});
  assert.equal(enabled.rewards.earn_coins, 25); assert.equal(enabled.rewards.can_redeem, true);
  assert.equal(enabled.rewards.max_redemption_is_conditional, true);
});

test('customer pricing: zero price and enquiry mode are never a bookable ₹0', () => {
  for (const p of [pricingFromConfig(legacy('0.00'), null, off, {}), pricingFromConfig({ pricing_mode: 'enquiry_only', price: '500.00' }, null, off, {})]) {
    assert.equal(p.enquiry_only, true); assert.equal(p.purchasable, false); assert.equal(p.payable, null); assert.equal(p.cta, 'enquire');
  }
});

test('starting price: lowest purchasable payable; "from" only when variants differ', () => {
  const a = { variant_id: 2, purchasable: true, enquiry_only: false, payable: '850.00' };
  const b = { variant_id: 1, purchasable: true, enquiry_only: false, payable: '2500.00' };
  const e = { variant_id: 3, purchasable: false, enquiry_only: true, payable: null };
  assert.deepEqual(startingPrice([b, a, e]), { starting_price: '850.00', starting_variant_id: 2, is_starting_price: true, enquiry_only: false, variant_count: 3, purchasable_variant_count: 2 });
  assert.equal(startingPrice([a, { ...a, variant_id: 5 }]).is_starting_price, false);
  assert.equal(startingPrice([e]).enquiry_only, true);
  assert.equal(startingPrice([e]).starting_price, null);
});

test('legacy listing fields follow the engine (PAN: listed 350 with no offer becomes 250, no strike-through, no coins)', () => {
  const pricing = pricingFromConfig(legacy('250.00'), null, off, {});
  const item = alignLegacyListingFields({ price: 350, mrp: 350, discount_percent: 14, coins: 30 }, pricing);
  assert.deepEqual(item, { price: 250, mrp: 250, discount_percent: 0, coins: 0 });
  assert.deepEqual(alignLegacyListingFields({ price: '350.00' }, pricing), { price: '250.00' }, 'string decimals stay strings');
  const variant = alignLegacyVariantFields({ price: '250.00', original_price: '350.00' }, pricing);
  assert.equal(variant.original_price, '250.00');
});

test('Razorpay guard: live keys cannot move money outside production', () => {
  const live = { RAZOR_API_KEY: 'rzp_live_x', NODE_ENV: 'development' };
  assert.throws(() => assertRazorpayMoneyMovementAllowed('orders.create', live), e => e.code === 'RAZORPAY_LIVE_BLOCKED' && e.status === 503);
  assert.doesNotThrow(() => assertRazorpayMoneyMovementAllowed('orders.create', { ...live, NODE_ENV: 'production' }));
  assert.doesNotThrow(() => assertRazorpayMoneyMovementAllowed('orders.create', { RAZOR_API_KEY: 'rzp_test_x', NODE_ENV: 'development' }));
  assert.equal(razorpayMode('razorpay_test_x'), 'unknown', 'a non-standard test key prefix is not treated as a valid test key');
});

test('support phone numbers: Indian mobile, landline and toll-free only; WhatsApp must be mobile', () => {
  assert.equal(normalisePhone('98765 43210', 'Call'), '+919876543210');
  assert.equal(normalisePhone('+91-9876543210', 'Call'), '+919876543210');
  assert.equal(normalisePhone('1800123456', 'Call'), '1800123456');
  assert.equal(normalisePhone('', 'Call'), null);
  assert.throws(() => normalisePhone('12345', 'Call'));
  assert.throws(() => normalisePhone('02012345678', 'WhatsApp', { mobileOnly: true }));
});

test('content de-duplication keeps the first of identical entries and meaningful differences', () => {
  assert.deepEqual(dedupeList(['Fast filing', 'fast  filing', 'Expert review']), ['Fast filing', 'Expert review']);
  const sections = dedupeSections([
    { section_type: 'faq', title: 'FAQ', content: [{ question: 'How long?', answer: '2 days' }, { question: 'How long?', answer: '2 days' }, { question: 'Fees?', answer: 'No' }] },
    { section_type: 'faq', title: 'FAQ', content: [{ question: 'How long?', answer: '2 days' }, { question: 'How long?', answer: '2 days' }, { question: 'Fees?', answer: 'No' }] },
  ]);
  assert.equal(sections.length, 1); assert.equal(sections[0].content.length, 2);
});

test('zero-payable settlement is refused unless explicitly enabled (before any database access)', async () => {
  const saved = process.env.SERVICE_ZERO_PAYABLE_ENABLED;
  delete process.env.SERVICE_ZERO_PAYABLE_ENABLED;
  const { settleZeroPayable } = require('../utils/zeroPayableSettlement');
  const conn = { execute() { throw new Error('database must not be touched'); }, query() { throw new Error('database must not be touched'); } };
  await assert.rejects(settleZeroPayable(conn, { parentOrderId: 'x', userId: 1 }), e => e.code === 'SERVICE_ZERO_PAYABLE_DISABLED' && e.status === 503);
  if (saved !== undefined) process.env.SERVICE_ZERO_PAYABLE_ENABLED = saved;
});

test('card price excludes GST and statutory fees and stays unchanged after redemption', () => {
  const { quoteLine } = require('../utils/servicePricing');
  const { buildBill } = require('../utils/checkoutPricing');
  for (const inclusive of [0, 1]) {
    const config = fixed(inclusive ? '1180' : '1000', { price_includes_gst: inclusive, govt_fee_type: 'fixed', govt_fee: '75',
      can_redeem_reward: 1, redemption_type: 'fixed', redemption_value: '100' });
    const card = pricingFromConfig(config, null, on);
    assert.equal(card.display_price, '1000.00');
    assert.equal(card.payable, '1255.00');
    for (const treatment of ['discount', 'payment']) {
      const quote = quoteLine(config, { redeemCoins: 100, treatment });
      const { totals } = buildBill([{ quote, redeem_coins: 100, final_price: quote.final_payable_amount }]);
      assert.equal(totals.display_price, card.display_price);
      assert.equal(totals.govt_fee, '75.00');
      assert.equal((1075 + Number(totals.gst_amount) - Number(totals.rp_deduction)).toFixed(2), totals.final_payable);
      assert.equal(totals.final_payable, !inclusive && treatment === 'discount' ? '1137.00' : '1155.00');
    }
  }
});
