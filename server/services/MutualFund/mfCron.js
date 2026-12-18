/**
 * Starts the mutual fund jobs inside the API process, but ONLY when MF_SCHEDULER=on.
 *
 * It is off by default everywhere, including production: these jobs call NSE, so they must not
 * start on a developer machine or before the go-live decision. config/scheduledJobs.js loads this
 * file with the other jobs; in local development that already needs ENABLE_LOCAL_SCHEDULED_JOBS=true.
 *
 * Running the scripts from an external scheduler (npm run mf:settle, mf:daily, mf:remind) is
 * equally valid. Use one or the other, not both, or the work is done twice (harmless but wasteful).
 */
const { loadConfig, missingSettings } = require("../../app/mutual-fund/v1/config");

function start(env = process.env, logger = console) {
  if (String(env.MF_SCHEDULER || "").toLowerCase() !== "on") {
    logger.info("[mf] Scheduler off (set MF_SCHEDULER=on to run settlement, daily data and reminders in this process).");
    return [];
  }
  const config = loadConfig(env);
  const missing = missingSettings(config);
  if (missing.length) {
    logger.warn(`[mf] Scheduler not started; missing settings: ${missing.join(", ")}`);
    return [];
  }

  const cron = require("node-cron");
  const db = require("../../config/database");
  const { runExclusive } = require("../jobLock");
  const { createNseClient } = require("../../app/mutual-fund/v1/nse/client");
  const { createRepository } = require("../../app/mutual-fund/v1/models/repository");
  const { createServices } = require("../../app/mutual-fund/v1/services");
  const { createMfJobs } = require("../../app/mutual-fund/v1/scheduler");
  const { notifyUserAndWait } = require("../../app/common/utils/notification");

  const services = createServices({ repo: createRepository(db), nse: createNseClient(config.nse), config, notify: notifyUserAndWait });
  const started = createMfJobs({ services, cron, runExclusive, logger, timezone: env.SCHEDULE_TIMEZONE || undefined }).start();
  logger.info(`[mf] Scheduler on: ${started.join(", ")}`);
  return started;
}

module.exports = { start, jobs: start() };
