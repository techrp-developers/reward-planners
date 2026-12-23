// Bridges cart/checkout lines and the pricing engine.
//
// Standalone lines of fixed_price variants are priced by quoteLine():
//   item.price        = payable before redemption (what the customer sees)
//   item.rewards      = computed on the effective professional fee (excl. GST)
//   after allocation, finalizeLines() sets item.price = gross order price
//   (payable + redeemed coins) and item.final_price = payable, so every existing
//   "price − coins" payment/refund calculation stays correct.
// Bundle lines keep their manager-set GST-inclusive bundle prices (never re-taxed).
const M = require('./serviceMoney');
const { quoteLine, splitGst } = require('./servicePricing');
const { loadPricingConfigs, payableFor } = require('./customerPricing');
const { masterSchemaReady } = require('./serviceMasterSchema');

function enquiryOnly(name) {
  return M.failure(`${name || 'This service'} is available on enquiry only. Submit an enquiry instead.`, 'SERVICE_ENQUIRY_ONLY', 409);
}

/** Prices standalone lines in place. Each item: variant_id, service_name, optional offer_fee (excl. GST). */
async function priceStandaloneLines(items, conn, { onEnquiry = 'throw' } = {}) {
  const configs = await loadPricingConfigs(items.map(item => item.variant_id), conn);
  for (const item of items) {
    const config = configs.get(Number(item.variant_id));
    if (!config || config.pricing_mode === 'legacy') {
      // A legacy variant without a price is never sold at ₹0: it is handled like enquiry-only
      // (the catalogue shows it as "Price on enquiry").
      if (!(Number(config?.price ?? item.price) > 0)) {
        if (onEnquiry === 'throw') throw enquiryOnly(item.service_name);
        Object.assign(item, { pricing_mode: 'enquiry_only', unavailable: true, unavailable_reason: 'Price on enquiry. Remove it and submit an enquiry.' });
        continue;
      }
      item.pricing_mode = 'legacy'; continue;
    }
    if (config.pricing_mode === 'enquiry_only') {
      if (onEnquiry === 'throw') throw enquiryOnly(item.service_name);
      Object.assign(item, { pricing_mode: 'enquiry_only', unavailable: true, unavailable_reason: 'Available on enquiry only. Remove it and submit an enquiry.' });
      continue;
    }
    const offerFee = item.offer_fee ?? null;
    const quote = quoteLine(config, { offerPrice: offerFee });
    Object.assign(item, {
      pricing_mode: config.pricing_mode, pricing_config: config, pricing: publicQuote(quote),
      display_price: quote.display_price,
      price: Number(quote.payable_without_redemption),
      regular_price: Number(quoteLine(config).payable_without_redemption),
      rewards: quote.rewards,
      can_redeem_reward: quote.rewards.can_redeem ? 1 : 0,
    });
  }
  return items;
}

/** Bundle lines: fixed_price variants fall back to their GST-inclusive payable, enquiry-only is refused. */
async function bundleIndividualPrices(items, conn, idKey = 'variant_id', priceKey = 'individual_price', { onEnquiry = 'throw' } = {}) {
  const configs = await loadPricingConfigs(items.map(item => item[idKey]), conn);
  for (const item of items) {
    const config = configs.get(Number(item[idKey]));
    if (!config) continue;
    if (config.pricing_mode === 'enquiry_only') {
      if (onEnquiry === 'throw') throw enquiryOnly(item.service_name);
      Object.assign(item, { unavailable: true, unavailable_reason: 'Available on enquiry only.' });
      continue;
    }
    if (config.pricing_mode === 'fixed_price') item[priceKey] = payableFor(config);
  }
  return items;
}

/** After coin allocation: re-quote fixed lines with their redeemed coins. */
function finalizeLines(items) {
  for (const item of items) {
    if (!item.pricing_config) {
      item.final_price = Number(M.payable(M.decimal(M.paise(String(item.price))), item.redeem_coins || 0));
      continue;
    }
    const quote = quoteLine(item.pricing_config, { offerPrice: item.offer_fee ?? null, redeemCoins: item.redeem_coins || 0 });
    item.quote = quote;
    item.pricing = publicQuote(quote);
    item.price = Number(quote.order_price);
    item.final_price = Number(quote.final_payable_amount);
  }
  return items;
}

