const test = require("node:test");
const assert = require("node:assert/strict");
const dbFile = require.resolve("../config/database");
const db = {};
require.cache[dbFile] = { id: dbFile, filename: dbFile, loaded: true, exports: db };
const content = require("../models/contentZoneModel");

test("reuse campaign and image products in order without deleted or duplicate products", async () => {
  db.query = async (sql, params) => {
    if (sql.includes("information_schema")) return [[{ n: 2 }]];
    if (sql.includes("FROM content_zone_entries")) {
      assert.deepEqual(params, ["%Winter%", 21, 0]);
      assert.match(sql, /AND NOT EXISTS \(SELECT 1 FROM cms_splashscreen_placements/);
      return [[{ content_id: 7, title: "Winter", zone: "offers_banner", target_type: "product", target_ids: "[2,1,2,9]" }]];
    }
    if (sql.includes("FROM content_zone_entry_images")) return [[{ content_id: 7, image_id: 5, target_ids: "[1,3]" }]];
    assert.match(sql, /is_deleted=0/);
    assert.deepEqual(params, [[2, 1, 9, 3]]);
    return [[{ product_id: 1, product_name: "Hat" }, { product_id: 2, product_name: "Scarf" }, { product_id: 3, product_name: "Bag" }]];
  };
  const result = await content.productSelections({ search: "Winter" });
  assert.deepEqual(result.selections.map(row => [row.imageId, row.products.map(p => p.label)]),
    [[null, ["Scarf", "Hat", "Bag"]], [null, ["Scarf", "Hat"]], [5, ["Hat", "Bag"]]]);
  assert.equal(result.selections[0].allProducts, true);
  assert.equal(result.more, false);
});

test("splash managers can reuse splash products with pagination", async () => {
  db.query = async (sql, params) => {
    if (sql.includes("information_schema")) return [[{ n: 2 }]];
    if (sql.includes("FROM content_zone_entries")) {
      assert.deepEqual(params, ["%%", 21, 20]);
      assert.doesNotMatch(sql, /AND NOT EXISTS \(SELECT 1 FROM cms_splashscreen_placements/);
      return [Array.from({ length: 21 }, (_, i) => ({ content_id: i + 1, splash: 1, target_type: "product", target_id: 8 }))];
    }
    if (sql.includes("FROM content_zone_entry_images")) return [[]];
    return [[{ product_id: 8, product_name: "Shoes" }]];
  };
  const result = await content.productSelections({ page: 2, includeSplash: true });
  assert.equal(result.selections.length, 20);
  assert.equal(result.selections[0].zone, "splash");
  assert.equal(result.more, true);
});

test("featured and flash sale lists keep product order and isolate matching CMS IDs", async () => {
  db.query = async (sql, params) => {
    if (sql.includes("information_schema")) return [[{ n: 2 }]];
    if (sql.includes("FROM content_zone_entries")) {
      assert.match(sql, /FROM campaigns c/);
      assert.match(sql, /c.module = 'product'/);
      return [[
        { content_id: 7, title: "Featured", zone: "featured", is_campaign: 1 },
        { content_id: 7, title: "Banner", zone: "offers_banner", target_type: "product", target_id: 2 },
        { content_id: 6, title: "Sale", zone: "flash_sale", is_campaign: 1 },
      ]];
    }
    if (sql.includes("FROM campaign_featured_products")) {
      assert.deepEqual(params, [[7, 6], [7, 6]]);
      return [[
        { campaign_id: 7, featured: 1, product_id: 3 },
        { campaign_id: 7, featured: 1, product_id: 2 },
        { campaign_id: 6, featured: 0, product_id: 3 },
        { campaign_id: 6, featured: 0, product_id: 3 },
      ]];
    }
    if (sql.includes("FROM content_zone_entry_images")) {
      assert.deepEqual(params, [[7]]);
      return [[]];
    }
    return [[{ product_id: 2, product_name: "Bag" }, { product_id: 3, product_name: "Hat" }]];
  };
  const { selections } = await content.productSelections();
  assert.deepEqual(selections.map(list => list.products.map(product => product.id)), [[3, 2], [2], [3]]);
});
