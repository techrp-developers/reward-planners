// Single source of truth for In-house service pricing. Every catalogue, cart,
// checkout, order, invoice and manager preview figure comes from quoteLine().
// All arithmetic is integer paise (BigInt); public values are 2-dp strings.
//
// Modes
//   legacy       – variant.price is the final GST-inclusive price (pre-2026-12 behaviour).
//   fixed_price  – variant.price is the professional fee EXCLUDING GST (Service Master).
//   enquiry_only – not purchasable; quoting throws SERVICE_ENQUIRY_ONLY.
//
// Sheet model (fixed_price, redemption treated as a discount — the default):
//   taxable  = effective fee − redeemed coins
//   GST      = round_half_up(taxable × rate / 100)
//   payable  = taxable + GST + fixed govt fee (+GST only if flagged) + fixed follow-up fee (already GST-inclusive)
// GST-inclusive fixed_price (price_includes_gst=1): price already contains GST.
//   gross    = effective fee − redeemed coins
//   taxable  = round_half_up(gross × 100 / (100 + rate)),  GST = gross − taxable
//   payable  = gross + fixed fees            (so one coin always lowers the payable by ₹1)
// Coin value: 1 coin = ₹1 (the shared wallet and the Product module use the same value).
// Alternative (SERVICE_REDEMPTION_TAX_TREATMENT=payment): GST on the full effective fee,
// coins then pay part of the total. Finance/CA must confirm which applies.
//
// Order invariant preserved for all existing payment/refund code:
//   service_orders.price − reward_coins_used = amount charged through Razorpay.
const M = require('./serviceMoney');
const { calculateServiceRewards } = require('./serviceRewards');

const MODES = ['legacy', 'fixed_price', 'enquiry_only'];
const FEE_TYPES = ['none', 'fixed', 'at_actual', 'enquiry'];

function failure(message, code, status = 409) { return M.failure(message, code, status); }

/** "18", "18.0", "18.00" -> basis points (1800n). */
function rateBp(value) {
  const raw = String(value ?? '').trim();
  if (!/^(0|[1-9]\d{0,2})(\.\d{1,2})?$/.test(raw)) throw failure('GST rate must be a percentage from 0 to 100 with up to two decimals.', 'INVALID_GST_RATE', 400);
  const [whole, fraction = ''] = raw.split('.');
  const bp = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (bp > 10000n) throw failure('GST rate cannot exceed 100%.', 'INVALID_GST_RATE', 400);
  return bp;
}
const rateText = bp => `${bp / 100n}.${String(bp % 100n).padStart(2, '0')}`;
/** Non-negative half-up division. */
const divRound = (n, d) => (n * 2n + d) / (2n * d);
const money = value => (value === null || value === undefined || value === '' ? null : M.paise(value));
const out = paise => (paise === null ? null : M.decimal(paise));

function redemptionTreatment() {
  const value = process.env.SERVICE_REDEMPTION_TAX_TREATMENT || 'discount';
  if (!['discount', 'payment'].includes(value)) throw failure('SERVICE_REDEMPTION_TAX_TREATMENT must be discount or payment.', 'SERVICE_PRICING_CONFIG', 503);
  return value;
}

/** Variant-level overrides win over the parent service. */
function resolveConfig(service = {}, variant = {}) {
  const mode = variant.pricing_mode || service.pricing_mode || 'legacy';
  if (!MODES.includes(mode)) throw failure(`Unknown pricing mode ${mode}.`, 'SERVICE_PRICING_CONFIG', 500);
  const gst = variant.gst_rate ?? service.gst_rate ?? null;
  return {
    pricing_mode: mode,
    pricing_version: Number(variant.pricing_version || service.pricing_version || 1),
    service_code: service.service_code ?? variant.service_code ?? null,
    variant_code: variant.variant_code ?? null,
    hsn_sac: service.hsn_sac ?? variant.hsn_sac ?? null,
    gst_rate: gst === null ? null : String(gst),
    price: variant.price,
    price_includes_gst: Number(variant.price_includes_gst || 0) === 1,
    // Manager-approved comparison price on the customer-payable basis (GST + fixed fees included).
    approved_mrp: variant.approved_mrp ?? null,
    govt_fee_type: variant.govt_fee_type || 'none',
    govt_fee: variant.govt_fee ?? null,
    govt_fee_gst_applicable: Number(variant.govt_fee_gst_applicable || 0) === 1,
    follow_up_fee_type: variant.follow_up_fee_type || 'none',
    follow_up_fee: variant.follow_up_fee ?? null,
    rewards: {
      can_earn_reward: variant.can_earn_reward, earn_reward_type: variant.earn_reward_type,
      earn_reward_value: variant.earn_reward_value, max_earn_reward: variant.max_earn_reward,
      can_redeem_reward: variant.can_redeem_reward, redemption_type: variant.redemption_type,
      redemption_value: variant.redemption_value, max_redemption_amount: variant.max_redemption_amount,
    },
  };
}

