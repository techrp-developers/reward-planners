// Adapts customer-facing catalogue responses to the pricing engine.
// Backward compatibility: for fixed_price variants the long-standing `price` field
// keeps meaning "what the customer pays" (payable before reward redemption), so
// existing app versions display a correct amount. The excl.-GST fee and tax
// breakdown are added as new structured fields. Legacy variants are untouched.
const db = require('../../../../config/database');
const M = require('./serviceMoney');
const { resolveConfig, quoteLine, catalogueFields } = require('./servicePricing');
const { masterSchemaReady } = require('./serviceMasterSchema');

async function loadPricingConfigs(variantIds, conn = db) {
  const ids = [...new Set((variantIds || []).map(Number).filter(id => Number.isInteger(id) && id > 0))];
  const configs = new Map();
  if (!ids.length || !(await masterSchemaReady(conn))) return configs;
  const [rows] = await conn.query(`SELECT v.*, s.pricing_mode AS service_pricing_mode, s.pricing_version AS service_pricing_version,
      s.gst_rate AS service_gst_rate, s.hsn_sac, s.service_code
    FROM service_variants v JOIN services s ON s.id=v.service_id WHERE v.id IN (?)`, [ids]);
  for (const row of rows) {
    configs.set(Number(row.id), resolveConfig(
      { pricing_mode: row.service_pricing_mode, pricing_version: row.service_pricing_version, gst_rate: row.service_gst_rate, hsn_sac: row.hsn_sac, service_code: row.service_code },
      row,
    ));
  }
  return configs;
}

/** Customer price for a variant at an optional offer price; null when not convertible. */
function payableFor(config, offerPrice = null) {
  if (!config || config.pricing_mode !== 'fixed_price') return null;
  return Number(quoteLine(config, { offerPrice }).payable_without_redemption);
}

/**
 * Rewrites listing items in place. keys: variant id, price, mrp, coins, discount.
 * Items whose variant is legacy keep their original values.
 */
async function applyCustomerPricing(items, keys = {}, conn = db) {
  const k = { variant: 'variant_id', price: 'price', mrp: 'mrp', coins: 'coins', discount: 'discount_percent', ...keys };
  const list = (items || []).filter(Boolean);
  const configs = await loadPricingConfigs(list.map(item => item[k.variant]), conn);
  if (!configs.size) return items;
  for (const item of list) {
    const config = configs.get(Number(item[k.variant]));
    if (!config || config.pricing_mode === 'legacy') continue;
    const fields = catalogueFields(config);
    Object.assign(item, { pricing: fields, pricing_mode: fields.pricing_mode, show_enquiry: fields.show_enquiry });
    if (config.pricing_mode === 'enquiry_only') { item.enquiry = true; continue; }
    const payable = Number(fields.payable_without_redemption);
    item[k.price] = payable;
    if (k.mrp in item) item[k.mrp] = payable;
    if (k.discount in item) item[k.discount] = 0;
    if (k.coins in item) item[k.coins] = fields.reward_gain === null ? 0 : Math.floor(Number(fields.reward_gain));
  }
  return items;
}

/** Variant rows returned by service-detail endpoints (price/original_price columns). */
async function applyVariantPricing(variants, conn = db) {
  const list = (variants || []).filter(Boolean);
  const configs = await loadPricingConfigs(list.map(variant => variant.id), conn);
  if (!configs.size) return variants;
  for (const variant of list) {
    const config = configs.get(Number(variant.id));
    if (!config || config.pricing_mode === 'legacy') continue;
    const fields = catalogueFields(config);
    Object.assign(variant, fields);
    if (config.pricing_mode === 'fixed_price') {
      variant.price = fields.payable_without_redemption;
      if ('original_price' in variant) variant.original_price = fields.payable_without_redemption;
    }
  }
  return variants;
}

/** Offer rows from attachServiceOffers: convert excl.-GST offer prices for fixed variants. */
async function convertOfferPrices(services, variantByService, conn = db) {
  const configs = await loadPricingConfigs([...variantByService.values()], conn);
  if (!configs.size) return services;
  for (const service of services || []) {
    const config = configs.get(Number(variantByService.get(Number(service.id))));
    if (!config || config.pricing_mode !== 'fixed_price' || service.offer_price == null) continue;
    service.offer_price = payableFor(config, M.decimal(M.paise(String(service.offer_price))));
    service.regular_price = payableFor(config);
  }
  return services;
}

module.exports = { loadPricingConfigs, payableFor, applyCustomerPricing, applyVariantPricing, convertOfferPrices };
