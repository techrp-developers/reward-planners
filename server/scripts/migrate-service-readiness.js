// Service readiness migration (localhost development only).
//   node scripts/migrate-service-readiness.js           preview the pending statements
//   node scripts/migrate-service-readiness.js --apply   apply them
// Idempotent and additive: adds only missing columns and tables. On staging/production,
// apply the reviewed migrations/20261204_01_service_readiness.sql and
// 20261204_02_service_document_approval.sql and 20261205_01_service_pricing_mrp_payment_closure.sql
// (in that order) through the release process.
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const { parsePlan } = require('./migrate-service-home-cms');
const SQL_FILES = ['20261204_01_service_readiness.sql', '20261204_02_service_document_approval.sql', '20261205_01_service_pricing_mrp_payment_closure.sql'].map(name => path.join(__dirname, '../migrations', name));

async function main() {
  const host = process.env.DB_HOST || 'localhost';
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.NODE_ENV === 'production') throw new Error('Localhost development only.');
  const plans = SQL_FILES.map(file => parsePlan(fs.readFileSync(file, 'utf8')));
  const alters = plans.flatMap(plan => plan.alters), creates = plans.flatMap(plan => plan.creates);
  const db = require('../config/database');
  try {
    const [[master]] = await db.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='service_order_booking_details'");
    if (!master.n) throw new Error('Service booking migration 20261203_01 must be applied first.');
    const tables = [...new Set([...alters, ...creates].map(item => item.table))];
    const [columns] = await db.query('SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)', [tables]);
    const col = new Set(columns.map(row => `${row.TABLE_NAME}.${row.COLUMN_NAME}`));
    const haveTable = new Set(columns.map(row => row.TABLE_NAME));
    // Tables first: 20261204_02 adds columns to tables created by 20261204_01.
    const plan = [
      ...creates.filter(item => !haveTable.has(item.table)).map(item => item.sql),
      ...alters.filter(item => item.kind === 'add' && !col.has(`${item.table}.${item.name}`)).map(item => item.sql),
    ];
    console.log(`Service readiness: ${plan.length} additive statements pending.`);
    if (!process.argv.includes('--apply')) { console.log(plan.join(';\n\n')); console.log('\nPreview only. Use --apply.'); return; }
    for (const sql of plan) { await db.query(sql); console.log(`Applied: ${sql.split('\n')[0]}`); }
    require('../app/service/v1/utils/serviceReadinessSchema').resetReadinessSchemaCache();
  } finally { await db.end?.(); }
}
if (require.main === module) main().catch(error => { console.error('Service readiness migration:', error.code || error.message); process.exitCode = 1; });
