/**
 * Daily fund data job: npm run mf:sync-funds
 *   1. downloads AMFI's public NAV file and matches funds to NSE schemes by ISIN
 *   2. adds today's NAV for every fund whose history is stored, and refreshes their returns
 *
 * Run it AFTER mf:sync-schemes (it matches against the scheme master) and in the evening,
 * once AMFI has published the day's NAVs. Re-running is harmless.
 *
 * Optional: npm run mf:sync-funds -- --backfill 300
 *   also loads full history for up to 300 popular funds that have none yet (slow, resumable).
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const db = require("../config/database");
const { createRepository } = require("../app/mutual-fund/v1/models/repository");
const { createPublicHttp } = require("../app/mutual-fund/v1/utils/publicHttp");
const { createFundDataService } = require("../app/mutual-fund/v1/services/fundDataService");

async function main() {
  const flag = process.argv.indexOf("--backfill");
  const backfillLimit = flag > -1 ? Number(process.argv[flag + 1]) : 0;
  if (flag > -1 && !(backfillLimit > 0 && backfillLimit <= 5000)) throw new Error("--backfill needs a number from 1 to 5000");

  const service = createFundDataService({
    repo: createRepository(db), http: createPublicHttp(), log: (line) => console.error(line),
  });
  const result = await service.syncFunds();
  console.log(`Matched ${result.matched} of ${result.nse_schemes} NSE schemes to AMFI (${result.amfi_schemes} AMFI schemes).`);
  console.log(`Added ${result.navs_appended} NAVs; refreshed returns for ${result.returns_refreshed} funds.`);

  if (backfillLimit) {
    const loaded = await service.backfill({ limit: backfillLimit });
    console.log(`History loaded for ${loaded.loaded} funds (${loaded.failed} failed, ${loaded.left_for_next_run} left for the next run).`);
    if (loaded.stopped_early) console.log("The data source kept slowing us down, so the run stopped early. Run it again later; it carries on where it stopped.");
  }
}

main()
  .catch((error) => {
    console.error("Fund data sync failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
