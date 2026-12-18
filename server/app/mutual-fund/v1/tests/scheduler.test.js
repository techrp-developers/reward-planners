/** The recurring jobs: schedules, isolation of failures, and the default-off switch. No NSE, database or clock. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMfJobs } = require("../scheduler");
const mfCron = require("../../../../services/MutualFund/mfCron");

function setup({ settle, scan, remind, schemes, funds, nav, lock } = {}) {
  const calls = [];
  const logs = { info: [], error: [] };
  const services = {
    settle: { run: settle || (async () => { calls.push("settle"); return { checked: 3, errors: 0 }; }) },
    notifications: {
      scan: scan || (async () => { calls.push("scan"); return { sent: 2, scanned: 5 }; }),
      remind: remind || (async () => { calls.push("remind"); return { sent: 1 }; }),
    },
    schemes: {
      sync: schemes || (async () => { calls.push("schemes"); return { schemes: 10 }; }),
      syncSipRules: async () => { calls.push("sip"); return { sip_rules: 5 }; },
    },
    fundData: { syncFunds: funds || (async () => { calls.push("funds"); return { matched: 8 }; }) },
    market: { sync: async () => { calls.push("calendar"); return { calendar_days: 4 }; } },
    nav: { sync: nav || (async () => { calls.push("nav"); return { navs: 9 }; }) },
  };
  const scheduled = [];
  const cron = { schedule: (expression, handler, options) => scheduled.push({ expression, handler, options }) };
  const runExclusive = lock || (async (name, fn) => ({ ran: true, result: await fn() }));
  const logger = { info: (line) => logs.info.push(line), error: (line) => logs.error.push(line), warn: () => {} };
  const jobs = createMfJobs({ services, cron, runExclusive, logger });
  return { jobs, calls, logs, scheduled };
}

test("three jobs are registered on India time with overlap protection", () => {
  const { jobs, scheduled } = setup();
  assert.deepEqual(jobs.start(), ["mf-settle", "mf-daily-data", "mf-remind"]);
  assert.deepEqual(scheduled.map((job) => [job.expression, job.options.name]), [
    ["*/10 * * * *", "mf-settle"], ["30 18 * * *", "mf-daily-data"], ["0 9 * * *", "mf-remind"],
  ]);
  for (const { options } of scheduled) {
    assert.equal(options.timezone, "Asia/Kolkata");
    assert.equal(options.noOverlap, true);
  }
});

test("a settle tick settles first and then sends notifications", async () => {
  const { jobs, scheduled, calls, logs } = setup();
  jobs.start();
  await scheduled[0].handler();
  assert.deepEqual(calls, ["settle", "scan"]);
  assert.match(logs.info.at(-1), /checked 3 \(0 not settled\), sent 2 notifications/);
});

test("one failing daily step never stops the others, and is reported by name", async () => {
  const { jobs, scheduled, calls, logs } = setup({ funds: async () => { throw Object.assign(new Error("AMFI down"), { code: "ECONNRESET" }); } });
  jobs.start();
  await scheduled[1].handler();
  assert.deepEqual(calls, ["schemes", "sip", "calendar", "nav"]);
  assert.ok(logs.error.some((line) => /fund data failed: ECONNRESET/.test(line)));
  assert.ok(logs.error.some((line) => /finished with failures: fund data/.test(line)));
});

test("a failed tick is logged, never thrown, and the next tick still runs", async () => {
  let attempts = 0;
  const { jobs, scheduled, logs } = setup({ settle: async () => { attempts += 1; if (attempts === 1) throw new Error("db gone"); return { checked: 0, errors: 0 }; } });
  jobs.start();
  await scheduled[0].handler(); // does not throw
  assert.ok(logs.error.some((line) => /mf-settle failed: db gone/.test(line)));
  await scheduled[0].handler();
  assert.equal(attempts, 2);
});

test("a tick that another process already holds does nothing", async () => {
  const { jobs, scheduled, calls } = setup({ lock: async () => ({ ran: false, reason: "locked" }) });
  jobs.start();
  for (const job of scheduled) await job.handler();
  assert.deepEqual(calls, []);
});

test("the in-app scheduler is off unless MF_SCHEDULER=on, and refuses to start half configured", () => {
  const logger = { messages: [], info(line) { this.messages.push(line); }, warn(line) { this.messages.push(line); } };
  assert.deepEqual(mfCron.start({}, logger), []);
  assert.deepEqual(mfCron.start({ MF_SCHEDULER: "off" }, logger), []);
  assert.deepEqual(mfCron.start({ MF_SCHEDULER: "ON" }, logger), [], "on, but NSE settings are missing");
  assert.match(logger.messages[0], /Scheduler off/);
  assert.match(logger.messages.at(-1), /missing settings: NSE_BASE_URL/);
  assert.deepEqual(mfCron.jobs, [], "requiring the module never starts anything by itself");
});
