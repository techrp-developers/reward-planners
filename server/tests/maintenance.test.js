const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const maintenanceStatus = require('../utils/maintenanceStatus');
const drain = require('../middleware/drainMode');

function load(file, overrides) {
  const filename = path.resolve(__dirname, '..', file);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, exports: module.exports,
    require: name => overrides[name] || require(require.resolve(name, { paths: [path.dirname(filename)] })),
  }, { filename });
  return module.exports;
}

test('dashboard settings are protected and return saved flags separately from effective status', async () => {
  let gate;
  let read;
  const router = { use(...handlers) { gate = handlers; }, get(_path, handler) { read = handler; }, patch() {} };
  const authenticate = () => {};
  const authorize = () => {};
  const settings = { maintenance_mode: 0, maintenance_start_at: '2000-01-01T00:00:00Z' };
  load('routes/appSettingsRoute.js', {
    express: { Router: () => router },
    '../middleware/auth': { authenticateToken: authenticate, authorizeRoles(...roles) { assert.ok(roles.includes('rm')); return authorize; } },
    '../app/common/controller/settingController': { updateAppSettings() {} },
    '../config/database': { execute: async () => [[settings]] },
  });
  assert.deepEqual(gate, [authenticate, authorize]);
  let body;
  await read({}, { json(value) { body = value; } }, error => { throw error; });
  assert.equal(body.data.maintenance_mode, 0);
  assert.equal(body.effective_status.maintenance_mode, 1);
  assert.equal((await request('/api/crm/manager/app-settings', { maintenance_mode: 1 })).statusCode, 200);
});

test('public settings reads remain available but both update methods require authorized dashboard access', () => {
  const handlers = {};
  const router = { get() {}, patch(_path, ...chain) { handlers.patch = chain; }, put(_path, ...chain) { handlers.put = chain; } };
  const authenticate = () => {};
  const authorize = () => {};
  const update = () => {};
  load('app/common/routes/settingRoute.js', {
    express: { Router: () => router },
    '../../../middleware/auth': { authenticateToken: authenticate, authorizeRoles(...roles) {
      assert.deepEqual(roles, ['rm', 'vendor_manager', 'admin']); return authorize;
    } },
    '../controller/settingController': { getAppSettings() {}, getCompanyDetails() {}, updateAppSettings: update },
  });
  assert.deepEqual(handlers.patch, [authenticate, authorize, update]);
  assert.deepEqual(handlers.put, [authenticate, authorize, update]);
});

async function request(url, settings, method = 'POST', useDrain = false) {
  const middleware = load('middleware/maintenance.js', {
    '../config/database': { execute: async () => [[settings]] },
  });
  const req = { originalUrl: url, method };
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
  await middleware(req, res, error => {
    if (error) throw error;
    if (useDrain) drain(req, res, () => {});
  });
  return res;
}

test('drain blocks new transactions across mobile, bus, CRM aliases and MPS', async () => {
  for (const url of ['/v1/payment/create-order', '/api/busbooking/create-order', '/api/crm/v1/service-orders/create-order', '/mps/service/create-order']) {
    const res = await request(url, { drain_mode: 1 }, 'POST', true);
    assert.equal(res.statusCode, 503, url);
    assert.equal(res.body.drain_mode, true);
  }
  assert.equal((await request('/v1/product/list', { drain_mode: 1 }, 'GET')).statusCode, 200);
});

test('scheduled maintenance covers bus and mobile while completion stays available', async () => {
  const settings = { maintenance_start_at: '2000-01-01T00:00:00Z' };
  for (const url of ['/v1/product/list', '/api/busbooking/block', '/V1/product/list']) {
    assert.equal((await request(url, settings)).statusCode, 503, url);
  }
  for (const url of ['/v1/payment/verify-payment', '/v1/bill-pay/retry', '/api/busbooking/book', '/api/busbooking/verify-payment', '/v1/mf/callbacks/payment/secret', '/v1/mf/orders/123/refresh']) {
    assert.equal((await request(url, settings)).statusCode, 200, url);
  }
  for (const url of ['/v1/global/app-status', '/v1/settings/app-settings', '/v1/mf/payments/123']) {
    assert.equal((await request(url, settings, 'GET')).statusCode, 200, url);
  }
});

test('schedule boundaries enable maintenance and release both flags at the end', () => {
  const start = Date.parse('2026-12-04T10:00:00Z');
  const end = start + 60000;
  const settings = { drain_mode: 1, maintenance_start_at: new Date(start), maintenance_end_at: new Date(end) };
  assert.equal(maintenanceStatus(settings, start - 1).maintenance_mode, 0);
  assert.equal(maintenanceStatus(settings, start).maintenance_mode, 1);
  assert.equal(maintenanceStatus(settings, end).maintenance_mode, 0);
  assert.equal(maintenanceStatus(settings, end).drain_mode, 0);
});

test('mutual fund transaction handlers are guarded, reads and completion are not', () => {
  const routes = new Map();
  const router = { use() {}, get() {}, delete() {}, post(url, ...handlers) { routes.set(url, handlers); } };
  const { createInvestRouter } = load('app/mutual-fund/v1/routes/investRoute.js', {
    express: { Router: () => router },
    'express-rate-limit': () => () => {},
    '../controllers/mfInvestController': { createController: () => new Proxy({}, { get: () => () => {} }), errorHandler() {} },
    '../config': { missingSettings: () => [] },
  });
  createInvestRouter({ services: {}, config: {}, auth() {}, adminAuth: [] });
  for (const url of ['/mandates', '/orders/purchase', '/orders/redeem', '/orders/switch', '/payments', '/plans/sip', '/plans/xsip', '/plans/stp', '/plans/swp', '/plans/:id/topup', '/plans/:id/modify']) {
    assert.ok(routes.get(url).includes(drain), url);
  }
  for (const url of ['/callbacks/payment/:token', '/orders/:id/refresh', '/orders/:id/cancel', '/plans/:id/pause']) {
    assert.ok(!routes.get(url).includes(drain), url);
  }
});
