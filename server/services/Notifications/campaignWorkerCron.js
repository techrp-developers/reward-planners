const cron = require("node-cron");
const { runCampaignWorkerExclusive } = require("./campaignWorker");

// One shared queue worker for every campaign; campaigns never get their own
// cron task. noOverlap plus the row locks keep runs from stepping on each other.
let lastError = null;
// Include the minute boundary and pick up queued batches or Firebase recovery
// without making the next group of due campaigns wait a full minute.
cron.schedule("*/15 * * * * *", async () => {
  try {
    await runCampaignWorkerExclusive();
    lastError = null;
  } catch (error) {
    const errorKey = `${error.code || "unknown"}:${error.message}`;
    if (errorKey !== lastError) {
      console.error("[Campaign Worker] Run failed:", error);
      lastError = errorKey;
    }
  }
}, { noOverlap: true, name: "notification-campaigns" });
