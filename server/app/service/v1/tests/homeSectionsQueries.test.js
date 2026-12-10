const { test } = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../../../../config/database');
let sections = [];
let calls = [];
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  async execute(sql, params) {
    calls.push({ sql, params });
    if (sql.includes('FROM service_home_sections')) return [sections];
    assert.match(sql, /ORDER BY shsi.sort_order ASC/);
    assert.match(sql, /shsi.section_id IN/);
    if (sql.includes('JOIN services s')) {
      assert.deepEqual(params, [1, 3, 5]);
      assert.match(sql, /AND sv.status = 1/);
      assert.match(sql, /AND s.status = 1/);
      return [[
        { section_id: '3', service_id: 7, variant_id: 12, price: '80', original_price: '100', rating: '4.5', review_count: '2', show_enquiry: 1 },
        { section_id: 1, service_id: 7, variant_id: 12, price: '80' },
        { section_id: 1, service_id: 7, variant_id: 13, price: '80' },
      ]];
    }
    assert.deepEqual(params, [2, 4]);
    return [[{ section_id: 4, banner_id: 9, title: 'Banner', image_url: 'a.png', redirect_type: 'service', redirect_id: 7 }]];
  },
} };
const model = require('../models/serviceModel');

test('home sections batch by type and preserve empty sections and tied variants', async () => {
  calls = [];
  sections = ['services', 'banners', 'services', 'banners', 'services', 'unknown'].map((type, i) => ({ id: i + 1, section_type: type, title: `Section ${i}` }));
  const result = await model.getHomeSections();
  assert.equal(calls.length, 3);
  assert.deepEqual(result.map(s => s.section_id), [1, 2, 3, 4, 5]);
  assert.deepEqual(result.map(s => s.items.length), [2, 0, 1, 1, 0]);
  assert.deepEqual(result[0].items.map(i => i.variant_id), [12, 13]);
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
  sections = [];
  assert.deepEqual(await model.getHomeSections(), []);
  assert.equal(calls.length, 1);
});
