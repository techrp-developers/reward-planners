const cron = require("node-cron");
const returnService = require("./returnService");
const { cronPing } = require("../cronMonitor");

cron.schedule("*/15 * * * *", async () => {
  try {
    await returnService.reconcile();
    await cronPing("return_reconcile_cron");
  } catch (error) {
    console.error("Return reconcile cron error:", error);
  }
}, { name: "ecommerce-return-reconcile", noOverlap: true });
