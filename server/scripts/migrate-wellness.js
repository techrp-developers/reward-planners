const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

require("dotenv").config({ path: path.join(__dirname, "../.env") });

async function migrate() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "rewardplanners_db",
    multipleStatements: true,
  });

  try {
    const sql = fs.readFileSync(
      path.join(__dirname, "../migrations/20261222_wellness_module.sql"),
      "utf8",
    );
    await connection.query(sql);
    console.log("Wellness module tables and seed data created successfully.");
  } finally {
    await connection.end();
  }
}

migrate().catch((error) => {
  console.error("Wellness migration failed:", error.message);
  process.exitCode = 1;
}); 
