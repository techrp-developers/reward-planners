// Read-only Service Master diagnostics.
//
// contentDuplicates(serviceId?)  — repeated titles, descriptions, features, journey steps,
//   FAQs, documents and recommendations. Nothing is merged or deleted: each finding says
//   what repeats and where so a manager can decide; meaningful differences are kept.
// pricingAudit(variantId)        — the amount the customer sees on every surface, obtained by
//   calling the real customer handlers in-process (Home, category, details, buy-now preview)
//   plus the shared cart/checkout line calculation, compared with the Service Master engine.
//   There are no per-API overrides: a mismatch means a code path is not using the engine.
const P = require('../utils/managerPolicy');
const M = require('../utils/serviceMoney');
const { priceVariants } = require('../utils/catalogPricing');
const { getBestServiceOffers, serviceOfferRewards } = require('../utils/serviceOffers');
const { priceStandaloneLines, finalizeLines, pricingSummary } = require('../utils/checkoutPricing');
const { walletCapability, activeDocumentsSql } = require('../utils/serviceReadinessSchema');
const { customerRp } = require('../utils/customerCheckoutPricing');

const norm = value => String(typeof value === 'string' ? value : JSON.stringify(value ?? ''))
  .toLowerCase().replace(/<[^>]*>/g, ' ').replace(/[^a-z0-9₹%]+/g, ' ').trim();
const parse = value => { try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return value; } };
/** List entries of a section content value (arrays of strings/objects, or one block). */
const entries = content => {
  const value = parse(content);
  if (Array.isArray(value)) return value.map(item => (item && typeof item === 'object' ? item.question || item.title || item.step || item.label || item.text || item.content || JSON.stringify(item) : item));
  return [value];
};

function groupDuplicates(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].filter(list => list.length > 1);
}

