// Single-owner execution for scheduled jobs when several API processes share
// one database (PM2 cluster, several containers): each process schedules the
// same cron, but only the one holding the database advisory lock runs a tick;
// the others skip it. The lock belongs to one pooled connection and is freed
// when the job ends, or automatically if that connection or process dies.
//
// Same approach as services/promotions/worker.js. The RM campaign worker keeps
// its own row-level lock_token claims and is not wrapped.
//
// This is a guard against overlapping runs, not a substitute for idempotency:
// a process whose clock or schedule lags may still run the same job right
// after another finished, so jobs keep their own duplicate prevention
// (idempotency keys, claimed rows).
const LOCK_PREFIX = "rp_job:";

async function runExclusive(name, fn, { db = require("../config/database"), logger = console } = {}) {
  const lockName = `${LOCK_PREFIX}${name}`.slice(0, 64);
  let conn;
  try {
    conn = await db.getConnection();
  } catch (error) {
    logger.error(`[jobs] ${name}: no database connection, tick skipped:`, error.code || error.message);
    return { ran: false, reason: "db_unavailable" };
  }
  try {
    const [[row]] = await conn.query("SELECT GET_LOCK(?, 0) AS acquired", [lockName]);
    if (Number(row?.acquired) !== 1) {
      if (process.env.SCHEDULER_DIAGNOSTICS === "true") logger.info(`[jobs] ${name}: running in another process, tick skipped`);
      return { ran: false, reason: "locked" };
    }
    try {
      return { ran: true, result: await fn() };
    } finally {
      await conn.query("SELECT RELEASE_LOCK(?)", [lockName]).catch(() => {});
    }
  } finally {
    conn.release();
  }
}

module.exports = { runExclusive, LOCK_PREFIX };
