const db = require("../config/database");

async function migrate() {
  const [[column]] = await db.query("SHOW COLUMNS FROM content_zone_entries LIKE 'display_mode'");
  const oldType = "enum('single','carousel','grid_2','grid_3')";
  const newType = "enum('single','carousel','grid_2','grid_3','carousel_2','carousel_3')";
  if (column?.Type === newType) return;
  if (column?.Type !== oldType || column.Null !== "NO" || column.Default !== "carousel") {
    throw new Error("Unexpected display_mode schema. Review before migration.");
  }
  await db.query("ALTER TABLE content_zone_entries MODIFY COLUMN display_mode " + newType + " NOT NULL DEFAULT 'carousel'");
  console.log("Multi-column carousel modes enabled.");
}

migrate().catch(error => {
  console.error(error.code || error.message);
  process.exitCode = 1;
}).finally(() => db.end());
