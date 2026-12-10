const { test } = require('node:test');
const assert = require('node:assert/strict');

const dbPath = require.resolve('../../../../config/database');
let results;
let calls;
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: {
    async execute(sql, params) {
      calls.push({ sql, params });
      assert.match(sql, /status = 1/);
      assert.match(sql, /ORDER BY sort_order/);
      assert.ok(results.length, 'Unexpected extra database query');
      return [results.shift()];
    },
  },
};
const model = require('../models/mfModel');

test('category tree batches reads and preserves nesting, counts, URLs and fields', async () => {
  calls = [];
  results = [
    [
      { id: 1, title: 'First', icon: 'first.png', sort_order: 1 },
      { id: 2, title: 'Second', icon: null, sort_order: 2 },
      { id: 3, title: 'Empty', icon: null, sort_order: 3 },
    ],
    [
      { id: 20, title: 'B', sort_order: 1, parent_section_id: '2' },
      { id: 10, title: 'A', sort_order: 2, parent_section_id: '1' },
      { id: 11, title: 'No articles', sort_order: 3, parent_section_id: 1 },
    ],
    [
      { id: 100, title: 'Article A', short_description: 'a', thumbnail: 'a.png', updated_at: '2026-01-01', section_id: '10' },
      { id: 200, title: 'Article B', short_description: 'b', thumbnail: null, updated_at: null, section_id: 20 },
      { id: 101, title: 'Article C', short_description: 'c', thumbnail: null, updated_at: null, section_id: 10 },
    ],
  ];
  const tree = await model.getCategoryTree(7);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(call => call.params), [[7], [1, 2, 3], [20, 10, 11]]);
  assert.match(calls[1].sql, /parent_section_id IN \(\?,\?,\?\)/);
  assert.match(calls[2].sql, /section_id IN \(\?,\?,\?\)/);
  assert.deepEqual(tree, [
    { id: 1, title: 'First', icon: 'https://cdn.rewardplanners.com/first.png', sort_order: 1, has_children: true, children: [
      { id: 10, title: 'A', sort_order: 2, article_count: 2, articles: [
        { id: 100, title: 'Article A', short_description: 'a', thumbnail: 'https://cdn.rewardplanners.com/a.png?v=2026-01-01' },
        { id: 101, title: 'Article C', short_description: 'c', thumbnail: null },
      ] },
      { id: 11, title: 'No articles', sort_order: 3, article_count: 0, articles: [] },
    ] },
    { id: 2, title: 'Second', icon: null, sort_order: 2, has_children: true, children: [
      { id: 20, title: 'B', sort_order: 1, article_count: 1, articles: [
        { id: 200, title: 'Article B', short_description: 'b', thumbnail: null },
      ] },
    ] },
    { id: 3, title: 'Empty', icon: null, sort_order: 3, has_children: false, children: [] },
  ]);
});

test('empty categories and childless parents skip unnecessary queries', async () => {
  calls = [];
  results = [[]];
  assert.deepEqual(await model.getCategoryTree(9), []);
  assert.equal(calls.length, 1);

  calls = [];
  results = [[{ id: 1, title: 'Empty', icon: null, sort_order: 0 }], []];
  assert.deepEqual(await model.getCategoryTree(9), [
    { id: 1, title: 'Empty', icon: null, sort_order: 0, has_children: false, children: [] },
  ]);
  assert.equal(calls.length, 2);
});
