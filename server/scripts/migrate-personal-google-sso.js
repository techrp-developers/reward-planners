// Creates the personal Gmail sign-in tables. NOT run automatically.
// Run from server, only after review: node scripts/migrate-personal-google-sso.js
const fs = require("fs");
const path = require("path");
const db = require("../config/database");

async function main() {
  const sql = fs.readFileSync(
    path.join(__dirname, "../migrations/20261209_01_create_personal_google_sso.sql"),
    "utf8",
  );
  const statements = sql
    .split(/;\s*$/m)
    .map((statement) => statement.replace(/^\s*--.*$/gm, "").trim())
    .filter(Boolean);
  for (const statement of statements) await db.query(statement);
  console.log("Personal Google sign-in tables are ready.");
}

main()
  .catch((error) => {
    console.error("Personal Google sign-in migration failed:", error.code || error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
