const test = require('node:test');
const assert = require('node:assert/strict');
const { SECTIONS, CURRENT_APP_ORDER } = require('../utils/serviceHomeRegistry');
const { createServiceHomeModel } = require('../models/serviceHomeModel');
const R = require('../utils/serviceHomeResolver');
const cache = require('../utils/serviceHomeCache');
// Imported models may open the MySQL pool even for these isolated tests.
test.after(async () => {
  const db = require.cache[require.resolve('../../../../config/database')];
  if (db) await db.exports.end();
});
const { parsePlan } = require('../../../../scripts/migrate-service-home-cms');

const model = createServiceHomeModel({}); // checkStructure needs no database
const section = (key, patch = {}) => ({ section_key: key, title: SECTIONS[key].label, is_active: 1, sort_order: 0, source_type: SECTIONS[key].sources[0], show_see_all: 0, items: [], ...patch });

test('installed-app section keys are preserved with their renderers', () => {
  for (const key of ['home_banners', 'quick_services', 'popular_services', 'exclusive_offers', 'featured_services']) assert.equal(SECTIONS[key].legacy, true, key);
  assert.deepEqual(Object.values(SECTIONS).map(def => def.renderer).sort(), ['banner_carousel', 'brand_promotional_banner', 'bundle_horizontal_cards', 'category_grid', 'offers_banner', 'promotional_banner', 'quick_picks_grid', 'service_carousel', 'service_carousel', 'service_offer_cards']);
  assert.ok(CURRENT_APP_ORDER.every(key => SECTIONS[key]));
});

test('only supported section types, one per key', () => {
  const errors = model.checkStructure({ sections: [section('quick_services'), section('quick_services'), { section_key: 'my_custom_widget', title: 'x', items: [] }] });
  assert.ok(errors.some(e => /only one Quick Picks/.test(e)));
  assert.ok(errors.some(e => /not a supported section type/.test(e)));
});

test('items must match the renderer, reference a target and not repeat', () => {
  const errors = model.checkStructure({ sections: [
    section('quick_services', { items: [{ item_type: 'bundle', bundle_id: 1, is_active: 1 }, { item_type: 'service', is_active: 1 }, { item_type: 'service', service_id: 2, is_active: 1 }, { item_type: 'service', service_id: 2, is_active: 1 }] }),
    section('promotional_banner', { items: [{ item_type: 'banner', banner_id: 1, is_active: 1 }] }),
  ] });
  assert.ok(errors.some(e => /bundle items are not allowed/.test(e)));
  assert.ok(errors.some(e => /select a service/.test(e)));
  assert.ok(errors.some(e => /already in the section/.test(e)));
  assert.ok(errors.some(e => /content comes from the CMS/.test(e)));
});

test('limits, colours, schedules, ranking and uploads are validated', () => {
  const errors = model.checkStructure({ sections: [
    section('quick_services', { max_items: 50, start_at: '2026-12-10T00:00', end_at: '2026-12-01T00:00', items: [{ item_type: 'service', service_id: 1, background_color: 'purple', image_url: 'data:image/png;base64,AAAA', is_active: 1 }] }),
    section('popular_services', { source_type: 'auto_ranked', layout_config: { days: 14, order_statuses: ['cancelled'] } }),
    section('explore_services', { source_type: 'auto_ranked' }),
  ] });
  for (const pattern of [/maximum items must be 1–12/, /end must be after start/, /hex value/, /upload the image/, /7, 30 or 90/, /unsupported order status/, /source "auto_ranked" is not supported/]) assert.ok(errors.some(e => pattern.test(e)), String(pattern));
  assert.deepEqual(model.checkStructure({ sections: [section('popular_services', { source_type: 'auto_ranked', layout_config: { days: 30 } }), section('quick_services', { items: [{ item_type: 'variant', variant_id: 3, service_id: 1, background_color: '#E8F4FF', is_active: 1 }] })] }), []);
});

test('banner destinations are revalidated against live availability', () => {
  const now = new Date('2026-12-02T10:00:00Z');
  const cat = {
    services: new Map([[1, { id: 1, status: 1, publication_status: 'published', category_status: 1 }], [2, { id: 2, status: 0, publication_status: 'draft', category_status: 1 }]]),
    variants: new Map([[5, { id: 5, service_id: 1, status: 1 }], [6, { id: 6, service_id: 2, status: 1 }]]),
    categories: new Map([[3, { id: 3, status: 1, display_type: 'list' }], [4, { id: 4, status: 0 }]]),
    bundles: new Map([[7, { id: 7, status: 1 }], [8, { id: 8, status: 0 }]]),
    campaigns: new Map([[9, { status: 'active', start_at: '2026-12-01', end_at: '2026-12-31' }], [10, { status: 'active', start_at: '2026-11-01', end_at: '2026-11-30' }]]),
  };
  const dest = (redirect_type, redirect_id, extra = {}) => R.bannerDestination(cat, { redirect_type, redirect_id, ...extra }, now);
  assert.deepEqual(dest('service', 1), { type: 'service', service_id: 1 });
  assert.equal(dest('service', 2), null, 'draft service');
  assert.deepEqual(dest('variant', 5), { type: 'variant', service_id: 1, variant_id: 5 });
  assert.equal(dest('variant', 6), null, 'variant of a draft service');
  assert.equal(dest('service_category', 4), null, 'inactive category');
  assert.equal(dest('bundle', 8), null, 'inactive bundle');
  assert.ok(dest('campaign', 9));
  assert.equal(dest('campaign', 10), null, 'expired campaign');
  assert.deepEqual(dest('services', null, { redirect_ids: '[1,2]' }), { type: 'services', service_ids: [1] });
});

