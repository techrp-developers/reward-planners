// Local-DB test: "checkout only selected cart lines" for the service and ecommerce carts.
// Run: CART_SELECTION_DB_TEST=true node --test --test-force-exit tests/integration/cartSelection.db.test.js
// Service part runs in a transaction that is rolled back. Ecommerce part uses a throwaway
// user id and deletes its rows in `finally`.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const skip = process.env.CART_SELECTION_DB_TEST !== 'true';
const root = path.resolve(__dirname, '../..');

test('service cart: selection narrows getCart, bundles stay whole, removeItems keeps the rest', { skip }, async () => {
  require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST || 'localhost'), 'local database only');
  const db = require('../../config/database');
  const CartModel = require('../../app/service/v1/models/serviceCartModel');
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[cust]] = await conn.query('SELECT user_id FROM customer LIMIT 1');
    const [cartRes] = await conn.execute('INSERT INTO service_cart (user_id) VALUES (?)', [cust.user_id]);
    const cartId = cartRes.insertId;
    const [[bundle]] = await conn.query('SELECT bundle_id FROM service_bundle_items GROUP BY bundle_id HAVING COUNT(*)>=2 LIMIT 1');
    const [bItems] = await conn.query('SELECT service_id, variant_id FROM service_bundle_items WHERE bundle_id=? LIMIT 2', [bundle.bundle_id]);
    const [variants] = await conn.query('SELECT id, service_id, price FROM service_variants WHERE id NOT IN (?,?) LIMIT 2', [bItems[0].variant_id, bItems[1].variant_id]);

    const add = async (serviceId, variantId, bundleId = null) => (await conn.execute(
      'INSERT INTO service_cart_items (cart_id,bundle_id,service_id,variant_id,price,quantity) VALUES (?,?,?,?,?,1)',
      [cartId, bundleId, serviceId, variantId, 100]))[0].insertId;
    const a = await add(variants[0].service_id, variants[0].id);
    const b = await add(variants[1].service_id, variants[1].id);
    const b1 = await add(bItems[0].service_id, bItems[0].variant_id, bundle.bundle_id);
    const b2 = await add(bItems[1].service_id, bItems[1].variant_id, bundle.bundle_id);
    const lineIds = (cart) => [...cart.individual_items, ...cart.bundles.flatMap((x) => x.items)].map((i) => Number(i.id)).sort((x, y) => x - y);

    assert.deepEqual(lineIds(await CartModel.getCart(cartId, conn)), [a, b, b1, b2].sort((x, y) => x - y), 'no selection = whole cart');
    assert.deepEqual(lineIds(await CartModel.getCart(cartId, conn, [a])), [a], 'one standalone line');
    assert.deepEqual(lineIds(await CartModel.getCart(cartId, conn, [a, b])), [a, b], 'two standalone lines');
    assert.deepEqual(lineIds(await CartModel.getCart(cartId, conn, [b1])), [b1, b2], 'one bundle line pulls in its bundle');
    await assert.rejects(CartModel.getCart(cartId, conn, [a, 999999999]), (e) => e.status === 409, 'stale id -> 409');

    // what checkout does after paying for [a, b1]
    const bought = lineIds(await CartModel.getCart(cartId, conn, [a, b1]));
    assert.deepEqual(bought, [a, b1, b2].sort((x, y) => x - y));
    await CartModel.removeItems(cartId, bought, conn);
    assert.deepEqual(lineIds(await CartModel.getCart(cartId, conn)), [b], 'only the unselected line remains');
  } finally {
    await conn.rollback();
    conn.release();
  }
});

test('ecommerce cart: getCartSummary honours cart_item_ids and rejects stale ids', { skip }, async () => {
  require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
  const db = require('../../config/database');
  const CartModel = require('../../app/ecommerce/v1/models/cartModel');
  const userId = 2147000001; // throwaway
  try {
    await db.execute('DELETE FROM cart_items WHERE user_id=?', [userId]);
    const [rows] = await db.query('SELECT variant_id, product_id FROM product_variants WHERE sale_price > 0 LIMIT 2');
    const ids = [];
    for (const r of rows) ids.push((await db.execute('INSERT INTO cart_items (user_id,product_id,variant_id,quantity) VALUES (?,?,?,1)', [userId, r.product_id, r.variant_id]))[0].insertId);
    const ofSummary = (s) => (s.items || []).map((i) => Number(i.cart_item_id)).sort((x, y) => x - y);

    assert.deepEqual(ofSummary(await CartModel.getCartSummary(userId, false)), [...ids].sort((x, y) => x - y));
    assert.deepEqual(ofSummary(await CartModel.getCartSummary(userId, false, [ids[0]])), [ids[0]]);
    await assert.rejects(CartModel.getCartSummary(userId, false, [ids[0], 2147999999]), /CART_SELECTION_CHANGED/);
  } finally {
    await db.execute('DELETE FROM cart_items WHERE user_id=?', [userId]);
  }
});
