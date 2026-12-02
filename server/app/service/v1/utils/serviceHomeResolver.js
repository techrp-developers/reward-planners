// Resolves a Service Home layout snapshot into the customer response.
// Only live, eligible content is returned: drafts, archived/disabled services, inactive
// bundles, expired campaigns, out-of-schedule items, invalid destinations and empty
// sections are dropped. Prices come only from the Service Master pricing engine.
// The response is not user-specific (the endpoint is public), so it may be cached.
const M = require('./serviceMoney');
const { SECTIONS, ORDER_STATUSES } = require('./serviceHomeRegistry');
const { resolveConfig, quoteLine } = require('./servicePricing');
const { getBestServiceOffers, getBestBundleOffer } = require('./serviceOffers');
const { masterSchemaReady } = require('./serviceMasterSchema');

const CDN = 'https://cdn.rewardplanners.com';
const publicUrl = (path, version) => !path ? null : /^https:\/\//.test(path) ? path : `${CDN}/${path}${version ? `?v=${new Date(version).getTime()}` : ''}`;
const parse = value => { if (value == null || typeof value === 'object') return value ?? null; try { return JSON.parse(value); } catch { return null; } };
const inWindow = (row, now) => (!row.start_at || new Date(row.start_at) <= now) && (!row.end_at || new Date(row.end_at) >= now);
const ids = values => [...new Set(values.map(Number).filter(n => Number.isInteger(n) && n > 0))];

