import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { FileSpreadsheet, History, RefreshCw, Search } from 'lucide-react';
import { dateLabel, inr, workspaceError, type PageData } from '../shared/workspaceApi';
import { Drawer, EmptyState, ErrorState, LoadingState, PageHeader, Pagination, StatusBadge } from '../shared/WorkspaceUI';
import { feeLabel, listMaster, masterCategories, modeLabel, publicationAction, type MasterRow } from './masterApi';

type Action = { row: MasterRow; action: 'publish' | 'unpublish' | 'archive' | 'discard-staged' };
const actionText = { publish: 'Publish service', unpublish: 'Unpublish (move to draft)', archive: 'Archive service', 'discard-staged': 'Discard staged pricing' };

export default function ServiceMasterPage() {
  const [data, setData] = useState<PageData<MasterRow>>({ rows: [], total: 0, page: 1, limit: 25 });
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);
  const [search, setSearch] = useState(''), [category, setCategory] = useState(''), [mode, setMode] = useState(''), [publication, setPublication] = useState(''), [staged, setStaged] = useState(false), [sort, setSort] = useState('code'), [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(''), [action, setAction] = useState<Action | null>(null);
  const requestId = useRef(0);
  const load = useCallback(async () => {
    const id = ++requestId.current; setLoading(true); setError('');
    try { const result = await listMaster({ page, limit: 25, search: search || undefined, category_id: category || undefined, pricing_mode: mode || undefined, publication_status: publication || undefined, staged: staged ? '1' : undefined, sort }); if (id === requestId.current) setData(result); }
    catch (err) { if (id === requestId.current) setError(workspaceError(err)); }
    finally { if (id === requestId.current) setLoading(false); }
  }, [page, search, category, mode, publication, staged, sort]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 200); return () => { window.clearTimeout(timer); requestId.current++; }; }, [load]);
  useEffect(() => { void masterCategories().then(setCategories).catch(() => { /* list request shows errors */ }); }, []);
  const reset = (fn: () => void) => { fn(); setPage(1); };

  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title="Service Master" description="Every In-House service with its code, GST pricing, rewards and publication state. Payable amounts are calculated by the server.">
      <button className="sm-btn" onClick={() => void load()} disabled={loading}><RefreshCw size={15} />Refresh</button>
      <Link className="sm-btn" to="/service/master-history"><History size={15} />Pricing history</Link>
      <Link className="sm-btn sm-primary" to="/service/master-import"><FileSpreadsheet size={15} />Bulk import</Link>
    </PageHeader>
    <div className="sm-notice">Drafts are hidden from customers. Imported prices for live services are <strong>staged</strong> and only change what customers pay when you publish. Payable "with max redemption" assumes the customer holds enough coins.</div>
    {notice && <p role="status" className="sm-notice">{notice}</p>}
    <section className="sm-panel">
      <div className="sm-toolbar">
        <label className="sm-search"><Search size={16} /><input aria-label="Search services" placeholder="Search name or code…" value={search} maxLength={100} onChange={event => reset(() => setSearch(event.target.value))} /></label>
        <div className="sm-actions">
          <select aria-label="Category" value={category} onChange={event => reset(() => setCategory(event.target.value))}><option value="">All categories</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          <select aria-label="Pricing type" value={mode} onChange={event => reset(() => setMode(event.target.value))}><option value="">All pricing types</option><option value="fixed_price">Fixed + GST</option><option value="enquiry_only">Enquiry only</option><option value="legacy">Legacy</option></select>
          <select aria-label="Publication" value={publication} onChange={event => reset(() => setPublication(event.target.value))}><option value="">All statuses</option><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select>
          <label className="sm-checkbox"><input type="checkbox" checked={staged} onChange={event => reset(() => setStaged(event.target.checked))} />Staged changes</label>
          <select aria-label="Sort" value={sort} onChange={event => reset(() => setSort(event.target.value))}><option value="code">Code</option><option value="name">Name</option><option value="updated">Recently updated</option></select>
        </div>
      </div>
      {error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <>
        <div className="sm-table-wrap"><table className="sm-table">
          <thead><tr><th>Code</th><th>Service</th><th>Category / Provider</th><th>Pricing</th><th>MRP excl. GST</th><th>GST</th><th>Max redemption</th><th>Govt fee</th><th>Follow-up</th><th>Payable</th><th>Reward gain</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead>
          <tbody>{data.rows.map(row => <tr key={row.variant_id}>
            <td><strong>{row.code || '—'}</strong></td>
            <td><Link to={`/service/master/${row.service_id}`}><strong>{row.service_name}</strong></Link><small>{row.variant_title}</small></td>
            <td>{row.category_name || '—'}<small>{row.provider || 'Provider not set'}</small></td>
            <td>{modeLabel[row.pricing_mode]}{row.error && <small className="sm-error-text">{row.error}</small>}</td>
            <td>{row.pricing_mode === 'fixed_price' ? inr(row.mrp_excl_gst) : row.pricing_mode === 'legacy' ? <>{inr(row.raw_price)}<small>GST incl.</small></> : '—'}</td>
            <td>{row.gst_rate ? `${Number(row.gst_rate)}%` : '—'}</td>
            <td>{row.max_reward_redemption ? inr(row.max_reward_redemption) : '—'}</td>
            <td>{row.pricing_mode === 'legacy' ? '—' : feeLabel(row.govt_fee_type, row.govt_fee && inr(row.govt_fee))}</td>
            <td>{row.pricing_mode === 'legacy' ? '—' : feeLabel(row.follow_up_fee_type, row.follow_up_fee && inr(row.follow_up_fee))}</td>
            <td>{row.pricing_mode === 'enquiry_only' ? 'Enquire now' : <>{inr(row.payable_without_redemption)}<small>{inr(row.payable_with_max_redemption)} with max redemption</small></>}{row.has_additional_fees && <small>+ additional fees</small>}</td>
            <td>{row.reward_gain ? inr(row.reward_gain) : '—'}</td>
            <td><StatusBadge status={row.publication_status} />{row.staged_changes > 0 && <small>{row.staged_changes} staged</small>}{row.needs_classification && <small>Needs classification</small>}</td>
            <td>{dateLabel(row.updated_at || undefined)}</td>
            <td><div className="sm-actions">
              <Link className="sm-text-btn" to={`/service/master/${row.service_id}`}>Edit</Link>
              {(row.publication_status !== 'published' || row.staged_changes > 0) && <button className="sm-text-btn" onClick={() => setAction({ row, action: 'publish' })}>Publish</button>}
              {row.publication_status === 'published' && <button className="sm-text-btn" onClick={() => setAction({ row, action: 'unpublish' })}>Unpublish</button>}
              {row.publication_status !== 'archived' && <button className="sm-text-btn" onClick={() => setAction({ row, action: 'archive' })}>Archive</button>}
            </div></td>
          </tr>)}</tbody>
        </table>{!data.rows.length && <EmptyState title="No services match" description="Adjust the filters or import the Service Master." />}</div>
        <Pagination page={page} total={data.total} limit={25} onChange={setPage} />
      </>}
    </section>
    {action && <PublicationDialog action={action} onClose={() => setAction(null)} onDone={message => { setAction(null); setNotice(message); void load(); }} />}
  </div>;
}