test('external links must be https on an approved domain', () => {
  const previous = process.env.SERVICE_HOME_ALLOWED_URL_HOSTS;
  process.env.SERVICE_HOME_ALLOWED_URL_HOSTS = 'rewardplanners.com';
  assert.equal(R.allowedExternalUrl('https://www.rewardplanners.com/offer'), true);
  assert.equal(R.allowedExternalUrl('http://rewardplanners.com'), false);
  assert.equal(R.allowedExternalUrl('https://evil-rewardplanners.com'), false);
  assert.equal(R.allowedExternalUrl('javascript:alert(1)'), false);
  if (previous === undefined) delete process.env.SERVICE_HOME_ALLOWED_URL_HOSTS; else process.env.SERVICE_HOME_ALLOWED_URL_HOSTS = previous;
});

test('home cache shares one build and is cleared on invalidation', async () => {
  cache.invalidate();
  let builds = 0;
  const build = async () => { builds += 1; return { data: builds }; };
  const [a, b] = await Promise.all([cache.getOrBuild(build), cache.getOrBuild(build)]);
  assert.equal(builds, 1); assert.equal(a.data, 1); assert.equal(b.data, 1);
  assert.equal((await cache.getOrBuild(build)).cache, 'hit');
  cache.invalidate();
  assert.equal((await cache.getOrBuild(build)).data, 2);
  cache.invalidate();
});

test('migration is additive: columns, widened enums and one new table', () => {
  const fs = require('node:fs'); const path = require('node:path');
  const { alters, creates } = parsePlan(fs.readFileSync(path.join(__dirname, '../../../../migrations/20261202_01_service_home_cms.sql'), 'utf8'));
  assert.equal(alters.filter(a => a.kind === 'add').length, 33);
  assert.deepEqual(alters.filter(a => a.kind === 'enum').map(a => `${a.table}.${a.name}`), ['service_home_sections.section_type', 'service_home_section_items.item_type', 'service_banners.redirect_type']);
  for (const item of alters.filter(a => a.kind === 'enum')) assert.match(item.type, item.name === 'section_type' ? /'services','banners','mixed'/ : item.name === 'item_type' ? /'service','banner','bundle'/ : /'service','bundle','external'/, 'existing enum values kept first');
  assert.deepEqual(creates.map(c => c.table), ['service_home_layout_versions']);
});

// ---------------------------------------------------------------- final corrections
const { reconcile } = require('../models/serviceBundlePricingModel');

test('bundle reconciliation never picks an amount on its own', () => {
  const items = [{ id: 1, price: '1000.00' }, { id: 2, price: '750.00' }, { id: 3, price: '250.00' }];
  const sum = map => [...map.values()].reduce((a, b) => a + b, 0n);
  assert.equal(sum(reconcile(items, { mode: 'listing_to_checkout' })), 200000n, 'item prices unchanged');
  const split = reconcile(items, { mode: 'distribute_total', approved_total: '1499.00' });
  assert.equal(sum(split), 149900n, 'parts add up exactly to the approved total');
  assert.deepEqual([...split.values()], [74950n, 56212n, 18738n]);
  assert.equal(reconcile(items, { mode: 'item_prices', items: [{ id: 2, price: '700' }] }).get(2), 70000n);
  assert.throws(() => reconcile(items, { mode: 'item_prices', items: [{ id: 9, price: '1' }] }), /does not belong/);
  assert.throws(() => reconcile(items, { mode: 'item_prices', items: [{ id: 1, price: '0' }] }), /above zero/);
  assert.throws(() => reconcile(items, { mode: 'guess' }), /Choose how/);
});

test('columns and See All destinations are validated', () => {
  const errors = model.checkStructure({ sections: [
    section('quick_services', { layout_config: { columns: 4 }, show_see_all: 1, see_all_target: { type: 'section', section_key: 'nope' } }),
    section('popular_services', { layout_config: { columns: 3 }, show_see_all: 1, see_all_target: { type: 'external_url', url: 'http://example.com' } }),
  ] });
  assert.ok(errors.some(e => /supports 3 columns/.test(e)));
  assert.ok(errors.some(e => /"nope", which is not in the layout/.test(e)));
  assert.ok(errors.some(e => /has no column setting/.test(e)));
  assert.ok(errors.some(e => /See All link must be https/.test(e)));
  assert.deepEqual(model.checkStructure({ sections: [section('quick_services', { layout_config: { columns: 3 }, show_see_all: 1, see_all_target: { type: 'section', section_key: 'quick_services' } })] }), []);
});

