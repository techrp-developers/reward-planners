const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ quiet: true });
const prefix = 'catalog-test:' + randomUUID();
process.env.REDIS_PREFIX = prefix;
const redis = require('../config/redis');
const db = require('../config/database');
const cache = require('../services/catalogCache');
const app = require('express')();
app.use('/product', require('../app/ecommerce/v1/routes/productRoute'));
app.use('/campaign', require('../app/ecommerce/v1/routes/campaignRoute'));
app.use('/banner', require('../app/service/v1/routes/serviceBannerRoute'));
app.use('/category', require('../app/service/v1/routes/serviceCategoryRoute'));
app.use('/service-campaign', require('../app/service/v1/routes/serviceCampaignRoute'));

async function run() {
  const client = await redis.getRedis();
  assert.ok(client, 'Enable Redis in the local server environment');
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  const get = client.get.bind(client);
  let hits = 0;
  client.get = async key => {
    const value = await get(key);
    if (value && !key.endsWith(':version')) hits++;
    return value;
  };
  async function check(path) {
    const url = 'http://127.0.0.1:' + server.address().port + path;
    const first = await fetch(url);
    assert.equal(first.status, 200, path + ' returned ' + first.status);
    const data = await first.json();
    const before = hits;
    const second = await fetch(url);
    assert.equal(second.status, 200);
    assert.ok(hits > before, 'Expected a cache hit for ' + path);
    assert.deepEqual(await second.json(), data);
    console.log('PASS', path);
    return data;
  }
  try {
    await check('/product/categories');
    const tree = await check('/product/categories-with-subcategories');
    const category = tree.data.find(row => row.subcategories.length);
    if (category) {
      await check('/product/subcategories/' + category.id);
      await check('/product/by-category/' + category.id + '?limit=2');
      await check('/product/by-subcategory/' + category.subcategories[0].id + '?limit=2');
    }
    await check('/product/by-brand?brand=Example');
    await check('/product/search/products?q=shirt&limit=2');
    await check('/category/all-categories');
    await check('/banner/');
    const sections = await check('/product/sections');
    if (sections.data.length) await check('/product/sections/' + encodeURIComponent(sections.data[0].slug) + '/content');
    const list = await check('/campaign/list');
    if (list.data.length) await check('/campaign/details/' + list.data[0].campaign_id);
    await check('/service-campaign/list');
    await check('/campaign/home');
    await check('/service-campaign/home');
    const result = await check('/product/all-products?limit=2');
    if (result.products.length) await check('/product/product-details/' + result.products[0].id);
    else console.warn('No public products available for detail testing');

    let builds = 0;
    const read = (page) => cache.read('products', ['test', page], async () => ({ builds: ++builds }));
    const [a, b] = await Promise.all([read(1), read(1)]);
    a.wishlist = true;
    assert.deepEqual(b, { builds: 1 });
    assert.equal((await read(2)).builds, 2);
    function write(statusCode) {
      const response = new (require('node:events').EventEmitter)();
      response.statusCode = statusCode;
      cache.onWrite('products')({ method: 'PATCH' }, response, () => response.emit('finish'));
    }
    write(400);
    assert.equal((await read(1)).builds, 1);
    write(200);
    assert.equal((await read(1)).builds, 3);
    const connect = redis.getRedis;
    try {
      redis.getRedis = async () => null;
      assert.equal((await read(1)).builds, 4);
      await assert.rejects(cache.read('stores', [], async () => { throw Error('DB error'); }), /DB error/);
    } finally {
      redis.getRedis = connect;
    }
    console.log('PASS request isolation, pagination, write invalidation and fallback');
  } finally {
    server.close();
    for await (const keys of client.scanIterator({ MATCH: prefix + ':*' })) {
      if (keys.length) await client.del(keys);
    }
    client.destroy();
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.end());
