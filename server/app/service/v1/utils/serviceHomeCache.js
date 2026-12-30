const { randomUUID } = require('node:crypto');
const redis = require('../../../../config/redis');

// Only for public, caller-independent content. Keep layout variants separate.
const prefix = process.env.REDIS_PREFIX || 'reward:' + (process.env.NODE_ENV || 'development');
const base = prefix + ':service-home:v1:';
const key = base + !/^(false|0|off|no)$/i.test((process.env.SERVICE_HOME_DYNAMIC_LAYOUT ?? '').trim());
const ttl = () => Math.max(0, Number(process.env.SERVICE_HOME_CACHE_SECONDS ?? 60)) * 1000;

// A write deletes the reservation too. An older build must never undo that deletion.
const publish = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('SET', KEYS[1], ARGV[2], 'PXAT', ARGV[3])
  end
  return 0`;

let generation = 0;
let entry;
let pending;
let clearing = Promise.resolve();

async function withRedis(operation) {
  try {
    const client = await redis.getRedis();
    if (client) return await operation(client);
  } catch (error) {
    console.warn('[service home] Redis operation failed', error.code || error.name);
  }
}

async function load(build, shared, version) {
  let token;
  if (shared && ttl() > 0) {
    await clearing;
    const hit = await withRedis(async client => {
      const raw = await client.get(key);
      if (raw) return raw.startsWith('building:') ? null : JSON.parse(raw);
      const id = 'building:' + randomUUID();
      if (await client.set(key, id, { NX: true, PX: 15000 })) token = id;
    });
    if (hit) return { ...hit, cache: 'hit' };
  }

  const { expires_at: boundary, ...value } = await build();
  const cap = Date.now() + ttl();
  const expires = boundary instanceof Date && Number.isFinite(boundary.getTime())
    ? Math.min(cap, boundary.getTime()) : cap;
  if (!shared && version === generation) entry = { value, expires };
  if (token && expires > Date.now()) {
    await withRedis(client => client.eval(publish, {
      keys: [key], arguments: [token, JSON.stringify(value), String(Math.floor(expires))],
    }));
  }
  return { ...value, cache: 'miss' };
}

async function getOrBuild(build) {
  const shared = redis.enabled();
  if (!shared && entry?.expires > Date.now()) return { ...entry.value, cache: 'hit' };
  if (pending) return pending;
  const task = load(build, shared, generation);
  pending = task;
  try { return await task; }
  finally { if (pending === task) pending = null; }
}

function invalidate(reason) {
  generation++;
  entry = pending = null;
  if (process.env.NODE_ENV !== 'test' && reason) console.log('[service home] cache cleared:', reason);
  if (redis.enabled()) {
    clearing = withRedis(client => client.del([base + 'true', base + 'false']));
    return clearing;
  }
}

/** Express middleware: clears the cache after any successful non-GET request on the router. */
function invalidateOnWrite(label) {
  return (req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) res.on('finish', () => { if (res.statusCode < 400) invalidate(`${label} ${req.method} ${req.originalUrl || req.url}`); });
    next();
  };
}

module.exports = { getOrBuild, invalidate, invalidateOnWrite };
