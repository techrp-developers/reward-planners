import type { PricingMode, RewardRuleCapability, ServiceDetail, Variant } from './masterApi';

/**
 * The simplified variant pricing form: MRP (the price), GST type and rate, and two
 * independent reward switches. Values map onto the existing variant columns; the server's
 * pricing engine stays the only source of payable amounts.
 */
export type GstType = 'included' | 'extra' | 'not_applicable';
export type RewardType = 'fixed' | 'percentage';
export interface PricingValues {
  price: string; govt_fee: string; approved_mrp: string;
  gst_type: GstType; gst_rate: string;
  earn: boolean; earn_type: RewardType; earn_value: string; earn_cap: string;
  redeem: boolean; redeem_type: RewardType; redeem_value: string; redeem_cap: string;
  mrp_ack: boolean; reward_ack: boolean; confirm_live: boolean;
}
export type PricingField = keyof PricingValues | 'rewards' | 'form';
export type PricingErrors = Partial<Record<PricingField, string>>;

const blankZero = (value: string | null | undefined) => value == null || value === '' || Number(value) === 0 ? '' : String(Number(value));
const keep = (value: string | null | undefined) => value == null || value === '' ? '' : String(Number(value));

export function initialPricing(variant: Variant, service: ServiceDetail['service']): PricingValues {
  const own = variant.gst_rate;
  const effective = own != null && own !== '' ? own : service.gst_rate;
  // GST starts switched off ("Add GST" unchecked) when no rate is configured, or when 0% was
  // explicitly configured; the manager ticks "Add GST" to enter a rate.
  const gstType: GstType = effective == null || effective === '' || Number(effective) === 0 ? 'not_applicable' : Number(variant.price_includes_gst || 0) === 1 ? 'included' : 'extra';
  return {
    price: blankZero(variant.price), govt_fee: variant.govt_fee_type === 'fixed' ? blankZero(variant.govt_fee) : '', approved_mrp: keep(variant.approved_mrp),
    gst_type: gstType, gst_rate: own != null && own !== '' && Number(own) !== 0 ? String(Number(own)) : '',
    earn: Number(variant.can_earn_reward) === 1, earn_type: variant.earn_reward_type || 'fixed', earn_value: blankZero(variant.earn_reward_value), earn_cap: keep(variant.max_earn_reward),
    redeem: Number(variant.can_redeem_reward) === 1, redeem_type: variant.redemption_type || 'fixed', redeem_value: blankZero(variant.redemption_value), redeem_cap: keep(variant.max_redemption_amount),
    mrp_ack: false, reward_ack: false, confirm_live: false,
  };
}

export const rewardMode = (values: Pick<PricingValues, 'earn' | 'redeem'>) => values.earn ? values.redeem ? 'both' : 'earn' : values.redeem ? 'redeem' : 'none';

const REWARD_KEYS = ['earn', 'earn_type', 'earn_value', 'earn_cap', 'redeem', 'redeem_type', 'redeem_value', 'redeem_cap'] as const;
export const rewardsChanged = (values: PricingValues, initial: PricingValues) => REWARD_KEYS.some(key => values[key] !== initial[key]);
export const gstChanged = (values: PricingValues, initial: PricingValues) => values.gst_type !== initial.gst_type || values.gst_rate !== initial.gst_rate;
export const mrpChanged = (values: PricingValues, initial: PricingValues) => values.approved_mrp !== initial.approved_mrp;

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const RATE = /^\d{1,3}(\.\d{1,2})?$/;
const WHOLE = /^\d{1,10}$/;

export interface PricingContext {
  mode: PricingMode; serviceGstRate: string | null; live: boolean; mrpSupported: boolean;
  capability: RewardRuleCapability | null; initial: PricingValues;
  /** Server-calculated regular payable for the current values, when a preview is available. */
  regularPayable?: string | null;
  /** True when neither the variant nor the service has a GST rate stored yet. */
  gstUnset?: boolean;
}

