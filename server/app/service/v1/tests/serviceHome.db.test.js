// Opt-in integration test against the LOCAL development database (SERVICE_HOME_DB_TEST=true).
// It drives the real model and customer controller, then restores the layout that was
// published before the test (as a new version) and archives the banner it created.
// No orders, payments or prices are changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

test('Service Home: draft, validation, publish, resolution and restore', { skip: process.env.SERVICE_HOME_DB_TEST !== 'true', timeout: 120000 }, async t => {
  require('dotenv').config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const db = require('../../../../config/database');
  const { createServiceHomeModel } = require('../models/serviceHomeModel');
  const controller = require('../controllers/serviceController');
  const cache = require('../utils/serviceHomeCache');
  const { priceVariant, loadCatalogue } = require('../utils/serviceHomeResolver');
  const home = createServiceHomeModel(db);
  const [[actorRow]] = await db.query("SELECT user_id FROM eusers WHERE role='admin' ORDER BY user_id LIMIT 1");
  const actor = actorRow.user_id;
  const customer = async () => { let body; await controller.getHomeSections({}, { set() { return this; }, status() { return this; }, json(b) { body = b; } }); return body; };
  const byKey = data => Object.fromEntries(data.map(section => [section.section_key, section]));
  const original = await home.published();
  const originalCustomer = await customer();
  await home.discardDraft({ reason: 'test setup' }, actor);
  const base = structuredClone(original.snapshot);
  const [bannerOrder] = await db.query('SELECT id, sort_order FROM service_banners');
  const noCacheBuster = value => JSON.parse(JSON.stringify(value).replace(/\?v=[^"]*/g, ''));
  let bannerId;

  try {
    await t.test('saving a draft does not change what customers see', async () => {
      const draft = structuredClone(base);
      draft.sections = [draft.sections.find(s => s.section_key === 'quick_services'), ...draft.sections.filter(s => s.section_key !== 'quick_services')];
      draft.sections.find(s => s.section_key === 'exclusive_offers').is_active = 0;
      await home.saveDraft({ snapshot: draft }, actor);
      cache.invalidate();
      const after = await customer();
      assert.deepEqual(after.data, originalCustomer.data);
      assert.deepEqual(after.layout.sections.map(s => s.section_key), originalCustomer.layout.sections.map(s => s.section_key));
    });

    await t.test('invalid navigation targets block publication', async () => {
      const config = await home.getConfig();
      const draft = structuredClone(config.draft.snapshot);
      draft.sections.find(s => s.section_key === 'quick_services').items.push({ item_type: 'service', service_id: 99999999, is_active: 1 });
      await home.saveDraft({ snapshot: draft, token: config.draft.token }, actor);
      await assert.rejects(home.publishDraft({ reason: 'should fail' }, actor), error => error.status === 422 && /does not exist/.test(error.message));
    });

    await t.test('publish: reorder, hide, exclude drafts and inactive bundles', async () => {
      const config = await home.getConfig();
      const draft = structuredClone(config.draft.snapshot);
      const quick = draft.sections.find(s => s.section_key === 'quick_services');
      quick.items = quick.items.filter(item => item.service_id !== 99999999);
      const [[draftService]] = await db.query("SELECT id FROM services WHERE publication_status='draft' ORDER BY id LIMIT 1");
      if (draftService) quick.items.push({ item_type: 'service', service_id: draftService.id, is_active: 1 });
      const [[inactiveBundle]] = await db.query('SELECT id FROM service_bundles WHERE status=0 LIMIT 1');
      const offers = draft.sections.find(s => s.section_key === 'popular_offers');
      offers.source_type = 'manual';
      const [active] = await db.query('SELECT id FROM service_bundles WHERE status=1 ORDER BY id');
      offers.items = [...(inactiveBundle ? [{ item_type: 'bundle', bundle_id: inactiveBundle.id, is_active: 1 }] : []), ...active.map(row => ({ item_type: 'bundle', bundle_id: row.id, is_active: 1 }))];
      await home.saveDraft({ snapshot: draft, token: config.draft.token }, actor);
      const validation = await home.validateDraft();
      assert.deepEqual(validation.errors, []);
      if (draftService) assert.ok(validation.warnings.some(w => /not live/.test(w)));
      const published = await home.publishDraft({ reason: 'integration test publish' }, actor);
      assert.equal(published.version_no, original.version_no + 1);
      const body = await customer(); // cache was invalidated by publish
      assert.equal(body.layout.version, published.version_no);
      const keys = body.layout.sections.map(s => s.section_key);
      assert.equal(keys[0], 'quick_services');
      assert.ok(!keys.includes('exclusive_offers'));
      assert.ok(!byKey(body.data).exclusive_offers, 'hidden in the legacy response too');
      const quickItems = byKey(body.layout.sections).quick_services.items;
      if (draftService) assert.ok(!quickItems.some(item => item.service_id === draftService.id), 'draft service excluded');
      assert.equal(new Set(quickItems.map(item => item.service_id)).size, quickItems.length, 'no duplicates');
      const bundles = byKey(body.layout.sections).popular_offers?.items || [];
      if (inactiveBundle) assert.ok(!bundles.some(item => item.bundle_id === inactiveBundle.id), 'inactive bundle excluded');
      for (const bundle of bundles) assert.ok(bundle.pricing.enquiry_only || Number(bundle.pricing.from_price) > 0);
    });

    await t.test('prices come from the Service Master engine', async () => {
      const body = await customer();
      const item = byKey(body.layout.sections).quick_services.items.find(entry => entry.variant_id);
      const cat = await loadCatalogue(db, { services: [item.service_id] });
      assert.deepEqual(item.pricing, priceVariant(cat, cat.variants.get(item.variant_id)));
      assert.ok(!('mps_listed_price_reference' in item.pricing) && !('sheet_payable_reference' in item.pricing), 'no internal pricing references');
    });

    await t.test('banners: create, publish gate, schedule, reorder', async () => {
      const [[liveService]] = await db.query("SELECT s.id FROM services s JOIN service_categories c ON c.id=s.category_id WHERE s.status=1 AND s.publication_status='published' AND c.status=1 ORDER BY s.id LIMIT 1");
      const created = await home.saveBanner(null, { title: '[test] Home banner', redirect_type: 'service', redirect_id: liveService.id, reason: 'integration test' }, 'public/service-banners/integration-test.webp', actor);
      bannerId = created.id;
      assert.equal(created.publication_status, 'draft');
      await home.bannerAction(bannerId, 'publish', { reason: 'test' }, actor);
      const [[campaign]] = await db.query("SELECT campaign_id FROM campaigns WHERE status<>'active' OR end_at < NOW() LIMIT 1");
      if (campaign) await assert.rejects(home.saveBanner(bannerId, { redirect_type: 'campaign', redirect_id: campaign.campaign_id, reason: 'expired campaign' }, null, actor), error => error.status === 422);
      const config = await home.getConfig();
      const draft = structuredClone(config.published.snapshot);
      draft.sections.find(s => s.section_key === 'home_banners').items.unshift({ item_type: 'banner', banner_id: bannerId, is_active: 1 });
      await home.saveDraft({ snapshot: draft }, actor);
      await home.publishDraft({ reason: 'banner placement' }, actor);
      let banners = byKey((await customer()).layout.sections).home_banners.items;
      assert.equal(banners[0].banner_id, bannerId);
      await home.saveBanner(bannerId, { end_at: '2020-01-01T00:00:00Z', start_at: '2019-01-01T00:00:00Z', reason: 'expire' }, null, actor);
      banners = byKey((await customer()).layout.sections).home_banners.items;
      assert.ok(!banners.some(item => item.banner_id === bannerId), 'expired banner suppressed');
      assert.ok(!byKey((await customer()).data).home_banners.items.some(item => item.banner_id === bannerId), 'legacy response also suppresses it');
      const list = await home.listBanners({});
      const order = list.map(row => row.id).reverse();
      await home.reorderBanners({ ids: order }, actor);
      assert.deepEqual((await home.listBanners({})).map(row => row.id), order);
    });

    await t.test('legacy data: one variant per item, intentionally selected variants kept', async () => {
      const [[service]] = await db.query(`SELECT v.service_id, MIN(v.id) AS first_id, MAX(v.id) AS last_id FROM service_variants v JOIN services s ON s.id=v.service_id
        WHERE v.status=1 AND s.status=1 AND s.publication_status='published' GROUP BY v.service_id HAVING COUNT(*) > 1 ORDER BY v.service_id LIMIT 1`);
      const config = await home.getConfig();
      const draft = structuredClone(config.published.snapshot);
      const quick = draft.sections.find(s => s.section_key === 'quick_services');
      quick.items = [{ item_type: 'service', service_id: service.service_id, is_active: 1 }, { item_type: 'variant', service_id: service.service_id, variant_id: service.last_id, is_active: 1 }];
      await home.saveDraft({ snapshot: draft }, actor);
      await home.publishDraft({ reason: 'dedupe check' }, actor);
      const legacy = byKey((await customer()).data).quick_services.items;
      assert.equal(legacy.length, 2, 'no tied-price duplicates');
      assert.deepEqual(legacy.map(item => item.service_id), [service.service_id, service.service_id]);
      assert.equal(legacy[1].variant_id, service.last_id, 'chosen variant preserved');
      const [[expected]] = await db.query('SELECT id FROM service_variants WHERE service_id=? AND status=1 ORDER BY price, id LIMIT 1', [service.service_id]);
      assert.equal(legacy[0].variant_id, expected.id, 'deterministic default variant');
    });

    await t.test('legacy home-section write endpoints cannot bypass draft and publish', async () => {
      const express = require('express');
      const app = express(); app.use(express.json());
      require('../../../../routes/mountServiceRoutes')(app, require('../routes/indexRoute'));
      const server = app.listen(0); await new Promise(resolve => server.once('listening', resolve));
      const token = require('../../../../utils/jwt').generateToken({ user_id: actor, type: 'access' });
      const base = `http://127.0.0.1:${server.address().port}/v1/service`;
      try {
        for (const [method, path] of [['POST', '/home-sections'], ['PUT', '/home-sections/1'], ['DELETE', '/home-sections/1'], ['POST', '/home-sections/1/items'], ['DELETE', '/home-section-items/1']]) {
          const response = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}' });
          assert.equal(response.status, 409, `${method} ${path}`);
          assert.equal((await response.json()).code, 'HOME_LAYOUT_MANAGED');
        }
        assert.equal((await fetch(`${base}/home-sections`, { method: 'POST' })).status, 401, 'anonymous still rejected first');
        assert.equal((await fetch(`${base}/home-sections`, { headers: { authorization: `Bearer ${token}` } })).status, 200, 'reads remain available');
        const [[rows]] = await db.query('SELECT COUNT(*) AS n FROM service_home_sections');
        assert.ok(Number(rows.n) >= 5, 'nothing was deleted');
      } finally { await new Promise(resolve => server.close(resolve)); }
    });

    await t.test('automatic ranking uses real paid bookings only', async () => {
      const config = await home.getConfig();
      const draft = structuredClone(config.published.snapshot);
      const booked = draft.sections.find(s => s.section_key === 'popular_services');
      Object.assign(booked, { source_type: 'auto_ranked', items: [], layout_config: { days: 90, limit: 5 } });
      await home.saveDraft({ snapshot: draft }, actor);
      const preview = await home.preview('draft');
      const items = preview.sections.find(s => s.section_key === 'popular_services')?.items || [];
      for (const item of items) {
        const [[row]] = await db.query("SELECT COUNT(*) AS n FROM service_orders WHERE service_id=? AND payment_status='paid' AND status IN ('payment_done','documents_pending','documents_uploaded','in_progress','completed') AND created_at >= NOW() - INTERVAL 90 DAY", [item.service_id]);
        assert.equal(item.bookings_in_period, Number(row.n));
      }
      await home.discardDraft({ reason: 'ranking checked' }, actor);
    });
  } finally {
    // Restore the layout that was live before the test.
    await home.discardDraft({ reason: 'test cleanup' }, actor);
    await home.restore(original.id, { reason: 'Restore pre-test layout', replace_draft: true }, actor);
    await home.publishDraft({ reason: 'Restore pre-test layout (integration test cleanup)' }, actor);
    if (bannerId) await home.bannerAction(bannerId, 'archive', { reason: 'integration test cleanup' }, actor);
    for (const row of bannerOrder) await db.query('UPDATE service_banners SET sort_order=? WHERE id=?', [row.sort_order, row.id]);
    cache.invalidate();
    const restored = await customer();
    assert.deepEqual(restored.data.map(s => s.section_key).sort(), originalCustomer.data.map(s => s.section_key).sort());
    assert.deepEqual(restored.layout.sections.map(s => s.section_key), originalCustomer.layout.sections.map(s => s.section_key));
    // Image ?v= cache-busters follow updated_at, which the banner tests touch.
    for (const section of originalCustomer.data) assert.deepEqual(noCacheBuster(byKey(restored.data)[section.section_key]), noCacheBuster(section), `legacy ${section.section_key} restored`);
    await db.end?.();
  }
});
