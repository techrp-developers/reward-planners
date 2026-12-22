/**
 * Downloads NSE's NAV file into mf_nav: npm run mf:sync-nav
 * Schedule it once a day after NAVs are published (evening). Re-running is harmless.
 * The NAV file holds only the latest NAV per scheme, so price history exists only for
 * the days this job has run.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const db = require("../config/database");
const { loadConfig, missingSettings } = require("../app/mutual-fund/v1/config");
const { createNseClient } = require("../app/mutual-fund/v1/nse/client");
const { createRepository } = require("../app/mutual-fund/v1/models/repository");
const { createSchemeService } = require("../app/mutual-fund/v1/services/schemeService");
const { createNavService } = require("../app/mutual-fund/v1/services/navService");

async function main() {
  const config = loadConfig();
  const missing = missingSettings(config);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")}`);
  const repo = createRepository(db);
  const schemes = createSchemeService({ repo, nse: createNseClient(config.nse) });
  const result = await createNavService({ repo, schemes }).sync();
  console.log(`Stored ${result.navs} NAV prices.`);
}

main()
  .catch((error) => {
    console.error("NAV sync failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
