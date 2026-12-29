const catalogCache = require("../catalogCache");
const cron = require("node-cron");
const db = require("../../config/database");
const maintenanceStatus = require("../../utils/maintenanceStatus");
const { cronPing, checkCronHealth } = require("../../services/cronMonitor");

cron.schedule("* * * * *", async () => {
  try {
    const [rows] = await db.execute(`
      SELECT
        id,
        drain_mode,
        maintenance_mode,
        maintenance_start_at,
        maintenance_end_at
      FROM app_settings
      LIMIT 1
    `);

    if (!rows.length) return;

    const settings = rows[0];
    const now = new Date();

    // ===============================
    // START MAINTENANCE
    // ===============================
    if (
      Number(settings.maintenance_mode) !== 1 &&
      maintenanceStatus(settings, now.getTime()).maintenance_mode === 1
    ) {
      await db.execute(
        `
        UPDATE app_settings
        SET maintenance_mode = 1
        WHERE id = ?
        `,
        [settings.id],
      );
      await catalogCache.invalidate("settings");

      console.log("🚧 Maintenance mode enabled automatically");
    }

    // ===============================
    // END MAINTENANCE
    // ===============================
    if (
      settings.maintenance_end_at &&
      now >= new Date(settings.maintenance_end_at)
    ) {
      await db.execute(
        `
        UPDATE app_settings
        SET
          maintenance_mode = 0,
          drain_mode = 0,
          maintenance_start_at = NULL,
          maintenance_end_at = NULL
        WHERE id = ?
        `,
        [settings.id],
      );
      await catalogCache.invalidate("settings");

      console.log("✅ Maintenance mode disabled automatically");
    }
    await cronPing("maintenance_cron");
  } catch (error) {
    console.error("Maintenance Cron Error:", error.message);
  }
});

console.log("✅ Maintenance cron started");
