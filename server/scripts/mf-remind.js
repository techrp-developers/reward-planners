/**
 * Daily reminders: SIPs due tomorrow and autopay mandates about to expire.
 *   npm run mf:remind            (schedule once a day, in the morning, India time)
 *   npm run mf:remind -- --dry-run   prints the reminders instead of sending them
 * Running it twice in a day sends nothing twice: each reminder has a fixed key.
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
  const notify = dryRun
    ? (data) => console.log(`[dry run] user ${data.userId}: ${data.title} - ${data.message} (${data.idempotency_key})`)
    : require("../app/common/utils/notification").notifyUserAndWait;
  const services = createServices({ repo: createRepository(db), nse: createNseClient(config.nse), config, notify });
  const result = await services.notifications.remind();
  console.log(`${dryRun ? "Would send" : "Sent"} ${result.sent} reminders.`);
}

main()
  .catch((error) => {
    console.error("Reminders failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
