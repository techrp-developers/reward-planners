const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ quiet: true });
process.env.REDIS_PREFIX = 'test:' + randomUUID();
process.env.SERVICE_HOME_CACHE_SECONDS = '60';
const redis = require('../config/redis');
const path = require.resolve('../app/service/v1/utils/serviceHomeCache');
const first = require(path);
delete require.cache[path];
const second = require(path);

async function run() {
  const client = await redis.getRedis();
  assert.ok(client, 'Enable Redis and check the connection');
  const connect = redis.getRedis;
  try {
    let count = 0;
    const build = async () => ({ data: ++count });
    assert.equal((await first.getOrBuild(build)).cache, 'miss');
    assert.deepEqual(await second.getOrBuild(build), { data: 1, cache: 'hit' });
    await first.invalidate();
    assert.equal((await second.getOrBuild(build)).data, 2);
    await second.invalidate();
    await first.getOrBuild(async () => {
      await second.invalidate();
      return { data: 'stale' };
    });
    assert.equal((await second.getOrBuild(build)).data, 3);
    await first.invalidate();
    await first.getOrBuild(async () => ({ data: 4, expires_at: new Date(Date.now() + 100) }));
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await second.getOrBuild(build)).cache, 'miss');
    redis.getRedis = async () => null;
    assert.equal((await first.getOrBuild(build)).cache, 'miss');
    await assert.rejects(first.getOrBuild(async () => { throw Error('DB failed'); }), /DB failed/);
    console.log('Shared hits, invalidation, racing writes, expiry and fallback passed');
  } finally {
    redis.getRedis = connect;
    await first.invalidate();
    client.destroy();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
