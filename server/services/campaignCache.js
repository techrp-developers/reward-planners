const cache = require('./catalogCache');
const db = require('../config/database');

// Match the inclusive end_at and second precision of the campaign NOW() filters.
// Dashboard posters can belong to any module.
async function campaignLifetime(ttl) {
  try {
    const [[row]] = await db.query(`
      SELECT TIMESTAMPDIFF(MICROSECOND, NOW(6), MIN(boundary)) / 1000000 AS seconds
      FROM (
        SELECT MIN(start_at) AS boundary FROM campaigns WHERE status='active' AND start_at > NOW()
        UNION ALL
        SELECT DATE_ADD(MIN(end_at), INTERVAL 1 SECOND) FROM campaigns WHERE status='active' AND end_at >= NOW()
      ) AS schedule`);
    return row.seconds == null ? ttl : Math.min(ttl, Number(row.seconds));
  } catch (error) {
    console.warn('[campaign cache] schedule unavailable', error.code || error.name);
    return 0;
  }
}

module.exports = (args, build) => cache.read('campaigns', args, build, campaignLifetime);
