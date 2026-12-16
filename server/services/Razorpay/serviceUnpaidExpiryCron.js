// Abandoned-payment expiry for In-house service orders (every 5 minutes).
// Does nothing unless the approved policy is configured:
//   SERVICE_UNPAID_EXPIRY_ENABLED=true
//   SERVICE_UNPAID_EXPIRY_MINUTES=<approved minutes>
//   SERVICE_UNPAID_EXPIRY_FROM=<ISO date-time; older orders are only closed after manual review>
// Each order is reconciled with Razorpay before it is closed (app/service/v1/utils/paymentClosure).
const cron = require("node-cron");
const db = require("../../config/database");
const { cronPing } = require("../cronMonitor");
const { expiryPolicy, runExpirySweep } = require("../../app/service/v1/utils/paymentClosure");

let running = false;
async function sweep() {
  const policy = expiryPolicy();
  if (!policy.enabled) {
    if (policy.requested) console.error("[SERVICE_UNPAID_EXPIRY] Not running:", policy.problems.join(" "));
    return null;
  }
  if (running) return null; // never overlap two sweeps
  running = true;
  try {
    const razorpay = require("../../app/service/v1/middlewares/razorpay");
    const { reconciliationClient } = require("../../app/service/v1/utils/paymentClosure");
    const { finalizePaidServiceOrder } = require("../../app/service/v1/utils/paymentFinalizer");
    const result = await runExpirySweep(db, { client: reconciliationClient(razorpay), finalize: finalizePaidServiceOrder, policy });
    const counts = result.processed.reduce((all, row) => ({ ...all, [row.state]: (all[row.state] || 0) + 1 }), {});
    if (result.processed.length) console.info("[SERVICE_UNPAID_EXPIRY]", JSON.stringify(counts));
    await cronPing("service_unpaid_expiry_cron");
    return result;
  } finally {
    running = false;
  }
}

cron.schedule("*/5 * * * *", () => {
  sweep().catch((error) => console.error("[SERVICE_UNPAID_EXPIRY] Sweep failed:", error.code || error.message));
});

module.exports = { sweep };