test('home cache expires at the next schedule boundary', async () => {
  cache.invalidate();
  let builds = 0;
  const soon = new Date(Date.now() + 40);
  const build = async () => { builds += 1; return { data: builds, expires_at: soon }; };
  await cache.getOrBuild(build);
  assert.equal((await cache.getOrBuild(build)).cache, 'hit');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal((await cache.getOrBuild(build)).data, 2, 'rebuilt after the boundary, before the TTL');
  cache.invalidate();
});

test('writes on CMS, campaign and catalogue routes clear the home cache; reads do not', async () => {
  const express = require('express');
  const app = express();
  app.use('/content', cache.invalidateOnWrite('cms'), (req, res) => res.status(req.query.fail ? 400 : 200).json({}));
  const server = app.listen(0); await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/content`;
  try {
    const prime = async () => { cache.invalidate(); await cache.getOrBuild(async () => ({ data: 1 })); };
    const cached = async () => (await cache.getOrBuild(async () => ({ data: 2 }))).cache === 'hit';
    await prime(); await fetch(url); await new Promise(r => setTimeout(r, 10)); assert.equal(await cached(), true, 'GET keeps cache');
    await prime(); await fetch(`${url}?fail=1`, { method: 'POST' }); await new Promise(r => setTimeout(r, 10)); assert.equal(await cached(), true, 'failed write keeps cache');
    await prime(); await fetch(url, { method: 'PUT' }); await new Promise(r => setTimeout(r, 10)); assert.equal(await cached(), false, 'successful write clears cache');
  } finally { await new Promise(resolve => server.close(resolve)); cache.invalidate(); }
});

test('customer visibility filter: active, published and in an active category', async () => {
  const { liveServiceSql, resetMasterSchemaCache } = require('../utils/serviceMasterSchema');
  const conn = installed => ({ query: async () => [installed ? new Array(15).fill({}) : []] });
  resetMasterSchemaCache();
  const legacy = await liveServiceSql(conn(false), 's');
  assert.match(legacy, /^s\.status = 1 AND s\.category_id IN \(SELECT live_c\.id FROM service_categories live_c WHERE live_c\.status = 1\)$/);
  resetMasterSchemaCache();
  assert.match(await liveServiceSql(conn(true), 'services'), /services\.status = 1 AND services\.publication_status = 'published' AND services\.category_id IN/);
  await assert.rejects(liveServiceSql(conn(true), 's; DROP TABLE x'), /invalid alias/);
  resetMasterSchemaCache();
});

test('enquiry-only services always show Enquire Now, even with a custom CTA', () => {
  const service = { id: 1, status: 1, publication_status: 'published', category_status: 1, name: 'Succession Certificate', pricing_mode: 'enquiry_only' };
  const variant = { id: 2, service_id: 1, status: 1, title: 'Standard', price: '0.00', pricing_mode: 'enquiry_only' };
  const cat = { services: new Map([[1, service]]), variants: new Map([[2, variant]]), variantsByService: new Map([[1, [variant]]]), offers: new Map(), categories: new Map(), bundles: new Map(), campaigns: new Map() };
  const card = R.serviceCard(cat, { item_type: 'service', service_id: 1, cta_text: 'Book Now', subtitle: 'Court filing support' });
  assert.equal(card.cta_label, 'Enquire Now');
  assert.equal(card.subtitle, 'Court filing support');
  assert.equal(card.pricing.enquiry_only, true);
  assert.equal(card.pricing.payable ?? null, null, 'no amount, never ₹0');
});

test('mobile service cards prefer the chosen variant image over the service fallback', () => {
  const service = { id: 1, status: 1, publication_status: 'published', category_status: 1, name: 'Tax filing', service_image: 'public/service.webp', pricing_mode: 'enquiry_only' };
  const variant = { id: 2, service_id: 1, status: 1, title: 'Business', price: '0.00', pricing_mode: 'enquiry_only', image_url: 'public/variant.webp' };
  const cat = { services: new Map([[1, service]]), variants: new Map([[2, variant]]), variantsByService: new Map([[1, [variant]]]), offers: new Map(), categories: new Map(), bundles: new Map(), campaigns: new Map() };

  const card = R.serviceCard(cat, { item_type: 'variant', service_id: 1, variant_id: 2 });
  assert.equal(card.image_url, 'https://cdn.rewardplanners.com/public/variant.webp');
  assert.equal(R.serviceCard(cat, { item_type: 'variant', service_id: 1, variant_id: 2, image_url: 'public/home.webp' }).image_url,
    'https://cdn.rewardplanners.com/public/home.webp', 'an explicit home-card image remains the override');
});
