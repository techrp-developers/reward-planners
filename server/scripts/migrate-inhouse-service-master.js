// Additive In-house Service Master migration for localhost development databases.
// Reads the reviewed SQL (migrations/20261201_01_inhouse_service_master.sql) and applies
// only the columns, keys and tables that are missing, so it is safe to re-run.
// Preview by default; pass --apply to execute. Never invoked by server startup.
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const SQL_FILES = ['20261201_01_inhouse_service_master.sql', '20261201_02_inhouse_service_master_utf8.sql'].map(name => path.join(__dirname, '../migrations', name));

function parsePlan(sql) {
  const clean = sql.split('\n').filter(line => !line.trim().startsWith('--')).join('\n');
  const alters = [];
  for (const block of clean.matchAll(/ALTER TABLE (\w+)\s+([\s\S]*?);/g)) {
    const [, table, body] = block;
    for (const line of body.split('\n').map(item => item.trim().replace(/,$/, '')).filter(Boolean)) {
      let match;
      if ((match = line.match(/^ADD COLUMN (\w+) (.+)$/))) alters.push({ table, kind: 'column', name: match[1], sql: `ALTER TABLE ${table} ADD COLUMN ${match[1]} ${match[2]}` });
      else if ((match = line.match(/^MODIFY COLUMN (\w+) (.+)$/))) alters.push({ table, kind: 'modify', name: match[1], charset: (match[2].match(/CHARACTER SET (\w+)/) || [])[1], sql: `ALTER TABLE ${table} MODIFY COLUMN ${match[1]} ${match[2]}` });
      else if ((match = line.match(/^ADD UNIQUE KEY (\w+) \((\w+)\)$/))) alters.push({ table, kind: 'index', name: match[1], sql: `ALTER TABLE ${table} ADD UNIQUE KEY ${match[1]} (${match[2]})` });
      else throw new Error(`Unrecognised migration line: ${line}`);
    }
  }
  const creates = [...clean.matchAll(/CREATE TABLE (\w+) \([\s\S]*?ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;/g)].map(match => ({ table: match[1], sql: match[0].replace(/;$/, '') }));
  const updates = [...clean.matchAll(/^UPDATE [^;]+;/gm)].map(match => match[0].replace(/;$/, ''));
  return { alters, creates, updates };
}

async function main() {
  const host = process.env.DB_HOST || 'localhost';
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.NODE_ENV === 'production') {
    throw new Error('Only a localhost, non-production database is supported. Apply the reviewed SQL file through your release process.');
  }
  const { alters, creates, updates } = parsePlan(SQL_FILES.map(file => fs.readFileSync(file, 'utf8')).join('\n'));
  const db = await require('mysql2/promise').createConnection({ host, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', database: process.env.DB_NAME || 'rewardplanners_db', connectTimeout: 3000 });
  try {
    const tables = [...new Set([...alters.map(item => item.table), ...creates.map(item => item.table)])];
    const [columns] = await db.query('SELECT TABLE_NAME, COLUMN_NAME, CHARACTER_SET_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)', [tables]);
    const [indexes] = await db.query('SELECT DISTINCT TABLE_NAME, INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)', [tables]);
    const haveColumn = new Set(columns.map(row => `${row.TABLE_NAME}.${row.COLUMN_NAME}`));
    const haveIndex = new Set(indexes.map(row => `${row.TABLE_NAME}.${row.INDEX_NAME}`));
    const haveTable = new Set(columns.map(row => row.TABLE_NAME));
    const charsetOf = new Map(columns.map(row => [`${row.TABLE_NAME}.${row.COLUMN_NAME}`, row.CHARACTER_SET_NAME]));
    // A column added in this same run does not exist yet, so its MODIFY must still run.
    const added = new Set(alters.filter(item => item.kind === 'column' && !haveColumn.has(`${item.table}.${item.name}`)).map(item => `${item.table}.${item.name}`));
    const plan = [
      ...alters.filter(item => item.kind === 'column' ? !haveColumn.has(`${item.table}.${item.name}`) : item.kind === 'index' ? !haveIndex.has(`${item.table}.${item.name}`) : false).map(item => item.sql),
      ...creates.filter(item => !haveTable.has(item.table)).map(item => item.sql),
      ...alters.filter(item => item.kind === 'modify' && (added.has(`${item.table}.${item.name}`) || charsetOf.get(`${item.table}.${item.name}`) !== item.charset)).map(item => item.sql),
      ...updates, // idempotent by their own WHERE clauses
    ];
    console.log(`In-house Service Master: ${plan.length - updates.length} additive statements pending (+${updates.length} idempotent backfill).`);
    if (!process.argv.includes('--apply')) { console.log(plan.join(';\n\n')); console.log('\nPreview only. Use --apply to execute on localhost.'); return; }
    for (const sql of plan) { const [result] = await db.query(sql); console.log(`Applied: ${sql.split('\n')[0]}${result.affectedRows ? ` (${result.affectedRows} rows)` : ''}`); }
    console.log('Schema ready. Existing services remain legacy + published; no prices or orders were changed.');
  } finally { await db.end(); }
}

if (require.main === module) main().catch(error => { console.error('Service master migration:', error.code || error.message); process.exitCode = 1; });
module.exports = { parsePlan };
