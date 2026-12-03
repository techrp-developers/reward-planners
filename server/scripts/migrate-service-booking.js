// Service booking journey migration (localhost development only).
//   node scripts/migrate-service-booking.js           preview the pending statements
//   node scripts/migrate-service-booking.js --apply   apply them
// Idempotent and additive: adds only missing columns and tables. On staging/production,
// apply the reviewed migrations/20261203_01_service_booking.sql through the release process.
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const { parsePlan } = require('./migrate-service-home-cms');
const SQL_FILE = path.join(__dirname, '../migrations/20261203_01_service_booking.sql');

async function main() {
  const host = process.env.DB_HOST || 'localhost';
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.NODE_ENV === 'production') throw new Error('Localhost development only.');
  const { alters, creates } = parsePlan(fs.readFileSync(SQL_FILE, 'utf8'));
  const db = require('../config/database');
  try {
    const [[master]] = await db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='services' AND COLUMN_NAME='publication_status'");
    if (!master.n) throw new Error('Service Master migration 20261201_01 must be applied first.');
    const tables = [...new Set([...alters, ...creates].map(item => item.table))];
    const [columns] = await db.query('SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)', [tables]);
    const col = new Set(columns.map(row => `${row.TABLE_NAME}.${row.COLUMN_NAME}`));
    const haveTable = new Set(columns.map(row => row.TABLE_NAME));
    const plan = [
      ...alters.filter(item => item.kind === 'add' && !col.has(`${item.table}.${item.name}`)).map(item => item.sql),
      ...creates.filter(item => !haveTable.has(item.table)).map(item => item.sql),
    ];
    console.log(`Service booking: ${plan.length} additive statements pending.`);
    if (!process.argv.includes('--apply')) { console.log(plan.join(';\n\n')); console.log('\nPreview only. Use --apply.'); return; }
    for (const sql of plan) { await db.query(sql); console.log(`Applied: ${sql.split('\n')[0]}`); }
    require('../app/service/v1/utils/serviceBookingSchema').resetBookingSchemaCache();
  } finally { await db.end?.(); }
}
if (require.main === module) main().catch(error => { console.error('Service booking migration:', error.code || error.message); process.exitCode = 1; });
