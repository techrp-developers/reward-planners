/**
 * Settles pending mutual fund items with NSE, then sends the notifications that follow:
 *   npm run mf:settle            (schedule every 10-15 minutes)
 *   npm run mf:settle -- --dry-run   prints the notifications instead of sending them
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const db = require("../config/database");
const { loadConfig, missingSettings } = require("../app/mutual-fund/v1/config");
const { createNseClient } = require("../app/mutual-fund/v1/nse/client");
const { createRepository } = require("../app/mutual-fund/v1/models/repository");
const { createServices } = require("../app/mutual-fund/v1/services");

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const config = loadConfig();
  const missing = missingSettings(config);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")}`);

  // The app's own notifier: push (FCM) plus the in-app inbox, with its consent and quiet-hours rules.
  const notify = dryRun
    ? (data) => console.log(`[dry run] user ${data.userId}: ${data.title} - ${data.message} (${data.idempotency_key})`)
    : require("../app/common/utils/notification").notifyUserAndWait;

  const services = createServices({ repo: createRepository(db), nse: createNseClient(config.nse), config, notify });
  const result = await services.settle.run();
  console.log(`Checked ${result.checked} items, ${result.errors} could not be settled.`);
  const sent = await services.notifications.scan();
  console.log(`Scanned ${sent.scanned} recent changes, ${dryRun ? "would send" : "sent"} ${sent.sent} notifications.`);
}

main()
  .catch((error) => {
    console.error("Settlement failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
