// Run from server: npm run migrate:company-sso
const fs = require("fs");
const path = require("path");
const db = require("../config/database");

async function main() {
  const sql = fs.readFileSync(
    path.join(__dirname, "../migrations/20261113_01_create_company_sso.sql"),
    "utf8",
  );
  const statements = sql
    .split(/;\s*$/m)
    .map((statement) => statement.replace(/^\s*--.*$/gm, "").trim())
    .filter(Boolean);
  for (const statement of statements) await db.query(statement);
  console.log("Company SSO tables are ready.");
}

main()
  .catch((error) => {
    console.error("Company SSO migration failed:", error.code || error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
