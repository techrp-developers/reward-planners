const test = require("node:test");
const assert = require("node:assert/strict");
const { parseSectionIds, requireOwnedProduct, saveSections } = require("../services/vendorProductSections");

test("multipart and JSON section choices validate and preserve omission", () => {
  assert.equal(parseSectionIds(undefined), undefined);
  assert.deepEqual(parseSectionIds("[2,1,2]"), [1, 2]);
  assert.deepEqual(parseSectionIds([]), []);
  for (const input of ["no", "null", {}, ["1"], [0], [-1], [1.5], Array(51).fill(1)]) {
    assert.throws(() => parseSectionIds(input), { status: 400 });
  }
});

test("ownership check rejects missing vendor and other vendors' products", async () => {
  const calls = [];
  const connection = { execute: async (...args) => { calls.push(args); return [[]]; } };
  await assert.rejects(requireOwnedProduct(connection, 7, undefined), { status: 403 });
  assert.equal(calls.length, 0);
  await assert.rejects(requireOwnedProduct(connection, 7, 8), { status: 404 });
  assert.match(calls[0][0], /vendor_id=\?.*FOR UPDATE/);
  assert.deepEqual(calls[0][1], [7, 8]);
});

test("omission leaves assignments intact, invalid choices never delete, empty choices clear", async () => {
  const calls = [];
  const connection = { execute: async (sql, params) => { calls.push([sql, params]); return [[]]; } };
  await saveSections(connection, 7, undefined);
  assert.equal(calls.length, 0);
  await assert.rejects(saveSections(connection, 7, [99]), { status: 400 });
  assert.equal(calls.length, 1);
  await saveSections(connection, 7, []);
  assert.match(calls[1][0], /^DELETE/);
  assert.deepEqual(calls[1][1], [7]);
});
