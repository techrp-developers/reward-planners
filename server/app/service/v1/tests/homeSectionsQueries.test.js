const { test } = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../../../../config/database');
let sections = [];
let calls = [];
let schemaQueries = [];
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  async query(sql) {
    schemaQueries.push(sql);
    if (sql.includes('COUNT(*) AS n')) return [[{ n: 8 }]];
    return [[]];
  },
  async execute(sql, params) {
    calls.push({ sql, params });
    if (sql.includes('FROM service_home_sections')) return [sections];
    if (sql.includes('FROM service_orders so')) {
      assert.deepEqual(params, [7]);
      return [[{ service_id: 7, review_count: 2 }]];
    }
    assert.match(sql, /ORDER BY shsi.sort_order ASC/);
    assert.match(sql, /shsi.section_id IN/);
    if (sql.includes('JOIN services s')) {
      assert.deepEqual(params, [1, 3, 5]);
      assert.match(sql, /AND sv.status = 1/);
      assert.match(sql, /AND s.status = 1/);
      assert.match(sql, /COALESCE\(shsi\.variant_id,/);
      assert.match(sql, /ORDER BY v2\.price ASC, v2\.id ASC/);
      assert.match(sql, /shsi\.is_active = 1/);
      return [[
        { section_id: '3', service_id: 7, variant_id: 12, price: '80', original_price: '100', rating: '4.5', review_count: '2', show_enquiry: 1 },
        { section_id: 1, service_id: 7, variant_id: 13, price: '80', original_price: '100', show_enquiry: 0 },
      ]];
    }
    assert.deepEqual(params, [2, 4]);
    assert.match(sql, /sb\.publication_status = 'published'/);
    assert.match(sql, /sb\.is_active = 1/);
    return [[{ section_id: 4, banner_id: 9, title: 'Banner', image_url: 'a.png', redirect_type: 'service', redirect_id: 7 }]];
  },
} };
const model = require('../models/serviceModel');

test('home sections batch by type, apply live windows and preserve selected variants', async () => {
  calls = [];
  schemaQueries = [];
  sections = ['services', 'banners', 'services', 'banners', 'services', 'unknown'].map((type, i) => ({ id: i + 1, section_type: type, title: `Section ${i}` }));
  const result = await model.getHomeSections();
  assert.equal(calls.filter(call => call.sql.includes('FROM service_home_sections')).length, 1);
  assert.equal(calls.filter(call => call.sql.includes('JOIN services s')).length, 1);
  assert.equal(calls.filter(call => call.sql.includes('JOIN service_banners sb')).length, 1);
  assert.equal(calls.filter(call => call.sql.includes('FROM service_orders so')).length, 1);
  assert.equal(schemaQueries.length, 2);
  assert.deepEqual(result.map(s => s.section_id), [1, 2, 3, 4, 5]);
  assert.deepEqual(result.map(s => s.items.length), [1, 0, 1, 1, 0]);
  assert.equal(result[0].items[0].variant_id, 13);
  const service = result[2].items[0];
  assert.equal(service.price, 80);
  assert.equal(service.mrp, 100);
  assert.equal(service.discount_percent, 20);
  assert.equal(service.coins, 8);
  assert.equal(service.enquiry, true);
  assert.equal(service.rating, 4.5);
  assert.equal(service.review_count, 2);
  assert.equal('section_id' in service, false);
  assert.equal(result[3].items[0].image_url, 'https://cdn.rewardplanners.com/a.png');
  assert.equal(result[3].items[0].redirect_id, 7);
});

test('empty homepage skips item queries', async () => {
  calls = [];
  schemaQueries = [];
  sections = [];
  assert.deepEqual(await model.getHomeSections(), []);
  assert.equal(calls.length, 1);
});