const publicQuote = quote => {
  const { rewards: _rewards, ...rest } = quote;
  return rest;
};

const dec = paise => M.decimal(paise);
const sumOrNull = (values) => (values.some(value => value === null) ? null : values.reduce((a, b) => a + b, 0n));

/** One bill line from a finalized cart/checkout line (same values Place Order saves). */
/**
 * Approved MRP for a standalone line, from the catalogue price display (customer-payable basis:
 * GST and fixed fees included). Only a manager-approved MRP that is not below the price is used.
 */
function lineMrp(item, servicePaise) {
  const display = item.customer_pricing?.price_display;
  if (!display || display.mrp_source !== 'approved_mrp' || display.mrp == null) return { mrp: null, mrp_saving: null };
  const mrp = M.paise(String(display.mrp));
  return mrp >= servicePaise ? { mrp: dec(mrp), mrp_saving: dec(mrp - servicePaise) } : { mrp: null, mrp_saving: null };
}

function billLine(item, states) {
  const quantity = BigInt(item.quantity || 1);
  const coins = BigInt(Math.max(0, Math.floor(Number(item.redeem_coins || 0))));
  const final = M.paise(String(item.final_price ?? item.price));
  const q = item.quote;
  const base = { variant_id: item.variant_id ?? null, service_id: item.service_id ?? null, bundle_id: item.bundle_id ?? null,
    service_name: item.service_name || item.title || null, quantity: Number(quantity), rp_coins: Number(coins) };
  if (q && q.pricing_mode === 'fixed_price') {
    const service = M.paise(q.payable_without_redemption);
    const regular = item.regular_price != null ? M.paise(String(Number(item.regular_price).toFixed(2))) : service;
    const split = splitGst(q.gst_amount, states || {});
    return { ...base, pricing_mode: 'fixed_price', gst_configured: true, gst_inclusive: Boolean(q.tax_inclusive),
      display_price: q.display_price, mrp_excl_gst: q.mrp_excl_gst, rp_deduction: q.rp_deduction,
      professional_fee: q.professional_fee, effective_professional_fee: q.effective_professional_fee,
      regular_price: dec(regular), promo_discount: dec(regular - service), service_price: dec(service),
      rp_benefit: dec(service - final), taxable_amount: q.taxable_amount, gst_rate: q.gst_rate, gst_amount: q.gst_amount,
      cgst_amount: split.cgst_amount, sgst_amount: split.sgst_amount, igst_amount: split.igst_amount, supply_type: split.supply_type,
      govt_fee_type: q.govt_fee_type, govt_fee: q.govt_fee, follow_up_fee_type: q.follow_up_fee_type, follow_up_fee: q.follow_up_fee,
      additional_fee_notice: q.additional_fee_notice, final_payable: dec(final), earn_coins_configured: Number(q.reward_coins || 0), ...lineMrp(item, service) };
  }
  // Legacy and bundle lines: the price is GST-inclusive and no GST rate is configured, so no
  // tax amount is invented; 1 coin lowers the payable by ₹1.
  const service = final + coins * 100n;
  const regular = item.regular_price != null ? M.paise(String(Number(item.regular_price).toFixed(2))) : service;
  return { ...base, pricing_mode: item.bundle_id ? 'bundle' : 'legacy', gst_configured: false, gst_inclusive: true,
    display_price: dec(service), mrp_excl_gst: null, rp_deduction: dec(coins * 100n),
    professional_fee: null, effective_professional_fee: null,
    regular_price: dec(regular > service ? regular : service), promo_discount: dec(regular > service ? regular - service : 0n), service_price: dec(service),
    rp_benefit: dec(coins * 100n), taxable_amount: null, gst_rate: null, gst_amount: null, cgst_amount: null, sgst_amount: null, igst_amount: null, supply_type: null,
    govt_fee_type: 'none', govt_fee: null, follow_up_fee_type: 'none', follow_up_fee: null, additional_fee_notice: null,
    final_payable: dec(final), earn_coins_configured: Number(item.rewards?.earn_coins || 0), ...lineMrp(item, service) };
}

