const fs = require("fs");
const path = require("path");
const db = require("../config/database");

const file = path.join(__dirname, "../migrations/20261225_01_service_partners.sql");

function statements(sql) {
  return sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function allowPartnerRole(conn) {
  // eusers.role may be an ENUM on some databases: add service_partner if so.
  const [[column]] = await conn.query("SHOW COLUMNS FROM eusers LIKE 'role'");
  if (!column) throw new Error("eusers.role column not found");
  const type = String(column.Type);
  if (!type.toLowerCase().startsWith("enum(") || type.includes("'service_partner'")) return;
  const values = type.slice(5, -1);
  const nullable = column.Null === "YES" ? "NULL" : "NOT NULL";
  const def = column.Default == null ? "" : ` DEFAULT ${conn.escape(column.Default)}`;
  await conn.query(`ALTER TABLE eusers MODIFY role ENUM(${values},'service_partner') ${nullable}${def}`);
  console.log("eusers.role now allows service_partner");
}

async function main() {
  const conn = await db.getConnection();
  try {
    for (const statement of statements(fs.readFileSync(file, "utf8"))) await conn.query(statement);
    await allowPartnerRole(conn);
    console.log("Service partner schema is up to date.");
  } finally {
    conn.release();
  }
}

main()
  .catch((error) => {
    console.error("Service partner migration failed:", error.code || error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
