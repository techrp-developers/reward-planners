const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

// Vendor 1 owns product 10, variant 100 and image 1000.
const owned = { eproducts: 10, product_variants: 100, product_variant_images: 1000 };
let writes = [];
const run = async (sql, params) => {
  if (sql.trimStart().startsWith('SELECT 1')) {
    const table = sql.match(/FROM (\w+)/)[1];
    return [params[0] === owned[table] && params[1] === 1 ? [{ 1: 1 }] : []];
  }
  if (/^\s*(UPDATE|DELETE|INSERT)/.test(sql)) { writes.push({ sql, params }); return [{ affectedRows: 1 }]; }
  return [[]];
};
stub('../config/database', { execute: run, query: run });
stub('../middleware/auth', {
  authenticateToken(req, res, next) {
    req.user = { role: req.headers['x-role'], vendor_id: Number(req.headers['x-vendor']) || null };
    next();
  },
  authorizeRoles: (...roles) => (req, res, next) => (roles.includes(req.user.role) ? next() : res.sendStatus(403)),
});

let server, base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/variant', require('../routes/productVariantRoute'));
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/variant`;
});
after(() => server.close());

const call = (method, path, vendor, body, role = 'vendor') => fetch(base + path, {
  method,
  headers: { 'content-type': 'application/json', 'x-role': role, 'x-vendor': String(vendor) },
  body: body && JSON.stringify(body),
});
const update = { mrp: 10, sale_price: 9, stock: 1, weight: 1, length: 1, breadth: 1, height: 1 };
const routes = [
  ['GET', '/product/10'], ['GET', '/100'], ['GET', '/100/images'],
  ['PUT', '/100', update], ['POST', '/100/images'],
  ['PUT', '/100/images/reorder', { images: [{ image_id: 1000, sort_order: 0 }] }],
  ['DELETE', '/images/1000'], ['PATCH', '/visibility/100', { is_visible: false }],
];

test('another vendor, or a vendor without a profile, is refused on every route', async () => {
  writes = [];
  for (const vendor of [2, 0]) {
    for (const [method, path, body] of routes) {
      assert.equal((await call(method, path, vendor, body)).status, 404, `${method} ${path}`);
    }
  }
  assert.equal(writes.length, 0);
});

test('the owner can update price and visibility', async () => {
  writes = [];
  assert.equal((await call('PUT', '/100', 1, update)).status, 200);
  assert.equal((await call('PATCH', '/visibility/100', 1, { is_visible: false })).status, 200);
  assert.equal(writes.length, 2);
});

test('reorder only touches images of the variant in the URL', async () => {
  writes = [];
  assert.equal((await call('PUT', '/100/images/reorder', 1, { images: [{ image_id: 9999, sort_order: 0 }] })).status, 200);
  assert.match(writes[0].sql, /AND variant_id = \?/);
  assert.deepEqual(writes[0].params, [0, 9999, 100]);
  assert.equal((await call('PUT', '/100/images/reorder', 1, {})).status, 400);
});

test('managers and admins can still read any variant', async () => {
  for (const role of ['vendor_manager', 'admin']) {
    assert.equal((await call('GET', '/product/55', 0, undefined, role)).status, 200);
  }
});
