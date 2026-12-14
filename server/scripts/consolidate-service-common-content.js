// Existing data -> common service content, only where it is provably equivalent.
//
// For each In-House service and each of included / journey / important: when EVERY variant
// has its own rows for the section and those rows are identical (type, title, content, in
// order), they can be represented once as common content. Sections that differ between
// variants are reported and left alone: no variant is picked as the "common" one.
// Description and FAQ need nothing (they are already service-level).
//
// Default: DRY RUN. Prints the report; writes nothing.
// --apply --actor=<manager user id>   (authorised runs only; local non-production DB)
//   per service, in one transaction: insert common_* rows, delete the identical variant
//   rows, re-resolve every variant and ROLL BACK unless what customers see is unchanged,
//   then write an audit row. Requires migration 20261212_02.
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const mysql = require('mysql2/promise');
const R = require('../app/service/v1/utils/serviceContentResolver');
const { schemaReady } = require('../app/service/v1/models/serviceContentModel');

const SECTIONS = ['included', 'journey', 'important'];
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const actor = Number((args.find(a => a.startsWith('--actor=')) || '').split('=')[1]);
const only = Number((args.find(a => a.startsWith('--service=')) || '').split('=')[1]) || null;
const key = rows => JSON.stringify(rows.map(r => [r.section_type, r.title || null, R.parse(r.content)]));

async function main() {
  const host = process.env.DB_HOST || 'localhost';
  if (apply) {
    if (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.NODE_ENV === 'production') throw new Error('--apply runs only against a local non-production database.');
    if (!Number.isSafeInteger(actor) || actor < 1) throw new Error('--apply needs --actor=<manager user id> for the audit trail.');
  }
  const conn = await mysql.createConnection({ host, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', database: process.env.DB_NAME || 'rewardplanners_db' });
  try {
    if (apply && !(await schemaReady(conn))) throw new Error('Run migration 20261212_02_service_common_content.sql first.');
    const [services] = await conn.execute(`SELECT id, name, description, publication_status FROM services WHERE service_scope='in_house'${only ? ' AND id=?' : ''} ORDER BY id`, only ? [only] : []);
    const report = [];
    for (const service of services) {
      const [variants] = await conn.execute('SELECT id FROM service_variants WHERE service_id=? ORDER BY id', [service.id]);
      if (!variants.length) continue;
      const ids = variants.map(v => Number(v.id));
      const [rows] = await conn.execute(`SELECT variant_id, section_type, title, content, sort_order FROM service_variant_sections WHERE variant_id IN (${ids.map(() => '?').join(',')}) ORDER BY sort_order, id`, ids);
      const [commonExisting] = await conn.execute("SELECT section_type FROM service_sections WHERE service_id=? AND section_type LIKE 'common\\_%'", [service.id]);
      const sections = [];
      for (const section of SECTIONS) {
        const types = R.SECTIONS[section];
        const per = ids.map(id => rows.filter(r => Number(r.variant_id) === id && types.includes(r.section_type)));
        const hasCommon = commonExisting.some(r => types.includes(r.section_type.replace(/^common_/, '')));
        let status;
        if (hasCommon) status = 'common_exists';
        else if (per.some(list => !list.length)) status = per.every(list => !list.length) ? 'not_configured' : 'differs';
        else status = per.every(list => key(list) === key(per[0])) ? 'identical' : 'differs';
        sections.push({ section, status });
        if (status !== 'identical' || !apply) continue;
        await conn.beginTransaction();
        try {
          const before = await R.loadResolved(conn, service, ids);
          let order = Math.min(...per[0].map(r => Number(r.sort_order) || 0));
          for (const r of per[0]) await conn.execute('INSERT INTO service_sections (service_id,section_type,title,content,sort_order,status) VALUES (?,?,?,?,?,1)', [service.id, R.commonType(r.section_type), r.title, r.content, order++]);
          await conn.execute(`DELETE FROM service_variant_sections WHERE variant_id IN (${ids.map(() => '?').join(',')}) AND section_type IN (${types.map(() => '?').join(',')})`, [...ids, ...types]);
          const after = await R.loadResolved(conn, service, ids);
          const same = ids.every(id => JSON.stringify(before.resolved.get(id).rows) === JSON.stringify(after.resolved.get(id).rows));
          if (!same) throw new Error('customer content would change');
          await conn.execute(`INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json) VALUES (?,'in_house','service_content',?,?,?,?,?)`,
            [actor, service.id, `content_consolidate_${section}`, 'Identical variant content represented as common content (scripts/consolidate-service-common-content.js)',
              JSON.stringify({ service_id: service.id, section, variant_ids: ids, source: 'custom', rows: per[0].map(r => ({ section_type: r.section_type, title: r.title, content: R.parse(r.content) })) }),
              JSON.stringify({ service_id: service.id, section, variant_ids: ids, source: 'inherited' })]);
          await conn.commit();
          sections[sections.length - 1].status = 'consolidated';
        } catch (error) {
          await conn.rollback();
          sections[sections.length - 1].status = `skipped: ${error.message}`;
        }
      }
      report.push({ service_id: service.id, name: service.name, publication_status: service.publication_status, variants: ids.length, sections });
    }
    const count = status => report.reduce((n, s) => n + s.sections.filter(x => x.status === status).length, 0);
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', services: report.length, identical: count('identical'), consolidated: count('consolidated'), differs: count('differs'), report }, null, 2));
  } finally { await conn.end(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
