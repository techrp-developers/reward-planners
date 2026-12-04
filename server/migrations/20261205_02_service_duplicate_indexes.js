const path = require('node:path');
const mysql = require('mysql2/promise');

const duplicates = [
  {
    table: 'service_home_sections',
    drop: 'section_key',
    keep: 'uk_section_key',
    columns: ['section_key'],
  },
  {
    table: 'service_related_services',
    drop: 'unique_relation',
    keep: 'uk_related_service',
    columns: ['service_id', 'related_service_id'],
  },
];

function matchesUniqueIndex(index, columns) {
  return index.length === columns.length && index.every((part, position) =>
    Number(part.Non_unique) === 0 &&
    Number(part.Seq_in_index) === position + 1 &&
    part.Column_name === columns[position] &&
    part.Sub_part === null &&
    part.Collation === 'A' &&
    part.Index_type === 'BTREE' &&
    part.Visible !== 'NO' && part.Ignored !== 'YES');
}

async function main() {
  require('dotenv').config({ path: path.join(__dirname, '../.env') });
  const { DB_HOST: host, DB_NAME: database, NODE_ENV: environment } = process.env;
  const developmentDatabase = database === 'rewardplanners_db' && environment === 'development';
  const testDatabase = /^service_cleanup_test_[a-f0-9]{10}$/.test(database || '') && environment === 'test';
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || !(developmentDatabase || testDatabase)) {
    throw new Error('An explicit local development or isolated Service cleanup database is required.');
  }

  const db = await mysql.createConnection({
    host,
    database,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    connectTimeout: 5000,
  });
  try {
    const [[schema]] = await db.query('SELECT DATABASE() AS name');
    if (schema.name !== database) throw new Error('Unexpected database selected.');
    const plan = [];
    for (const { table, drop, keep, columns } of duplicates) {
      const [parts] = await db.query('SHOW INDEX FROM ??', [table]);
      const getIndex = name => parts.filter(part => part.Key_name === name)
        .sort((a, b) => a.Seq_in_index - b.Seq_in_index);
      if (!matchesUniqueIndex(getIndex(keep), columns)) {
        throw new Error(`${table}.${keep} does not match the expected retained unique index.`);
      }
      const duplicate = getIndex(drop);
      if (!duplicate.length) continue;
      if (!matchesUniqueIndex(duplicate, columns)) {
        throw new Error(`${table}.${drop} does not match the expected duplicate unique index.`);
      }
      plan.push({ table, drop, keep });
    }

    const apply = process.argv.includes('--apply');
    if (apply && plan.length) await db.query('SET SESSION lock_wait_timeout = 5');
    if (!plan.length) console.log('Both Service tables already have the expected unique indexes.');
    for (const { table, drop, keep } of plan) {
      if (apply) {
        await db.query('ALTER TABLE ?? DROP INDEX ??, ALGORITHM=INPLACE, LOCK=NONE', [table, drop]);
      }
      console.log(`${apply ? 'Removed' : 'Would remove'} ${table}.${drop}, keeping ${keep}.`);
    }
  } finally {
    await db.end();
  }
}

main().catch(error => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
