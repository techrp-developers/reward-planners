/** Applies the mutual fund migrations once each: npm run migrate:mf */
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const MIGRATIONS = ["20261201_01_mf_nse_invest.sql", "20261216_01_mf_nav.sql", "20261218_01_mf_funds.sql", "20261219_01_mf_sip_rules_and_terms.sql", "20261220_01_mf_calendar.sql"];

async function migrate() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "rewardplanners_db",
  });

  try {
    await connection.query(`CREATE TABLE IF NOT EXISTS mf_schema_migrations (
      name VARCHAR(191) NOT NULL PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`);

    for (const name of MIGRATIONS) {
      const [done] = await connection.query("SELECT 1 FROM mf_schema_migrations WHERE name = ?", [name]);
      if (done.length) {
        console.log(`Already applied: ${name}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(__dirname, "../migrations", name), "utf8").replace(/^\s*--.*$/gm, "");
      for (const statement of sql.split(";").map((part) => part.trim()).filter(Boolean)) {
        await connection.query(statement);
      }
      await connection.query("INSERT INTO mf_schema_migrations (name) VALUES (?)", [name]);
      console.log(`Applied: ${name}`);
    }
  } finally {
    await connection.end();
  }
}

migrate().catch((error) => {
  console.error("Mutual fund migration failed:", error.message);
  process.exitCode = 1;
});
