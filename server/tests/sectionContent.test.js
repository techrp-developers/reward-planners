const test = require("node:test");
const assert = require("node:assert/strict");
const { validateBlocks, mobileBlocks } = require("../utils/sectionContent");
const products = { id: "products", type: "products", title: "Shop", visible: true, layout: "grid", limit: 20 };
test("content validates structure, limits, URLs, unique IDs and visibility", () => {
  assert.deepEqual(validateBlocks([]), []);
  assert.deepEqual(validateBlocks([products]), [products]);
  for (const blocks of [null, [products, products], [{ ...products, limit: 51 }], [{ ...products, visible: "false" }], [{ ...products, type: "sql" }], [{ ...products, type: "banner", image: "javascript:alert(1)" }]]) {
    assert.throws(() => validateBlocks(blocks), { status: 400 });
  }
});
test("mobile content preserves order, omits hidden blocks and scopes product sources", () => {
  const rows = mobileBlocks(validateBlocks([
    { ...products, id: "hidden", visible: false },
    { ...products, id: "new", type: "new_arrivals", layout: "carousel" }, products,
  ]), "women");
  assert.deepEqual(rows.map(row => row.id), ["new", "products"]);
  assert.equal(rows[0].products_url, "/v1/product/new-arrivals?section=women&limit=20");
  assert.equal(rows[1].products_url, "/v1/product/all-products?section=women&limit=20");
});
