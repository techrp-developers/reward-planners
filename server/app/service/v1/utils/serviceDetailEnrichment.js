// Shared enrichment for customer service details (GET /service/details/:id and the direct
// category flow): authoritative per-variant pricing, the service starting price, effective
// documents per variant, approved support contact and trust statistics, wallet
// capabilities, and duplicate-free content. Legacy fields stay in place.
const db = require('../../../../config/database');
const { priceVariants, startingPrice, alignLegacyVariantFields, sameType } = require('./catalogPricing');
const { walletCapability, activeDocumentsSql } = require('./serviceReadinessSchema');
const { resolveDocuments } = require('./serviceBookingForm');
const { customVariantIds, appliesToVariant } = require('./serviceDocumentModes');
const { createSupportTrustModel } = require('../models/serviceSupportTrustModel');

const norm = value => JSON.stringify(value ?? null).toLowerCase().replace(/\s+/g, ' ').replace(/[“”]/g, '"').trim();

/** Removes repeated entries (same normalised text), keeping the first. Non-arrays pass through. */
function dedupeList(list, keyOf = item => item) {
  if (!Array.isArray(list)) return list;
  const seen = new Set();
  return list.filter(item => { const key = norm(keyOf(item)); if (seen.has(key)) return false; seen.add(key); return true; });
}

/** service_sections: identical sections once; FAQ questions once. */
function dedupeSections(sections) {
  return dedupeList(sections || [], s => [s.section_type, s.title, s.content]).map(section => (
    Array.isArray(section.content) && /faq/i.test(section.section_type || '')
      ? { ...section, content: dedupeList(section.content, item => (item && typeof item === 'object' ? item.question ?? item.title ?? item : item)) }
      : section));
}

/** Legacy wallet payload for customers (no internal error codes). */
const publicWallet = wallet => ({ settlement_enabled: wallet.settlement_enabled, redemption_enabled: wallet.redemption_enabled, earning_enabled: wallet.earning_enabled, unavailable_reason: wallet.unavailable_reason });

async function enrichServiceDetail({ service, variants = [], serviceSections = null }, conn = db) {
  const wallet = await walletCapability(conn);
  const prices = await priceVariants(variants.map(v => v.id), conn, { wallet });
  const [docs] = await conn.query(`SELECT * FROM service_documents WHERE service_id=?${await activeDocumentsSql(conn)} ORDER BY sort_order, id`, [service.id]);
  const customizedVariants = await customVariantIds(conn, service.id);
  const supportTrust = createSupportTrustModel(conn);
  const support = await supportTrust.effectiveSupport(conn, { serviceId: service.id, categoryId: service.category_id || null });
  const trust = await supportTrust.approvedClaims(conn, { serviceId: service.id, categoryId: service.category_id || null });
  for (const variant of variants) {
    const pricing = prices.get(Number(variant.id));
    alignLegacyVariantFields(variant, pricing);
    if (pricing?.enquiry_only) variant.customer_pricing = pricing;
    // Documents requested after payment for this variant (conditional ones depend on booking answers).
    variant.effective_documents = resolveDocuments(docs, { variantId: variant.id, answers: {}, custom_variant_ids: customizedVariants });
    variant.conditional_documents = docs.filter(doc => doc.requirement_type === 'conditional' && doc.condition_rule && appliesToVariant(doc, variant.id, customizedVariants))
      .map(doc => ({ document_key: doc.document_key, document_name: doc.document_name, condition_note: doc.condition_note || 'Depends on your booking details' }));
    // Only approved, evidenced statistics; legacy unapproved section values are not shown.
    variant.trust_stats = trust;
    for (const key of ['features', 'details', 'when_required', 'journey', 'paragraphs']) {
      if (Array.isArray(variant[key])) variant[key] = dedupeList(variant[key], item => (item && typeof item === 'object' && 'title' in item ? [item.title, item.content] : item));
    }
  }
  const start = startingPrice(variants.map(v => prices.get(Number(v.id))).filter(p => p && (p.available || p.enquiry_only)));
  Object.assign(service, { starting_price: start.starting_price, starting_variant_id: start.starting_variant_id, is_starting_price: start.is_starting_price, enquiry_only: start.enquiry_only });
  if (start.starting_price != null && 'price' in service) { service.listed_price_legacy = service.price; service.price = sameType(service.price, start.starting_price); }
  return {
    support, trust_stats: trust, wallet_capabilities: publicWallet(wallet),
    service_sections: serviceSections ? dedupeSections(serviceSections) : serviceSections,
  };
}

module.exports = { enrichServiceDetail, dedupeList, dedupeSections, publicWallet };
