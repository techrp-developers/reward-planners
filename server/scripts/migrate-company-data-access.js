// Run from server: npm run migrate:company-data-access
const fs = require('fs');
const path = require('path');
const db = require('../config/database');
async function main() {
  const sql = fs.readFileSync(path.join(__dirname, '../migrations/20261130_01_create_company_data_access.sql'), 'utf8');
  try {
    for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await db.query(statement);
    console.log('Company data access table is ready.');
  } finally { await db.end(); }
}
main().catch(error => { console.error('Company data access migration failed:', error.code || error.message); process.exitCode = 1; });
