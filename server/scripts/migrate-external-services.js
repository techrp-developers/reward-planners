const fs = require("fs");
const path = require("path");
const db = require("../config/database");

const migrationDir = path.join(__dirname, "../migrations");


function statements(sql) {
  return sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function main() {
  // One connection for the whole run: the guarded ALTERs use SET @sql / PREPARE,
  // which are session-scoped and break if pooled statements land on other connections.
  const conn = await db.getConnection();
  try {
    await run(conn);
  } finally {
    conn.release();
  }
}

async function run(db) {
  // The consolidated upgrade includes guarded core, namespace and pricing migrations.
  const sql = fs.readFileSync(path.join(migrationDir, "external_services_upgrade.sql"), "utf8");
  for (const statement of statements(sql)) await db.query(statement);
  console.log("Essential / Clean and Restoration schema is up to date.");
}

main()
  .catch((error) => {
    console.error(
      "Clean and Restoration migration failed:",
      error.code || error.message,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });
