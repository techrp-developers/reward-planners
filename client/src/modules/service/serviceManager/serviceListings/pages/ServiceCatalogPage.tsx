import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Eye, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { api } from '../../../../../common/api/api';
import { assetUrl, catalogueOptions, classifyCatalogueInHouse, dateLabel, getCatalogue, inr, workspaceApi, workspaceError, type CatalogueRow, type PageData } from '../../shared/workspaceApi';
import { Drawer, EmptyState, ErrorState, LoadingState, PageHeader, Pagination, RefreshStatus, StatusBadge } from '../../shared/WorkspaceUI';
import { useDebouncedServiceSearch, useServiceRead } from '../../shared/serviceRefresh';
import { serviceMasterPath } from '../../shared/serviceId';

type Kind = 'categories' | 'services' | 'variants';
export default function ServiceCatalogPage({ classification = false }: { classification?: boolean }) {
  const { section = 'categories' } = useParams();
  const [params] = useSearchParams();
  const kind = classification ? params.get('kind') || 'categories' : section;
  return <CatalogueSection key={`${classification}-${kind}`} classification={classification} />;
}
function CatalogueSection({ classification }: { classification: boolean }) {
  const { section = 'categories' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const kind = (classification ? searchParams.get('kind') || 'categories' : section) as Kind;
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [search, setSearch] = useState(''), [status, setStatus] = useState(''), [category, setCategory] = useState(''), [service, setService] = useState(''), [sort, setSort] = useState(kind === 'categories' && !classification ? 'order' : 'recent'), [page, setPage] = useState(1);
  const [editor, setEditor] = useState<{ row: CatalogueRow | null } | null>(null), [preview, setPreview] = useState<CatalogueRow | null>(null);
  const [classifying, setClassifying] = useState(false);
  const term = useDebouncedServiceSearch(search);
  const filters = { page, search: term, status, sort, category_id: category || undefined, service_id: service || undefined, scope: classification ? 'unclassified' : 'in_house' };
  const query = useServiceRead('catalogue', [kind, filters], signal => getCatalogue(kind, filters, signal), { enabled: term === search, keepPrevious: true });
  const data: PageData<CatalogueRow> = query.data || { rows: [], total: 0, page: 1, limit: 20 };
  const loading = query.isPending;
  const load = async () => { setError(''); await query.refetch({ cancelRefetch: false }); };
  // Selector options share the cache, so category and service names stay current everywhere.
  const categories = useServiceRead('categories', 'options', () => catalogueOptions('categories')).data || [];
  const services = useServiceRead('catalogue', 'service-options', () => catalogueOptions('services')).data || [];
  useEffect(() => { if (searchParams.get('add') === '1') { setEditor({ row: null }); setSearchParams({}, { replace: true }); } }, [searchParams, setSearchParams]);
  const singular = kind === 'categories' ? 'category' : kind === 'services' ? 'service' : 'variant';
  const classifyExisting = async () => {
    setClassifying(true); setError(''); setNotice('');
    try {
      const [cats, items] = await Promise.all([
        catalogueOptions('categories', { scope: 'unclassified' }),
        catalogueOptions('services', { scope: 'unclassified' }),
      ]);
      if (!cats.length && !items.length) { setNotice('All existing records are already classified.'); return; }
      if (!window.confirm(`Assign ${cats.length} unclassified categories and ${items.length} services to In-House? Their variants and historical orders will become visible in the In-House workspace. Each change will be recorded in Activity Logs.`)) return;
      await classifyCatalogueInHouse(cats, items);
      await load();
      setNotice(`Classified ${cats.length} categories and ${items.length} services. Open Dashboard or In-House Services to see the updated statistics.`);
    } catch (err) {
      // Earlier successful writes are audited and retained. Reload before retrying
      // so only remaining unclassified records are included in the next attempt.
      await load();
      setError(`${workspaceError(err)} Some records may already be classified; retry to process the remaining records.`);
    } finally { setClassifying(false); }
  };
  const toggleStatus = async (row: CatalogueRow) => {
    if (!window.confirm(`${Number(row.status) === 1 ? 'Deactivate' : 'Activate'} this ${singular}? Historical records will be retained.`)) return;
    try { await api.patch(`${workspaceApi}/catalog/${kind}/${row.id}`, { ...row, status: Number(row.status) === 1 ? 0 : 1, reason: Number(row.status) === 1 ? 'Manager deactivated catalogue record' : 'Manager activated catalogue record' }); setNotice(`Status updated at ${new Date().toLocaleTimeString()}`); await load(); } catch (err) { setError(workspaceError(err)); }
  };
  // Categories are reordered here (the add/edit form has no display-order field).
  const canMove = kind === 'categories' && !classification && sort === 'order' && !term && status === '';
  const [moving, setMoving] = useState<number | null>(null);
  const move = async (row: CatalogueRow, direction: 'up' | 'down') => {
    setMoving(row.id); setError(''); setNotice('');
    try { await api.post(`${workspaceApi}/catalog/categories/${row.id}/move`, { direction }); await load(); }
    catch (err) { setNotice(workspaceError(err)); } finally { setMoving(null); }
  };
  const removeRow = async (row: CatalogueRow) => {
    const label = row.name || row.variant_name || `#${row.id}`;
    if (!window.confirm(`Delete the ${singular} "${label}" permanently? This cannot be undone. Records used by orders, carts, bundles or offers cannot be deleted; deactivate them instead.`)) return;
    const reason = 'Deleted from Service dashboard';
    setError(''); setNotice('');
    try { await api.delete(`${workspaceApi}/catalog/${kind}/${row.id}`, { data: { reason, version: row.version } }); setNotice(`Deleted ${label} at ${new Date().toLocaleTimeString()}`); await load(); }
    catch (err) { setNotice(workspaceError(err)); await load(); }
  };
  if (!['categories','services','variants'].includes(kind)) return <Navigate to="/service/catalog/categories" replace />;
  return <div className="sm-workspace"><PageHeader eyebrow="In-House Services" title={classification ? 'Classification review' : 'Service catalogue'} description={classification ? 'Review legacy categories first, then explicitly classify their services. Unclassified records stay out of workspace totals.' : 'Manage categories, services and variants with a complete record of every change.'}><button className="sm-btn" onClick={() => void load()} disabled={loading}><RefreshCw size={15} />Refresh</button>{!classification && <button className="sm-btn sm-primary" onClick={() => setEditor({ row: null })}><Plus size={16} />Add {singular}</button>}</PageHeader>
    <RefreshStatus fetching={query.isFetching} updatedAt={query.dataUpdatedAt} error={query.isRefetchError} retry={() => void load()} />
    {classification && <nav className="sm-tabs" aria-label="Catalogue sections">{(['categories','services'] as Kind[]).map(item => classification ? <button key={item} className={kind === item ? 'sm-tab-active' : ''} onClick={() => { setSearchParams({ kind: item }); setPage(1); }}>{item}</button> : <Link key={item} aria-current={kind === item ? 'page' : undefined} className={kind === item ? 'sm-tab-active' : ''} to={`/service/catalog/${item}`}>{item}</Link>)}</nav>}
    {classification && <div className="sm-notice"><p>Unclassified records are excluded from dashboard statistics, pricing, enquiries and orders. If all existing records belong to your In-House team, classify them here.</p><button type="button" className="sm-btn sm-primary" disabled={classifying || loading} onClick={() => void classifyExisting()}>{classifying ? 'Classifying records...' : 'Classify all as In-House'}</button></div>}
    {notice && <p className="sm-notice" role="status">{notice}</p>}
    <section className="sm-panel"><div className="sm-toolbar"><label className="sm-search"><Search size={16} /><input aria-label={`Search ${kind}`} placeholder={`Search ${kind}…`} value={search} maxLength={100} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label><div className="sm-actions"><select aria-label="Filter by status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option><option value="1">Active</option><option value="0">Inactive</option></select>{kind === 'services' && <select aria-label="Filter category" value={category} onChange={event => { setCategory(event.target.value); setPage(1); }}><option value="">All categories</option>{categories.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select>}{kind === 'variants' && <select aria-label="Filter service" value={service} onChange={event => { setService(event.target.value); setPage(1); }}><option value="">All services</option>{services.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select>}<select aria-label="Sort records" value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>{kind === 'categories' && !classification && <option value="order">Display order</option>}<option value="recent">Newest first</option><option value="name">Name A–Z</option></select></div></div>
      {error || (!query.data && query.error) ? <ErrorState message={error || workspaceError(query.error)} retry={() => void load()} /> : loading ? <LoadingState /> : <><div className="sm-table-wrap"><table className="sm-table"><thead><tr>{canMove && <th className="sm-num">Order</th>}<th>{singular}</th>{kind !== 'categories' && <th>{kind === 'services' ? 'Category' : 'Service'}</th>}<th>{kind === 'categories' ? 'Services' : kind === 'services' ? 'Variants / Price from' : 'Selling price / Rewards'}</th><th>Status</th><th>{kind === 'variants' ? 'Created' : 'Last updated'}</th><th>Actions</th></tr></thead><tbody>{data.rows.map((row, index) => <tr key={row.id}>{canMove && <td className="sm-num"><div className="sm-actions"><span>{(page - 1) * 20 + index + 1}</span><button className="sm-icon-btn" aria-label={`Move ${row.name} up`} disabled={moving !== null || (page === 1 && index === 0)} onClick={() => void move(row, 'up')}><ArrowUp size={14} /></button><button className="sm-icon-btn" aria-label={`Move ${row.name} down`} disabled={moving !== null || (page - 1) * 20 + index + 1 >= data.total} onClick={() => void move(row, 'down')}><ArrowDown size={14} /></button></div></td>}<td><div className="sm-entity">{assetUrl(row.icon || row.service_image || row.image_url) ? <img src={assetUrl(row.icon || row.service_image || row.image_url)} alt="" /> : <span className="sm-entity-initial">{(row.name || row.variant_name || 'S')[0]}</span>}<div><strong>{row.name || row.variant_name}</strong><small>{row.title || row.description?.slice(0,80) || `#${row.id}`}</small></div></div></td>{kind !== 'categories' && <td>{row.category_name || row.service_name || '—'}</td>}<td>{kind === 'categories' ? row.service_count : kind === 'services' ? <>{row.variant_count} variants<small>{row.price_from == null ? 'No active variants' : `From ${inr(row.price_from)}`}</small></> : <>{inr(row.price)}<small>{Number(row.can_earn_reward) ? 'Earn enabled' : 'No earning'} · {Number(row.can_redeem_reward) ? 'Redeem enabled' : 'No redemption'}</small></>}</td><td><StatusBadge status={Number(row.status)} /></td><td>{dateLabel(row.updated_at || row.created_at)}</td><td><div className="sm-actions"><button className="sm-icon-btn" aria-label={`View ${row.name || row.variant_name}`} onClick={() => setPreview(row)}><Eye size={16} /></button>{!classification && kind === 'categories' && <><Link className="sm-text-btn" to={`/service/master?category_id=${row.id}`}>View services</Link><Link className="sm-text-btn" to={`/service/master/new?category_id=${row.id}`}>Add service</Link></>}<button className="sm-icon-btn" aria-label={`Edit ${row.name || row.variant_name}`} onClick={() => setEditor({ row })}><Pencil size={16} /></button>{!classification && <button className="sm-text-btn" onClick={() => void toggleStatus(row)}>{Number(row.status) === 1 ? 'Deactivate' : 'Activate'}</button>}{!classification && <button className="sm-icon-btn" aria-label={`Delete ${row.name || row.variant_name}`} title="Delete" onClick={() => void removeRow(row)}><Trash2 size={16} /></button>}</div></td></tr>)}</tbody></table>{!data.rows.length && <EmptyState title={`No ${kind} found`} description={classification ? 'There are no unclassified records in this section.' : 'Add a record or adjust your filters.'} />}</div><Pagination page={page} total={data.total} limit={20} onChange={setPage} /></>}
    </section>
    {editor && <CatalogueEditor key={`${kind}-${editor.row?.id || 'new'}`} kind={kind} row={editor.row} categories={categories} services={services} classification={classification} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); setNotice(`Catalogue saved at ${new Date().toLocaleTimeString()}`); void load(); }} />}
    {preview && <Drawer title="Service preview" onClose={() => setPreview(null)}><div className="sm-form"><h3>{preview.name || preview.variant_name}</h3>{assetUrl(preview.icon || preview.service_image || preview.image_url) && <img className="sm-image-preview" src={assetUrl(preview.icon || preview.service_image || preview.image_url)} alt="Service" />}<StatusBadge status={Number(preview.status)} /><p>{preview.description || preview.short_description || 'No description provided.'}</p>{preview.price != null && <strong>{inr(preview.price)}</strong>}<p className="sm-help">Catalogue preview. Offers, checkout eligibility and customer pricing are resolved by the existing customer APIs.</p></div></Drawer>}
  </div>;
}
function CatalogueEditor({ kind, row, categories, services, classification, onClose, onSaved }: { kind: Kind; row: CatalogueRow | null; categories: CatalogueRow[]; services: CatalogueRow[]; classification: boolean; onClose: () => void; onSaved: () => void }) {
  const [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState(''), [image, setImage] = useState('');
  useEffect(() => () => { if (image) URL.revokeObjectURL(image); }, [image]);
  // Image choice: keep the saved image, reuse the parent service's image (variants), or upload a new one.
  const [imageMode, setImageMode] = useState<'keep' | 'service' | 'upload'>(row ? 'keep' : 'upload');
  const [parentId, setParentId] = useState<number | null>(row?.service_id ?? null);
  const currentImage = assetUrl(kind === 'categories' ? row?.icon : kind === 'services' ? row?.service_image : row?.image_url);
  const serviceImage = kind === 'variants' ? assetUrl(row?.parent_service_image || services.find(item => item.id === parentId)?.service_image) : '';
  const shownImage = imageMode === 'upload' ? image : imageMode === 'service' ? serviceImage : currentImage;
  const imageCaption = imageMode === 'upload' ? (image ? 'New image (saved when you click Save)' : '') : imageMode === 'service' ? 'Service image' : currentImage ? 'Current image' : '';
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const body = new FormData(event.currentTarget);
    if (row) body.set('version', row.version);
    if (classification) body.set('classify','in_house');
    try { if (row) await api.patch(`${workspaceApi}/catalog/${kind}/${row.id}`, body); else await api.post(`${workspaceApi}/catalog/${kind}`, body); onSaved(); } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  return <Drawer title={`${classification ? 'Classify' : row ? 'Edit' : 'Add'} ${kind === 'categories' ? 'category' : kind === 'services' ? 'service' : 'variant'}`} onClose={onClose} dirty={dirty && !saving}><form className="sm-form" onSubmit={event => void submit(event)} onChange={() => setDirty(true)}>
    <label>{kind === 'variants' ? 'Variant name' : 'Name'}<input autoFocus name={kind === 'variants' ? 'variant_name' : 'name'} required maxLength={kind === 'categories' ? 100 : 255} defaultValue={row?.name || row?.variant_name} /></label>
    {kind !== 'categories' && <label>{kind === 'services' ? 'Category' : 'Parent service'}<select name={kind === 'services' ? 'category_id' : 'service_id'} required defaultValue={row?.category_id || row?.service_id || ''} onChange={event => { if (kind === 'variants') setParentId(Number(event.target.value) || null); }}><option value="">Select…</option>{(kind === 'services' ? categories : services).filter(item => kind !== 'variants' || !row || item.id === row.service_id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    {kind === 'variants' && <label>Display title<input name="title" required maxLength={255} defaultValue={row?.title} /></label>}
    <label>Description<textarea name={kind === 'variants' ? 'short_description' : 'description'} rows={4} maxLength={kind === 'services' ? 20000 : 5000} defaultValue={row?.description || row?.short_description} /></label>
    {!row && kind !== 'categories' && <label>{kind === 'services' ? 'Legacy service base price (variant prices drive checkout)' : 'Initial selling price (INR)'}<input name="price" type="number" min="0" max="99999999.99" step="0.01" required defaultValue="0" /></label>}
    {row && kind !== 'categories' && <p className="sm-help">{serviceMasterPath(kind === 'services' ? row.id : row.service_id, '?section=pricing') ? <>Change prices, GST and rewards in <Link to={serviceMasterPath(kind === 'services' ? row.id : row.service_id, '?section=pricing')!}>Service Master → Pricing, GST &amp; Rewards</Link>, which records pricing history.</> : null} {kind === 'services' && <Link to={`/service/documents/${row.id}`}>Manage document requirements</Link>}</p>}
    {kind === 'services' && <><label>Estimated processing days<input name="estimated_days" type="text" maxLength={100} placeholder="e.g. 5 or 2-7 days" defaultValue={row?.estimated_days ?? ''} /></label><label>Featured<select name="is_featured" defaultValue={row?.is_featured || 0}><option value="0">No</option><option value="1">Yes</option></select></label></>}
    {kind === 'categories' && !row && <p className="sm-help">New categories are added at the end. Change the order with the arrows in the category list.</p>}
    <label>Status<select name="status" defaultValue={row?.status ?? 1}><option value="1">Active</option><option value="0">Inactive</option></select></label>
    <fieldset className="sm-image-field"><legend>Image</legend>
      {(row || kind === 'variants') && <div className="sm-segmented" role="radiogroup" aria-label="Image source">
        {row && <label><input type="radio" name="image_mode" checked={imageMode === 'keep'} onChange={() => setImageMode('keep')} />Keep current</label>}
        {kind === 'variants' && <label title={serviceImage ? '' : 'The selected service has no image yet'}><input type="radio" name="image_mode" disabled={!serviceImage} checked={imageMode === 'service'} onChange={() => setImageMode('service')} />Use service image</label>}
        <label><input type="radio" name="image_mode" checked={imageMode === 'upload'} onChange={() => setImageMode('upload')} />Upload new image</label>
      </div>}
      {imageMode === 'service' && <input type="hidden" name="use_service_image" value="1" />}
      {imageMode === 'upload' && <label className="sm-file">PNG, JPEG or WebP, up to 5 MB<input name="image" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { const file = event.target.files?.[0]; if (file && file.size > 5 * 1024 * 1024) { event.target.value = ''; setError('Choose an image smaller than 5 MB.'); return; } setImage(file ? URL.createObjectURL(file) : ''); }} /></label>}
      {shownImage ? <figure className="sm-image-figure"><img className="sm-image-preview" src={shownImage} alt={imageCaption} /><figcaption>{imageCaption}</figcaption></figure> : <p className="sm-help">{imageMode === 'keep' ? 'No image saved yet.' : 'No image selected.'}</p>}
    </fieldset>
    {classification && <label className="sm-checkbox"><input type="checkbox" required />I confirm this record belongs to In-House Services.</label>}
    <input type="hidden" name="reason" value={`${row ? 'Edited' : 'Added'} from Service dashboard`} />
    {error && <ErrorState message={error} />}
    <footer><button type="button" className="sm-btn" disabled={saving} onClick={() => { if (!dirty || window.confirm('Discard unsaved changes?')) onClose(); }}>Cancel</button><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Saving…' : classification ? 'Confirm classification' : 'Save changes'}</button></footer>
  </form></Drawer>;
}