/**
 * Authoritative bill for Cart / Review & Pay: regular price, promotion, RP coins and their
 * value, taxable value, GST (CGST/SGST or IGST when both states are known), fees, notices
 * and the final payable. Lines without a configured GST rate are listed in
 * missing_tax_configuration instead of being given a fabricated tax amount.
 */
function buildBill(items, states = null) {
  const lines = items.filter(item => !item.unavailable).map(item => billLine(item, states));
  const times = (line, key) => (line[key] == null ? null : M.paise(line[key]) * BigInt(line.quantity));
  const total = key => sumOrNull(lines.map(line => times(line, key)));
  const taxed = lines.filter(line => line.gst_configured);
  const taxTotal = key => (taxed.length ? sumOrNull(taxed.map(line => times(line, key))) : null);
  const totals = {
    // Use rp_deduction with the actual GST below. rp_benefit also includes any GST saving.
    display_price: dec(total('display_price')), rp_deduction: dec(total('rp_deduction')),
    regular_price: dec(total('regular_price')), promo_discount: dec(total('promo_discount')), service_price: dec(total('service_price')),
    rp_coins: lines.reduce((sum, line) => sum + line.rp_coins * line.quantity, 0), rp_benefit: dec(total('rp_benefit')),
    taxable_amount: taxTotal('taxable_amount') === null ? null : dec(taxTotal('taxable_amount')),
    gst_amount: taxTotal('gst_amount') === null ? null : dec(taxTotal('gst_amount')),
    cgst_amount: taxTotal('cgst_amount') === null ? null : dec(taxTotal('cgst_amount')),
    sgst_amount: taxTotal('sgst_amount') === null ? null : dec(taxTotal('sgst_amount')),
    igst_amount: taxTotal('igst_amount') === null ? null : dec(taxTotal('igst_amount')),
    govt_fee: dec(lines.reduce((sum, line) => sum + (times(line, 'govt_fee') || 0n), 0n)),
    follow_up_fee: dec(lines.reduce((sum, line) => sum + (times(line, 'follow_up_fee') || 0n), 0n)),
    final_payable: dec(total('final_payable')),
    // MRP total: lines without an approved MRP count at their service price, so the saving is
    // only what approved MRPs show. null when no line has an approved MRP (nothing to compare).
    mrp: lines.some(line => line.mrp) ? dec(sumOrNull(lines.map(line => M.paise(line.mrp ?? line.service_price) * BigInt(line.quantity)))) : null,
    mrp_saving: lines.some(line => line.mrp) ? dec(lines.reduce((sum, line) => sum + (line.mrp_saving ? M.paise(line.mrp_saving) * BigInt(line.quantity) : 0n), 0n)) : null,
    earn_coins_configured: lines.reduce((sum, line) => sum + line.earn_coins_configured * line.quantity, 0),
  };
  return {
    lines, totals,
    gst_rates: [...new Set(taxed.map(line => line.gst_rate))],
    tax_complete: lines.length > 0 && lines.every(line => line.gst_configured),
    supply_type: taxed.length ? (taxed.every(line => line.supply_type === taxed[0].supply_type) ? taxed[0].supply_type : 'mixed') : null,
    missing_tax_configuration: lines.filter(line => !line.gst_configured).map(line => ({ variant_id: line.variant_id, bundle_id: line.bundle_id, service_name: line.service_name,
      reason: line.bundle_id ? 'Bundle price is GST-inclusive; no GST rate is configured for the bundle.' : 'Legacy price is GST-inclusive; no GST rate is configured for this variant.' })),
    additional_fee_notices: [...new Set(lines.map(line => line.additional_fee_notice).filter(Boolean))],
    coin_value: '1.00', rp_is_promotion: false,
  };
}

