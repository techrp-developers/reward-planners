const test = require("node:test");
const assert = require("node:assert/strict");

test("campaign worker logs missing-table failures and reports them again after recovery", async () => {
  const cronPath = require.resolve("node-cron");
  const workerPath = require.resolve("./campaignWorker");
  const jobPath = require.resolve("./campaignWorkerCron");
  const saved = [require.cache[cronPath], require.cache[workerPath], require.cache[jobPath]];
  const originalError = console.error;
  const logs = [];
  let handler;
  let run = async () => {};

  require.cache[cronPath] = {
    id: cronPath,
    filename: cronPath,
    loaded: true,
    exports: { schedule: (expression, callback, options) => {
      assert.equal(expression, "*/15 * * * * *");
      assert.equal(options.noOverlap, true);
      handler = callback;
    } },
  };
  require.cache[workerPath] = {
    id: workerPath,
    filename: workerPath,
    loaded: true,
    exports: { runCampaignWorkerExclusive: () => run() },
  };
  delete require.cache[jobPath];
  console.error = (...args) => logs.push(args);

  try {
    require("./campaignWorkerCron");
    const missingTable = Object.assign(new Error("campaign migration is missing"), { code: "ER_NO_SUCH_TABLE" });
    run = async () => { throw missingTable; };
    await handler();
    await handler();
    assert.equal(logs.length, 1);
    assert.equal(logs[0][0], "[Campaign Worker] Run failed:");
    assert.equal(logs[0][1], missingTable);

    run = async () => {};
    await handler();
    run = async () => { throw missingTable; };
    await handler();
    assert.equal(logs.length, 2);
  } finally {
    console.error = originalError;
    for (const [index, path] of [cronPath, workerPath, jobPath].entries()) {
      if (saved[index]) require.cache[path] = saved[index];
      else delete require.cache[path];
    }
  }
});
