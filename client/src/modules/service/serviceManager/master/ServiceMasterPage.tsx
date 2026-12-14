import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, Plus, Search } from 'lucide-react';
import { inr, workspaceError, type PageData } from '../shared/workspaceApi';
import { Drawer, EmptyState, ErrorState, LoadingState, PageHeader, Pagination, StatusBadge } from '../shared/WorkspaceUI';
import { listMasterServices, masterCategories, modeLabel, publicationAction, type MasterRow, type MasterServiceRow, type Variant } from './masterApi';

type Action = { row: MasterRow; action: 'publish' | 'unpublish' | 'archive' | 'discard-staged' };
const actionText = { publish: 'Publish service', unpublish: 'Unpublish (move to draft)', archive: 'Archive service', 'discard-staged': 'Discard staged pricing' };

export default function ServiceMasterPage() {
  const [params] = useSearchParams();
  const [data, setData] = useState<PageData<MasterServiceRow>>({ rows: [], total: 0, page: 1, limit: 25 });
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);
  const [search, setSearch] = useState(''), [category, setCategory] = useState(params.get('category_id') || ''), [mode, setMode] = useState('');
  const [publication, setPublication] = useState(''), [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const requestId = useRef(0);
  const load = useCallback(async () => {
    const id = ++requestId.current; setLoading(true); setError('');
    try {
      const result = await listMasterServices({ page, limit: 25, search: search || undefined, category_id: category || undefined, pricing_mode: mode || undefined, publication_status: publication || undefined, sort: 'name' });
      if (id === requestId.current) setData(result);
    } catch (err) { if (id === requestId.current) setError(workspaceError(err)); }
    finally { if (id === requestId.current) setLoading(false); }
  }, [page, search, category, mode, publication]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 200); return () => { window.clearTimeout(timer); requestId.current++; }; }, [load]);
  useEffect(() => { void masterCategories().then(rows => setCategories(rows.filter(row => row.service_scope === 'in_house'))).catch(() => {}); }, []);
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const shortcut = params.get('section');
  const section = shortcut === 'variants' || shortcut === 'pricing' ? `?section=${shortcut}` : '';
  const categoryName = categories.find(item => String(item.id) === category)?.name;
  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title={categoryName || 'Service Master'} description={categoryName ? 'Services in this category' : 'Manage services, variants, pricing and customer forms.'}>
      {categoryName && <Link className="sm-btn" to="/service/catalog/categories">All categories</Link>}
      <Link className="sm-btn" to="/service/master-import"><FileSpreadsheet size={15} />Bulk import</Link>
      <Link className="sm-btn sm-primary" to={`/service/master/new${category ? `?category_id=${category}` : ''}`}><Plus size={15} />Add service</Link>
    </PageHeader>
    <section className="sm-panel">
      <div className="sm-toolbar">
        <label className="sm-search"><Search size={16} /><input aria-label="Search services" placeholder="Search name or code" value={search} maxLength={100} onChange={event => reset(() => setSearch(event.target.value))} /></label>
        <div className="sm-actions">
          <select aria-label="Category" value={category} onChange={event => reset(() => setCategory(event.target.value))}><option value="">All categories</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          <select aria-label="Pricing type" value={mode} onChange={event => reset(() => setMode(event.target.value))}><option value="">All pricing types</option><option value="legacy">Legacy</option><option value="fixed_price">Fixed Price</option><option value="enquiry_only">Enquiry Only</option><option value="mixed">Mixed pricing modes</option></select>
          <select aria-label="Publication" value={publication} onChange={event => reset(() => setPublication(event.target.value))}><option value="">All statuses</option><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select>
        </div>
      </div>
      {error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <>
        <div className="sm-table-wrap"><table className="sm-table">
          <thead><tr><th>Service</th><th>Category</th><th className="sm-num">Variants</th><th>Pricing mode</th><th className="sm-num">Selling price</th><th>Rewards configured</th><th>Common description</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{data.rows.map(row => <tr key={row.id}>
            <td><Link to={`/service/master/${row.id}${section}`}><strong>{row.name}</strong></Link>{row.service_code && <small>{row.service_code}</small>}</td>
            <td>{row.category_name || 'Uncategorised'}</td><td className="sm-num">{row.variant_count}</td>
            <td>{row.pricing_mode === 'mixed' ? 'Mixed' : modeLabel[row.pricing_mode]}</td>
            <td className="sm-num">{row.pricing_mode === 'enquiry_only' ? 'Price on Enquiry' : row.price_from == null ? 'Price pending' : `${row.variant_count > 1 ? 'From ' : ''}${inr(row.price_from)}`}</td>
            <td>{row.rewards_configured ? 'Configured' : 'None'}</td>
            <td>{row.has_description ? 'Saved' : 'Missing'}</td>
            <td><StatusBadge status={row.publication_status} />{Boolean(row.has_staging) && <small>Staged changes</small>}</td>
            <td><Link className="sm-text-btn" to={`/service/master/${row.id}${section}`}>Edit</Link></td>
          </tr>)}</tbody>
        </table>{!data.rows.length && <EmptyState title="No services match" description="Add a service or adjust the filters." />}</div>
        <Pagination page={page} total={data.total} limit={25} onChange={setPage} />
      </>}
    </section>
  </div>;
}

export function PublicationDialog({ action, inactiveVariants = [], onClose, onDone }: { action: Action; inactiveVariants?: Variant[]; onClose: () => void; onDone: (message: string) => void }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const form = new FormData(event.currentTarget);
    try {
      await publicationAction(action.row.service_id, action.action, { reason: form.get('reason'), reward_policy_acknowledged: form.get('ack') === 'on', restore: form.get('restore') === 'on',
        ...(action.action === 'publish' ? { activate_variant_ids: form.getAll('activate_variant').map(Number) } : {}) });
      onDone(`${actionText[action.action]}: ${action.row.service_name} — done. Recorded in Activity Logs.`);
    } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <Drawer title={actionText[action.action]} onClose={onClose}><form className="sm-form" onSubmit={event => void submit(event)}>
    <div className="sm-notice"><strong>{action.row.service_name}</strong><span>{action.action === 'publish' ? ' Publishing applies any staged pricing and makes the service visible to customers immediately. The server validates GST, HSN/SAC and reward values first.' : action.action === 'archive' ? ' Archived services are hidden. Orders and history are kept; nothing is deleted.' : ' The service is hidden from customers. Existing orders are unaffected.'}</span></div>
    {action.action === 'publish' && inactiveVariants.length > 0 && <fieldset><legend>Include hidden variants</legend>
      {inactiveVariants.map(variant => <label className="sm-checkbox" key={variant.id}><input type="checkbox" name="activate_variant" value={variant.id} />{variant.title}</label>)}
    </fieldset>}
    {action.action === 'publish' && <label className="sm-checkbox"><input type="checkbox" name="ack" />I am authorised to activate approved reward terms. <small>Required when publishing activates or changes rewards.</small></label>}
    {action.action === 'publish' && action.row.publication_status === 'archived' && <label className="sm-checkbox"><input type="checkbox" name="restore" required />Restore this archived service.</label>}
    <input type="hidden" name="reason" value={`${actionText[action.action]} from Service dashboard`} />
    {error && <ErrorState title={action.action === 'publish' ? 'Publication blocked' : `${actionText[action.action]} not completed`} message={error} />}
    <footer><button type="button" className="sm-btn" onClick={onClose} disabled={saving}>Cancel</button><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Working…' : actionText[action.action]}</button></footer>
  </form></Drawer>;
}
