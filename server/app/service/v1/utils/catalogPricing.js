// One customer pricing object for every catalogue endpoint (home, sections, category,
// details, search, related, top picks, campaigns) built only from the authoritative engine:
//   loadPricingConfigs/resolveConfig  -> published variant configuration (legacy or fixed_price)
//   getBestServiceOffers              -> the live campaign/CMS offer the checkout also applies
//   quoteLine                         -> payable, GST, fees, rewards (decimal-safe, paise)
//   walletCapability                  -> what the wallet can actually do right now
// The checkout (priceStandaloneLines) quotes the same config with the same offer, so the
// same variant, offer, quantity and redemption give the same payable everywhere.
//
// Never reads services.price (a stale display column) and never exposes staged/draft
// pricing: configs come from the live variant row; staged changes live elsewhere until
// published. A struck-through comparison price is returned only for a live offer or a
// manager-approved MRP (service_variants.approved_mrp); the RP price is a separate, conditional
// comparison (wallet redemption) and is never reported as a discount.
const db = require('../../../../config/database');
const M = require('./serviceMoney');
const { quoteLine } = require('./servicePricing');
const { loadPricingConfigs } = require('./customerPricing');
const { getBestServiceOffers } = require('./serviceOffers');
const { walletCapability } = require('./serviceReadinessSchema');
const { masterSchemaReady } = require('./serviceMasterSchema');

const PRICING_CONTRACT = 'customer_pricing.v1';
/** Keeps a legacy field's JSON type (MySQL decimals arrive as strings, computed ones as numbers). */
const sameType = (previous, decimal) => (typeof previous === 'string' ? M.decimal(M.paise(String(decimal))) : Number(decimal));
const ids = list => [...new Set((list || []).map(Number).filter(id => Number.isInteger(id) && id > 0))];

/** Whole-percent saving, rounded down (the existing Service Home contract); null without a saving. */
function discountPercent(regular, offer) {
  const r = M.paise(regular), o = M.paise(offer);
  if (r <= 0n || o >= r) return null;
  return Number(((r - o) * 100n) / r);
}

function unavailable(base, reason, extra = {}) {
  return { ...base, enquiry_only: true, purchasable: false, unavailable_reason: reason, cta: 'enquire',
    payable: null, regular_payable: null, offer_payable: null, has_offer: false, discount_percent: null, compare_at_price: null,
    price_display: { mrp: null, mrp_source: null, mrp_basis: null, regular_price: null, service_price: null, has_strike_through: false, discount_percent: null, discount_source: null,
      price_comparison: { type: 'none', compare_price: null, sale_price: null, saving: '0.00', is_promotion: false },
      rp_available: false, rp_price: null, rp_redeem_coins: 0, rp_benefit: '0.00', rp_unavailable_reason: reason, rp_requires_wallet_balance: false, rp_comparison: null,
      coin_value: '1.00', earn_available: false, earn_coins: 0, configured: { rp_price: null, rp_redeem_coins: 0, rp_benefit: '0.00', earn_coins: 0, approved_mrp: null } },
    ...extra };
}

const less = (a, b) => M.decimal(M.paise(a) - M.paise(b));

/**
 * The manager-approved MRP when it is a valid comparison for this quote: same basis as the
 * payable (GST and fixed fees included) and not below the regular payable. Otherwise null
 * (the Pricing Consistency Audit reports an approved MRP below the price).
 */
function validApprovedMrp(config, regular) {
  if (config?.approved_mrp == null || regular?.payable_without_redemption == null) return null;
  const mrp = M.paise(String(config.approved_mrp));
  return mrp > 0n && mrp >= M.paise(regular.payable_without_redemption) ? M.decimal(mrp) : null;
}

/**
 * Product-module display block (MRP / Service price / RP price) derived from the same quote.
 *   mrp            approved MRP (mrp_source 'approved_mrp') or, without one, the regular payable
 *   service_price  payable before RP redemption (offer applied when live)
 *   price_comparison  MRP vs service price: 'promotional_offer' (live campaign offer) or
 *                  'approved_mrp' (approved regular comparison price) — the only strike-through
 *   rp_comparison  service price vs RP price: a conditional wallet redemption, never a promotion
 * RP price is returned only when redemption is actually usable; configured values are kept apart.
 */
