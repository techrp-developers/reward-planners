const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ quiet: true });
const prefix = 'module-test:' + randomUUID();
process.env.REDIS_PREFIX = prefix;
const redis = require('../config/redis');
const db = require('../config/database');
const cache = require('../services/catalogCache');
// No notification delivery or credential verification during local GET benchmarks.
const notification = require.resolve('../app/common/utils/notification');
require.cache[notification] = { id: notification, filename: notification, loaded: true, exports: {} };
const app = require('express')();
app.use('/product', require('../app/ecommerce/v1/routes/productRoute'));
app.use('/cms', require('../app/common/routes/cmsRoute'));
app.use('/settings', require('../app/common/routes/settingRoute'));
app.get('/states', require('../app/common/controller/authController').getStates);
app.get('/support', require('../app/common/controller/supportController').getCategories);
app.use('/variant', require('../app/service/v1/routes/serviceVariantRoute'));
app.use('/documents', require('../app/service/v1/routes/serviceDocumentRoute'));
app.use('/forms', require('../app/service/v1/routes/serviceFormRoute'));
app.use('/service', require('../app/service/v1/routes/serviceRoute'));
app.use('/bundle', require('../app/service/v1/routes/serviceBundleRoute'));
app.use('/wellness', require('../app/wellness/routes/wellnessRoute'));
app.use('/essential', require('../app/Essential/CleanAndRestoration/routes/customerRoutes'));
app.get('/cities', require('../app/busboooking/controllers/busController').getCities);
app.get('/routes', require('../app/busboooking/controllers/busOrderController').getPopularRoutes);

async function run() {
  const client = await redis.getRedis();
  assert.ok(client, 'Local Redis must be enabled');
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  const results = [];
  const hits = () => Object.values(cache.metrics).reduce((sum, x) => sum + x.hit, 0);
  async function check(path) {
    const url = 'http://127.0.0.1:' + server.address().port + path;
    const times = [];
    let first;
    for (let i = 0; i < 4; i++) {
      const before = hits();
      const start = performance.now();
      const response = await fetch(url);
      assert.equal(response.status, 200, path + ' returned ' + response.status);
      const body = await response.json();
      times.push(performance.now() - start);
      if (body.data) delete body.data.fetchedAt;
      if (!i) first = body;
      else {
        assert.ok(hits() > before, 'No hit for ' + path);
        assert.ok(require('node:util').isDeepStrictEqual(body, first), 'Response changed for ' + path);
      }
    }
    results.push({ path, firstMs: +times[0].toFixed(1), warmMedianMs: +times.slice(1).sort((a,b) => a-b)[1].toFixed(1) });
    return first;
  }
  try {
    for (const path of ['/states', '/settings/app-settings', '/support', '/cms/mobile-content?module=mobile_dashboard',
      '/service/all-services?limit=3', '/service/top-picks', '/service/support-config', '/bundle/',
      '/wellness/home', '/wellness/services', '/wellness/counsellors', '/essential/types', '/essential/providers',
      '/cities?q=mumbai', '/routes', '/product/search/suggestions?q=shirt',
      ...['new-arrivals','trending','best-sellers','most-viewed','top-rated'].map(name => '/product/' + name + '?limit=2')]) {
      try {
        const body = await check(path);
        if (path.startsWith('/service/all-services') && body.data[0]?.id) {
          for (const base of ['/service/details/', '/service/related/', '/variant/find/', '/forms/form/', '/documents/find/']) {
            await check(base + body.data[0].id);
          }
        }
        if (path === '/wellness/services' && body.data[0]?.id) {
          await check('/wellness/counsellors?serviceCode=' + encodeURIComponent(body.data[0].id));
        }
        if (path === '/bundle/' && body.data[0]?.id) await check('/bundle/bundle-detail/' + body.data[0].id);
      } catch (error) {
        console.error(path, error.message);
        process.exitCode = 1;
      }
    }
    console.log('Verified endpoints', results.length);
    console.table(results);
    console.table(cache.metrics);
  } finally {
    server.close();
    server.closeAllConnections();
    for await (const keys of client.scanIterator({ MATCH: prefix + ':*' })) {
      if (keys.length) await client.del(keys);
    }
    client.destroy();
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  await db.end();
  // The imported application routers can leave background timers running.
  process.exit(process.exitCode || 0);
});
