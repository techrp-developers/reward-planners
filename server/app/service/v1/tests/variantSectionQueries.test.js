const { test } = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../../../../config/database');
let results;
let calls;
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  async query(sql) {
    assert.match(sql, /information_schema.COLUMNS/);
    return [[]];
  },
  async execute(sql, params) {
    calls.push({ sql, params });
    assert.ok(results.length, 'Unexpected query');
    return [results.shift()];
  },
} };
const model = require('../models/serviceVariantModel');

test('variant sections use two queries and preserve grouping, ordering and JSON', async () => {
  calls = [];
  results = [
    [{ id: 1, price: '50', image_url: '/public/one.webp' }, { id: 2, price: '70', image_url: 'https://example.com/two.webp' }, { id: 3, price: '90' }],
    [
      { variant_id: '2', section_type: 'faq', title: 'B', content: '["b"]' },
      { variant_id: 1, section_type: 'intro', title: 'A', content: '{"text":"a"}' },
      { variant_id: '1', section_type: 'faq', title: 'Empty', content: null },
    ],
  ];
  assert.deepEqual(await model.getVariantsWithSections(8), [
    { id: 1, price: '50', image_url: 'https://cdn.rewardplanners.com/public/one.webp', sections: [
      { section_type: 'intro', title: 'A', content: { text: 'a' } },
      { section_type: 'faq', title: 'Empty', content: {} },
    ] },
    { id: 2, price: '70', image_url: 'https://example.com/two.webp', sections: [{ section_type: 'faq', title: 'B', content: ['b'] }] },
    { id: 3, price: '90', image_url: null, sections: [] },
  ]);
  assert.match(calls[0].sql, /image_url/);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.params), [[8], [1, 2, 3]]);
  assert.match(calls[0].sql, /service_id = \? AND status = 1/);
  assert.match(calls[1].sql, /variant_id IN \(\?,\?,\?\)/);
  assert.match(calls[1].sql, /ORDER BY variant_id, sort_order/);
});

test('no variants skips section read; malformed JSON still rejects', async () => {
  calls = []; results = [[]];
  assert.deepEqual(await model.getVariantsWithSections(8), []);
  assert.equal(calls.length, 1);
  calls = []; results = [[{ id: 1 }], [{ variant_id: 1, content: 'invalid' }]];
  await assert.rejects(model.getVariantsWithSections(8), SyntaxError);
});
