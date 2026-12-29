const assert = require("node:assert/strict");
const { test } = require("node:test");

test("CSV import preserves contacts and skips invalid or mismatched rows", async () => {
  const saved = [];
  const connection = {
    beginTransaction() {}, commit() {}, rollback() {}, release() {},
  };
  const model = {
    companyExists: async id => id === 7,
    findDuplicate: async employee => saved.some(e => e.email === employee.email),
    create: async employee => saved.push(employee),
  };
  for (const [path, exports] of [
    ["../config/database", { getConnection: async () => connection }],
    ["../models/employeeModel", model],
  ]) {
    require.cache[require.resolve(path)] = { loaded: true, exports };
  }
  const controller = require("../controllers/employeeController");
  const buffer = Buffer.from([
    "name,email,contact,dob,company_id,address1",
    'Jane,j@example.org,001234,1990-04-01,7,"Street, West"',
    "Jane,j@example.org,001234,1990-04-01,7,",
    "Lee,l@example.org,123,1990-02-30,7,",
    "Sam,s@example.org,234,1990-02-28,8,",
  ].join("\n"));
  const result = await controller.bulkUpload(
    { body: { company_id: "7" }, file: { originalname: "staff.csv", buffer } },
    { status() { return this; }, json(body) { return body; } },
  );
  assert.equal(saved.length, 1);
  assert.equal(saved[0].company_id, 7);
  assert.equal(saved[0].phone, "001234");
  assert.equal(saved[0].address1, "Street, West");
  assert.deepEqual(result.data.skipped.map(item => item.row), [3, 4, 5]);
});
