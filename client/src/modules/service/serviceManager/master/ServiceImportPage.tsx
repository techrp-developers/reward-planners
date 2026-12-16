import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, FileUp, RefreshCw } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { dateLabel, inr, workspaceError, type PageData } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, Pagination, StatusBadge } from '../shared/WorkspaceUI';
import { bulkUpload, downloadFile, masterApi, masterCategories, type BulkResult, type BulkRow, type ImportEntry, type ImportSummary } from './masterApi';
import { useServiceRead } from '../shared/serviceRefresh';

interface Validation { batch_id: number; mode: string; summary: ImportSummary; rows: ImportEntry[]; }
interface Batch { id: number; file_name: string; mode: string; status: string; summary: ImportSummary | null; created_at: string; committed_at: string | null; actor_name: string | null; }
const actionLabel = { new_service: 'Create draft service', new_variant: 'Add variant', bind_existing: 'Link existing service', update_existing: 'Update' };
const filters = ['all', 'new', 'update', 'unchanged', 'invalid', 'warnings', 'enquiry'] as const;

export default function ServiceImportPage() {
  const [validation, setValidation] = useState<Validation | null>(null), [uploading, setUploading] = useState(false), [committing, setCommitting] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [filter, setFilter] = useState<typeof filters[number]>('all');
  const [batches, setBatches] = useState<PageData<Batch>>({ rows: [], total: 0, page: 1, limit: 10 }), [batchPage, setBatchPage] = useState(1), [batchLoading, setBatchLoading] = useState(true);
  const loadBatches = useCallback(async () => { setBatchLoading(true); try { setBatches((await api.get(`${masterApi}/import/batches`, { params: { page: batchPage, limit: 10 } })).data.data); } catch { /* history is optional */ } finally { setBatchLoading(false); } }, [batchPage]);
  useEffect(() => { void loadBatches(); }, [loadBatches]);

  const upload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setUploading(true); setError(''); setNotice(''); setValidation(null);
    try { setValidation((await api.post(`${masterApi}/import/validate`, new FormData(event.currentTarget))).data.data); setFilter('all'); void loadBatches(); }
    catch (err) { setError(workspaceError(err)); } finally { setUploading(false); }
  };
  const commit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!validation) return; setCommitting(true); setError('');
    const form = new FormData(event.currentTarget);
    try {
      const result = (await api.post(`${masterApi}/import/${validation.batch_id}/commit`, { reason: form.get('reason'), skip_invalid: form.get('skip_invalid') === 'on' })).data.data as { results: { code: string; result: string }[] };
      const counts = result.results.reduce<Record<string, number>>((acc, row) => ({ ...acc, [row.result]: (acc[row.result] || 0) + 1 }), {});
      setNotice(`Import committed: ${Object.entries(counts).map(([key, value]) => `${value} ${key.replaceAll('_', ' ')}`).join(', ')}. New services are drafts; staged prices apply when you publish.`);
      setValidation(null); void loadBatches();
    } catch (err) { setError(workspaceError(err)); } finally { setCommitting(false); }
  };
  const rows = (validation?.rows || []).filter(row => filter === 'all' || (filter === 'warnings' ? row.warnings.length > 0 : filter === 'enquiry' ? row.enquiry_only : row.status === filter));
  const s = validation?.summary;

  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title="Bulk upload services" description="Add many services and variants at once from an Excel (.xlsx) or .csv file. Codes are created automatically.">
      <Link className="sm-btn" to="/service/master">Service Master</Link>
    </PageHeader>
    <BulkUpload />
    <details className="sm-panel">
    <summary><strong>Advanced: full Service Master sheet</strong> <small>Update prices and content of existing services by Service ID</small></summary>
    <div className="sm-toolbar"><span /><button className="sm-btn" onClick={() => void downloadFile(`${masterApi}/import/template`, 'service-master-template.xlsx').catch(err => setError(workspaceError(err)))}><Download size={15} />Download full template</button></div>
    <div className="sm-notice">Steps: upload → the server validates every row and recalculates every payable amount → review → confirm. New services are created as drafts. Price changes for live services are staged and apply only when you publish each service. Nothing is published automatically.</div>
    {notice && <p role="status" className="sm-notice">{notice}</p>}
    {error && <ErrorState message={error} />}
    <section className="sm-panel"><form className="sm-form" onSubmit={event => void upload(event)}>
      <label>Service Master file (.xlsx or .csv, up to 5 MB)<input name="file" type="file" required accept=".xlsx,.csv" /></label>
      <label>Import mode<select name="mode" defaultValue="full"><option value="full">Full import (pricing, details, documents, FAQs)</option><option value="pricing_only">Pricing only (existing services; content is not touched)</option></select></label>
      <footer><button className="sm-btn sm-primary" disabled={uploading}><FileUp size={15} />{uploading ? 'Validating…' : 'Upload and validate'}</button></footer>
    </form></section>

    {validation && s && <section className="sm-panel">
      <div className="sm-kpis">
        <div className="sm-kpi"><p>Rows</p><strong>{s.total}</strong><span>{s.enquiry_only} enquiry-only</span></div>
        <div className="sm-kpi"><p>New</p><strong>{s.new_services + s.new_variants}</strong><span>{s.new_services} services · {s.new_variants} variants</span></div>
        <div className="sm-kpi"><p>Updates</p><strong>{s.updates}</strong><span>{s.staged_for_publish} staged for live services · {s.unchanged} unchanged</span></div>
        <div className="sm-kpi"><p>Need attention</p><strong>{s.invalid}</strong><span>{s.duplicates} duplicate codes · {s.with_warnings} with warnings</span></div>
      </div>
      {s.file_errors.length > 0 && <ErrorState message={s.file_errors.join(' ')} />}
      {s.previously_committed_batch && <p className="sm-notice">This exact file was already committed in batch #{s.previously_committed_batch}. Re-importing is safe: matching rows show as unchanged.</p>}
      <div className="sm-toolbar"><nav className="sm-tabs" aria-label="Filter rows">{filters.map(item => <button key={item} className={filter === item ? 'sm-tab-active' : ''} onClick={() => setFilter(item)}>{item}</button>)}</nav>
        <button className="sm-btn" onClick={() => void downloadFile(`${masterApi}/import/${validation.batch_id}/report`, `service-import-${validation.batch_id}-report.csv`).catch(err => setError(workspaceError(err)))}><Download size={15} />Validation report</button></div>
      <div className="sm-table-wrap"><table className="sm-table">
        <thead><tr><th>Row</th><th>Code</th><th>Service</th><th>Action</th><th>Current price</th><th>New payable (no / max redemption)</th><th>Sheet payable</th><th>Status</th><th>Issues</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.code + row.row_number}>
          <td>{row.row_number}</td><td><strong>{row.code}</strong></td>
          <td>{row.name}{row.service_name && <small>→ {row.service_name} / {row.variant_title}</small>}{row.parent_code && <small>Grouped under {row.parent_code}</small>}</td>
          <td>{actionLabel[row.action]}{row.will_stage && <small>Staged until publish</small>}</td>
          <td>{row.old_price ? <>{inr(row.old_price.payable ?? row.old_price.price)}<small>{row.old_price.pricing_mode}</small></> : '—'}</td>
          <td>{row.enquiry_only ? 'Enquiry only' : row.check ? <>{inr(row.check.without)}<small>{inr(row.check.with_max)} with max redemption</small></> : '—'}</td>
          <td>{row.sheet_payable ? <>{inr(row.sheet_payable)}{row.check && <small>{row.check.with_max === row.sheet_payable ? 'Matches' : 'Mismatch'}</small>}</> : '—'}</td>
          <td><StatusBadge status={row.status} /></td>
          <td>{[...row.errors.map(e => `Error: ${e}`), ...row.warnings.map(w => `Warning: ${w}`)].map((text, i) => <small key={i} className={text.startsWith('Error') ? 'sm-error-text' : undefined}>{text}</small>)}</td>
        </tr>)}</tbody>
      </table>{!rows.length && <EmptyState title="No rows in this filter" />}</div>
      {!s.file_errors.length && <form className="sm-form" onSubmit={event => void commit(event)}>
        {s.invalid > 0 && <label className="sm-checkbox"><input type="checkbox" name="skip_invalid" required />Import only the {s.total - s.invalid} valid rows and skip {s.invalid} rows with errors.</label>}
        <input type="hidden" name="reason" value="Service Master import committed from Service dashboard" />
        <footer><button type="button" className="sm-btn" onClick={() => setValidation(null)} disabled={committing}>Cancel</button><button className="sm-btn sm-primary" disabled={committing}>{committing ? 'Importing…' : 'Confirm import'}</button></footer>
      </form>}
    </section>}
    </details>

    <section className="sm-panel"><div className="sm-toolbar"><strong>Full-sheet import history</strong><button className="sm-btn" onClick={() => void loadBatches()}><RefreshCw size={15} />Refresh</button></div>
      {batchLoading ? <LoadingState /> : <><div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Batch</th><th>File</th><th>Mode</th><th>Status</th><th>Summary</th><th>By</th><th>Uploaded</th><th>Report</th></tr></thead><tbody>
        {batches.rows.map(batch => <tr key={batch.id}><td>#{batch.id}</td><td>{batch.file_name}</td><td>{batch.mode}</td><td><StatusBadge status={batch.status} /></td><td>{batch.summary ? `${batch.summary.total} rows · ${batch.summary.invalid} invalid · ${batch.summary.updates} updates` : '—'}</td><td>{batch.actor_name || '—'}</td><td>{dateLabel(batch.created_at)}</td><td><button className="sm-text-btn" onClick={() => void downloadFile(`${masterApi}/import/${batch.id}/report`, `service-import-${batch.id}-report.csv`).catch(err => setError(workspaceError(err)))}>CSV</button></td></tr>)}
      </tbody></table>{!batches.rows.length && <EmptyState title="No imports yet" />}</div><Pagination page={batchPage} total={batches.total} limit={10} onChange={setBatchPage} /></>}
    </section>
  </div>;
}

const bulkStatus: Record<BulkRow['status'], string> = { new_service: 'New service', new_variant: 'New variant', exists: 'Already exists — skipped', invalid: 'Error — skipped' };
const pricingText = (row: BulkRow) => row.pricing_mode === 'enquiry_only' ? 'Enquiry'
  : row.price ? `Price ${inr(row.price)}${row.gst_rate && Number(row.gst_rate) > 0 ? ` + GST ${Number(row.gst_rate)}% ${row.gst_included ? 'included' : 'extra'}` : ' · no GST'}` : '—';
/** How each column is filled, with one Price row and one Enquiry row as examples. */
const GUIDE: [string, string, string, string][] = [
  ['Category', 'An existing category name (or choose one above)', 'Tax & Compliance', 'Legal'],
  ['Service name', 'Required. Same name = variants of one service', 'Income Tax Return', 'Succession Certificate'],
  ['Variant name', 'Required', 'Salaried', 'Standard'],
  ['Pricing (Price / Enquiry)', 'Price = book & pay online. Enquiry = customer sends an enquiry', 'Price', 'Enquiry'],
  ['MRP ₹', 'Price rows only', '999', '(blank)'],
  ['Add GST (Yes / No)', 'Price rows only. No = 0% GST', 'Yes', '(blank)'],
  ['GST type (Included / Extra)', 'When Add GST is Yes. Blank = Included', 'Extra', '(blank)'],
  ['GST rate %', 'When Add GST is Yes', '18', '(blank)'],
  ['Description', 'Optional. Blank = the common description', 'ITR filing for salaried individuals', 'Price shared after review'],
];

function BulkUpload() {
  const [params] = useSearchParams();
  const categoryQuery = useServiceRead('categories', 'master', masterCategories);
  const categories = (categoryQuery.data || []).filter(row => row.service_scope === 'in_house');
  const [category, setCategory] = useState(params.get('category_id') || '');
  const [file, setFile] = useState<File | null>(null), [result, setResult] = useState<BulkResult | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async (commit: boolean) => {
    if (!file) return;
    setBusy(true); setError('');
    try { setResult(await bulkUpload(file, category, commit)); } catch (err) { setError(workspaceError(err)); } finally { setBusy(false); }
  };
  const s = result?.summary;
  const ready = s ? s.new_variants : 0;
  return <section className="sm-panel">
    <div className="sm-toolbar"><strong>Bulk upload</strong><div className="sm-actions">
      <button className="sm-btn" onClick={() => void downloadFile(`${masterApi}/bulk/template?format=xlsx`, 'service-bulk-upload.xlsx').catch(err => setError(workspaceError(err)))}><Download size={15} />Template (.xlsx)</button>
      <button className="sm-btn" onClick={() => void downloadFile(`${masterApi}/bulk/template?format=csv`, 'service-bulk-upload.csv').catch(err => setError(workspaceError(err)))}><Download size={15} />Template (.csv)</button>
    </div></div>
    <p className="sm-help">One row per variant. Download a template, replace the example rows with your services, then upload. You see every row checked before anything is created. New services are drafts; nothing is published. Codes such as IT001 are created automatically.</p>
    <details><summary>How to fill the file — Price row and Enquiry row examples</summary>
      <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Column</th><th>How to fill it</th><th>Price example</th><th>Enquiry example</th></tr></thead>
        <tbody>{GUIDE.map(([column, help, price, enquiry]) => <tr key={column}><td><strong>{column}</strong></td><td>{help}</td><td>{price}</td><td>{enquiry}</td></tr>)}</tbody></table></div>
    </details>
    <form className="sm-form" onSubmit={event => { event.preventDefault(); void run(false); }}>
      <label>Category <small>Optional. Used for rows with a blank Category.</small>
        <select value={category} onChange={event => { setCategory(event.target.value); setResult(null); }}><option value="">From the file's Category column</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>File (.xlsx or .csv, up to 5 MB)<input type="file" accept=".xlsx,.csv" onChange={event => { setFile(event.target.files?.[0] || null); setResult(null); }} /></label>
      <footer><button className="sm-btn sm-primary" disabled={busy || !file}><FileUp size={15} />{busy && !result ? 'Checking…' : 'Upload and check'}</button></footer>
    </form>
    {error && <ErrorState message={error} />}
    {result && s && <>
      {result.committed
        ? <p role="status" className="sm-notice">Created {s.created} variant(s){s.new_services ? ` in ${s.new_services} new draft service(s)` : ''}.{s.failed ? ` ${s.failed} row(s) failed — see the errors below.` : ''} Open Service Master to review and publish.</p>
        : <div className="sm-kpis">
          <div className="sm-kpi"><p>Rows</p><strong>{s.total}</strong><span>{s.enquiry} enquiry</span></div>
          <div className="sm-kpi"><p>Will create</p><strong>{s.new_variants}</strong><span>{s.new_services} new services</span></div>
          <div className="sm-kpi"><p>Already exist</p><strong>{s.existing}</strong><span>skipped, not changed</span></div>
          <div className="sm-kpi"><p>Errors</p><strong>{s.invalid}</strong><span>skipped</span></div>
        </div>}
      <div className="sm-table-wrap"><table className="sm-table">
        <thead><tr><th>Row</th><th>Category</th><th>Service</th><th>Variant</th><th>Pricing</th><th>Status</th><th>Issues</th></tr></thead>
        <tbody>{result.rows.map(row => <tr key={row.row_number}>
          <td>{row.row_number}</td><td>{row.category || '—'}</td>
          <td>{row.service || '—'}{row.service_code && <small>{row.service_code}</small>}</td>
          <td>{row.variant || '—'}{row.variant_code && <small>{row.variant_code}</small>}</td>
          <td>{pricingText(row)}</td>
          <td>{row.result === 'created' ? <StatusBadge status="completed" /> : row.result === 'failed' ? <StatusBadge status="failed" /> : bulkStatus[row.status]}</td>
          <td>{[...row.errors.map(e => `Error: ${e}`), ...row.warnings.map(w => `Note: ${w}`)].map((text, i) => <small key={i} className={text.startsWith('Error') ? 'sm-error-text' : undefined}>{text}</small>)}</td>
        </tr>)}</tbody>
      </table></div>
      {!result.committed && <footer className="sm-actions">
        <button className="sm-btn" disabled={busy} onClick={() => setResult(null)}>Cancel</button>
        <button className="sm-btn sm-primary" disabled={busy || ready === 0} onClick={() => void run(true)}>{busy ? 'Creating…' : `Create ${ready} variant(s)${s.invalid ? `, skip ${s.invalid} with errors` : ''}`}</button>
      </footer>}
    </>}
  </section>;
}