function createDiagnosticsModel(db) {
  async function contentDuplicates({ serviceId = null } = {}) {
    const sid = serviceId ? P.id(serviceId) : null;
    const where = sid ? 'WHERE s.id=?' : '';
    const args = sid ? [sid] : [];
    const [services] = await db.query(`SELECT s.id, s.name, s.description FROM services s ${where} ORDER BY s.id`, args);
    const ids = services.map(s => s.id);
    if (!ids.length) return { generated_at: new Date().toISOString(), services: 0, findings: [] };
    const [variants] = await db.query('SELECT id, service_id, variant_name, title, short_description AS description, price, status FROM service_variants WHERE service_id IN (?) ORDER BY id', [ids]);
    const variantIds = variants.map(v => v.id);
    const [sections] = variantIds.length ? await db.query('SELECT id, variant_id, section_type, title, content FROM service_variant_sections WHERE variant_id IN (?) ORDER BY variant_id, sort_order, id', [variantIds]) : [[]];
    const [faqs] = await db.query("SELECT id, service_id, section_type, title, content FROM service_sections WHERE service_id IN (?) AND COALESCE(status,1)=1", [ids]);
    const [docs] = await db.query(`SELECT id, service_id, document_key, document_name FROM service_documents WHERE service_id IN (?)${await activeDocumentsSql(db)}`, [ids]);
    const [related] = await db.query('SELECT id, service_id, related_service_id, related_variant_id FROM service_related_services WHERE service_id IN (?)', [ids]).catch(() => [[]]);
    // Active Home items only (inactive rows are retained history and never shown).
    const [homeItems] = await db.query(`SELECT i.id, i.section_id, h.section_key, h.title AS section_title, i.item_type, i.service_id, i.variant_id, i.bundle_id, i.campaign_id
      FROM service_home_section_items i JOIN service_home_sections h ON h.id=i.section_id WHERE COALESCE(i.is_active,1)=1 AND COALESCE(h.is_active,1)=1`).catch(() => [[]]);

    const nameOf = new Map(services.map(s => [s.id, s.name]));
    const variantOf = new Map(variants.map(v => [v.id, v]));
    const findings = [];
    const add = (finding) => findings.push({ severity: 'review', ...finding });

    for (const service of services) {
      const own = variants.filter(v => v.service_id === service.id);
      // Variants that look the same. Never removed: they may differ in price, form or documents.
      for (const group of groupDuplicates(own, v => norm(v.title || v.variant_name))) {
        const sameDescription = new Set(group.map(v => norm(v.description))).size === 1;
        const samePrice = new Set(group.map(v => String(v.price))).size === 1;
        add({ type: 'variant_title', service_id: service.id, service_name: service.name, variant_ids: group.map(v => v.id),
          text: group[0].title || group[0].variant_name, severity: sameDescription && samePrice ? 'likely_duplicate' : 'review',
          note: sameDescription && samePrice ? 'Same title, description and price. Confirm whether both are needed before archiving one.' : 'Same title but different description or price. Keep if the difference is meaningful; otherwise clarify the titles.' });
      }
      for (const group of groupDuplicates(own.filter(v => norm(v.description).length > 20), v => norm(v.description))) {
        add({ type: 'variant_description', service_id: service.id, service_name: service.name, variant_ids: group.map(v => v.id), text: String(group[0].description).slice(0, 160),
          note: 'Same description on different variants. Customers cannot tell them apart from the description.' });
      }
      // Section entries repeated inside one variant, and whole sections copied across every variant.
      for (const variant of own) {
        const mine = sections.filter(s => s.variant_id === variant.id);
        for (const type of [...new Set(mine.map(s => s.section_type))]) {
          const items = mine.filter(s => s.section_type === type).flatMap(s => entries(s.content).map(text => ({ section_id: s.id, text })));
          for (const group of groupDuplicates(items, i => norm(i.text))) {
            add({ type: `repeated_${type}`, service_id: service.id, service_name: service.name, variant_ids: [variant.id], section_ids: [...new Set(group.map(g => g.section_id))],
              text: String(group[0].text).slice(0, 160), count: group.length, note: `The same ${type.replace('_', ' ')} entry appears ${group.length} times in this variant. Customer responses already show it once.` });
          }
        }
      }
      if (own.length > 1) {
        for (const type of ['features', 'journey', 'details', 'when_required', 'paragraph']) {
          const bodies = own.map(v => sections.filter(s => s.variant_id === v.id && s.section_type === type).map(s => norm(s.content)).join('|'));
          if (bodies.every(b => b) && new Set(bodies).size === 1) {
            add({ type: `shared_${type}`, service_id: service.id, service_name: service.name, variant_ids: own.map(v => v.id), severity: 'info',
              note: `Every variant has identical ${type.replace('_', ' ')} content. Fine if it is genuinely common; otherwise add what differs per variant.` });
          }
        }
      }
      const questions = faqs.filter(f => f.service_id === service.id && f.section_type === 'faq').flatMap(f => entries(f.content).map(text => ({ section_id: f.id, text })));
      for (const group of groupDuplicates(questions, q => norm(q.text))) {
        add({ type: 'faq', service_id: service.id, service_name: service.name, section_ids: [...new Set(group.map(g => g.section_id))], text: String(group[0].text).slice(0, 160), count: group.length, note: 'Same FAQ question repeated. Customer responses show it once.' });
      }
      const ownDocs = docs.filter(d => d.service_id === service.id);
      for (const group of groupDuplicates(ownDocs, d => norm(d.document_name))) {
        add({ type: 'document', service_id: service.id, service_name: service.name, document_keys: group.map(d => d.document_key), text: group[0].document_name,
          note: 'Two active documents with the same name. Check variant scoping in the Documents tab (change through a draft).' });
      }
      for (const group of groupDuplicates(related.filter(r => r.service_id === service.id), r => `${r.related_service_id}:${r.related_variant_id ?? ''}`)) {
        add({ type: 'recommendation', service_id: service.id, service_name: service.name, related_ids: group.map(r => r.id), text: nameOf.get(group[0].related_service_id) || `Service ${group[0].related_service_id}`, note: 'The same related service is listed more than once.' });
      }
    }
    for (const group of groupDuplicates(homeItems.filter(i => !sid || i.service_id === sid), i => (i.service_id || i.bundle_id || i.campaign_id ? `${i.section_id}:${i.item_type}:${i.service_id ?? ''}:${i.variant_id ?? ''}:${i.bundle_id ?? ''}:${i.campaign_id ?? ''}` : null))) {
      add({ type: 'home_section_item', service_id: group[0].service_id, service_name: nameOf.get(group[0].service_id) || null, section: group[0].section_key || group[0].section_title,
        item_ids: group.map(i => i.id), note: 'The same service appears twice in one Home section.' });
    }
    findings.forEach(f => { if (f.variant_ids) f.variant_titles = f.variant_ids.map(id => variantOf.get(id)?.title || variantOf.get(id)?.variant_name || null); });
    const order = { likely_duplicate: 0, review: 1, info: 2 };
    findings.sort((a, b) => order[a.severity] - order[b.severity] || a.service_id - b.service_id);
    return {
      generated_at: new Date().toISOString(), services: services.length,
      summary: findings.reduce((acc, f) => ({ ...acc, [f.type]: (acc[f.type] || 0) + 1 }), {}),
      policy: 'Read-only. Nothing is merged or deleted. Customer responses de-duplicate identical entries at read time.',
      findings,
    };
  }

  /** Calls a customer controller handler in-process and returns its JSON body. */
  function call(handler, req) {
    return new Promise((resolve, reject) => {
      const res = { statusCode: 200, set() { return res; }, setHeader() {}, status(code) { res.statusCode = code; return res; }, json(body) { resolve({ status: res.statusCode, body }); } };
      Promise.resolve(handler({ params: {}, query: {}, body: {}, headers: {}, user: {}, ...req }, res)).catch(reject);
    });
  }

  async function pricingAudit({ variantId, actor, capability = null }) {
    const vid = P.id(variantId);
    const [[variant]] = await db.query('SELECT v.id, v.service_id, v.title, v.variant_name, s.name AS service_name, s.category_id FROM service_variants v JOIN services s ON s.id=v.service_id WHERE v.id=?', [vid]);
    if (!variant) throw P.invalid('Variant not found.', 404);
    const Service = require('../controllers/serviceController');
    const Checkout = require('../controllers/serviceCheckoutController');
    const wallet = capability || await walletCapability(db);
    const engine = (await priceVariants([vid], db, { wallet })).get(vid);
    const rows = [];
    const dec = value => (value == null ? null : M.decimal(M.paise(String(value))));
    // display: a price_display block -> MRP and RP price are compared as well as the payable.
    const row = (surface, endpoint, amount, extra = {}, display) => rows.push({ surface, endpoint, amount: dec(amount),
      ...(display ? { mrp: dec(display.mrp), rp_price: dec(display.rp_price), rp_redeem_coins: display.rp_redeem_coins ?? 0 } : {}), ...extra });

    row('Service Master (engine)', 'customer_pricing.v1', engine?.payable, { regular: engine?.regular_payable, offer: engine?.offer_payable, note: engine?.enquiry_only ? engine.unavailable_reason : null }, engine?.price_display);

    const home = await call(Service.getHomeSections, {});
    const homeItems = (home.body?.data || []).flatMap(section => (section.items || []).map(item => ({ ...item, section_key: section.section_key })))
      .filter(item => Number(item.variant_id) === vid);
    if (homeItems.length) homeItems.forEach(item => row('Home', `/service/home (${item.section_key})`, item.customer_pricing?.payable ?? item.price, { legacy_price: item.price, legacy_mrp: item.mrp ?? null }, item.customer_pricing?.price_display));
    else row('Home', '/service/home', null, { note: 'This variant is not placed on Home.' });

    const category = await call(Service.getServicesByCategory, { params: { categoryId: variant.category_id } });
    const list = Array.isArray(category.body?.data) ? category.body.data : category.body?.data?.services || [];
    const listed = list.find(item => Number(item.id ?? item.service_id) === Number(variant.service_id));
    if (category.body?.type === 'direct') {
      const v = (category.body.data.variants || []).find(x => Number(x.id) === vid);
      row('Category (direct)', `/service/by-category/${variant.category_id}`, v?.customer_pricing?.payable ?? v?.price, { legacy_price: v?.price ?? null }, v?.customer_pricing?.price_display);
    } else if (listed) {
      row('Category (starting price)', `/service/by-category/${variant.category_id}`, listed.starting_price ?? listed.price, {
        legacy_price: listed.price, starting_variant_id: listed.starting_variant_id ?? null,
        note: Number(listed.starting_variant_id) === vid ? 'This variant is the starting price.' : 'Starting price of the service (lowest variant), compared only when this variant is the cheapest.',
        compare: Number(listed.starting_variant_id) === vid,
      }, Number(listed.starting_variant_id) === vid ? listed.customer_pricing?.price_display : undefined);
    } else row('Category', `/service/by-category/${variant.category_id}`, null, { note: 'Service not listed (unpublished or inactive).' });

    const details = await call(Service.getServiceDetails, { params: { id: variant.service_id } });
    const dv = (details.body?.data?.variants || []).find(x => Number(x.id) === vid);
    row('Service details', `/service/details/${variant.service_id}`, dv?.customer_pricing?.payable ?? dv?.price, { legacy_price: dv?.price ?? null, original_price: dv?.original_price ?? null }, dv?.customer_pricing?.price_display);

    // Cart and checkout share one calculation: the cart line is priced exactly as CartModel.getCart does.
    const offers = await getBestServiceOffers([vid], db);
    const offer = offers.get(vid);
    const [[raw]] = await db.query('SELECT * FROM service_variants WHERE id=?', [vid]);
    const linePrice = offer ? offer.price : Number(raw.price);
    // Built exactly as CartModel.getCart builds a standalone line (legacy rewards from the variant row).
    const line = { variant_id: vid, service_id: variant.service_id, service_name: variant.service_name, quantity: 1, price: linePrice, offer_fee: offer ? offer.price : null, regular_price: Number(raw.price), redeem_coins: 0,
      rewards: serviceOfferRewards(linePrice, raw, Boolean(offer)) };
    let cartAmount = null, checkoutAmount = null, cartNote = null, checkoutRp = null;
    try {
      await priceStandaloneLines([line], db, { onEnquiry: 'flag' });
      if (line.unavailable) cartNote = line.unavailable_reason;
      else {
        cartAmount = line.price;
        // Checkout RP: the Place Order allocation with a wallet that holds enough coins.
        const rp = customerRp([line], 10000000, wallet);
        checkoutRp = { mrp: engine?.price_display?.mrp, rp_price: rp.rp_price, rp_redeem_coins: rp.rp_redeem_coins };
        finalizeLines([line]); checkoutAmount = pricingSummary([line]).payable_total;
      }
    } catch (error) { cartNote = error.message; }
    row('Cart item', '/service-cart/cart-items (line price)', cartAmount, { note: cartNote });
    row('Checkout preview', '/service-checkout/checkout-preview (final_payable_amount; rp with sufficient wallet balance)', checkoutAmount, { note: cartNote }, checkoutRp || undefined);

    const buyNow = await call(Checkout.getBuyNowPreview, { user: { user_id: actor }, query: { service_id: String(variant.service_id), variant_id: String(vid) } });
    const summary = buyNow.body?.data?.summary;
    row('Buy-now preview', '/service-checkout/buy-now-preview', summary?.final_payable_amount ?? summary?.total ?? null, { note: buyNow.status !== 200 ? buyNow.body?.message : null });

    const expected = engine?.payable ?? null;
    const expectedDisplay = { mrp: dec(engine?.price_display?.mrp), rp_price: dec(engine?.price_display?.rp_price), rp_redeem_coins: engine?.price_display?.rp_redeem_coins ?? 0 };
    for (const r of rows) {
      if (r.compare === false || r.amount == null || expected == null) r.status = r.amount == null && expected != null && !r.note ? 'missing' : 'not_compared';
      else {
        const differs = ['mrp', 'rp_price', 'rp_redeem_coins'].filter(key => key in r && String(r[key]) !== String(expectedDisplay[key]));
        r.status = M.paise(r.amount) === M.paise(expected) && !differs.length ? 'match' : 'mismatch';
        if (differs.length) r.mismatched_fields = differs;
      }
      delete r.compare;
    }
    return {
      variant: { id: vid, title: variant.title || variant.variant_name, service_id: variant.service_id, service_name: variant.service_name },
      expected_payable: expected,
      expected_display: expectedDisplay,
      price_display: engine?.price_display || null,
      result: rows.some(r => r.status === 'mismatch') ? 'mismatch' : 'match',
      campaign: engine?.offer ? { ...engine.offer, offer_payable: engine.offer_payable, regular_payable: engine.regular_payable, discount_percent: engine.discount_percent } : null,
      breakdown: engine ? { pricing_mode: engine.pricing_mode, pricing_version: engine.pricing_version, professional_fee: engine.professional_fee, gst_rate: engine.gst_rate, gst_amount: engine.gst_amount, tax_inclusive: engine.tax_inclusive,
        govt_fee_type: engine.govt_fee_type, govt_fee: engine.govt_fee, follow_up_fee_type: engine.follow_up_fee_type, follow_up_fee: engine.follow_up_fee, additional_fee_notice: engine.additional_fee_notice } : null,
      rewards: engine?.rewards || null,
      mrp: await mrpCheck(vid, engine),
      wallet_capabilities: { settlement_enabled: wallet.settlement_enabled, redemption_enabled: wallet.redemption_enabled, earning_enabled: wallet.earning_enabled, unavailable_reason: wallet.unavailable_reason },
      surfaces: rows,
      note: 'Amounts are what each customer endpoint returns now for one unit with no coins. Buy-now uses the signed-in manager as a read-only customer (no cart or order is written).',
    };
  }

  /** Approved MRP vs the regular payable (same basis). */
  async function mrpCheck(variantId, engine) {
    const { pricingPresentationReady } = require('../utils/serviceReadinessSchema');
    if (!(await pricingPresentationReady(db))) return { schema_ready: false };
    const [[row]] = await db.query('SELECT approved_mrp, mrp_approved_at, original_price FROM service_variants WHERE id=?', [variantId]);
    const regular = engine?.regular_payable ?? null;
    const approved = row?.approved_mrp ?? null;
    const valid = approved != null && regular != null && M.paise(String(approved)) >= M.paise(regular);
    return { schema_ready: true, approved_mrp: approved, approved_at: row?.mrp_approved_at || null, regular_payable: regular,
      shown_mrp: engine?.price_display?.mrp ?? null, mrp_source: engine?.price_display?.mrp_source ?? null,
      status: approved == null ? 'not_approved' : valid ? 'valid' : 'below_regular_price',
      legacy_original_price: row?.original_price ?? null, legacy_original_price_note: 'Historical value; not shown as MRP unless a manager approves an MRP.' };
  }

  /**
   * Reward configurations that cannot be credited exactly: the shared wallet stores whole coins
   * (customer_wallet.balance INT), as the Product module does (Math.floor). Fixed fractional
   * values are refused by the editor and block publication; percentage rules can still produce
   * fractions, which are credited rounded down and flagged here.
   */
  async function rewardFractions() {
    const { quoteLine, resolveConfig } = require('../utils/servicePricing');
    const [rows] = await db.query(`SELECT v.*, s.name AS service_name, s.publication_status, s.status AS service_status, s.pricing_mode AS s_mode, s.gst_rate AS s_gst
      FROM service_variants v JOIN services s ON s.id=v.service_id WHERE v.can_earn_reward=1 OR v.can_redeem_reward=1 ORDER BY v.id`);
    const findings = [];
    for (const v of rows) {
      const issues = [];
      if (Number(v.can_earn_reward) === 1 && v.earn_reward_type === 'fixed' && M.paise(String(v.earn_reward_value)) % 100n) issues.push(`Fixed reward gain ${v.earn_reward_value} is fractional.`);
      if (Number(v.can_redeem_reward) === 1 && v.redemption_type === 'fixed' && M.paise(String(v.redemption_value)) % 100n) issues.push(`Fixed redemption ${v.redemption_value} is fractional.`);
      let credited = null;
      try {
        const q = quoteLine(resolveConfig({ pricing_mode: v.s_mode, gst_rate: v.s_gst }, v));
        credited = q.reward_coins;
        if (q.reward_fraction_pending) issues.push(`Reward value ₹${q.reward_gain} would be credited as ${q.reward_coins} whole coins.`);
      } catch { /* enquiry-only or incomplete pricing: nothing is credited */ }
      if (issues.length) findings.push({ variant_id: v.id, service_id: v.service_id, service_name: v.service_name, title: v.title || v.variant_name,
        live: v.publication_status === 'published' && Number(v.service_status) === 1 && Number(v.status) === 1, credited_coins: credited, issues });
    }
    return { generated_at: new Date().toISOString(), wallet_unit: 'whole coins (1 coin = ₹1)', current_policy: 'round down (same as the Product module); fixed fractional values are refused', findings };
  }

  /** Purchasable variants whose GST cannot be shown because no rate is configured (no amounts are invented). */
  async function taxConfiguration() {
    const [rows] = await db.query(`SELECT v.id, v.service_id, v.title, v.variant_name, v.price, COALESCE(v.pricing_mode,s.pricing_mode,'legacy') AS mode,
        COALESCE(v.gst_rate,s.gst_rate) AS gst_rate, s.name AS service_name, s.hsn_sac, s.publication_status, s.status AS service_status, v.status
      FROM service_variants v JOIN services s ON s.id=v.service_id WHERE v.status=1 AND s.status=1 ORDER BY v.service_id, v.id`);
    const missing = rows.filter(r => r.mode !== 'enquiry_only' && Number(r.price) > 0 && (r.mode === 'legacy' || r.gst_rate == null || !r.hsn_sac)).map(r => ({
      variant_id: r.id, service_id: r.service_id, service_name: r.service_name, title: r.title || r.variant_name, pricing_mode: r.mode, price: r.price,
      gst_rate: r.gst_rate, hsn_sac: r.hsn_sac || null, published: r.publication_status === 'published',
      missing: [r.mode === 'legacy' ? 'legacy GST-inclusive price without a GST rate (no tax breakdown possible)' : null, r.gst_rate == null ? 'GST rate' : null, !r.hsn_sac ? 'HSN/SAC' : null].filter(Boolean) }));
    return { generated_at: new Date().toISOString(), checked: rows.length, missing_count: missing.length, missing,
      note: 'No GST amount is shown or invented for these variants. Switch each to fixed price with the approved GST rate (inclusive or exclusive) through the Service Master pricing editor.' };
  }

  return { contentDuplicates, pricingAudit, rewardFractions, taxConfiguration };
}

module.exports = { createDiagnosticsModel };