function priceDisplay({ regular, quote, hasOffer, canRedeem, canEarn, earn, maxRedeem, capability, approvedMrp = null }) {
  const benefit = less(quote.payable_without_redemption, quote.payable_with_max_redemption);
  const mrp = approvedMrp ?? regular.payable_without_redemption;
  const salePrice = quote.payable_without_redemption;
  const strike = M.paise(mrp) > M.paise(salePrice);
  const comparisonType = !strike ? 'none' : hasOffer ? 'promotional_offer' : 'approved_mrp';
  const blockedByOffer = hasOffer && Number(regular.rewards?.max_redeem_coins || 0) > 0;
  const reason = canRedeem ? null
    : blockedByOffer ? 'Reward points cannot be used with this offer.'
    : maxRedeem <= 0 ? 'Reward points cannot be used for this service.'
    : capability?.unavailable_reason || 'Reward points are not available for services right now.';
  return {
    mrp, mrp_source: approvedMrp ? 'approved_mrp' : 'regular_price',
    mrp_basis: 'payable_incl_gst_and_fixed_fees',
    regular_price: regular.payable_without_redemption,
    service_price: salePrice,
    has_strike_through: strike,
    discount_percent: strike ? discountPercent(mrp, salePrice) : null,
    discount_source: strike ? (hasOffer ? 'offer' : 'approved_mrp') : null,
    price_comparison: { type: comparisonType, compare_price: strike ? mrp : null, sale_price: salePrice, saving: strike ? less(mrp, salePrice) : '0.00', is_promotion: comparisonType === 'promotional_offer' },
    rp_available: canRedeem,
    rp_price: canRedeem ? quote.payable_with_max_redemption : null,
    rp_redeem_coins: canRedeem ? maxRedeem : 0,
    rp_benefit: canRedeem ? benefit : '0.00',
    rp_unavailable_reason: reason,
    rp_requires_wallet_balance: canRedeem,
    rp_comparison: canRedeem ? { type: 'conditional_reward_redemption', is_promotion: false, base_price: salePrice, rp_price: quote.payable_with_max_redemption, saving: benefit, coins: maxRedeem, condition: 'wallet_balance' } : null,
    coin_value: quote.coin_value || '1.00',
    earn_available: canEarn, earn_coins: canEarn ? earn : 0,
    // Configuration only (dashboard/diagnostics). Never display as an available RP price.
    configured: { rp_price: maxRedeem > 0 ? quote.payable_with_max_redemption : null, rp_redeem_coins: maxRedeem, rp_benefit: maxRedeem > 0 ? benefit : '0.00', earn_coins: earn, approved_mrp: approvedMrp },
  };
}

/**
 * The customer pricing object for one variant (pure; shared with the Service Home resolver).
 * config: resolveConfig() output; offer: best live offer {price, contentId, campaignId} or null;
 * capability: walletCapability(); live: variant + service + category published and active.
 */
