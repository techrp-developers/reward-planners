// The legacy /service-variant endpoints (admin, vendor_manager) must not change In-House prices:
// those go through Service Master validation, pricing history and audit.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.resolve(__dirname, '../../../..');
const stub = (relative, exports) => { const file = require.resolve(path.join(root, relative)); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
const scopes = { 1: 'in_house', 2: 'partner', 3: null };
const writes = [];
stub('config/database.js', { execute: async (sql, args) => (sql.startsWith('SELECT service_scope') ? [[scopes[args[0]] === undefined ? undefined : { service_scope: scopes[args[0]] }]] : [[]]) });
stub('utils/r2upload.js', { uploadToR2: async () => 'x' });
stub('utils/r2delete.js', { deleteFromR2: async () => {} });
const variants = {
  10: { id: 10, service_id: 1, price: '300.00', status: 1, variant_code: null, image_url: null },
  20: { id: 20, service_id: 2, price: '500.00', status: 1, variant_code: null, image_url: null },
  30: { id: 30, service_id: 3, price: '700.00', status: 1, variant_code: 'IT002', image_url: null },
};
stub('app/service/v1/models/serviceVariantModel.js', {
  findById: async id => ({ ...(variants[id] || {}), image_url: null }),
  update: async (id, data) => { writes.push({ id: Number(id), ...data }); return 1; },
  create: async data => { writes.push(data); return 99; },
});
const controller = require('../controllers/serviceVariantController');
const call = async (handler, req) => {
  const out = { status: 200 };
  await handler({ params: {}, body: {}, ...req }, { status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; } });
  return out;
};

test('legacy update cannot change the price of an In-House or Service Master variant', async () => {
  writes.length = 0;
  assert.equal((await call(controller.updateVariant, { params: { id: 10 }, body: { price: '250' } })).status, 409);
  assert.equal((await call(controller.updateVariant, { params: { id: 30 }, body: { price: '1' } })).status, 409);
  assert.equal((await call(controller.updateVariant, { params: { id: 20 }, body: { service_id: '1' } })).status, 409);
  assert.equal(writes.length, 0);
});

test('legacy update keeps working for non-price edits and other catalogues', async () => {
  writes.length = 0;
  assert.equal((await call(controller.updateVariant, { params: { id: 10 }, body: { title: 'Renamed', price: '300.00' } })).status, 200);
  assert.equal((await call(controller.updateVariant, { params: { id: 20 }, body: { price: '450' } })).status, 200);
  assert.deepEqual(writes.map(w => [w.id, String(w.price)]), [[10, '300'], [20, '450']]);
  assert.equal((await call(controller.updateVariant, { params: { id: 404 }, body: {} })).status, 404);
});

test('legacy create refuses In-House services and allows other catalogues', async () => {
  writes.length = 0;
  const body = { variant_name: 'A', title: 'A', short_description: 'A', price: '100' };
  assert.equal((await call(controller.addVariant, { body: { ...body, service_id: 1 } })).status, 409);
  assert.equal((await call(controller.addVariant, { body: { ...body, service_id: 2 } })).status, 201);
  assert.equal(writes.length, 1);
});
