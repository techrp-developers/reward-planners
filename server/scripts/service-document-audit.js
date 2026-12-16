// Service document mapping audit (read-only by default).
//   node scripts/service-document-audit.js                 write the reconciliation report
//   node scripts/service-document-audit.js --stage-drafts  also stage corrected DRAFTS (never published)
//   ... --replace-drafts                                   replace an existing unpublished draft
//
// Source of truth: the committed Service Information import (service_import_batches, latest
// 'committed' batch): mandatory_documents / conditional_documents per service code. Nothing
// is invented: services or variants without an approved row are reported as pending.
// Drafts go through Service Master > Documents (preview, approval, publish). Existing orders
// keep their frozen requirements. Output contains no customer data.
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const { parseDocuments } = require('../app/service/v1/utils/serviceMasterSheet');
const { resolveDocuments } = require('../app/service/v1/utils/serviceBookingForm');

const STOP = new Set(['of', 'the', 'and', 'or', 'for', 'a', 'an', 'if', 'any', 'as', 'to', 'in', 'copy', 'document', 'documents', 'proof', 'applicable', 'valid', 'one', 'details', 'detail', 'existing']);
const tokens = text => new Set(String(text || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(word => word.length > 2 && !STOP.has(word)));
const similarity = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const t of a) if (b.has(t)) n++; return n / Math.min(a.size, b.size); };
const nameMatch = (a, b) => { const ta = tokens(a), tb = tokens(b); if (!ta.size || !tb.size) return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); return similarity(ta, tb) >= 0.5; };
const INFO_LIKE = /\b(details?|number|authentication|signature|address\/details|information)\b/i;
const records = raw => { const r = typeof raw === 'string' ? JSON.parse(raw) : raw; const list = r.records || r; return Array.isArray(list) ? list : Object.values(list); };

