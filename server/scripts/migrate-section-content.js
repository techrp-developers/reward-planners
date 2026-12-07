const fs = require("node:fs");
const path = require("node:path");
const db = require("../config/database");
async function main() {
  try {
    await db.query(fs.readFileSync(path.join(__dirname, "../migrations/20261204_01_section_content.sql"), "utf8"));
    console.log("Section content table is ready.");
  } finally { await db.end(); }
}
main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
