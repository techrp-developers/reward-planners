// Home Screen Management migration + initial layout seed (localhost development only).
//   node scripts/migrate-service-home-cms.js                  preview
//   node scripts/migrate-service-home-cms.js --apply --actor <eusers.user_id>
// Idempotent: adds only missing columns, widens enums only when they differ, creates the
// versions table if absent, and seeds version 1 from the live configuration once.
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const SQL_FILE = path.join(__dirname, '../migrations/20261202_01_service_home_cms.sql');

function parsePlan(sql) {
  const clean = sql.split('\n').filter(line => !line.trim().startsWith('--')).join('\n');
  const alters = [];
  for (const [, table, body] of clean.matchAll(/ALTER TABLE (\w+)\s+([\s\S]*?);/g)) {
    for (const line of body.split('\n').map(item => item.trim().replace(/,$/, '')).filter(Boolean)) {
      let match;
      if ((match = line.match(/^ADD COLUMN (\w+) (.+)$/))) alters.push({ table, kind: 'add', name: match[1], sql: `ALTER TABLE ${table} ADD COLUMN ${match[1]} ${match[2]}` });
      else if ((match = line.match(/^MODIFY COLUMN (\w+) (ENUM\([^)]*\))(.*)$/))) alters.push({ table, kind: 'enum', name: match[1], type: match[2], sql: `ALTER TABLE ${table} MODIFY COLUMN ${match[1]} ${match[2]}${match[3]}` });
      else throw new Error(`Unrecognised migration line: ${line}`);
    }
  }
  const creates = [...clean.matchAll(/CREATE TABLE (\w+) \([\s\S]*?ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;/g)].map(match => ({ table: match[1], sql: match[0].replace(/;$/, '') }));
  return { alters, creates };
}
const enumKey = type => type.toLowerCase().replace(/\s+/g, '');

async function main() {
  const host = process.env.DB_HOST || 'localhost';
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.NODE_ENV === 'production') throw new Error('Localhost development only. Apply the reviewed SQL through your release process elsewhere.');
  const { alters, creates } = parsePlan(fs.readFileSync(SQL_FILE, 'utf8'));
  const db = require('../config/database');
  try {
    const tables = [...new Set([...alters, ...creates].map(item => item.table))];
    const [columns] = await db.query('SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)', [tables]);
    const col = new Map(columns.map(row => [`${row.TABLE_NAME}.${row.COLUMN_NAME}`, row.COLUMN_TYPE]));
    const haveTable = new Set(columns.map(row => row.TABLE_NAME));
    const plan = [
      ...alters.filter(item => item.kind === 'add' && !col.has(`${item.table}.${item.name}`)).map(item => item.sql),
      ...alters.filter(item => item.kind === 'enum' && enumKey(col.get(`${item.table}.${item.name}`) || '') !== enumKey(item.type)).map(item => item.sql),
      ...creates.filter(item => !haveTable.has(item.table)).map(item => item.sql),
    ];
    console.log(`Service Home CMS: ${plan.length} additive statements pending.`);
    if (!process.argv.includes('--apply')) { console.log(plan.join(';\n\n')); console.log('\nPreview only. Use --apply --actor <user_id>.'); return; }
    const actor = Number(process.argv[process.argv.indexOf('--actor') + 1]);
    if (!Number.isInteger(actor) || actor < 1) throw new Error('--actor <eusers.user_id> is required to record the initial layout version.');
    for (const sql of plan) { await db.query(sql); console.log(`Applied: ${sql.split('\n')[0]}`); }
    const { createServiceHomeModel } = require('../app/service/v1/models/serviceHomeModel');
    const seeded = await createServiceHomeModel(db).seed(actor);
    console.log(seeded.seeded ? 'Initial layout version 1 captured from the live configuration.' : `Layout already initialised (published version ${seeded.version_no}).`);
  } finally { await db.end?.(); }
}
if (require.main === module) main().catch(error => { console.error('Service home migration:', error.code || error.message); process.exitCode = 1; });
module.exports = { parsePlan };
