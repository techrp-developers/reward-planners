// Development import of the Service Master workbook through the same model the
// Service Manager dashboard uses. Localhost only. Preview by default.
//   node scripts/import-service-master.js <file.xlsx|csv> --actor <eusers.user_id> [--mode full|pricing_only] [--commit] [--skip-invalid]
// New services are created as DRAFTS (hidden). Prices for live services are STAGED
// and change only when a manager publishes the service.
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

function arg(name, fallback = null) { const index = process.argv.indexOf(name); return index > -1 ? process.argv[index + 1] : fallback; }

async function main() {
  const host = process.env.DB_HOST || 'localhost';
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.NODE_ENV === 'production') throw new Error('Use the Service Manager dashboard outside local development.');
  const file = process.argv[2];
  if (!file || file.startsWith('--')) throw new Error('Usage: import-service-master.js <file> --actor <user_id> [--mode full|pricing_only] [--commit] [--skip-invalid]');
  const actor = Number(arg('--actor'));
  if (!Number.isInteger(actor) || actor < 1) throw new Error('--actor must be an eusers.user_id (manager or admin).');
  const mode = arg('--mode', 'full');
  const db = require('../config/database');
  const { createServiceMasterModel } = require('../app/service/v1/models/serviceMasterModel');
  const master = createServiceMasterModel(db);
  try {
    const validated = await master.validateImport({ buffer: fs.readFileSync(file), fileName: path.basename(file), mode }, actor);
    console.log(`Batch #${validated.batch_id} (${mode})`, validated.summary);
    console.table(validated.rows.map(row => ({ code: row.code, action: row.action, status: row.status, staged: row.will_stage ? 'yes' : '', sheet: row.sheet_payable, calc: row.check?.with_max, issues: [...row.errors, ...row.warnings].join(' | ').slice(0, 90) })));
    if (!process.argv.includes('--commit')) { console.log('Preview only. Re-run with --commit to import.'); return; }
    const committed = await master.commitImport(validated.batch_id, { reason: `Service Master import ${path.basename(file)}`, skip_invalid: process.argv.includes('--skip-invalid') }, actor);
    console.table(committed.results);
  } finally { await db.end?.(); }
}
main().catch(error => { console.error('Service master import:', error.message); process.exitCode = 1; });