/** Totals across lines after finalizeLines(). */
function pricingSummary(items, states = null) {
  let taxable = 0n, gst = 0n, govt = 0n, follow = 0n, payable = 0n, hasTax = false;
  const notices = new Set();
  for (const item of items) {
    const quantity = BigInt(item.quantity || 1);
    payable += M.paise(String(item.final_price ?? item.price)) * quantity;
    const q = item.quote || item.pricing;
    if (!q || q.pricing_mode !== 'fixed_price') continue;
    hasTax = true;
    taxable += M.paise(q.taxable_amount) * quantity;
    gst += M.paise(q.gst_amount) * quantity;
    if (q.govt_fee) govt += M.paise(q.govt_fee) * quantity;
    if (q.follow_up_fee) follow += M.paise(q.follow_up_fee) * quantity;
    if (q.additional_fee_notice) notices.add(q.additional_fee_notice);
  }
  return {
    payable_total: Number(M.decimal(payable)),
    tax_breakdown: hasTax ? { taxable_amount: M.decimal(taxable), gst_amount: M.decimal(gst), govt_fee_amount: M.decimal(govt), follow_up_fee_amount: M.decimal(follow) } : null,
    has_additional_fees: notices.size > 0, additional_fee_notices: [...notices],
    bill: buildBill(items, states),
  };
}

/** Supplier state from configuration, customer state from the checkout address. */
async function supplyStates(conn, addressId) {
  const supplierState = process.env.SERVICE_SUPPLIER_STATE || null;
  // States are only needed for the GST snapshot, which requires the Service Master schema.
  if (!addressId || !(await masterSchemaReady(conn))) return { supplierState, customerState: null };
  const [[row]] = await conn.execute('SELECT st.state_name FROM customer_addresses a LEFT JOIN states st ON st.state_id=a.state_id WHERE a.address_id=?', [addressId]);
  return { supplierState, customerState: row?.state_name || null };
}

/** service_orders snapshot columns for a finalized line (null when the schema is not installed). */
async function orderSnapshot(conn, item, states) {
  if (!(await masterSchemaReady(conn))) return null;
  const q = item.quote;
  if (!q) {
    return { pricing_mode: 'legacy', final_payable_amount: M.decimal(M.paise(String(item.final_price ?? item.price))) };
  }
  const split = splitGst(q.gst_amount, states);
  return {
    pricing_mode: q.pricing_mode, pricing_version: q.pricing_version, service_code: q.service_code, variant_code: q.variant_code,
    professional_fee: q.professional_fee, effective_professional_fee: q.effective_professional_fee, promo_discount: q.promo_discount,
    reward_redemption_amount: q.applied_reward_redemption, taxable_amount: q.taxable_amount, gst_rate: q.gst_rate, gst_amount: q.gst_amount,
    cgst_amount: split.cgst_amount, sgst_amount: split.sgst_amount, igst_amount: split.igst_amount,
    govt_fee_type: q.govt_fee_type, govt_fee_amount: q.govt_fee, follow_up_fee_type: q.follow_up_fee_type, follow_up_fee_amount: q.follow_up_fee,
    hsn_sac: q.hsn_sac, final_payable_amount: q.final_payable_amount, reward_gain_amount: q.reward_gain, has_additional_fees: q.has_additional_fees ? 1 : 0,
    pricing_snapshot: JSON.stringify({ ...publicQuote(q), supply_type: split.supply_type, supplier_state: states.supplierState, customer_state: states.customerState, captured_at: new Date().toISOString() }),
  };
}

/** Optional client guard: refuse when the customer accepted a different total. */
function assertExpectedPayable(expected, actual) {
  if (expected === undefined || expected === null || expected === '') return;
  let accepted;
  try { accepted = M.paise(String(expected)); } catch { throw M.failure('expected_payable must be an amount.', 'INVALID_EXPECTED_PAYABLE', 400); }
  if (accepted !== M.paise(String(actual))) {
    throw Object.assign(M.failure(`The payable amount changed to ₹${M.decimal(M.paise(String(actual)))}. Review the updated price and confirm to continue.`, 'SERVICE_PRICE_CHANGED', 409), { payable: Number(actual) });
  }
}

module.exports = { priceStandaloneLines, bundleIndividualPrices, finalizeLines, pricingSummary, buildBill, supplyStates, orderSnapshot, assertExpectedPayable, enquiryOnly };
