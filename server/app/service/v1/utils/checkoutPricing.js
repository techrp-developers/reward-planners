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
    if (!config || config.pricing_mode === 'legacy') { item.pricing_mode = 'legacy'; continue; }
    if (config.pricing_mode === 'enquiry_only') {
      if (onEnquiry === 'throw') throw enquiryOnly(item.service_name);
      Object.assign(item, { pricing_mode: 'enquiry_only', unavailable: true, unavailable_reason: 'Available on enquiry only. Remove it and submit an enquiry.' });
      continue;
    }
    const offerFee = item.offer_fee ?? null;
    const quote = quoteLine(config, { offerPrice: offerFee });
    Object.assign(item, {
      pricing_mode: config.pricing_mode, pricing_config: config, pricing: publicQuote(quote),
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

/** Totals across lines after finalizeLines(). */
function pricingSummary(items) {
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

module.exports = { priceStandaloneLines, bundleIndividualPrices, finalizeLines, pricingSummary, supplyStates, orderSnapshot, assertExpectedPayable, enquiryOnly };
