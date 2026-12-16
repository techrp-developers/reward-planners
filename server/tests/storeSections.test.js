const test = require("node:test");
const assert = require("node:assert/strict");
const { sectionSlug, addSectionFilter } = require("../utils/storeSections");

test("section filters reject malformed, repeated and injection input", () => {
  for (const value of [null, "", ["men"], {}, "Men", "men' OR 1=1", "a".repeat(65)]) {
    assert.throws(() => sectionSlug(value), { status: 400 });
  }
  assert.equal(sectionSlug("baby-kids"), "baby-kids");
  const conditions = [], params = [];
  addSectionFilter(conditions, params, undefined);
  assert.equal(conditions.length, 0);
  addSectionFilter(conditions, params, "men");
  assert.match(conditions[0], /EXISTS/);
  assert.match(conditions[0], /ss.is_active = 1/);
  assert.deepEqual(params, ["men"]);
});

test("assignments validate before deleting, roll back failures, deduplicate, and allow clearing", async () => {
  const dbPath = require.resolve("../config/database");
  const events = [];
  let sectionRows = [], productRows = [{ product_id: 10 }];
  const connection = {
    beginTransaction: async () => events.push("begin"),
    commit: async () => events.push("commit"),
    rollback: async () => events.push("rollback"),
    release: () => events.push("release"),
    execute: async (sql, params) => {
      events.push([sql, params]);
      if (sql.startsWith("SELECT product_id")) return [productRows];
      if (sql.startsWith("SELECT section_id")) return [sectionRows];
      return [{ affectedRows: 1 }];
    },
  };
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getConnection: async () => connection } };
  const { assign } = require("../controllers/storeSectionController");
  async function call(section_ids) {
    events.length = 0;
    const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await assign({ params: { productId: "10" }, body: { section_ids } }, res);
    return res;
  }
  assert.equal((await call([1])).code, 400);
  assert.ok(events.includes("rollback"));
  assert.ok(!events.some(e => Array.isArray(e) && e[0].startsWith("DELETE")));
  sectionRows = [{ section_id: 1 }, { section_id: 2 }];
  assert.deepEqual((await call([2, 1, 1])).body.section_ids, [1, 2]);
  assert.ok(events.includes("commit"));
  assert.equal(events.filter(e => Array.isArray(e) && e[0].startsWith("INSERT")).length, 2);
  assert.deepEqual((await call([])).body.section_ids, []);
  assert.ok(events.includes("commit"));
  productRows = [];
  assert.equal((await call([1])).code, 404);
  assert.ok(events.includes("rollback"));
  assert.equal((await call(["1"])).code, 400);
  assert.equal(events.length, 0);
  delete require.cache[dbPath];
});
