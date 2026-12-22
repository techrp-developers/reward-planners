/**
 * Keeps the price table from growing without limit: npm run mf:prune [-- --days 90]
 * Deletes stored NSE NAVs older than N days (default 90), always keeping each fund's newest one.
 * Charts use the full AMFI history, so only recent NSE prices are needed. Run it weekly.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const db = require("../config/database");
const { createRepository } = require("../app/mutual-fund/v1/models/repository");
const { todayIso, addDays } = require("../app/mutual-fund/v1/utils/dates");

async function main() {
  const flag = process.argv.indexOf("--days");
  const days = flag > -1 ? Number(process.argv[flag + 1]) : 90;
  if (!Number.isInteger(days) || days < 30 || days > 3650) throw new Error("--days must be a whole number from 30 to 3650");
  const cutoff = addDays(todayIso(), -days);
  const removed = await createRepository(db).pruneNav(cutoff);
  console.log(`Removed ${removed} NAV rows older than ${cutoff}.`);
}

main()
  .catch((error) => {
    console.error("Prune failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
