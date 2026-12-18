/**
 * The daily data jobs in the right order, so only one thing needs scheduling:
 *   npm run mf:daily        (every evening, once AMFI and NSE have published the day's NAVs)
 *
 *   1. scheme master   what NSE lets you sell today, then the SIP rules for each fund
 *   2. fund data       AMFI categories, plans and the day's NAV for funds with stored history
 *   3. NSE NAV         prices used to value holdings
 *
 * A failed step does not stop the next one (they are independent sources), and the exit code is
 * non-zero if any step failed so a scheduler or monitor can alert. Safe to run more than once.
 * (mf:settle every 10-15 minutes and mf:remind every morning are separate.)
 */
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

  const steps = [
    ["Scheme master", async () => `${(await services.schemes.sync()).schemes} schemes`],
    ["SIP rules", async () => `${(await services.schemes.syncSipRules()).sip_rules} rules`],
    ["Market calendar", async () => `${(await services.market.sync()).calendar_days} days`],
    ["Fund data (AMFI)", async () => {
      const r = await services.fundData.syncFunds();
      return `${r.matched} of ${r.nse_schemes} funds matched, ${r.navs_appended} NAVs added`;
    }],
    ["NSE NAV", async () => `${(await services.nav.sync()).navs} prices`],
  ];

  let failed = 0;
  for (const [name, run] of steps) {
    try {
      console.log(`OK    ${name}: ${await run()}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL  ${name}: ${error.message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error("Daily job failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
