// Opt-in integration test against the LOCAL development database (SERVICE_HOME_DB_TEST=true).
// Draft or archived services that are still switched on (status = 1) must not be reachable
// through any customer endpoint: listings, category, detail, search, related, top picks,
// home, cart, buy-now preview or checkout. Published services keep working.
// Read-only: the cart controller refuses before writing, and the checkout lock runs in a
// transaction that is rolled back. No orders, payments or prices are touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

test('draft services are invisible and unpurchasable on every customer endpoint', { skip: process.env.SERVICE_HOME_DB_TEST !== 'true', timeout: 120000 }, async t => {
  require('dotenv').config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const db = require('../../../../config/database');
  const ServiceModel = require('../models/serviceModel');
  const serviceController = require('../controllers/serviceController');
  const cartController = require('../controllers/serviceCartController');
  const checkoutController = require('../controllers/serviceCheckoutController');
  const { lockCheckoutVariant } = require('../utils/checkoutGuards');
  const cache = require('../utils/serviceHomeCache');

  const [[draft]] = await db.query(`SELECT s.id, s.name, s.category_id, v.id AS variant_id FROM services s
    JOIN service_variants v ON v.service_id = s.id AND v.status = 1
    WHERE s.status = 1 AND s.publication_status <> 'published' ORDER BY s.id, v.id LIMIT 1`);
  const [[live]] = await db.query(`SELECT s.id, s.name, s.category_id, v.id AS variant_id FROM services s
    JOIN service_categories c ON c.id = s.category_id AND c.status = 1
    JOIN service_variants v ON v.service_id = s.id AND v.status = 1
    WHERE s.status = 1 AND s.publication_status = 'published' AND s.pricing_mode <> 'enquiry_only' ORDER BY s.id, v.id LIMIT 1`);
  if (!draft) { t.skip('no switched-on draft service in this database'); await db.end(); return; }
  const call = async (handler, req) => {
    const out = { status: 200 };
    await handler.call(null, { params: {}, query: {}, body: {}, ...req }, {
      set() { return this; }, status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; },
    });
    return out;
  };
  const mentions = (value, id) => JSON.stringify(value ?? null).match(new RegExp(`"(service_)?id":${id}[,}]`)) !== null;
  const [[customer]] = await db.query("SELECT user_id FROM eusers WHERE role <> 'admin' ORDER BY user_id LIMIT 1");

  try {
    await t.test('listings, category, search, top picks and related exclude the draft', async () => {
      assert.ok(!(await ServiceModel.findAll({ limit: 500, offset: 0 })).some(s => s.id === draft.id));
      assert.ok(!(await ServiceModel.findAll({ category_id: draft.category_id, limit: 500, offset: 0 })).some(s => s.id === draft.id));
      assert.ok(!(await ServiceModel.findByCategoryId(draft.category_id)).some(s => s.id === draft.id));
      assert.equal(await ServiceModel.findBasicById(draft.id), null);
      assert.ok(!(await ServiceModel.getSearchSuggestions({ search: draft.name.slice(0, 12) })).some(s => s.id === draft.id));
      assert.ok(!(await ServiceModel.getTopPicks(500)).some(s => s.service_id === draft.id));
      if (live) assert.ok(!(await ServiceModel.getRelatedServices(live.id)).some(s => s.service_id === draft.id));
    });

    await t.test('detail endpoints return 404 for the draft and still work for published services', async () => {
      assert.equal((await call(serviceController.getServiceDetails, { params: { id: String(draft.id) } })).status, 404);
      assert.equal((await call(serviceController.getServiceById, { params: { id: String(draft.id) } })).status, 404);
      if (live) {
        const ok = await call(serviceController.getServiceDetails, { params: { id: String(live.id) } });
        assert.equal(ok.status, 200); assert.equal(ok.body.data.service.id, live.id);
      }
      // Admin edits keep the unfiltered lookup.
      assert.equal((await ServiceModel.findById(draft.id)).id, draft.id);
    });

    await t.test('home (legacy data and layout) never contains the draft', async () => {
      cache.invalidate();
      const home = await call(serviceController.getHomeSections, {});
      assert.equal(mentions(home.body.data, draft.id), false);
      assert.equal(mentions(home.body.layout, draft.id), false);
      cache.invalidate();
    });

    await t.test('cart add and buy-now preview refuse the draft', { skip: !customer && 'no customer account' }, async () => {
      const [[before]] = await db.query('SELECT COUNT(*) AS n FROM service_cart_items');
      const add = await call(cartController.addToCart, { user: { user_id: customer.user_id }, body: { service_id: draft.id, variant_id: draft.variant_id } });
      assert.equal(add.status, 404);
      const [[after]] = await db.query('SELECT COUNT(*) AS n FROM service_cart_items');
      assert.equal(after.n, before.n, 'nothing was written to any cart');
      const preview = await call(checkoutController.getBuyNowPreview, { user: { user_id: customer.user_id }, query: { service_id: String(draft.id), variant_id: String(draft.variant_id) } });
      assert.equal(preview.status, 404);
    });

    await t.test('checkout lock refuses the draft (transaction rolled back)', async () => {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        await assert.rejects(lockCheckoutVariant(conn, draft.id, draft.variant_id), error => error.code === 'SERVICE_UNAVAILABLE');
        if (live) assert.equal(Number((await lockCheckoutVariant(conn, live.id, live.variant_id)).id), live.variant_id);
      } finally { await conn.rollback(); conn.release(); }
    });

    await t.test('SERVICE_HOME_DYNAMIC_LAYOUT=false returns the legacy response only', async () => {
      const previous = process.env.SERVICE_HOME_DYNAMIC_LAYOUT;
      try {
        cache.invalidate();
        const on = await call(serviceController.getHomeSections, {});
        assert.ok(on.body.layout && on.body.layout.schema_version === 1);
        process.env.SERVICE_HOME_DYNAMIC_LAYOUT = 'false';
        cache.invalidate();
        const off = await call(serviceController.getHomeSections, {});
        assert.deepEqual(Object.keys(off.body).sort(), ['data', 'success']);
        assert.deepEqual(off.body.data, on.body.data, 'legacy data is identical either way');
        assert.equal((await call(serviceController.getHomeSectionItems, { params: { sectionKey: 'quick_services' } })).status, 404);
      } finally {
        if (previous === undefined) delete process.env.SERVICE_HOME_DYNAMIC_LAYOUT; else process.env.SERVICE_HOME_DYNAMIC_LAYOUT = previous;
        cache.invalidate();
      }
    });
  } finally {
    await db.end();
  }
});