function fixedFee(type, amount, label) {
  if (!FEE_TYPES.includes(type)) throw failure(`Unknown ${label} type ${type}.`, 'SERVICE_PRICING_CONFIG', 500);
  if (type === 'fixed') {
    const value = money(amount);
    if (value === null) throw failure(`${label} is marked fixed but has no amount.`, 'SERVICE_PRICING_CONFIG');
    return { charged: value, additional: false };
  }
  if (type === 'none') return { charged: 0n, additional: false };
  return { charged: 0n, additional: true }; // at_actual / enquiry: disclosed, never charged automatically
}

/** Exact reward value in paise (no flooring) for disclosure; coins credited stay whole. */
function exactRewardPaise(base, rules) {
  if (Number(rules.can_earn_reward) !== 1) return 0n;
  let value = rules.earn_reward_type === 'percentage'
    ? divRound(M.paise(base) * M.paise(rules.earn_reward_value || 0), 10000n)
    : M.paise(rules.earn_reward_value || 0);
  const cap = money(rules.max_earn_reward);
  if (cap !== null && cap > 0n && value > cap) value = cap;
  return value;
}

/**
 * Price one line.
 * @param {object} config   resolveConfig() output
 * @param {object} options  { offerPrice, offerDisablesRedemption=true, redeemCoins=0, treatment }
 */
function quoteLine(config, options = {}) {
  const treatment = options.treatment || redemptionTreatment();
  const isOffer = options.offerPrice !== null && options.offerPrice !== undefined;
  if (config.pricing_mode === 'enquiry_only') throw failure('This service is available on enquiry only.', 'SERVICE_ENQUIRY_ONLY');

  const base = M.paise(config.price);
  const effective = isOffer ? M.paise(options.offerPrice) : base;
  if (effective > base) throw failure('Offer price exceeds the regular price.', 'SERVICE_PRICING_CONFIG');
  const rewardRules = isOffer && options.offerDisablesRedemption !== false ? { ...config.rewards, can_redeem_reward: 0 } : config.rewards;
  const rewards = calculateServiceRewards(M.decimal(effective), rewardRules);
  const maxRedeem = BigInt(rewards.max_redeem_coins) * 100n;
  const redeemCoins = M.coins(options.redeemCoins || 0);
  const redeem = BigInt(redeemCoins) * 100n;
  if (redeem > maxRedeem) throw failure('Redeemed coins exceed the eligible maximum for this service.', 'SERVICE_REDEMPTION_LIMIT');
  const rewardPaise = exactRewardPaise(M.decimal(effective), config.rewards);

  const common = {
    pricing_mode: config.pricing_mode, pricing_version: config.pricing_version,
    service_code: config.service_code, variant_code: config.variant_code, hsn_sac: config.hsn_sac,
    mrp_excl_gst: null, professional_fee: out(base), effective_professional_fee: out(effective), promo_discount: out(base - effective),
    is_offer: isOffer, coin_value: '1.00',
    max_reward_redemption: out(maxRedeem), applied_reward_redemption: out(redeem), reward_coins_used: redeemCoins,
    reward_gain: out(rewardPaise), reward_coins: rewards.earn_coins,
    reward_fraction_pending: rewardPaise % 100n !== 0n,
    rewards,
  };

  if (config.pricing_mode === 'legacy') {
    const payable = effective - redeem;
    return { ...common, taxable_amount: null, gst_rate: null, gst_amount: null,
      govt_fee_type: 'none', govt_fee: null, follow_up_fee_type: 'none', follow_up_fee: null,
      has_additional_fees: false, additional_fee_notice: null, tax_inclusive: true,
      order_price: out(effective), final_payable_amount: out(payable),
      payable_without_redemption: out(effective), payable_with_max_redemption: out(effective - maxRedeem) };
  }

  if (config.gst_rate === null) throw failure('GST rate is required for fixed-price services.', 'SERVICE_PRICING_CONFIG');
  const bp = rateBp(config.gst_rate);
  const govt = fixedFee(config.govt_fee_type, config.govt_fee, 'Government fee');
  const follow = fixedFee(config.follow_up_fee_type, config.follow_up_fee, 'Follow-up fee');
  const govtGst = config.govt_fee_gst_applicable ? divRound(govt.charged * bp, 10000n) : 0n;
  const fees = govt.charged + govtGst + follow.charged;

  const inclusive = config.price_includes_gst === true;
  const payableFor = coins => {
    if (inclusive) {
      const gross = treatment === 'discount' ? effective - coins : effective;
      const taxable = divRound(gross * 10000n, 10000n + bp);
      return { taxable, gst: gross - taxable, payable: gross + fees - (treatment === 'discount' ? 0n : coins) };
    }
    const taxable = treatment === 'discount' ? effective - coins : effective;
    const gst = divRound(taxable * bp, 10000n);
    const total = taxable + gst + fees;
    return { taxable, gst, payable: treatment === 'discount' ? total : total - coins };
  };
  const now = payableFor(redeem);
  const beforeRedemption = payableFor(0n);
  if (now.payable < 0n) throw failure('Redemption exceeds the payable amount.', 'SERVICE_REDEMPTION_LIMIT');
  const additional = govt.additional || follow.additional;
  return {
    ...common,
    mrp_excl_gst: inclusive ? out(divRound(base * 10000n, 10000n + bp)) : out(base),
    // Card amount after any offer, before GST, statutory fees and wallet redemption.
    display_price: out(beforeRedemption.taxable),
    // Inclusive discounts already reduce GST. Only subtract the remaining benefit in the bill.
    rp_deduction: out(beforeRedemption.taxable + now.gst + fees - now.payable),
    price_includes_gst: inclusive,
    taxable_amount: out(now.taxable), gst_rate: rateText(bp), gst_amount: out(now.gst + govtGst),
    gst_on_professional_fee: out(now.gst), gst_on_govt_fee: out(govtGst),
    govt_fee_type: config.govt_fee_type, govt_fee: config.govt_fee_type === 'fixed' ? out(govt.charged) : null,
    follow_up_fee_type: config.follow_up_fee_type, follow_up_fee: config.follow_up_fee_type === 'fixed' ? out(follow.charged) : null,
    has_additional_fees: additional,
    additional_fee_notice: additional ? additionalNotice(config) : null,
    tax_inclusive: inclusive, redemption_tax_treatment: treatment,
    // Gross line value: payable + redeemed coins. Keeps price − coins = amount charged.
    order_price: out(now.payable + redeem),
    final_payable_amount: out(now.payable),
    payable_without_redemption: out(beforeRedemption.payable),
    payable_with_max_redemption: out(payableFor(maxRedeem).payable),
  };
}