/** Field-level checks for the values the manager typed. The server repeats every rule on save. */
export function validatePricing(values: PricingValues, context: PricingContext): PricingErrors {
  const errors: PricingErrors = {};
  if (context.mode === 'enquiry_only') return errors;
  const price = values.price.trim();
  if (!price) errors.price = 'Enter the MRP.';
  else if (!MONEY.test(price)) errors.price = 'Enter an amount in rupees with up to two decimals.';
  else if (Number(price) <= 0) errors.price = 'The MRP must be greater than ₹0.';

  const fee = values.govt_fee.trim();
  if (context.mode === 'fixed_price' && fee && !MONEY.test(fee)) errors.govt_fee = 'Enter a non-negative fee with up to two decimals.';

  if (context.mode === 'fixed_price' && values.gst_type !== 'not_applicable') {
    const rate = values.gst_rate.trim();
    const inherited = context.serviceGstRate != null && context.serviceGstRate !== '' && Number(context.serviceGstRate) > 0;
    if (!rate) { if (!inherited) errors.gst_rate = 'Enter the GST rate.'; }
    else if (!RATE.test(rate) || Number(rate) > 100) errors.gst_rate = 'Enter a GST rate from 0.01 to 100 with up to two decimals.';
    else if (Number(rate) === 0) errors.gst_rate = 'For 0% choose GST Type "Not applicable".';
  }

  const changed = rewardsChanged(values, context.initial);
  for (const [on, type, value, cap, label] of [[values.earn, values.earn_type, values.earn_value, values.earn_cap, 'earn'], [values.redeem, values.redeem_type, values.redeem_value, values.redeem_cap, 'redeem']] as const) {
    if (!on) continue;
    const amount = value.trim();
    const field = `${label}_value` as const;
    if (!amount) errors[field] = `Enter the ${label} value.`;
    else if (!MONEY.test(amount) || Number(amount) <= 0) errors[field] = 'Enter a value greater than 0.';
    else if (type === 'fixed' && !WHOLE.test(amount)) errors[field] = 'Fixed rewards are whole coins (1 RP Coin = ₹1).';
    else if (type === 'percentage' && Number(amount) > 100) errors[field] = 'A percentage cannot exceed 100.';
    if (cap.trim() && !WHOLE.test(cap.trim())) errors[`${label}_cap` as const] = 'Caps are whole coins.';
  }
  if (changed && (values.earn || values.redeem)) {
    if (!context.capability?.can_configure) errors.rewards = context.capability?.reason || 'Reward-rule changes are not authorised.';
    else if (!values.reward_ack) errors.reward_ack = 'Confirm that you are authorised to apply these reward rules.';
  }
  if (context.live && !values.confirm_live) errors.confirm_live = 'This variant is live. Confirm the change before saving.';
  return errors;
}

/** Errors that make a preview meaningless (acknowledgements do not). */
export const blocksPreview = (errors: PricingErrors) => (['price', 'govt_fee', 'approved_mrp', 'gst_rate', 'earn_value', 'redeem_value', 'earn_cap', 'redeem_cap'] as PricingField[]).some(key => errors[key] && !/lower than the regular payable/.test(errors[key]!));

/**
 * Request body for PATCH /variants/:id/pricing and POST /pricing/preview. Only what changed
 * is sent for GST and rewards, so inherited GST defaults, caps and other stored settings
 * (additional fees, internal references) are never rewritten by an unrelated save.
 */
export function pricingBody(values: PricingValues, context: PricingContext & { pricingMode: PricingMode | ''; version: string }) {
  const common = { pricing_mode: context.pricingMode || null, reason: 'Updated from Service Master', version: context.version, confirm_live_change: values.confirm_live };
  if (context.mode === 'enquiry_only') return common;
  const body: Record<string, unknown> = { ...common, price: values.price.trim() };
  if (context.mode === 'fixed_price' && values.govt_fee !== context.initial.govt_fee) {
    const fee = values.govt_fee.trim();
    body.govt_fee_type = Number(fee) > 0 ? 'fixed' : 'none';
    body.govt_fee = Number(fee) > 0 ? fee : null;
  }
  // A separate comparison MRP is no longer used: the price entered is the MRP. Clear any old one.
  if (context.mrpSupported) {
    body.approved_mrp = '';
    body.mrp_approval_confirmed = false;
  }
  // "Add GST" left unchecked on a variant with no stored rate records 0% explicitly.
  if (context.mode === 'fixed_price' && (gstChanged(values, context.initial) || (context.gstUnset && values.gst_type === 'not_applicable'))) {
    body.gst_rate = values.gst_type === 'not_applicable' ? '0' : values.gst_rate.trim();
    if (context.mrpSupported) body.price_includes_gst = values.gst_type === 'included' ? 1 : 0;
  }
  if (rewardsChanged(values, context.initial)) {
    body.rewards = {
      mode: rewardMode(values),
      earn_reward_type: values.earn_type, earn_reward_value: values.earn_value.trim() || '0', max_earn_reward: values.earn_cap.trim(),
      redemption_type: values.redeem_type, redemption_value: values.redeem_value.trim() || '0', max_redemption_amount: values.redeem_cap.trim(),
    };
    body.reward_policy_acknowledged = values.reward_ack;
  }
  return body;
}

/** Puts a server validation message under the input it is about. */
export function fieldForMessage(message: string): PricingField {
  if (/government fee|govt_fee/i.test(message)) return 'govt_fee';
  if (/\bMRP\b/i.test(message)) return 'price';
  if (/financial-policy|authori[sz]|reward-rule|reward configuration/i.test(message)) return 'rewards';
  if (/GST|HSN/i.test(message)) return 'gst_rate';
  if (/reward gain|earn/i.test(message)) return 'earn_value';
  if (/redemption|redeem/i.test(message)) return 'redeem_value';
  if (/reward/i.test(message)) return 'rewards';
  if (/\blive\b/i.test(message)) return 'confirm_live';
  if (/price|fee|pricing is incomplete/i.test(message)) return 'price';
  return 'form';
}

export const gstTypeLabel: Record<GstType, string> = { included: 'GST Included', extra: 'GST Extra', not_applicable: 'Not applicable' };
export const priceLabel = (mode: PricingMode, gst: GstType) => mode === 'legacy' || gst === 'included' ? 'MRP (₹, GST included)'
  : 'MRP excl. GST ₹';
