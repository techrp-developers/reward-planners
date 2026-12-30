const db = require("../config/database");

async function migrate() {
  const connection = await db.getConnection();
  try {
    const [[column]] = await connection.query("SHOW COLUMNS FROM eusers LIKE 'role'");
    if (!column) throw new Error("Missing eusers.role");
    const type = column.Type;
    if (/^enum\(/i.test(type) && !type.includes("'marketing_manager'")) {
      const nullable = column.Null === "YES" ? "NULL" : "NOT NULL";
      const fallback = column.Default == null ? "" : " DEFAULT " + connection.escape(column.Default);
      await connection.query("ALTER TABLE eusers MODIFY role " + type.slice(0, -1) +
        ",'marketing_manager') " + nullable + fallback);
    } else if (/^(var)?char\(/i.test(type) && parseInt(type.split("(")[1], 10) < 17) {
      throw new Error("Widen eusers.role to at least 17 characters before continuing");
    }
    // Older installations use busbooking. Preserve existing records and accept the current CMS key.
    const [[moduleColumn]] = await connection.query("SHOW COLUMNS FROM content_zone_entries LIKE 'module'");
    if (moduleColumn?.Type.startsWith("enum(") && !moduleColumn.Type.includes("'bus_booking'")) {
      const nullable = moduleColumn.Null === "YES" ? "NULL" : "NOT NULL";
      const fallback = moduleColumn.Default == null ? "" : " DEFAULT " + connection.escape(moduleColumn.Default);
      await connection.query("ALTER TABLE content_zone_entries MODIFY module " + moduleColumn.Type.slice(0, -1) +
        ",'bus_booking') " + nullable + fallback);
    }
    await connection.query(`CREATE TABLE IF NOT EXISTS marketing_company_access (
      user_id BIGINT NOT NULL, company_id BIGINT NOT NULL, assigned_by BIGINT NOT NULL,
      assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id,company_id)
    ) ENGINE=InnoDB`);
    await connection.query(`CREATE TABLE IF NOT EXISTS marketing_sponsorships (
      id BIGINT AUTO_INCREMENT PRIMARY KEY, campaign_id BIGINT NOT NULL UNIQUE,
      sponsor VARCHAR(150) NOT NULL, fee_inr DECIMAL(12,2) NOT NULL,
      paid_inr DECIMAL(12,2) NOT NULL DEFAULT 0, invoice_ref VARCHAR(100) NOT NULL DEFAULT '',
      updated_by BIGINT NOT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`);
    console.log("Marketing manager schema ready");
  } finally { connection.release(); }
}
migrate().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.end());