function additionalNotice(config) {
  const parts = [];
  if (config.govt_fee_type === 'at_actual') parts.push('Government/statutory fees are charged at actuals and are not included in this amount.');
  if (config.govt_fee_type === 'enquiry') parts.push('Government/statutory fees are confirmed after enquiry.');
  if (config.follow_up_fee_type === 'at_actual') parts.push('Follow-up fees, if any, are charged at actuals and are not included in this amount.');
  if (config.follow_up_fee_type === 'enquiry') parts.push('Follow-up fees are confirmed after enquiry.');
  return parts.join(' ');
}

/**
 * Splits GST for an intra-state (CGST+SGST) or inter-state (IGST) supply.
 * Unknown supplier/customer state => no split (null), never a guess.
 */
function splitGst(gstAmount, { supplierState, customerState } = {}) {
  if (gstAmount === null || gstAmount === undefined) return { cgst_amount: null, sgst_amount: null, igst_amount: null, supply_type: null };
  const gst = M.paise(gstAmount);
  const norm = value => String(value || '').trim().toLowerCase();
  if (!norm(supplierState) || !norm(customerState)) return { cgst_amount: null, sgst_amount: null, igst_amount: null, supply_type: 'unknown' };
  if (norm(supplierState) === norm(customerState)) {
    const cgst = gst / 2n;
    return { cgst_amount: out(cgst), sgst_amount: out(gst - cgst), igst_amount: '0.00', supply_type: 'intra_state' };
  }
  return { cgst_amount: '0.00', sgst_amount: '0.00', igst_amount: out(gst), supply_type: 'inter_state' };
}

/** Public, backward-compatible catalogue fields for one variant (no user redemption applied). */
function catalogueFields(config, offerPrice = null) {
  if (config.pricing_mode === 'enquiry_only') {
    return { pricing_mode: 'enquiry_only', show_enquiry: 1, service_code: config.service_code, variant_code: config.variant_code,
      final_payable_amount: null, payable_without_redemption: null, payable_with_max_redemption: null,
      max_redeem_coins: 0, reward_coins: 0,
      has_additional_fees: config.govt_fee_type !== 'none' || config.follow_up_fee_type !== 'none', pricing_version: config.pricing_version };
  }
  const q = quoteLine(config, { offerPrice });
  return {
    pricing_mode: q.pricing_mode, pricing_version: q.pricing_version, service_code: q.service_code, variant_code: q.variant_code,
    hsn_sac: q.hsn_sac, mrp_excl_gst: q.mrp_excl_gst, effective_professional_fee: q.effective_professional_fee,
    gst_rate: q.gst_rate, gst_amount: q.gst_amount, govt_fee_type: q.govt_fee_type, govt_fee: q.govt_fee,
    follow_up_fee_type: q.follow_up_fee_type, follow_up_fee: q.follow_up_fee,
    max_reward_redemption: q.max_reward_redemption, max_redeem_coins: q.rewards.max_redeem_coins,
    reward_gain: q.reward_gain, reward_coins: q.reward_coins,
    payable_without_redemption: q.payable_without_redemption, payable_with_max_redemption: q.payable_with_max_redemption,
    final_payable_amount: q.payable_without_redemption, has_additional_fees: q.has_additional_fees,
    additional_fee_notice: q.additional_fee_notice, show_enquiry: 0,
  };
}

module.exports = { MODES, FEE_TYPES, rateBp, resolveConfig, quoteLine, splitGst, catalogueFields, redemptionTreatment };