export function PublicationDialog({ action, onClose, onDone }: { action: Action; onClose: () => void; onDone: (message: string) => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const form = new FormData(event.currentTarget);
    try {
      await publicationAction(action.row.service_id, action.action, { reason: form.get('reason'), reward_policy_acknowledged: form.get('ack') === 'on', restore: form.get('restore') === 'on' });
      onDone(`${actionText[action.action]}: ${action.row.service_name} — done. Recorded in Activity Logs.`);
    } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <Drawer title={actionText[action.action]} onClose={onClose}><form className="sm-form" onSubmit={event => void submit(event)}>
    <div className="sm-notice"><strong>{action.row.service_name}</strong><span>{action.action === 'publish' ? ' Publishing applies any staged pricing and makes the service visible to customers immediately. The server validates GST, HSN/SAC and reward values first.' : action.action === 'archive' ? ' Archived services are hidden. Orders and history are kept; nothing is deleted.' : ' The service is hidden from customers. Existing orders are unaffected.'}</span></div>
    {action.action === 'publish' && <label className="sm-checkbox"><input type="checkbox" name="ack" />I am authorised to activate the approved reward earning and redemption values for this service.</label>}
    {action.action === 'publish' && action.row.publication_status === 'archived' && <label className="sm-checkbox"><input type="checkbox" name="restore" required />Restore this archived service.</label>}
    <input type="hidden" name="reason" value={`${actionText[action.action]} from Service dashboard`} />
    {error && <ErrorState message={error} />}
    <footer><button type="button" className="sm-btn" onClick={onClose} disabled={saving}>Cancel</button><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Working…' : actionText[action.action]}</button></footer>
  </form></Drawer>;
}
