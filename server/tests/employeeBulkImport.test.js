const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const XLSX = require("xlsx");

for (const format of ["csv", "xls", "xlsx"]) {
  test("RM imports " + format + " into the selected company", async () => {
    const rows = [
      ["name", "email", "phone", "company_id"],
      ["First", "first@example.com", "0123456789", 99],
      [],
      ["Second", "invalid", "1234", 99],
      ["Third", "first@example.com", "5678", 99],
    ];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Employees");
    const buffer = XLSX.write(book, { type: "buffer", bookType: format });
    const saved = [];
    const connection = { beginTransaction() {}, commit() {}, rollback() {}, release() {} };
    const modules = {
      xlsx: XLSX,
      "../config/database": { getConnection: () => connection },
      "../models/employeeModel": {
        companyExists: id => id === 7,
        findDuplicate: employee => saved.find(item => item.email === employee.email),
        create: employee => saved.push(employee),
      },
    };
    const context = { module: {}, console, require: name => modules[name] };
    vm.runInNewContext(fs.readFileSync(require.resolve("../controllers/employeeController"), "utf8"), context);
    const res = {
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; },
    };
    await context.module.exports.bulkUpload({
      user: { role: "rm" }, body: { company_id: "7" }, file: { buffer },
    }, res);
    assert.equal(res.code, 201);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].company_id, 7);
    assert.equal(saved[0].phone, "0123456789");
    assert.deepEqual(Array.from(res.body.data.skipped, item => item.row), [4, 5]);
  });
}