async function main() {
  const host = process.env.DB_HOST || 'localhost';
  const stage = process.argv.includes('--stage-drafts'), replace = process.argv.includes('--replace-drafts');
  if (stage && (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.NODE_ENV === 'production')) throw new Error('--stage-drafts runs against localhost development only; stage on other environments through the dashboard.');
  const db = require('../config/database');
  try {
    const [[batch]] = await db.query("SELECT id, file_name, created_at, rows_json FROM service_import_batches WHERE status='committed' ORDER BY id DESC LIMIT 1");
    if (!batch) throw new Error('No committed Service Information import found.');
    const sheet = new Map(records(batch.rows_json).filter(row => row?.code).map(row => [String(row.code).trim().toUpperCase(), row]));
    const [later] = await db.query("SELECT id, status FROM service_import_batches WHERE id > ? ORDER BY id", [batch.id]);
    const [services] = await db.query('SELECT id, name, publication_status, status, service_scope, created_at FROM services ORDER BY id');
    const [variants] = await db.query('SELECT id, service_id, variant_code, title, status FROM service_variants ORDER BY service_id, id');
    const [docs] = await db.query('SELECT * FROM service_documents ORDER BY service_id, sort_order, id');
    const [orderCounts] = await db.query(`SELECT o.service_id, COUNT(*) AS orders, SUM(d.document_requirements IS NOT NULL) AS frozen, SUM(o.payment_status='paid') AS paid
      FROM service_orders o LEFT JOIN service_order_booking_details d ON d.service_order_id=o.id GROUP BY o.service_id`);
    const [drafts] = await db.query("SELECT service_id, id, source, review_state FROM service_document_versions WHERE state='draft'");
    const counts = new Map(orderCounts.map(row => [row.service_id, row]));
    const draftBy = new Map(drafts.map(row => [row.service_id, row]));
    const expectedFor = code => {
      const row = sheet.get(String(code || '').toUpperCase());
      if (!row) return null;
      const info = row.info || {};
      return { row, docs: parseDocuments(info.mandatory_documents || info.documents_required, info.conditional_documents), caveat: info.document_caveat || null, research_status: info.research_status || null, display_name: info.display_name || row.name };
    };
    // Expected token sets per code, to detect documents that belong to a different service.
    const expectedTokens = [...sheet.keys()].map(code => ({ code, name: expectedFor(code).display_name, tokens: tokens(expectedFor(code).docs.map(d => d.document_name).join(' ')) }));

    const lines = [], json = [], staged = [];
    const seeds = new Map();
    for (const doc of docs) { const key = String(doc.created_at); seeds.set(key, (seeds.get(key) || new Set()).add(doc.service_id)); }

    for (const service of services) {
      const live = docs.filter(doc => doc.service_id === service.id && Number(doc.is_active) !== 0);
      const own = variants.filter(v => v.service_id === service.id);
      const order = counts.get(service.id) || { orders: 0, frozen: 0, paid: 0 };
      const seed = live.length ? String(live[0].created_at) : null;
      const liveTokens = tokens(live.map(d => d.document_name).join(' '));
      const best = expectedTokens.map(e => ({ ...e, score: similarity(liveTokens, e.tokens) })).sort((a, b) => b.score - a.score)[0];
      const svc = { service_id: service.id, service_name: service.name, publication_status: service.publication_status, active: Number(service.status) === 1,
        orders: Number(order.orders), paid_orders: Number(order.paid || 0), orders_with_frozen_requirements: Number(order.frozen || 0),
        live_documents_created_at: seed, services_seeded_together: seed ? [...seeds.get(seed)].length : 0, variants: [] };
      const ownCodes = own.map(v => v.variant_code).filter(Boolean);
      const ownMatch = ownCodes.length ? Math.max(...ownCodes.map(code => similarity(liveTokens, expectedTokens.find(e => e.code === code.toUpperCase())?.tokens || new Set()))) : null;
      svc.closest_approved_source = best && best.score > 0 ? { code: best.code, name: best.name, score: Number(best.score.toFixed(2)) } : null;
      svc.own_source_score = ownMatch == null ? null : Number(ownMatch.toFixed(2));
      for (const variant of own) {
        const existing = resolveDocuments(live, { variantId: variant.id, answers: {} });
        const allLive = live.filter(doc => { const scope = JSON.parse(doc.applies_to_variant_ids || 'null'); return !Array.isArray(scope) || !scope.length || scope.includes(variant.id); });
        const expected = variant.variant_code ? expectedFor(variant.variant_code) : null;
        const entry = { variant_id: variant.id, variant_name: variant.title, variant_code: variant.variant_code || null, variant_active: Number(variant.status) === 1,
          existing: allLive.map(doc => ({ document_key: doc.document_key, document_name: doc.document_name, requirement: doc.requirement_type || (Number(doc.is_mandatory) ? 'mandatory' : 'optional') })) };
        if (!expected) {
          entry.status = 'no_approved_source';
          entry.discrepancy = variant.variant_code ? `Code ${variant.variant_code} is not in the approved sheet.` : 'Variant has no service code, so it has no approved document row.';
          entry.proposed = 'Pending business input: provide the approved documents (or the service code) for this variant.';
        } else {
          entry.expected = expected.docs.map(doc => ({ document_name: doc.document_name, requirement: doc.requirement_type, condition_note: doc.condition_note || null, looks_like_information: INFO_LIKE.test(doc.document_name) }));
          entry.document_caveat = expected.caveat;
          entry.research_status = expected.research_status;
          const unexpected = entry.existing.filter(doc => !expected.docs.some(e => nameMatch(e.document_name, doc.document_name)));
          const missing = expected.docs.filter(e => !entry.existing.some(doc => nameMatch(e.document_name, doc.document_name)));
          entry.unexpected = unexpected.map(doc => doc.document_name);
          entry.missing = missing.map(doc => doc.document_name);
          entry.status = !unexpected.length && !missing.length ? 'matches' : 'mismatch';
          entry.discrepancy = entry.status === 'matches' ? 'None.' : [unexpected.length ? `Not in the approved source: ${entry.unexpected.join('; ')}` : '', missing.length ? `Missing from configuration: ${entry.missing.join('; ')}` : ''].filter(Boolean).join(' | ');
          entry.proposed = entry.status === 'matches' ? 'No change.' : 'Replace with the approved documents (staged as a draft for approval).';
        }
        void existing;
        svc.variants.push(entry);
      }
      // Duplicate-looking variants (same normalised title) are reported, never removed.
      const titles = new Map();
      for (const v of own) { const t = v.title.trim().toLowerCase(); titles.set(t, [...(titles.get(t) || []), v]); }
      svc.duplicate_variant_titles = [...titles.values()].filter(group => group.length > 1).map(group => group.map(v => ({ variant_id: v.id, variant_code: v.variant_code || null, active: Number(v.status) === 1 })));
      json.push(svc);

      // ---- staging: only services with approved rows and a mismatch on a coded variant
      const coded = svc.variants.filter(v => v.expected);
      if (stage && coded.some(v => v.status === 'mismatch')) {
        if (draftBy.has(service.id) && !replace) { staged.push({ service_id: service.id, skipped: 'An unpublished draft already exists (use --replace-drafts).' }); continue; }
        const byName = new Map();
        for (const v of coded) {
          const parsed = expectedFor(v.variant_code).docs;
          for (const doc of parsed) {
            const k = doc.document_name.toLowerCase();
            if (!byName.has(k)) byName.set(k, { ...doc, variants: new Set(), mandatoryFor: new Set() });
            const item = byName.get(k);
            item.variants.add(v.variant_id);
            if (doc.requirement_type === 'mandatory') item.mandatoryFor.add(v.variant_id);
          }
        }
        const used = new Set();
        const definition = [...byName.values()].map((doc, index) => {
          let key = doc.document_key; while (used.has(key)) key = `${doc.document_key}_${used.size}`; used.add(key);
          const allVariants = own.length === doc.variants.size;
          return {
            document_key: key, document_name: doc.document_name, subject: 'applicant', document_type: null,
            requirement_type: doc.requirement_type, condition_note: doc.condition_note || null, condition_rule: null,
            applies_to_variant_ids: allVariants ? null : [...doc.variants],
            instructions: null, requires_document_number: false, number_label: null, is_expirable: false, sort_order: index + 1,
          };
        });
        const uncoded = svc.variants.filter(v => !v.expected).map(v => `${v.variant_id} ${v.variant_name}`);
        const note = `Staged from approved Service Information batch ${batch.id}.${uncoded.length ? ` Variants without an approved row get no documents until business input: ${uncoded.join(', ')}.` : ''}`.slice(0, 500);
        const model = require('../app/service/v1/models/serviceDocumentVersionModel').createDocumentVersionModel(db);
        const [[actor]] = await db.query("SELECT user_id FROM eusers WHERE role='admin' ORDER BY user_id LIMIT 1");
        const existingDraft = draftBy.get(service.id);
        if (existingDraft && replace) await model.discard(service.id, { reason: 'Replaced by approved-source staging' }, actor.user_id);
        const out = await model.saveDraft(service.id, { definition: { documents: definition } }, actor.user_id, { source: `approved_sheet_batch_${batch.id}`, note });
        staged.push({ service_id: service.id, draft_id: out.draft.id, documents: definition.length, warnings: out.warnings });
      }
    }

    // ---------------------------------------------------------------- report
    const md = [];
    md.push('# Service document mapping reconciliation', '');
    md.push(`Generated ${new Date().toISOString()} by \`server/scripts/service-document-audit.js\`. Approved source: Service Information import batch ${batch.id} (${batch.file_name}, committed ${new Date(batch.created_at).toISOString()}), columns *Mandatory documents* / *Conditional documents*.`);
    if (later.length) md.push('', `Later uploads not committed (not used as the source): ${later.map(b => `batch ${b.id} (${b.status})`).join(', ')}.`);
    md.push('', 'Status: **matches** = configuration equals the approved text; **mismatch** = differs; **no_approved_source** = no approved row (pending business input). Nothing here is published: corrections are staged as drafts in Service Master > Documents and need approval.', '');
    md.push('## Root-cause evidence', '');
    md.push('| Service | Live documents created | Services seeded at the same second | Similarity to own approved row | Closest approved row (by document names) |', '|---|---|---|---|---|');
    for (const s of json.filter(s => s.live_documents_created_at)) md.push(`| ${s.service_id} ${s.service_name} | ${s.live_documents_created_at} | ${s.services_seeded_together} | ${s.own_source_score ?? 'no code'} | ${s.closest_approved_source ? `${s.closest_approved_source.code} ${s.closest_approved_source.name} (${s.closest_approved_source.score})` : '—'} |`);
    md.push('', '## Reconciliation by service and variant', '');
    md.push('| Code | Service ID | Service | Variant ID | Variant | Existing documents | Expected (approved) | Status | Discrepancy | Proposed correction |', '|---|---|---|---|---|---|---|---|---|---|');
    const cell = text => String(text ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
    for (const s of json) for (const v of s.variants) {
      md.push(`| ${v.variant_code || '—'} | ${s.service_id} | ${cell(s.service_name)}${s.publication_status !== 'published' ? ` (${s.publication_status})` : ''} | ${v.variant_id} | ${cell(v.variant_name)}${v.variant_active ? '' : ' (inactive)'} | ${cell(v.existing.map(d => `${d.document_name} [${d.requirement}]`).join('; ') || '—')} | ${cell(v.expected ? v.expected.map(d => `${d.document_name} [${d.requirement}${d.condition_note ? `: ${d.condition_note}` : ''}]${d.looks_like_information ? ' ⚠ information, not an upload?' : ''}`).join('; ') : '—')} | ${v.status} | ${cell(v.discrepancy)} | ${cell(v.proposed)} |`);
    }
    const dups = json.filter(s => s.duplicate_variant_titles.length);
    if (dups.length) {
      md.push('', '## Duplicate-looking variants (not removed)', '');
      for (const s of dups) for (const group of s.duplicate_variant_titles) md.push(`- ${s.service_id} ${s.service_name}: variants ${group.map(v => `${v.variant_id}${v.variant_code ? ` (${v.variant_code})` : ' (no code)'}${v.active ? '' : ' inactive'}`).join(', ')} share a title. Business decision required; see the main report.`);
    }
    if (staged.length) { md.push('', '## Drafts staged by this run', ''); for (const s of staged) md.push(`- Service ${s.service_id}: ${s.skipped || `draft ${s.draft_id}, ${s.documents} documents${s.warnings?.length ? `; warnings: ${s.warnings.join(' ')}` : ''}`}`); }
    const outDir = path.join(__dirname, '../../docs');
    fs.writeFileSync(path.join(outDir, 'service-document-mapping-reconciliation.md'), `${md.join('\n')}\n`);
    fs.writeFileSync(path.join(outDir, 'service-document-mapping-reconciliation.json'), `${JSON.stringify({ source_batch: batch.id, services: json, staged }, null, 2)}\n`);
    const tally = json.flatMap(s => s.variants).reduce((acc, v) => ({ ...acc, [v.status]: (acc[v.status] || 0) + 1 }), {});
    console.log('Variants:', JSON.stringify(tally), staged.length ? `Staged: ${JSON.stringify(staged.map(s => s.skipped ? `${s.service_id}:skipped` : `${s.service_id}:draft${s.draft_id}`))}` : '');
  } finally { await db.end?.(); }
}
if (require.main === module) main().catch(error => { console.error('Service document audit:', error.code || error.message); process.exitCode = 1; });
