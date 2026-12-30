// Exercise Redis with synthetic external, financial and customer records only.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ quiet: true });
const prefix = process.env.REDIS_PREFIX = 'isolation-test:' + randomUUID();
const redis = require('../config/redis');
const cache = require('../services/catalogCache');
const { istNow } = require('../app/games/v1/quizSchedule');
const db = {
  async execute(query, params) {
    if (query.includes('SELECT state,')) return [[{ state: params[0] === 1
      ? { status: 'completed', completedOn: istNow(Date.now()).date } : {} }]];
    if (query.includes('FROM wellness_bookings')) return [[{ cnt: params[0] === 1 ? 1 : 0 }]];
    return [[]];
  },
};
for (const [path, exports] of [['../config/database', db], ['../app/common/utils/notification', {}]]) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

async function invoke(handler, userId) {
  const res = { status(code) { assert.equal(code, 200); return this; }, json(body) { this.body = body; } };
  await handler({ user: { user_id: userId } }, res);
  return res.body;
}

async function verify() {
  const wellness = require('../app/wellness/models/wellnessModel').createWellnessModel(db);
  assert.equal((await wellness.getHomeData(1)).freeIntroEligible, false);
  assert.equal((await wellness.getHomeData(2)).freeIntroEligible, true);
  assert.equal(cache.metrics.wellness.hit, 2);
  const quiz = require('../app/games/v1/controller/quizController').leaderboard;
  const sudoku = require('../app/games/v1/controller/sudokuController').getLeaderboard;
  assert.equal((await invoke(quiz, 1)).data.playedToday, true);
  assert.equal((await invoke(quiz, 2)).data.playedToday, false);
  await invoke(sudoku, 1);
  await invoke(sudoku, 2);
  assert.equal(cache.metrics.leaderboards.hit, 2);

  let calls = 0;
  const labs = require('../app/health/controllers/labstackController').createLabstackController({
    getLabs: async () => [{ id: ++calls }],
  });
  assert.deepEqual(await invoke(labs.getLabs, 1), await invoke(labs.getLabs, 2));
  assert.equal(calls, 1);

  const reward = require('../models/rewardModel');
  reward.fetchCandidateRules = async () => [{ product_id: 5, min_order_amount: 100 }];
  reward.queryProductRewards = async () => [{ live: true }];
  const display = amount => reward.getProductRewards(5, 2, 3, 4, amount, true, { displayOnly: true });
  assert.equal((await display(120)).length, 1);
  const [small, live] = await Promise.all([display(50), reward.getProductRewards(5, 2, 3, 4, 120)]);
  assert.deepEqual(small, []);
  assert.deepEqual(live, [{ live: true }]);
  assert.equal(cache.metrics.rewards.hit, 1);

  const fund = { scheme_code: 'TEST', scheme_class: 'EQUITY', return_1y: 1, latest_nav: 5 };
  const explore = require('../app/mutual-fund/v1/services/exploreService').createExploreService({
    repo: {
      listFunds: async () => ({ rows: [fund] }),
      fundCategories: async () => [],
      fundsByCodes: async () => [fund],
      fundByCode: async () => fund,
      fundVariants: async () => [],
      findOne: async () => ({}),
      sipRulesFor: async () => [],
    },
  });
  await explore.categories();
  await explore.categories();
  assert.equal(cache.metrics.fund_categories.hit, 1);
  await explore.detail('TEST');
  await explore.collections();
  fund.latest_nav = 8;
  assert.equal((await explore.collections())[0].funds[0].nav, 8);
  assert.equal((await explore.detail('TEST')).nav, 8);
  assert.equal(cache.metrics.schemes.hit, 2);
  assert.equal(cache.metrics.fund_collections.hit, 1);
  console.log('PASS wellness, quiz, Sudoku, labs, reward isolation and current fund data');
}

async function run() {
  const client = await redis.getRedis();
  assert.ok(client, 'Redis must be enabled');
  try { await verify(); }
  finally {
    for await (const keys of client.scanIterator({ MATCH: prefix + ':*' })) {
      if (keys.length) await client.del(keys);
    }
    client.destroy();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
