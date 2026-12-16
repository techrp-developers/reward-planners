// Abandoned-checkout reminders every 5 minutes. Rules and safety notes:
// services/Todo/checkoutAbandonment.js. Loaded by config/scheduledJobs.js; it
// sends nothing unless PAYMENT_ABANDONED_REMINDERS=on (dry-run logs only).
const cron = require("node-cron");
const db = require("../../config/database");
const { notifyUserAndWait } = require("../../app/common/utils/notification");
const { reminderMode, runCheckoutAbandonment } = require("./checkoutAbandonment");
const { runExclusive } = require("../jobLock");

const SCHEDULE_TIMEZONE = process.env.SCHEDULE_TIMEZONE || "Asia/Kolkata";

async function checkAbandonedPayments() {
  const mode = reminderMode();
  if (mode === "off") return null;
  try {
    const summary = await runCheckoutAbandonment({
      db,
      notify: (payload) => notifyUserAndWait(payload),
      mode,
    });
    if (summary.candidates) {
      console.log(
        `[Cron] Abandoned checkouts (${mode}): ${summary.candidates} candidate(s), ${summary.sent} sent, ` +
          `${summary.wouldSend.length} dry-run, ${summary.skipped} skipped, ${summary.errors} error(s).`,
      );
    }
    return summary;
  } catch (err) {
    console.error("[Cron] Abandoned checkout check failed:", err.code || err.message);
    return null;
  }
}

cron.schedule("*/5 * * * *", () => runExclusive("checkout-payment-abandoned", checkAbandonedPayments), {
  timezone: SCHEDULE_TIMEZONE,
  noOverlap: true,
  name: "checkout-payment-abandoned",
});

module.exports = { checkAbandonedPayments };
