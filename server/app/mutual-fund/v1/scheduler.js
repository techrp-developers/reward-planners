/**
 * The three recurring mutual fund jobs, wired to the app's scheduler (node-cron).
 * No side effects on require: services/MutualFund/mfCron.js decides whether to start them.
 *
 *   mf-settle      every 10 minutes   ask NSE about everything pending, then send the notifications
 *   mf-daily-data  18:30 India time   scheme master, AMFI fund data, NSE NAVs (each step on its own)
 *   mf-remind      09:00 India time   SIP due tomorrow, autopay expiring
 *
 * Each tick takes the shared database lock (runExclusive), so several server processes can run
 * the same schedule and only one does the work. A failure is logged and never stops the next tick.
 */
const DEFAULT_TIMEZONE = "Asia/Kolkata";

function createMfJobs({ services, cron, runExclusive, logger = console, timezone = DEFAULT_TIMEZONE }) {
  async function settle() {
    const settled = await services.settle.run();
    const notified = await services.notifications.scan();
    logger.info(`[mf] settle: checked ${settled.checked} (${settled.errors} not settled), sent ${notified.sent} notifications`);
  }

  async function dailyData() {
    const steps = [
      ["scheme master", async () => `${(await services.schemes.sync()).schemes} schemes`],
      ["SIP rules", async () => `${(await services.schemes.syncSipRules()).sip_rules} rules`],
      ["market calendar", async () => `${(await services.market.sync()).calendar_days} days`],
      ["fund data", async () => `${(await services.fundData.syncFunds()).matched} funds matched`],
      ["NSE NAV", async () => `${(await services.nav.sync()).navs} prices`],
    ];
    const failed = [];
    for (const [name, run] of steps) {
      try {
        logger.info(`[mf] daily ${name}: ${await run()}`);
      } catch (error) {
        failed.push(name);
        logger.error(`[mf] daily ${name} failed: ${error.code || error.message}`);
      }
    }
    if (failed.length) logger.error(`[mf] daily data finished with failures: ${failed.join(", ")}`);
  }

  async function remind() {
    const { sent } = await services.notifications.remind();
    logger.info(`[mf] reminders sent: ${sent}`);
  }

  const jobs = [
    { name: "mf-settle", schedule: "*/10 * * * *", run: settle },
    { name: "mf-daily-data", schedule: "30 18 * * *", run: dailyData },
    { name: "mf-remind", schedule: "0 9 * * *", run: remind },
  ];

  async function tick(job) {
    try {
      await runExclusive(job.name, job.run, { logger });
    } catch (error) {
      logger.error(`[mf] ${job.name} failed: ${error.code || error.message}`);
    }
  }

  function start() {
    for (const job of jobs) cron.schedule(job.schedule, () => tick(job), { timezone, noOverlap: true, name: job.name });
    return jobs.map((job) => job.name);
  }

  return { jobs, start, tick };
}

module.exports = { createMfJobs, DEFAULT_TIMEZONE };
