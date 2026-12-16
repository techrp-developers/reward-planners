// Product cart nudges every 30 minutes. Rules: services/Ecommerce/cartRecovery.js.
const cron = require("node-cron");
const db = require("../../config/database");
const { notifyUserAndWait } = require("../../app/common/utils/notification");
const recovery = require("./cartRecovery");
const { runExclusive } = require("../jobLock");

const SCHEDULE_TIMEZONE = process.env.SCHEDULE_TIMEZONE || "Asia/Kolkata";
const deps = { db, notify: notifyUserAndWait };

async function runStep(name, step) {
  try {
    await step(deps);
  } catch (err) {
    console.error(`[Cron] ${name} failed:`, err.message);
  }
}

const checkCartRecovery = () => runStep("Cart recovery check", recovery.checkCartRecovery);
const checkLowStockCarts = () => runStep("Low stock cart check", recovery.checkLowStockCarts);
const checkPriceDrops = () => runStep("Price drops check", recovery.checkPriceDrops);

cron.schedule("*/30 * * * *", () => runExclusive("ecommerce-cart-recovery", async () => {
  console.log("🛒 [Cron] Checking for e-commerce cart abandonment, low stock, and price drops...");
  await checkCartRecovery();
  await checkLowStockCarts();
  await checkPriceDrops();
}), { timezone: SCHEDULE_TIMEZONE, noOverlap: true, name: "ecommerce-cart-recovery" });

module.exports = { checkCartRecovery, checkLowStockCarts, checkPriceDrops };