function allowedExternalUrl(url) {
  let parsed; try { parsed = new URL(String(url)); } catch { return false; }
  if (parsed.protocol !== 'https:') return false;
  const hosts = String(process.env.SERVICE_HOME_ALLOWED_URL_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
  return hosts.some(host => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`));
}

/** Loads every entity referenced by the given snapshot sections in a fixed number of queries. */
async function loadCatalogue(conn, partialRefs = {}) {
  const refs = { services: [], categories: [], bundles: [], banners: [], campaigns: [], ...partialRefs };
  const master = await masterSchemaReady(conn);
  const serviceIds = ids(refs.services), categoryIds = ids(refs.categories), bundleIds = ids(refs.bundles), bannerIds = ids(refs.banners), campaignIds = ids(refs.campaigns);
  const out = { services: new Map(), variants: new Map(), variantsByService: new Map(), categories: new Map(), bundles: new Map(), bundleItems: new Map(), banners: new Map(), campaigns: new Map(), master };
  if (bannerIds.length) {
    const [rows] = await conn.query('SELECT * FROM service_banners WHERE id IN (?)', [bannerIds]);
    for (const row of rows) out.banners.set(Number(row.id), row);
  }
  // Banner and category destinations can reference further services/categories/bundles.
  for (const banner of out.banners.values()) {
    if (['service', 'enquiry'].includes(banner.redirect_type)) serviceIds.push(Number(banner.redirect_id));
    if (banner.redirect_type === 'service_category') categoryIds.push(Number(banner.redirect_id));
    if (banner.redirect_type === 'bundle') bundleIds.push(Number(banner.redirect_id));
    if (banner.redirect_type === 'campaign') campaignIds.push(Number(banner.redirect_id));
    if (banner.redirect_type === 'services') serviceIds.push(...(parse(banner.redirect_ids) || []).map(Number));
  }
  if (categoryIds.length) {
    const [rows] = await conn.query('SELECT id,name,icon,status,display_type,direct_service_id,slug,service_scope,updated_at FROM service_categories WHERE id IN (?)', [ids(categoryIds)]);
    for (const row of rows) { out.categories.set(Number(row.id), row); if (row.direct_service_id) serviceIds.push(Number(row.direct_service_id)); }
  }
  if (bundleIds.length) {
    const [rows] = await conn.query('SELECT id,name,description,type,status,banner_image,bundle_price,original_price,updated_at FROM service_bundles WHERE id IN (?)', [ids(bundleIds)]);
    for (const row of rows) out.bundles.set(Number(row.id), row);
    const [items] = await conn.query('SELECT bundle_id,service_id,variant_id,price,is_required FROM service_bundle_items WHERE bundle_id IN (?) ORDER BY sort_order,id', [ids(bundleIds)]);
    for (const item of items) { const list = out.bundleItems.get(Number(item.bundle_id)) || []; list.push(item); out.bundleItems.set(Number(item.bundle_id), list); serviceIds.push(Number(item.service_id)); }
  }
  const allServices = ids(serviceIds);
  if (allServices.length) {
    const [rows] = await conn.query(`SELECT s.id,s.name,s.description,s.service_image,s.updated_at,s.status,s.show_enquiry,s.category_id,s.rating,s.total_orders,
        ${master ? 's.pricing_mode,s.pricing_version,s.gst_rate AS service_gst_rate,s.hsn_sac,s.service_code,s.publication_status' : "'legacy' AS pricing_mode, 1 AS pricing_version, NULL AS service_gst_rate, NULL AS hsn_sac, NULL AS service_code, 'published' AS publication_status"},
        c.status AS category_status, c.name AS category_name
      FROM services s LEFT JOIN service_categories c ON c.id=s.category_id WHERE s.id IN (?)`, [allServices]);
    for (const row of rows) out.services.set(Number(row.id), row);
    const [variants] = await conn.query('SELECT * FROM service_variants WHERE service_id IN (?) ORDER BY id', [allServices]);
    for (const variant of variants) {
      out.variants.set(Number(variant.id), variant);
      const list = out.variantsByService.get(Number(variant.service_id)) || []; list.push(variant); out.variantsByService.set(Number(variant.service_id), list);
    }
  }
  if (campaignIds.length) {
    const [rows] = await conn.query('SELECT campaign_id,title,status,campaign_type,start_at,end_at FROM campaigns WHERE campaign_id IN (?)', [ids(campaignIds)]);
    for (const row of rows) out.campaigns.set(Number(row.campaign_id), row);
  }
  out.offers = await getBestServiceOffers([...out.variants.keys()], conn);
  return out;
}

const serviceLive = (cat, id) => {
  const s = cat.services.get(Number(id));
  return Boolean(s && Number(s.status) === 1 && s.publication_status === 'published' && Number(s.category_status) === 1);
};
const variantLive = (cat, variant) => Boolean(variant && Number(variant.status) === 1 && serviceLive(cat, variant.service_id));
const campaignLive = (campaign, now) => Boolean(campaign && campaign.status === 'active' && (!campaign.start_at || new Date(campaign.start_at) <= now) && (!campaign.end_at || new Date(campaign.end_at) >= now));

/** Customer pricing for one variant — engine output only, never stored in the layout. */
function priceVariant(cat, variant) {
  const service = cat.services.get(Number(variant.service_id));
  const config = resolveConfig({ pricing_mode: service.pricing_mode, pricing_version: service.pricing_version, gst_rate: service.service_gst_rate, hsn_sac: service.hsn_sac, service_code: service.service_code }, variant);
  if (config.pricing_mode === 'enquiry_only') return { pricing_mode: 'enquiry_only', pricing_version: config.pricing_version, enquiry_only: true, cta: 'enquire' };
  const offer = cat.offers.get(Number(variant.id)) || null;
  const regular = quoteLine(config);
  const current = offer ? quoteLine(config, { offerPrice: M.decimal(M.paise(String(offer.price))) }) : regular;
  const regularPaise = M.paise(regular.payable_without_redemption), currentPaise = M.paise(current.payable_without_redemption);
  return {
    pricing_mode: config.pricing_mode, pricing_version: config.pricing_version, enquiry_only: false, cta: 'book',
    payable: current.payable_without_redemption,
    regular_payable: regular.payable_without_redemption,
    offer_payable: offer ? current.payable_without_redemption : null,
    discount_percent: offer && regularPaise > currentPaise ? Number(((regularPaise - currentPaise) * 100n) / regularPaise) : null,
    payable_with_max_redemption: current.payable_with_max_redemption,
    max_reward_redemption: current.max_reward_redemption,
    max_redemption_is_conditional: true, // applies only if the customer holds enough coins
    gst_included: true, gst_rate: current.gst_rate, gst_amount: current.gst_amount,
    has_additional_fees: current.has_additional_fees, additional_fee_notice: current.additional_fee_notice,
    reward_gain: current.reward_gain, can_redeem: current.rewards.can_redeem, can_earn: current.rewards.can_earn,
    offer: offer ? { campaign_id: offer.campaignId, content_id: offer.contentId } : null,
  };
}

/** Lowest-priced live variant of a service (enquiry-only only if nothing is bookable). */
function defaultVariant(cat, serviceId) {
  const live = (cat.variantsByService.get(Number(serviceId)) || []).filter(variant => Number(variant.status) === 1);
  let best = null, bestPrice = null;
  for (const variant of live) {
    let pricing; try { pricing = priceVariant(cat, variant); } catch { continue; }
    const price = pricing.enquiry_only ? null : M.paise(pricing.payable);
    if (!best || (price !== null && (bestPrice === null || price < bestPrice))) { best = { variant, pricing }; bestPrice = price; }
  }
  return best;
}

function serviceCard(cat, item) {
  const variant = item.variant_id ? cat.variants.get(Number(item.variant_id)) : null;
  const chosen = variant ? (variantLive(cat, variant) ? { variant, pricing: safePrice(cat, variant) } : null) : serviceLive(cat, item.service_id) ? defaultVariant(cat, item.service_id) : null;
  if (!chosen || !chosen.pricing) return null;
  const service = cat.services.get(Number(chosen.variant.service_id));
  return {
    item_type: variant ? 'variant' : 'service', service_id: Number(service.id), variant_id: Number(chosen.variant.id),
    title: item.display_name || (variant ? chosen.variant.title : service.name), subtitle: item.subtitle || null,
    service_name: service.name, variant_title: chosen.variant.title, category_name: service.category_name,
    image_url: publicUrl(item.image_url) || publicUrl(service.service_image, service.updated_at) || publicUrl(chosen.variant.image_url),
    background_color: item.background_color || null, background: parse(item.background_config),
    // A custom CTA never turns an enquiry-only service into a booking prompt.
    cta_label: chosen.pricing.enquiry_only ? 'Enquire Now' : (item.cta_text || 'Book Now'),
    rating: Number(service.rating || 0), total_orders: Number(service.total_orders || 0),
    pricing: chosen.pricing,
    navigation: chosen.pricing.enquiry_only ? { type: 'enquiry', service_id: Number(service.id), variant_id: Number(chosen.variant.id) } : variant ? { type: 'variant', service_id: Number(service.id), variant_id: Number(variant.id) } : { type: 'service', service_id: Number(service.id) },
  };
}
function safePrice(cat, variant) { try { return priceVariant(cat, variant); } catch { return null; } }

function categoryTile(cat, item) {
  if (item.item_type === 'service') {
    const card = serviceCard(cat, item);
    return card && { item_type: 'service', title: card.title, icon_url: card.image_url, background_color: item.background_color || null, navigation: card.navigation };
  }
  const category = cat.categories.get(Number(item.category_id));
  if (!category || Number(category.status) !== 1) return null;
  let navigation = { type: 'service_category', category_id: Number(category.id), display_type: category.display_type };
  if (category.display_type === 'direct') {
    if (!serviceLive(cat, category.direct_service_id)) return null;
    navigation = { type: 'service', service_id: Number(category.direct_service_id), category_id: Number(category.id) };
  }
  return { item_type: 'category', category_id: Number(category.id), title: item.display_name || category.name, icon_url: publicUrl(item.image_url) || publicUrl(category.icon), background_color: item.background_color || null, navigation };
}

function bundleCard(cat, item, liveOffers) {
  const bundle = cat.bundles.get(Number(item.bundle_id));
  const parts = cat.bundleItems.get(Number(item.bundle_id)) || [];
  if (!bundle || Number(bundle.status) !== 1 || !parts.length) return null;
  // Checkout refuses a bundle whose services are unavailable, so the card is hidden too.
  if (!parts.every(part => variantLive(cat, cat.variants.get(Number(part.variant_id))))) return null;
  const base = {
    item_type: 'bundle', bundle_id: Number(bundle.id), bundle_type: bundle.type,
    title: item.display_name || bundle.name, subtitle: item.subtitle || bundle.description, label: item.cta_text ? null : 'BUNDLE SERVICES',
    image_url: publicUrl(item.image_url) || publicUrl(bundle.banner_image, bundle.updated_at), background_color: item.background_color || null,
    service_count: parts.length, services: parts.map(part => cat.services.get(Number(part.service_id))?.name).filter(Boolean),
    navigation: { type: 'bundle', bundle_id: Number(bundle.id) }, cta_label: item.cta_text || 'View Pack',
  };
  if (bundle.type === 'enquiry') return { ...base, pricing: { enquiry_only: true, cta: 'enquire' }, cta_label: item.cta_text || 'Enquire Now' };
  // Same basis as checkout: full-bundle price = sum of bundle item prices, or the live bundle offer.
  const bundleTotal = parts.reduce((sum, part) => sum + M.paise(part.price), 0n);
  const offer = liveOffers.get(Number(bundle.id));
  const payable = offer ? M.paise(String(offer.total)) : bundleTotal;
  let regular = 0n;
  for (const part of parts) {
    const pricing = safePrice(cat, cat.variants.get(Number(part.variant_id)));
    if (!pricing || pricing.enquiry_only) { regular = null; break; }
    regular += M.paise(pricing.regular_payable);
  }
  return { ...base, pricing: {
    enquiry_only: false, from_price: M.decimal(payable), price_basis: bundle.type === 'custom' ? 'all_services_selected' : 'fixed_bundle',
    individual_total: regular === null ? null : M.decimal(regular),
    discount_percent: regular && regular > payable ? Number(((regular - payable) * 100n) / regular) : null,
    is_offer: Boolean(offer), listed_bundle_price: bundle.bundle_price, // legacy display column; see docs
  } };
}

function bannerItem(cat, item, now) {
  const banner = cat.banners.get(Number(item.banner_id));
  if (!banner || Number(banner.is_active) !== 1 || (banner.publication_status && banner.publication_status !== 'published') || !inWindow(banner, now) || !banner.image_url) return null;
  const navigation = bannerDestination(cat, banner, now);
  if (!navigation) return null;
  return { item_type: 'banner', banner_id: Number(banner.id), title: banner.title, subtitle: banner.subtitle, cta_label: banner.cta_label || null,
    text_in_artwork: banner.text_in_artwork === undefined ? true : Number(banner.text_in_artwork) === 1,
    image_url: publicUrl(banner.image_url, banner.updated_at), navigation,
    // Legacy fields kept for installed apps.
    redirect_type: banner.redirect_type, redirect_id: banner.redirect_id, redirect_url: banner.redirect_url };
}

function bannerDestination(cat, banner, now) {
  const id = Number(banner.redirect_id);
  switch (banner.redirect_type) {
    case 'service': return serviceLive(cat, id) ? { type: 'service', service_id: id } : null;
    case 'variant': { const v = cat.variants.get(id); return variantLive(cat, v) ? { type: 'variant', service_id: Number(v.service_id), variant_id: id } : null; }
    case 'service_category': { const c = cat.categories.get(id); return c && Number(c.status) === 1 ? { type: 'service_category', category_id: id, display_type: c.display_type } : null; }
    case 'services': { const list = (parse(banner.redirect_ids) || []).map(Number).filter(sid => serviceLive(cat, sid)); return list.length ? { type: 'services', service_ids: list } : null; }
    case 'bundle': { const b = cat.bundles.get(id); return b && Number(b.status) === 1 ? { type: 'bundle', bundle_id: id } : null; }
    case 'campaign': return campaignLive(cat.campaigns.get(id), now) ? { type: 'campaign', campaign_id: id } : null;
    case 'external': return allowedExternalUrl(banner.redirect_url) ? { type: 'external_url', url: banner.redirect_url } : null;
    default: return null;
  }
}

/** Real paid bookings in the window; no synthetic counts. */
async function rankedServices(conn, config, sectionMax) {
  const days = [7, 30, 90].includes(Number(config.days)) ? Number(config.days) : 30;
  const statuses = (config.order_statuses || ORDER_STATUSES).filter(status => ORDER_STATUSES.includes(status));
  const excluded = ids(config.excluded_service_ids || []);
  const limit = Math.min(Number(config.limit) || sectionMax || 6, 20);
  const [rows] = await conn.query(`SELECT o.service_id, COUNT(*) AS bookings FROM service_orders o
     WHERE o.payment_status='paid' AND o.status IN (?) AND o.created_at >= NOW() - INTERVAL ? DAY ${excluded.length ? 'AND o.service_id NOT IN (?)' : ''}
     GROUP BY o.service_id ORDER BY bookings DESC, o.service_id ASC LIMIT ?`, excluded.length ? [statuses, days, excluded, limit * 2] : [statuses, days, limit * 2]);
  return rows.map(row => ({ service_id: Number(row.service_id), bookings: Number(row.bookings) }));
}

function seeAllNavigation(cat, target, now) {
  return bannerDestination(cat, { redirect_type: { external_url: 'external', enquiry: 'service' }[target.type] || target.type,
    redirect_id: ['service', 'enquiry'].includes(target.type) ? target.service_id : target.variant_id || target.category_id || target.bundle_id || target.campaign_id,
    redirect_ids: JSON.stringify(target.service_ids || []), redirect_url: target.url }, now);
}

async function cmsZones(conn) {
  // The Vendor Manager CMS resolver is authoritative (publication, schedule, targeting, priority).
  const controller = require('../../../../controllers/contentController');
  let payload = null;
  await controller.getResolvedZones({ params: { module: 'service' } }, { status() { return this; }, json(body) { payload = body; } });
  return payload?.success ? payload.data || {} : {};
}

function cmsSection(entry, maxItems) {
  if (!entry) return null;
  const images = Array.isArray(entry.images) ? entry.images.slice(0, maxItems || undefined) : null;
  if (entry.content_type === 'image' && !(images?.length || entry.image_url)) return null;
  return { ...entry, ...(images ? { images } : {}) };
}

/**
 * @param snapshot  layout snapshot { sections: [...] }
 * @param options   { conn, now, placement: 'home' | 'all', diagnostics }
 */
async function resolveLayout(snapshot, { conn, now = new Date(), diagnostics = false } = {}) {
  const sections = (snapshot?.sections || []).filter(section => SECTIONS[section.section_key]?.placement === 'home')
    .sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
  const visible = sections.filter(section => Number(section.is_active) === 1 && inWindow(section, now));
  const ranked = new Map();
  for (const section of visible) if (section.source_type === 'auto_ranked') ranked.set(section.section_key, await rankedServices(conn, parse(section.layout_config) || {}, section.max_items));
  const refs = { services: [], categories: [], bundles: [], banners: [], campaigns: [] };
  const activeItems = section => (section.items || []).filter(item => Number(item.is_active ?? 1) === 1 && inWindow(item, now));
  let allBundles = [];
  for (const section of visible) {
    for (const item of activeItems(section)) {
      if (item.service_id) refs.services.push(item.service_id);
      if (item.variant_id) refs.services.push(-1); // variants are loaded through their services below
      if (item.category_id) refs.categories.push(item.category_id);
      if (item.bundle_id) refs.bundles.push(item.bundle_id);
      if (item.banner_id) refs.banners.push(item.banner_id);
      if (item.campaign_id) refs.campaigns.push(item.campaign_id);
    }
    for (const row of ranked.get(section.section_key) || []) refs.services.push(row.service_id);
    const seeAll = Number(section.show_see_all) === 1 ? parse(section.see_all_target) : null;
    if (seeAll?.service_id) refs.services.push(seeAll.service_id);
    if (seeAll?.service_ids) refs.services.push(...seeAll.service_ids);
    if (seeAll?.category_id) refs.categories.push(seeAll.category_id);
    if (seeAll?.bundle_id) refs.bundles.push(seeAll.bundle_id);
    if (seeAll?.campaign_id) refs.campaigns.push(seeAll.campaign_id);
    if (section.source_type === 'all_active' && SECTIONS[section.section_key].renderer === 'bundle_horizontal_cards') {
      const [rows] = await conn.query('SELECT id FROM service_bundles WHERE status=1 ORDER BY id');
      allBundles = rows.map(row => Number(row.id)); refs.bundles.push(...allBundles);
    }
  }
  // Variant items need their parent service loaded.
  const variantIds = ids(visible.flatMap(section => activeItems(section).map(item => item.variant_id).filter(Boolean)));
  if (variantIds.length) { const [rows] = await conn.query('SELECT id,service_id FROM service_variants WHERE id IN (?)', [variantIds]); refs.services.push(...rows.map(row => row.service_id)); }
  const cat = await loadCatalogue(conn, refs);
  const bundleOffers = new Map();
  for (const [bundleId] of cat.bundles) {
    const parts = cat.bundleItems.get(bundleId) || [];
    const total = parts.reduce((sum, part) => sum + M.paise(part.price), 0n);
    const offer = parts.length ? await getBestBundleOffer(bundleId, M.decimal(total), conn) : null;
    if (offer) bundleOffers.set(bundleId, offer);
  }
  const needsCms = visible.some(section => SECTIONS[section.section_key].sources.includes('cms'));
  const zones = needsCms ? await cmsZones(conn) : {};

  const out = [], skipped = [];
  for (const section of visible) {
    const def = SECTIONS[section.section_key];
    const max = Math.min(Number(section.max_items) || def.default_max || def.max_items, def.max_items);
    let items = [], content = null;
    const drop = (item, reason) => { if (diagnostics) skipped.push({ section_key: section.section_key, item, reason }); };
    if (def.renderer === 'banner_carousel') items = activeItems(section).map(item => bannerItem(cat, item, now) || drop(item, 'banner unavailable, unscheduled or destination invalid')).filter(Boolean);
    else if (def.renderer === 'category_grid') items = activeItems(section).map(item => categoryTile(cat, item) || drop(item, 'category/service unavailable')).filter(Boolean);
    else if (def.renderer === 'bundle_horizontal_cards') {
      const list = section.source_type === 'all_active' ? allBundles.map(bundle_id => ({ bundle_id, item_type: 'bundle' })) : activeItems(section);
      items = list.map(item => bundleCard(cat, item, bundleOffers) || drop(item, 'bundle inactive or contains unavailable services')).filter(Boolean);
    } else if (def.sources.includes('cms')) {
      content = cmsSection(zones[def.cms_zone], max);
      if (!content) { drop({ zone: def.cms_zone }, 'no published CMS content'); }
    } else {
      const pinned = activeItems(section);
      const seen = new Set();
      for (const item of pinned) { const card = serviceCard(cat, item); if (card) { items.push(card); seen.add(card.service_id); } else drop(item, 'service unavailable, draft or not priced'); }
      for (const row of ranked.get(section.section_key) || []) {
        if (seen.has(row.service_id)) continue;
        const card = serviceCard(cat, { service_id: row.service_id, item_type: 'service' });
        if (card) { items.push({ ...card, bookings_in_period: row.bookings }); seen.add(row.service_id); }
      }
    }
    const seeAllTarget = Number(section.show_see_all) === 1 ? parse(section.see_all_target) : null;
    const seeAllOk = !seeAllTarget || seeAllTarget.type === 'section' || Boolean(seeAllNavigation(cat, seeAllTarget, now));
    const total = items.length;
    items = items.slice(0, max);
    if (!content && !items.length) { if (diagnostics) skipped.push({ section_key: section.section_key, reason: 'empty section omitted' }); continue; }
    out.push({
      section_key: section.section_key, renderer: def.renderer, title: section.title, subtitle: section.subtitle || null,
      columns: (parse(section.layout_config) || {}).columns || def.columns || null, aspect_ratio: def.aspect_ratio || null,
      see_all: Number(section.show_see_all) === 1 && seeAllOk ? { enabled: true, destination: seeAllTarget ? (seeAllTarget.type === 'section' ? { type: 'section', section_key: seeAllTarget.section_key || section.section_key } : seeAllNavigation(cat, seeAllTarget, now)) : { type: 'section', section_key: section.section_key }, total_items: total } : { enabled: false },
      ...(content ? { cms_zone: def.cms_zone, content } : { items }),
    });
  }
  return diagnostics ? { sections: out, skipped } : { sections: out };
}

module.exports = { resolveLayout, loadCatalogue, serviceLive, variantLive, campaignLive, bannerDestination, allowedExternalUrl, inWindow, publicUrl, priceVariant, serviceCard };