function pricingFromConfig(config, offer, capability, { variantId, serviceId, live = true } = {}) {
  const base = { contract: PRICING_CONTRACT, variant_id: variantId ?? null, service_id: serviceId ?? null, pricing_mode: config.pricing_mode, pricing_version: config.pricing_version ?? null, available: live };
  if (config.pricing_mode === 'enquiry_only') return unavailable(base, 'Available on enquiry only.');
  // A zero or missing price is never shown as a bookable ₹0 service.
  if (!(M.paise(String(config.price ?? 0)) > 0n)) return unavailable(base, 'Price on enquiry.', { pricing_mode: 'enquiry_only', configured_pricing_mode: config.pricing_mode });
  let regular, quote;
  try {
    regular = quoteLine(config);
    quote = offer && M.paise(String(offer.price)) <= M.paise(String(config.price)) ? quoteLine(config, { offerPrice: M.decimal(M.paise(String(offer.price))) }) : regular;
  } catch (error) {
    return unavailable(base, 'Pricing is being updated. Please try again later.', { pricing_error: error.code || 'SERVICE_PRICING_CONFIG' });
  }
  const hasOffer = quote !== regular;
  const earn = Number(quote.rewards?.earn_coins || 0), maxRedeem = Number(quote.rewards?.max_redeem_coins || 0);
  const canEarn = Boolean(capability?.earning_enabled) && earn > 0, canRedeem = Boolean(capability?.redemption_enabled) && maxRedeem > 0;
  return {
    ...base, enquiry_only: false, purchasable: live, unavailable_reason: live ? null : 'Not available right now.', cta: 'book',
    // Amounts are decimal strings in rupees (2 places). payable = what the customer pays before redemption.
    payable: quote.payable_without_redemption,
    regular_payable: regular.payable_without_redemption,
    offer_payable: hasOffer ? quote.payable_without_redemption : null,
    has_offer: hasOffer,
    discount_percent: hasOffer ? discountPercent(regular.payable_without_redemption, quote.payable_without_redemption) : null,
    compare_at_price: hasOffer ? regular.payable_without_redemption : null,
    offer: hasOffer ? { content_id: offer.contentId ?? null, campaign_id: offer.campaignId ?? null } : null,
    display_price: quote.display_price ?? quote.payable_without_redemption,
    professional_fee: quote.effective_professional_fee,
    mrp_excl_gst: quote.mrp_excl_gst,
    tax_inclusive: quote.tax_inclusive,
    gst_rate: quote.gst_rate, gst_amount: quote.gst_amount, taxable_amount: quote.taxable_amount,
    govt_fee_type: quote.govt_fee_type, govt_fee: quote.govt_fee,
    follow_up_fee_type: quote.follow_up_fee_type, follow_up_fee: quote.follow_up_fee,
    has_additional_fees: quote.has_additional_fees, additional_fee_notice: quote.additional_fee_notice,
    // Only what the customer can actually use is advertised.
    payable_with_max_redemption: canRedeem ? quote.payable_with_max_redemption : quote.payable_without_redemption,
    max_reward_redemption: canRedeem ? quote.max_reward_redemption : '0.00',
    reward_gain: canEarn ? quote.reward_gain : '0.00',
    rewards: {
      // configured_*: the variant's reward configuration. earn_coins / max_redeem_coins: what the
      // customer can actually get now (0 while the wallet capability is disabled).
      configured_earn_coins: earn, configured_max_redeem_coins: maxRedeem,
      earn_coins: canEarn ? earn : 0,
      max_redeem_coins: canRedeem ? maxRedeem : 0,
      can_earn: canEarn, can_redeem: canRedeem,
      earning_enabled: Boolean(capability?.earning_enabled), redemption_enabled: Boolean(capability?.redemption_enabled),
      max_redemption_is_conditional: canRedeem, // needs enough coins in the wallet
      redemption_blocked_by_offer: hasOffer && Number(regular.rewards?.max_redeem_coins || 0) > 0,
      reward_fraction_pending: Boolean(quote.reward_fraction_pending),
      unavailable_reason: capability?.earning_enabled && capability?.redemption_enabled ? null : capability?.unavailable_reason || null,
    },
    price_display: priceDisplay({ regular, quote, hasOffer, canRedeem, canEarn, earn, maxRedeem, capability, approvedMrp: validApprovedMrp(config, regular) }),
  };
}

/**
 * Map(variant_id -> customer_pricing). Inactive variants are priced but never chosen as a
 * starting price.
 */
async function priceVariants(variantIds, conn = db, { wallet = null } = {}) {
  const list = ids(variantIds);
  const out = new Map();
  if (!list.length) return out;
  const masterReady = await masterSchemaReady(conn);
  const [rows] = await conn.query(`SELECT v.id, v.service_id, v.status, v.price, s.status AS service_status, c.status AS category_status
      ${masterReady ? ', s.publication_status' : ", 'published' AS publication_status"}
    FROM service_variants v JOIN services s ON s.id=v.service_id LEFT JOIN service_categories c ON c.id=s.category_id WHERE v.id IN (?)`, [list]);
  const configs = await loadPricingConfigs(list, conn);
  const offers = await getBestServiceOffers(list, conn);
  const capability = wallet || await walletCapability(conn);
  for (const row of rows) {
    const id = Number(row.id);
    const live = Number(row.status) === 1 && Number(row.service_status) === 1 && Number(row.category_status ?? 1) === 1 && row.publication_status === 'published';
    const config = configs.get(id) || { pricing_mode: 'legacy', price: row.price, rewards: {}, pricing_version: null };
    out.set(id, pricingFromConfig(config, offers.get(id) || null, capability, { variantId: id, serviceId: Number(row.service_id), live }));
  }
  return out;
}

/** Lowest purchasable payable among a service's variants. */
function startingPrice(pricings) {
  const eligible = pricings.filter(p => p && p.purchasable && !p.enquiry_only && p.payable != null && M.paise(p.payable) > 0n);
  if (!eligible.length) return { starting_price: null, starting_variant_id: null, is_starting_price: false, enquiry_only: pricings.length > 0 && pricings.every(p => p?.enquiry_only), variant_count: pricings.length, purchasable_variant_count: 0 };
  eligible.sort((a, b) => (M.paise(a.payable) < M.paise(b.payable) ? -1 : M.paise(a.payable) > M.paise(b.payable) ? 1 : a.variant_id - b.variant_id));
  const distinct = new Set(eligible.map(p => p.payable));
  return { starting_price: eligible[0].payable, starting_variant_id: eligible[0].variant_id, is_starting_price: distinct.size > 1, enquiry_only: false, variant_count: pricings.length, purchasable_variant_count: eligible.length };
}

