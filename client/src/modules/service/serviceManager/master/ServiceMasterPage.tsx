import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, Plus, Search } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { inr, workspaceApi, workspaceError } from '../shared/workspaceApi';
import { Drawer, EmptyState, ErrorState, LoadingState, PageHeader, Pagination, RefreshStatus, StatusBadge } from '../shared/WorkspaceUI';
import { getMasterService, listMasterServices, masterCategories, modeLabel, publicationAction, type MasterRow, type MasterServiceRow, type Variant } from './masterApi';

import { useDebouncedServiceSearch, useServiceRead } from '../shared/serviceRefresh';
import { serviceMasterPath } from '../shared/serviceId';

type Action = { row: MasterRow; action: 'publish' | 'unpublish' | 'archive' | 'discard-staged' };
const actionText = { publish: 'Publish service', unpublish: 'Unpublish (move to draft)', archive: 'Archive service', 'discard-staged': 'Discard staged pricing' };

export default function ServiceMasterPage() {
  const [params] = useSearchParams();
  const [search, setSearch] = useState(''), [category, setCategory] = useState(params.get('category_id') || ''), [mode, setMode] = useState('');
  const [publication, setPublication] = useState(''), [page, setPage] = useState(1);
  const [actionError, setActionError] = useState(''), [notice, setNotice] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<MasterServiceRow | null>(null);
  const [deleteError, setDeleteError] = useState(''), [deleting, setDeleting] = useState(false);
  const term = useDebouncedServiceSearch(search);
  const filters = { page, limit: 25, search: term || undefined, category_id: category || undefined, pricing_mode: mode || undefined, publication_status: publication || undefined, sort: 'name' };
  const query = useServiceRead('master', filters, signal => listMasterServices(filters, signal), { enabled: term === search, keepPrevious: true });
  const categoryQuery = useServiceRead('categories', 'master', masterCategories);
  const categories = (categoryQuery.data || []).filter(row => row.service_scope === 'in_house');
  const data = query.data || { rows: [], total: 0 };
  const loading = query.isPending;
  const error = query.error && !query.data ? workspaceError(query.error) : '';
  const load = () => query.refetch({ cancelRefetch: false });
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const deleteService = async (row: typeof data.rows[number]) => {
    setDeleteError('');
    setNotice('');
    if (row.publication_status === 'published') {
      setDeleteError('Unpublish or archive this service before deleting it.');
      return;
    }
    if (row.variant_count > 0) {
      setDeleteError(`Delete its unused variants from Service Master first. This service still has ${row.variant_count} variant${row.variant_count === 1 ? '' : 's'}.`);
      return;
    }
    setDeleting(true);
    try {
      await api.delete(`${workspaceApi}/catalog/services/${row.id}`, { data: { reason: 'Deleted from Service Master' } });
      setDeleteTarget(null);
      setNotice(`Deleted service "${row.name}".`);
      await load();
    } catch (err) {
      setDeleteError(workspaceError(err));
    } finally { setDeleting(false); }
  };
  // Publish / Unpublish straight from the list. Publishing loads the service first so its hidden
  // variants can be included, exactly as on the editor's Preview & publication step.
  const [statusAction, setStatusAction] = useState<{ action: Action; inactiveVariants: Variant[] } | null>(null);
  const [statusLoading, setStatusLoading] = useState<number | null>(null);
  const changeStatus = async (row: MasterServiceRow, next: 'publish' | 'unpublish') => {
    setActionError(''); setNotice('');
    const action: Action = { row: { service_id: row.id, service_name: row.name, publication_status: row.publication_status } as MasterRow, action: next };
    if (next === 'unpublish') { setStatusAction({ action, inactiveVariants: [] }); return; }
    setStatusLoading(row.id);
    try {
      const detail = await getMasterService(row.id);
      setStatusAction({ action, inactiveVariants: detail.variants.filter(variant => !Number(variant.status)) });
    } catch (err) { setActionError(workspaceError(err)); } finally { setStatusLoading(null); }
  };
  const shortcut = params.get('section');
  const section = shortcut === 'variants' || shortcut === 'pricing' ? `?section=${shortcut}` : '';
  const categoryName = categories.find(item => String(item.id) === category)?.name;
  return <div className="sm-workspace">
    <PageHeader eyebrow="In-House Services" title={categoryName || 'Service Master'} description={categoryName ? 'Services in this category' : 'Manage services, variants, pricing and customer forms.'}>
      {categoryName && <Link className="sm-btn" to="/service/catalog/categories">All categories</Link>}
      <Link className="sm-btn" to={`/service/master-import${category ? `?category_id=${category}` : ''}`}><FileSpreadsheet size={15} />Bulk upload</Link>
      <Link className="sm-btn sm-primary" to={`/service/master/new${category ? `?category_id=${category}` : ''}`}><Plus size={15} />Add service</Link>
    </PageHeader>
    <RefreshStatus fetching={query.isFetching} updatedAt={query.dataUpdatedAt} error={query.isRefetchError} retry={() => void load()} />
    {actionError && <ErrorState title="Action could not be completed" message={actionError} />}
    {notice && <p role="status" className="sm-notice">{notice}</p>}
    <section className="sm-panel">
      <div className="sm-toolbar">
        <label className="sm-search"><Search size={16} /><input aria-label="Search services" placeholder="Search name or code" value={search} maxLength={100} onChange={event => reset(() => setSearch(event.target.value))} /></label>
        <div className="sm-actions">
          <select aria-label="Category" value={category} onChange={event => reset(() => setCategory(event.target.value))}><option value="">All categories</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          <select aria-label="Pricing type" value={mode} onChange={event => reset(() => setMode(event.target.value))}><option value="">All pricing types</option><option value="legacy">Legacy</option><option value="fixed_price">Fixed Price</option><option value="enquiry_only">Enquiry Only</option><option value="mixed">Mixed pricing modes</option></select>
          <select aria-label="Publication" value={publication} onChange={event => reset(() => setPublication(event.target.value))}><option value="">All statuses</option><option value="published">Published</option><option value="draft">Unpublished</option><option value="archived">Archived</option></select>
        </div>
      </div>
      {error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <>
        <div className="sm-table-wrap"><table className="sm-table">
          <thead><tr><th>Service</th><th>Category</th><th className="sm-num">Variants</th><th>Pricing mode</th><th className="sm-num">MRP</th><th>Rewards configured</th><th>Common description</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{data.rows.map(row => <tr key={row.id}>
            <td>{serviceMasterPath(row.id, section) ? <Link to={serviceMasterPath(row.id, section)!}><strong>{row.name}</strong></Link> : <strong>{row.name}</strong>}{row.service_code && <small>{row.service_code}</small>}</td>
            <td>{row.category_name || 'Uncategorised'}</td><td className="sm-num">{row.variant_count}</td>
            <td>{row.pricing_mode === 'mixed' ? 'Mixed' : modeLabel[row.pricing_mode]}</td>
            <td className="sm-num">{row.pricing_mode === 'enquiry_only' ? 'Price on Enquiry' : row.price_from == null ? 'Price pending' : `${row.variant_count > 1 ? 'From ' : ''}${inr(row.price_from)}`}</td>
            <td>{row.rewards_configured ? 'Configured' : 'None'}</td>
            <td>{row.has_description ? 'Saved' : 'Missing'}</td>
            <td>{row.publication_status === 'archived' ? <StatusBadge status={row.publication_status} />
              : <select className="sm-status-select" aria-label={`Status of ${row.name}`} value={row.publication_status} disabled={statusLoading === row.id}
                onChange={event => void changeStatus(row, event.target.value === 'published' ? 'publish' : 'unpublish')}>
                <option value="published">Published</option><option value="draft">Unpublished</option>
              </select>}{Boolean(row.has_staging) && <small>Staged changes</small>}</td>
            <td><div className="sm-actions">{serviceMasterPath(row.id, section) && <Link className="sm-text-btn" to={serviceMasterPath(row.id, section)!}>Edit</Link>}
              <button className="sm-text-btn" aria-label={`Delete service ${row.name}`} onClick={() => { setDeleteError(''); setDeleteTarget(row); }}>Delete</button>
              {row.publication_status !== 'archived' && <button className="sm-text-btn" aria-label={`Archive service ${row.name}`} onClick={() => setStatusAction({ action: { row: { service_id: row.id, service_name: row.name, publication_status: row.publication_status } as MasterRow, action: 'archive' }, inactiveVariants: [] })}>Archive</button>}</div></td>
          </tr>)}</tbody>
        </table>{!data.rows.length && <EmptyState title="No services match" description="Add a service or adjust the filters." />}</div>
        <Pagination page={page} total={data.total} limit={25} onChange={setPage} />
      </>}
    </section>
    {deleteTarget && <Drawer title={`Delete service: ${deleteTarget.name}`} onClose={() => { if (!deleting) setDeleteTarget(null); }}>
      <div className="sm-form">
        {deleteTarget.publication_status === 'published' ? <p role="alert" className="sm-notice">Unpublish or archive this service before deleting it.</p>
          : deleteTarget.variant_count > 0 ? <p role="alert" className="sm-notice">This service still has {deleteTarget.variant_count} variant{deleteTarget.variant_count === 1 ? '' : 's'}. Delete its unused variants first. Variants linked to orders or other customer records cannot be deleted; archive the service to hide it from customers.</p>
          : <p>Permanently delete "{deleteTarget.name}"? This cannot be undone. Pricing history, description sections, document requirements and form configuration will be retained in Activity Logs. Services linked to orders, enquiries, carts, bundles or offers cannot be deleted.</p>}
        {deleteTarget.variant_count > 0 && serviceMasterPath(deleteTarget.id, '?section=variants') && <Link className="sm-btn" to={serviceMasterPath(deleteTarget.id, '?section=variants')!}>Manage variants</Link>}
        {deleteError && <ErrorState title="Service not deleted" message={deleteError} />}
        <footer><button className="sm-btn" disabled={deleting} onClick={() => setDeleteTarget(null)}>Cancel</button>
          {deleteTarget.publication_status !== 'published' && deleteTarget.variant_count === 0 && <button className="sm-btn sm-primary" disabled={deleting} onClick={() => void deleteService(deleteTarget)}>{deleting ? 'Deleting…' : 'Permanently delete'}</button>}
        </footer>
      </div>
    </Drawer>}
    {statusAction && <PublicationDialog action={statusAction.action} inactiveVariants={statusAction.inactiveVariants} onClose={() => setStatusAction(null)}
      onDone={message => { setStatusAction(null); setNotice(message); void load(); }} />}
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
