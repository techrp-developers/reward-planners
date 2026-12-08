/** Settles pending mutual fund items with NSE: npm run mf:settle (schedule every 10-15 minutes). */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const db = require("../config/database");
const { loadConfig, missingSettings } = require("../app/mutual-fund/v1/config");
const { createNseClient } = require("../app/mutual-fund/v1/nse/client");
const { createRepository } = require("../app/mutual-fund/v1/models/repository");
const { createServices } = require("../app/mutual-fund/v1/services");

async function main() {
  const config = loadConfig();
  const missing = missingSettings(config);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")}`);
  const services = createServices({ repo: createRepository(db), nse: createNseClient(config.nse), config });
  const result = await services.settle.run();
  console.log(`Checked ${result.checked} items, ${result.errors} could not be settled.`);
}

main()
  .catch((error) => {
    console.error("Settlement failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
