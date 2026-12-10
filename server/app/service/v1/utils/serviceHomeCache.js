// Process-local cache for the public Service Home response.
//
// Why a shared cache is safe: the response is identical for every caller. The endpoint is
// public, carries no wallet or user pricing, and the Vendor Manager CMS resolver is not
// audience-specific (it selects by module, zone, publication, schedule and priority; its
// target_* fields are tap destinations, not audiences). If audience targeting is added to
// the CMS later, personalised zones must be resolved per user outside this cache.
//
// Freshness:
// - cleared after successful writes by Service Manager, Vendor Manager CMS, campaigns and
//   the service catalogue routes (see invalidateOnWrite), and on home layout publish;
// - expires exactly at the next schedule boundary (campaign/CMS/banner/section/item
//   start or end), so timed content appears and disappears on time;
// - otherwise expires after SERVICE_HOME_CACHE_SECONDS (default 60), which bounds
//   staleness on other server instances.
//
// Multiple processes (PM2 cluster mode, several hosts): the cache is per process and an
// invalidation only clears the process that handled the write. Other workers serve the
// previous response for at most SERVICE_HOME_CACHE_SECONDS; schedule boundaries are exact
// in every worker because each computes them from the database. If instant cross-worker
// changes are required, lower SERVICE_HOME_CACHE_SECONDS (each miss costs one home build)
// or move this entry to a shared store (Redis). Mobile clients also cache for max-age=60.
let entry = null;
const ttl = () => Math.max(0, Number(process.env.SERVICE_HOME_CACHE_SECONDS ?? 60)) * 1000;

/** build() may return { ..., expires_at: Date|null } to end the entry earlier than the TTL. */
async function getOrBuild(build) {
  const now = Date.now();
  if (entry && entry.expires > now) return { ...entry.value, cache: 'hit' };
  if (!entry?.pending) {
    const pending = build().then(result => {
      const { expires_at: boundary, ...value } = result;
      const cap = Date.now() + ttl();
      const until = boundary instanceof Date && !Number.isNaN(boundary.getTime()) ? Math.min(cap, boundary.getTime()) : cap;
      entry = { value, expires: until };
      return value;
    }).catch(error => { entry = null; throw error; });
    entry = { ...(entry || {}), pending, expires: 0 };
  }
  return { ...(await entry.pending), cache: 'miss' };
}

function invalidate(reason) { entry = null; if (process.env.NODE_ENV !== 'test' && reason) console.log(`[service home] cache cleared: ${reason}`); }

/** Express middleware: clears the cache after any successful non-GET request on the router. */
function invalidateOnWrite(label) {
  return (req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) res.on('finish', () => { if (res.statusCode < 400) invalidate(`${label} ${req.method} ${req.originalUrl || req.url}`); });
    next();
  };
}

module.exports = { getOrBuild, invalidate, invalidateOnWrite };