/** Map(service_id -> { ...startingPrice, customer_pricing: pricing of the starting variant }). */
async function priceServices(serviceIds, conn = db, options = {}) {
  const list = ids(serviceIds);
  const out = new Map();
  if (!list.length) return out;
  const [variants] = await conn.query('SELECT id, service_id, title, variant_name FROM service_variants WHERE service_id IN (?) ORDER BY id', [list]);
  const prices = await priceVariants(variants.map(v => v.id), conn, options);
  for (const serviceId of list) {
    const own = variants.filter(v => Number(v.service_id) === serviceId).map(v => prices.get(Number(v.id))).filter(Boolean);
    const start = startingPrice(own.filter(p => p.available || p.enquiry_only));
    const pricing = start.starting_variant_id ? prices.get(start.starting_variant_id) : own.find(p => p.enquiry_only) || null;
    const rep = pricing && variants.find(v => Number(v.id) === Number(pricing.variant_id));
    // The variant whose price the listing shows (the starting price, or an enquiry variant).
    out.set(serviceId, { ...start, customer_pricing: pricing,
      representative_variant: rep ? { variant_id: Number(rep.id), title: rep.title || rep.variant_name, is_starting_price_variant: Boolean(start.starting_variant_id) } : null });
  }
  return out;
}

/**
 * Attaches customer_pricing to listing rows in place. A row with a variant gets that
 * variant's pricing; otherwise the service's starting price. Legacy fields are kept, except
 * `price` on service-level rows, which is corrected from the stale services.price column to
 * the starting payable when one exists (installed apps keep showing a correct amount).
 */
async function attachCatalogPricing(items, { variantKey = 'variant_id', serviceKey = 'service_id', correctServicePrice = false } = {}, conn = db) {
  const list = (items || []).filter(item => item && typeof item === 'object');
  if (!list.length) return items;
  const wallet = await walletCapability(conn);
  const variantRows = list.filter(item => item[variantKey]);
  const serviceRows = list.filter(item => !item[variantKey] && item[serviceKey]);
  const variants = await priceVariants(variantRows.map(item => item[variantKey]), conn, { wallet });
  const services = await priceServices(serviceRows.map(item => item[serviceKey]), conn, { wallet });
  for (const item of variantRows) {
    const pricing = variants.get(Number(item[variantKey]));
    if (pricing) { item.customer_pricing = pricing; alignLegacyListingFields(item, pricing); }
  }
  for (const item of serviceRows) {
    const start = services.get(Number(item[serviceKey]));
    if (!start) continue;
    Object.assign(item, { customer_pricing: start.customer_pricing, starting_price: start.starting_price, starting_variant_id: start.starting_variant_id, is_starting_price: start.is_starting_price,
      representative_variant: start.representative_variant, purchasable_variant_count: start.purchasable_variant_count });
    if (start.enquiry_only) item.enquiry_only = true;
    if (correctServicePrice && start.starting_price != null) {
      if (!('listed_price_legacy' in item) && 'price' in item) item.listed_price_legacy = item.price;
      item.price = sameType(item.price, start.starting_price);
    }
  }
  return items;
}

/**
 * Legacy listing fields (price, mrp, original_price, discount_percent, coins) follow the
 * engine so installed apps show the same amount as checkout: a strike-through only with a
 * live offer, and coins only when earning is actually enabled.
 */
function alignLegacyListingFields(item, pricing) {
  if (!item || !pricing || pricing.enquiry_only || pricing.payable == null) return item;
  const payable = pricing.payable, compare = pricing.price_display?.mrp ?? pricing.compare_at_price ?? pricing.payable;
  if ('price' in item) item.price = sameType(item.price, payable);
  if ('mrp' in item) item.mrp = sameType(item.mrp, compare);
  if ('original_price' in item) item.original_price = sameType(item.original_price, compare);
  if ('discount_percent' in item) item.discount_percent = pricing.price_display?.discount_percent ?? pricing.discount_percent ?? 0;
  if ('coins' in item) item.coins = pricing.rewards.earn_coins;
  return item;
}

/** Legacy variant fields: strike-through (original_price) only with a live offer. */
function alignLegacyVariantFields(variant, pricing) {
  if (!variant || !pricing || pricing.enquiry_only) return variant;
  variant.customer_pricing = pricing;
  if ('original_price' in variant && !pricing.has_offer) variant.original_price = sameType(variant.original_price, pricing.price_display?.mrp ?? pricing.regular_payable);
  return variant;
}

module.exports = { sameType, PRICING_CONTRACT, validApprovedMrp, pricingFromConfig, priceVariants, priceServices, startingPrice, attachCatalogPricing, alignLegacyVariantFields, alignLegacyListingFields, discountPercent };
