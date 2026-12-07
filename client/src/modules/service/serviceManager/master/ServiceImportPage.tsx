import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileUp, RefreshCw } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { dateLabel, inr, workspaceError, type PageData } from '../shared/workspaceApi';
import { EmptyState, ErrorState, LoadingState, PageHeader, Pagination, StatusBadge } from '../shared/WorkspaceUI';
import { downloadFile, masterApi, type ImportEntry, type ImportSummary } from './masterApi';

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
    <PageHeader eyebrow="In-House Services" title="Bulk import & price update" description="Upload the Service Master (.xlsx with Service pricing and Service information tabs, or a pricing-only .csv). Rows match on Service ID.">
      <button className="sm-btn" onClick={() => void downloadFile(`${masterApi}/import/template`, 'service-master-template.xlsx').catch(err => setError(workspaceError(err)))}><Download size={15} />Download template</button>
      <Link className="sm-btn" to="/service/master">Service Master</Link>
    </PageHeader>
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
        <label>Change reason<textarea name="reason" required maxLength={500} rows={2} placeholder="e.g. Service Master v2026-12 approved by finance" /></label>
        <footer><button type="button" className="sm-btn" onClick={() => setValidation(null)} disabled={committing}>Cancel</button><button className="sm-btn sm-primary" disabled={committing}>{committing ? 'Importing…' : 'Confirm import'}</button></footer>
      </form>}
    </section>}

    <section className="sm-panel"><div className="sm-toolbar"><strong>Import history</strong><button className="sm-btn" onClick={() => void loadBatches()}><RefreshCw size={15} />Refresh</button></div>
      {batchLoading ? <LoadingState /> : <><div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Batch</th><th>File</th><th>Mode</th><th>Status</th><th>Summary</th><th>By</th><th>Uploaded</th><th>Report</th></tr></thead><tbody>
        {batches.rows.map(batch => <tr key={batch.id}><td>#{batch.id}</td><td>{batch.file_name}</td><td>{batch.mode}</td><td><StatusBadge status={batch.status} /></td><td>{batch.summary ? `${batch.summary.total} rows · ${batch.summary.invalid} invalid · ${batch.summary.updates} updates` : '—'}</td><td>{batch.actor_name || '—'}</td><td>{dateLabel(batch.created_at)}</td><td><button className="sm-text-btn" onClick={() => void downloadFile(`${masterApi}/import/${batch.id}/report`, `service-import-${batch.id}-report.csv`).catch(err => setError(workspaceError(err)))}>CSV</button></td></tr>)}
      </tbody></table>{!batches.rows.length && <EmptyState title="No imports yet" />}</div><Pagination page={batchPage} total={batches.total} limit={10} onChange={setBatchPage} /></>}
    </section>
  </div>;
}
