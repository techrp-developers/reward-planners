const { createHash, randomUUID } = require('node:crypto');
const redis = require('../config/redis');

const seconds = { categories: 1800, banners: 300, campaigns: 300, stores: 300, products: 120,
  cms: 300,
  states: 86400,
  settings: 300,
  support: 1800,
  services: 300,
  documents: 1800,
  bus_cities: 86400,
  bus_routes: 1800,
  wellness: 900,
  wellness_info: 3600,
  essential: 1800,
  leaderboards: 20,
  fund_categories: 43200,
  fund_collections: 1800,
  schemes: 3600,
  labs: 900,
  discovery: 300,
  rewards: 300,
};
// Optional, per-worker aggregate counts. Never log arguments or customer data.
const metrics = Object.create(null);
function count(group, event) {
  const bucket = metrics[group] ||= { hit: 0, miss: 0, fallback: 0, joined: 0 };
  bucket[event]++;
}
if (process.env.REDIS_CACHE_METRICS === 'true') {
  setInterval(() => console.info('[catalog cache totals]', JSON.stringify(metrics)), 60000).unref();
}

const pending = new Map();
let clearing = Promise.resolve();

async function attempt(operation) {
  try {
    const client = await redis.getRedis();
    if (client) return await operation(client);
  } catch (error) {
    console.warn('[catalog cache]', error.code || error.name);
  }
}

function namespace(group) {
  const prefix = process.env.REDIS_PREFIX || 'reward:' + (process.env.NODE_ENV || 'development');
  return prefix + ':catalog:v1:' + group;
}

// Cache only public JSON data. Every caller gets its own copy before enrichment.
async function read(group, args, build, lifetime) {
  const ttl = Number(process.env['REDIS_' + group.toUpperCase() + '_TTL'] ?? seconds[group]);
  if (!redis.enabled() || !Number.isSafeInteger(ttl) || ttl <= 0) return build();
  await clearing;
  const base = namespace(group);
  const versionKey = base + ':version';
  const version = await attempt(async client => {
    const current = await client.get(versionKey);
    if (current) return current;
    const id = randomUUID();
    return await client.set(versionKey, id, { NX: true }) ? id : client.get(versionKey);
  });
  if (!version) { count(group, 'fallback'); return build(); }
  const key = base + ':' + version + ':' + createHash('sha256').update(JSON.stringify(args)).digest('hex');
  const raw = await attempt(client => client.get(key));
  if (raw != null) {
    try { const data = JSON.parse(raw); count(group, 'hit'); return data; } catch { /* Replace malformed entries on the next build. */ }
  }
  count(group, pending.has(key) ? 'joined' : 'miss');
  if (!pending.has(key)) {
    const task = (async () => {
      const start = Date.now();
      const maxAge = lifetime ? await lifetime(ttl) : ttl;
      const value = await build();
      const remaining = Math.floor(maxAge * 1000) - (Date.now() - start);
      if (value != null && remaining > 0) {
        await attempt(client => client.set(key, JSON.stringify(value), { PX: remaining }));
      }
      return value;
    })().finally(() => pending.delete(key));
    pending.set(key, task);
  }
  return structuredClone(await pending.get(key));
}

// Rotate namespaces so a slow pre-write query cannot repopulate the new version.
// Old entries expire naturally, without scanning Redis.
function invalidate(...groups) {
  if (!redis.enabled()) return Promise.resolve();
  clearing = clearing.then(() => attempt(client =>
    client.del(groups.map(group => namespace(group) + ':version'))));
  return clearing;
}

function onWrite(...groups) {
  return (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      res.once('finish', () => {
        if (res.statusCode < 400) invalidate(...groups);
      });
    }
    next();
  };
}

function lookup(group, name, load, ...args) {
  return read(group, [name, ...args], () => load(...args));
}

// Keep mysql2 metadata out of Redis. Include SQL (sort order, seed, filters) in the digest.
function rows(group, db, query, params = []) {
  return read(group, [query, params], async () => {
    const [data] = await db.execute(query, params);
    return data;
  });
}

module.exports = { read, rows, lookup, invalidate, onWrite, metrics };
