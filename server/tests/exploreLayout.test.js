const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require.resolve("../config/database");
let config;
require.cache[path] = { id: path, filename: path, loaded: true, exports: {
  async query() { return [config ? [{ config_json: config }] : []]; },
  async execute(sql, values) { config = values[0]; },
} };
const { readExploreOrder, defaultOrder, publishLayout } = require("../controllers/exploreLayoutController");

test("Explore accepts only complete banner placements and retains the last valid layout", async () => {
  assert.deepEqual(await readExploreOrder(), defaultOrder);
  const order = [...defaultOrder.slice(1), defaultOrder[0]];
  const res = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
  const submit = value => publishLayout({body: {order: value}}, res, assert.fail);
  await submit(order);
  assert.equal(res.data.success, true);
  assert.deepEqual(await readExploreOrder(), order);
  for (const invalid of [[], [...order, "offers_banner"], ["extra", ...order.slice(1)], [...order].reverse()]) {
    await submit(invalid);
    assert.equal(res.code, 400);
    assert.equal(res.data.success, false);
  }
  assert.deepEqual(await readExploreOrder(), order);
});
