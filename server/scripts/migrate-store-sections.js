const fs = require("node:fs");
const path = require("node:path");
const db = require("../config/database");

async function main() {
  try {
    const sql = fs.readFileSync(path.join(__dirname, "../migrations/20261203_01_store_sections.sql"), "utf8");
    for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) {
      await db.query(statement);
    }
    console.log("Store sections ready: Men, Women, Kids. Assign products through the admin API.");
  } finally {
    await db.end();
  }
}
main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
