/** Downloads NSE's scheme master into mf_schemes: npm run mf:sync-schemes (schedule daily). */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const db = require("../config/database");
const { loadConfig, missingSettings } = require("../app/mutual-fund/v1/config");
const { createNseClient } = require("../app/mutual-fund/v1/nse/client");
const { createRepository } = require("../app/mutual-fund/v1/models/repository");
const { createSchemeService } = require("../app/mutual-fund/v1/services/schemeService");

async function main() {
  const config = loadConfig();
  const missing = missingSettings(config);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")}`);
  const schemes = createSchemeService({ repo: createRepository(db), nse: createNseClient(config.nse) });
  const result = await schemes.sync();
  console.log(`Synced ${result.schemes} schemes.`);
}

main()
  .catch((error) => {
    console.error("Scheme sync failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
