import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, CheckCircle2, Eye, GripVertical, History, Pencil, Plus, RefreshCw, Save, Search, Send, Trash2, Undo2, Upload } from 'lucide-react';
import { api } from '../../../../common/api/api';
import { dateLabel, inr, workspaceError } from '../shared/workspaceApi';
import { ConflictNotice, Drawer, EmptyState, ErrorState, LoadingState, PageHeader, RefreshStatus, StatusBadge } from '../shared/WorkspaceUI';
import { useServiceRead } from '../shared/serviceRefresh';
import {
  assetPreview, cmsContent, discardHomeDraft, getHomeConfig, homeApi, homeVersions, listBanners, previewHome, publishHome, restoreHomeVersion, saveHomeDraft, searchHome, uploadHomeMedia, validateHomeDraft,
  type Banner, type HomeConfig, type HomeItem, type HomeSection, type ItemType, type PickerRow, type PreviewResult, type SectionDef, type Snapshot,
} from './homeApi';

export const HOME_TABS = [
  { key: 'layout', label: 'Home Layout & Preview' },
  { key: 'banners', label: 'Main Banners', section: 'home_banners' },
  { key: 'explore', label: 'Explore Services', section: 'explore_services' },
  { key: 'quick-picks', label: 'Quick Picks', section: 'quick_services' },
  { key: 'most-booked', label: 'Most Booked Services', section: 'popular_services' },
  { key: 'popular-offers', label: 'Popular Offers', section: 'popular_offers' },
  { key: 'promotions', label: 'Promotional Placements' },
] as const;
type Labels = Record<string, { name: string; live: boolean; image_url?: string | null; status?: string }>;
const refKey = (item: HomeItem) => {
  const field = { banner: 'banner_id', category: 'category_id', service: 'service_id', variant: 'variant_id', bundle: 'bundle_id', campaign: 'campaign_id' }[item.item_type] as keyof HomeItem;
  return `${item.item_type}:${item[field]}`;
};
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const move = <T,>(list: T[], from: number, to: number) => { const next = [...list]; const [item] = next.splice(from, 1); next.splice(to, 0, item); return next; };

export default function HomeScreenPage() {
  const { tab = 'layout' } = useParams();
  const [config, setConfig] = useState<HomeConfig | null>(null), [snapshot, setSnapshot] = useState<Snapshot | null>(null), [token, setToken] = useState<string | undefined>();
  const [labels, setLabels] = useState<Labels>({}), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [preview, setPreview] = useState<PreviewResult | null>(null), [previewOpen, setPreviewOpen] = useState(false);
  const [dialog, setDialog] = useState<null | 'publish' | 'discard' | 'history'>(null);
  // The layout refreshes after confirmed saves, publishes and restores (here or elsewhere).
  // Refreshed data replaces the editor only while it has no unsaved changes; a refresh
  // never saves or publishes anything.
  const query = useServiceRead('home', 'config', () => getHomeConfig());
  const latest = query.data;
  const apply = (data: HomeConfig) => {
    setConfig(data); setLabels(current => ({ ...current, ...((data as HomeConfig & { labels: Labels }).labels || {}) }));
    // Nothing published and no draft: start from what the app shows today, ready to save.
    const fromBaseline = !data.draft && !data.published && Boolean(data.baseline?.sections.length);
    setSnapshot(clone(data.draft?.snapshot || data.published?.snapshot || data.baseline || { sections: [] })); setToken(data.draft?.token); setDirty(fromBaseline);
  };
  if (latest && latest !== config && !dirty) apply(latest);
  const changedElsewhere = dirty && Boolean(latest && config) && latest !== config && (latest!.draft?.token !== config!.draft?.token || latest!.published?.version_no !== config!.published?.version_no);
  const load = async () => { setError(''); await query.refetch({ cancelRefetch: false }); };
  useEffect(() => { if (!dirty) return; const guard = (event: BeforeUnloadEvent) => event.preventDefault(); window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard); }, [dirty]);

  const update = (next: Snapshot) => { setSnapshot(next); setDirty(true); setPreview(null); };
  const updateSection = (key: string, change: (section: HomeSection) => HomeSection) => snapshot && update({ sections: snapshot.sections.map(section => section.section_key === key ? change(clone(section)) : section) });
  const addLabel = (key: string, value: Labels[string]) => setLabels(current => ({ ...current, [key]: value }));
  const save = async (): Promise<boolean> => {
    if (!snapshot) return false; setBusy(true); setError('');
    try { const saved = await saveHomeDraft({ sections: snapshot.sections.map((section, index) => ({ ...section, sort_order: index })) }, token); setToken(saved.token); setSnapshot(saved.snapshot); setDirty(false); setNotice('Draft saved. Customers still see the published layout.'); await load(); return true; }
    catch (err) { setError(workspaceError(err)); return false; } finally { setBusy(false); }
  };
  const runPreview = async (state: 'draft' | 'published' = 'draft') => {
    if (dirty && state === 'draft' && !(await save())) return;
    setBusy(true); try { setPreview(await previewHome(state)); setPreviewOpen(true); } catch (err) { setError(workspaceError(err)); } finally { setBusy(false); }
  };
  const validate = async () => { if (dirty && !(await save())) return; setBusy(true); try { const result = await validateHomeDraft(); setNotice(result.errors.length ? `Fix before publishing: ${result.errors.join(' ')}` : result.warnings.length ? `Ready to publish. Notes: ${result.warnings.join(' ')}` : 'The draft is valid and ready to publish.'); } catch (err) { setError(workspaceError(err)); } finally { setBusy(false); } };

  if (!HOME_TABS.some(item => item.key === tab)) return <Navigate to="/service/home/layout" replace />;
  if (!config && query.isPending) return <div className="sm-workspace"><LoadingState /></div>;
  if (!config || !snapshot) return <div className="sm-workspace"><ErrorState message={error || (query.error ? workspaceError(query.error) : 'Home configuration unavailable.')} retry={() => void load()} /></div>;
  const current = HOME_TABS.find(item => item.key === tab)!;
  const hasDraft = Boolean(config.draft) || dirty;

  return <div className="sm-workspace">
    <PageHeader eyebrow="Home Screen Management" title={current.label} description={`Published version ${config.published?.version_no ?? '—'}${config.published ? ` · ${dateLabel(config.published.published_at)}` : ''}. ${hasDraft ? 'You are editing a draft; customers see the published layout until you publish.' : 'No unpublished changes.'}`}>
      <button className="sm-btn" disabled={busy} onClick={() => setDialog('history')}><History size={15} />History</button>
      <button className="sm-btn" disabled={busy} onClick={() => void runPreview('draft')}><Eye size={15} />Preview</button>
      <button className="sm-btn" disabled={busy || !dirty} onClick={() => void save()}><Save size={15} />Save draft</button>
      <button className="sm-btn" disabled={busy || !hasDraft} onClick={() => void validate()}><CheckCircle2 size={15} />Validate</button>
      {hasDraft && <button className="sm-btn" disabled={busy} onClick={() => setDialog('discard')}><Undo2 size={15} />Discard draft</button>}
      <button className="sm-btn sm-primary" disabled={busy || !hasDraft} onClick={() => setDialog('publish')}><Send size={15} />Publish changes</button>
    </PageHeader>
    <RefreshStatus fetching={query.isFetching} updatedAt={query.dataUpdatedAt} error={query.isRefetchError} retry={() => void load()} />
    {changedElsewhere && <ConflictNotice message="The Home layout has been updated elsewhere. Review the latest version before saving." onReview={() => { if (window.confirm('Discard your unsaved layout changes and load the latest version?')) apply(latest!); }} />}
    <nav className="sm-tabs" aria-label="Home screen sections">{HOME_TABS.map(item => <Link key={item.key} to={`/service/home/${item.key}`} className={item.key === tab ? 'sm-tab-active' : ''} aria-current={item.key === tab ? 'page' : undefined}>{item.label}</Link>)}</nav>
    {!config.published && <div className="sm-notice" role="status">
      No home layout has been published yet, so the app still shows its built-in home screen and ignores the order set here. {config.baseline ? `The current app home has ${config.baseline.sections.length} sections; ` : ''}save it as a draft, check the preview, then publish to put this screen in control.
      {config.baseline && config.draft && <> <button className="sm-text-btn" disabled={busy} onClick={() => { if (window.confirm('Replace the current draft with the sections the app shows today?')) update(clone(config.baseline!)); }}>Start the draft from the current app home</button></>}
    </div>}
    {dirty && <div className="sm-notice" role="status">Unsaved changes. Save the draft before leaving this page.</div>}
    {notice && <p className="sm-notice" role="status">{notice}</p>}
    {error && <ErrorState message={error} />}
    <div className={previewOpen ? 'shm-split' : undefined}>
      <div>
        {tab === 'layout' && <LayoutTab config={config} snapshot={snapshot} onChange={update} />}
        {tab === 'banners' && <BannersTab config={config} snapshot={snapshot} labels={labels} onSection={change => updateSection('home_banners', change)} onAdd={() => update({ sections: [...snapshot.sections, newSection('home_banners', config.registry.home_banners, snapshot.sections.length)] })} addLabel={addLabel} onNotice={setNotice} />}
        {'section' in current && current.key !== 'banners' && <SectionItemsTab def={config.registry[current.section]} section={snapshot.sections.find(section => section.section_key === current.section)} labels={labels} addLabel={addLabel} onChange={change => updateSection(current.section, change)} onAdd={() => update({ sections: [...snapshot.sections, newSection(current.section, config.registry[current.section], snapshot.sections.length)] })} />}
        {tab === 'promotions' && <PromotionsTab config={config} snapshot={snapshot} onChange={update} />}
      </div>
      {previewOpen && <PreviewPanel preview={preview} onClose={() => setPreviewOpen(false)} onRefresh={state => void runPreview(state)} />}
    </div>
    {dialog === 'publish' && <PublishDialog dirty={dirty} save={save} token={token} onClose={() => setDialog(null)} onDone={message => { setDialog(null); setNotice(message); void load(); }} />}
    {dialog === 'discard' && <ReasonDialog title="Discard draft" action="Discard draft" description="Removes all unpublished changes. The published layout stays live." onClose={() => setDialog(null)} onSubmit={async reason => { await discardHomeDraft(reason); setDialog(null); setNotice('Draft discarded.'); await load(); }} />}
    {dialog === 'history' && <HistoryDrawer hasDraft={Boolean(config.draft)} onClose={() => setDialog(null)} onRestored={message => { setDialog(null); setNotice(message); void load(); }} />}
  </div>;
}

function newSection(key: string, def: SectionDef, order: number): HomeSection {
  return { section_key: key, title: def.label, is_active: 0, sort_order: order, source_type: def.sources[0], show_see_all: 0, max_items: def.default_max ?? null, items: [] };
}

// ------------------------------------------------------------------ reorder list
function ReorderList<T>({ rows, render, onReorder, label }: { rows: T[]; render: (row: T, index: number) => ReactNode; onReorder: (rows: T[]) => void; label: (row: T) => string }) {
  const dragFrom = useRef<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const drop = (event: DragEvent, index: number) => { event.preventDefault(); if (dragFrom.current !== null && dragFrom.current !== index) onReorder(move(rows, dragFrom.current, index)); dragFrom.current = null; setOver(null); };
  return <ol className="shm-list">{rows.map((row, index) => <li key={index} draggable onDragStart={() => { dragFrom.current = index; }} onDragOver={event => { event.preventDefault(); setOver(index); }} onDragLeave={() => setOver(null)} onDrop={event => drop(event, index)} className={over === index ? 'shm-drop' : undefined}>
    <span className="shm-handle" aria-hidden="true"><GripVertical size={16} /></span>
    <div className="shm-row">{render(row, index)}</div>
    <div className="shm-move">
      <button type="button" className="sm-icon-btn" aria-label={`Move ${label(row)} up`} disabled={index === 0} onClick={() => onReorder(move(rows, index, index - 1))}><ArrowUp size={15} /></button>
      <button type="button" className="sm-icon-btn" aria-label={`Move ${label(row)} down`} disabled={index === rows.length - 1} onClick={() => onReorder(move(rows, index, index + 1))}><ArrowDown size={15} /></button>
    </div>
  </li>)}</ol>;
}

// ------------------------------------------------------------------ layout tab
function LayoutTab({ config, snapshot, onChange }: { config: HomeConfig; snapshot: Snapshot; onChange: (snapshot: Snapshot) => void }) {
  const [editing, setEditing] = useState<HomeSection | null>(null), [adding, setAdding] = useState(false);
  const home = snapshot.sections.filter(section => config.registry[section.section_key]?.placement === 'home');
  const other = snapshot.sections.filter(section => config.registry[section.section_key]?.placement !== 'home');
  const missing = Object.entries(config.registry).filter(([key]) => !snapshot.sections.some(section => section.section_key === key));
  const reorder = (rows: HomeSection[]) => onChange({ sections: [...rows, ...other].map((section, index) => ({ ...section, sort_order: index })) });
  const replace = (next: HomeSection) => onChange({ sections: snapshot.sections.map(section => section.section_key === next.section_key ? next : section) });
  return <section className="sm-panel">
    <div className="sm-toolbar"><div><strong>Section order</strong><small> Drag rows or use the arrows. The order applies to app versions that read the published layout; installed apps keep their built-in order and read each section by key.</small></div>
      <button className="sm-btn" disabled={!missing.length} onClick={() => setAdding(true)}><Plus size={15} />Add section</button></div>
    <ReorderList rows={home} label={row => row.title} onReorder={reorder} render={section => { const def = config.registry[section.section_key]; return <div className="shm-section-row">
      <div><strong>{section.title}</strong><small>{def.label} · <code>{section.section_key}</code> · {def.renderer}{def.legacy ? ' · used by installed apps' : ''}</small></div>
      <div><small>{def.sources.includes('cms') ? 'Vendor Manager CMS content' : section.source_type === 'all_active' ? 'All active items' : section.source_type === 'auto_ranked' ? 'Automatic ranking' : `${section.items.length} items`}{section.max_items ? ` · shows ${section.max_items}` : ''}{Number(section.show_see_all) ? ' · See All' : ''}{section.start_at || section.end_at ? ' · scheduled' : ''}</small></div>
      <label className="sm-checkbox"><input type="checkbox" checked={Number(section.is_active) === 1} onChange={event => replace({ ...section, is_active: event.target.checked ? 1 : 0 })} />Visible</label>
      <button className="sm-btn" onClick={() => setEditing(section)}><Pencil size={14} />Edit</button>
    </div>; }} />
    {other.length > 0 && <><h4 className="shm-subhead">Other app placements</h4>{other.map(section => <div key={section.section_key} className="shm-section-row shm-static"><div><strong>{section.title}</strong><small>{config.registry[section.section_key].label} · shown outside the home screen</small></div><label className="sm-checkbox"><input type="checkbox" checked={Number(section.is_active) === 1} onChange={event => replace({ ...section, is_active: event.target.checked ? 1 : 0 })} />Visible</label><button className="sm-btn" onClick={() => setEditing(section)}><Pencil size={14} />Edit</button></div>)}</>}
    {editing && <SectionDrawer def={config.registry[editing.section_key]} section={editing} orderStatuses={config.order_statuses} onClose={() => setEditing(null)} onSave={next => { replace(next); setEditing(null); }} />}
    {adding && <Drawer title="Add section" onClose={() => setAdding(false)}><div className="sm-form"><p className="sm-help">Only section types the mobile app can render are available. New sections start hidden.</p>{missing.map(([key, def]) => <button key={key} className="sm-btn" onClick={() => { onChange({ sections: [...snapshot.sections, newSection(key, def, snapshot.sections.length)] }); setAdding(false); }}><Plus size={14} />{def.label} <small>({def.renderer})</small></button>)}</div></Drawer>}
  </section>;
}

function SectionDrawer({ def, section, orderStatuses, onClose, onSave }: { def: SectionDef; section: HomeSection; orderStatuses: string[]; onClose: () => void; onSave: (section: HomeSection) => void }) {
  const [draft, setDraft] = useState<HomeSection>(clone(section));
  const set = (patch: Partial<HomeSection>) => setDraft(current => ({ ...current, ...patch }));
  const ranking = draft.layout_config || {};
  return <Drawer title={`Edit ${def.label}`} onClose={onClose}><form className="sm-form" onSubmit={(event: FormEvent) => { event.preventDefault(); onSave(draft); }}>
    <label>Title<input required maxLength={255} value={draft.title} onChange={event => set({ title: event.target.value })} /></label>
    <label>Subtitle (optional)<input maxLength={255} value={draft.subtitle || ''} onChange={event => set({ subtitle: event.target.value || null })} /></label>
    <p className="sm-help">Key <code>{draft.section_key}</code> · renderer <code>{def.renderer}</code>{def.columns ? ` · ${def.columns} per row` : ''}{def.aspect_ratio ? ` · artwork ${def.aspect_ratio}` : ''}</p>
    {def.sources.length > 1 && <label>Content source<select value={draft.source_type} onChange={event => set({ source_type: event.target.value as HomeSection['source_type'] })}>{def.sources.map(source => <option key={source} value={source}>{{ manual: 'Manual selection', auto_ranked: 'Automatic ranking (real paid bookings)', all_active: 'All active items', cms: 'Vendor Manager CMS' }[source]}</option>)}</select></label>}
    {draft.source_type === 'auto_ranked' && <fieldset><legend>Automatic ranking</legend>
      <label>Period<select value={ranking.days || 30} onChange={event => set({ layout_config: { ...ranking, days: Number(event.target.value) } })}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select></label>
      <label>Number of services<input type="number" min={1} max={def.max_items} value={ranking.limit || 6} onChange={event => set({ layout_config: { ...ranking, limit: Number(event.target.value) } })} /></label>
      <fieldset><legend>Count orders with status</legend>{orderStatuses.map(status => <label key={status} className="sm-checkbox"><input type="checkbox" checked={(ranking.order_statuses || orderStatuses).includes(status)} onChange={event => { const list = new Set(ranking.order_statuses || orderStatuses); if (event.target.checked) list.add(status); else list.delete(status); set({ layout_config: { ...ranking, order_statuses: [...list] } }); }} />{status.replaceAll('_', ' ')}</label>)}</fieldset>
      <label>Excluded service IDs (comma separated)<input value={(ranking.excluded_service_ids || []).join(',')} onChange={event => set({ layout_config: { ...ranking, excluded_service_ids: event.target.value.split(',').map(Number).filter(Boolean) } })} /></label>
      <p className="sm-help">Only paid orders count; cancelled, failed and unpaid orders are excluded. Manually selected items are pinned first.</p>
    </fieldset>}
    {def.column_options && <label>Items per row<select value={ranking.columns || def.columns} onChange={event => set({ layout_config: { ...ranking, columns: Number(event.target.value) } })}>{def.column_options.map(n => <option key={n} value={n}>{n} columns</option>)}</select></label>}
    <label>Maximum visible items (1–{def.max_items})<input type="number" min={1} max={def.max_items} value={draft.max_items ?? ''} placeholder={String(def.default_max ?? def.max_items)} onChange={event => set({ max_items: event.target.value ? Number(event.target.value) : null })} /></label>
    {!def.sources.includes('cms') && <><label className="sm-checkbox"><input type="checkbox" checked={Number(draft.show_see_all) === 1} onChange={event => set({ show_see_all: event.target.checked ? 1 : 0 })} />Show See All</label>
      {Number(draft.show_see_all) === 1 && <p className="sm-help">See All opens every eligible item in this section (<code>GET /v1/service/home/sections/{draft.section_key}</code>).</p>}</>}
    <label>Show from (optional)<input type="datetime-local" value={(draft.start_at || '').slice(0, 16)} onChange={event => set({ start_at: event.target.value || null })} /></label>
    <label>Show until (optional)<input type="datetime-local" value={(draft.end_at || '').slice(0, 16)} onChange={event => set({ end_at: event.target.value || null })} /></label>
    <label className="sm-checkbox"><input type="checkbox" checked={Number(draft.is_active) === 1} onChange={event => set({ is_active: event.target.checked ? 1 : 0 })} />Visible</label>
    <footer><button type="button" className="sm-btn" onClick={onClose}>Cancel</button><button className="sm-btn sm-primary">Apply to draft</button></footer>
  </form></Drawer>;
}

// ------------------------------------------------------------------ section items
function SectionItemsTab({ def, section, labels, addLabel, onChange, onAdd }: { def: SectionDef; section?: HomeSection; labels: Labels; addLabel: (key: string, value: Labels[string]) => void; onChange: (change: (section: HomeSection) => HomeSection) => void; onAdd: () => void }) {
  const [picker, setPicker] = useState(false), [editing, setEditing] = useState<number | null>(null), [sectionEdit, setSectionEdit] = useState(false);
  if (!section) return <section className="sm-panel"><EmptyState title={`${def.label} is not in the layout`} description="Add the section to start configuring it." /><button className="sm-btn sm-primary" onClick={onAdd}><Plus size={15} />Add {def.label}</button></section>;
  const usesItems = section.source_type === 'manual' || section.source_type === 'auto_ranked';
  return <section className="sm-panel">
    <div className="sm-toolbar"><div><strong>{section.title}</strong> <StatusBadge status={Number(section.is_active) === 1 ? 'Active' : 'Inactive'} /><small> {def.image_hint || ''} {def.columns ? `${def.columns} items per row.` : ''} Prices come from Service Master pricing and are never edited here.</small></div>
      <div className="sm-actions"><button className="sm-btn" onClick={() => setSectionEdit(true)}><Pencil size={14} />Section settings</button>{usesItems && <button className="sm-btn sm-primary" onClick={() => setPicker(true)}><Plus size={15} />Add item</button>}</div></div>
    {section.source_type === 'all_active' && <div className="sm-notice">Showing every active bundle automatically. Switch the source to manual selection in Section settings to choose and order specific bundles.</div>}
    {section.source_type === 'auto_ranked' && <div className="sm-notice">Automatic ranking by real paid bookings ({section.layout_config?.days || 30} days). Items below are pinned to the top.</div>}
    {usesItems && (section.items.length ? <ReorderList rows={section.items} label={item => labels[refKey(item)]?.name || refKey(item)} onReorder={items => onChange(current => ({ ...current, items }))} render={(item, index) => {
      const info = labels[refKey(item)];
      return <div className="shm-item-row">
        <span className="shm-thumb" style={{ background: item.background_color || undefined }}>{assetPreview(item.image_url) || info?.image_url ? <img src={assetPreview(item.image_url) || info?.image_url || undefined} alt="" /> : null}</span>
        <div><strong>{item.display_name || info?.name || refKey(item)}</strong><small>{item.item_type}{item.display_name && info ? ` · ${info.name}` : ''}{item.start_at || item.end_at ? ' · scheduled' : ''}</small>{info && !info.live && <small className="sm-error-text">Not live — hidden from customers until it is published or activated.</small>}</div>
        <label className="sm-checkbox"><input type="checkbox" checked={Number(item.is_active) === 1} onChange={event => onChange(current => ({ ...current, items: current.items.map((row, i) => i === index ? { ...row, is_active: event.target.checked ? 1 : 0 } : row) }))} />Active</label>
        <button className="sm-icon-btn" aria-label="Edit item" onClick={() => setEditing(index)}><Pencil size={15} /></button>
        <button className="sm-icon-btn" aria-label="Remove item" onClick={() => onChange(current => ({ ...current, items: current.items.filter((_, i) => i !== index) }))}><Trash2 size={15} /></button>
      </div>; }} /> : <EmptyState title="No items yet" description="Add items. Empty sections are omitted from the app." />)}
    {picker && <Picker types={def.item_types} existing={section.items.map(refKey)} onClose={() => setPicker(false)} onPick={(item, label) => { addLabel(refKey(item), label); onChange(current => ({ ...current, items: [...current.items, item] })); }} />}
    {editing !== null && <ItemDrawer def={def} item={section.items[editing]} name={labels[refKey(section.items[editing])]?.name} onClose={() => setEditing(null)} onSave={next => { onChange(current => ({ ...current, items: current.items.map((row, i) => i === editing ? next : row) })); setEditing(null); }} />}
    {sectionEdit && <SectionDrawer def={def} section={section} orderStatuses={['payment_done', 'documents_pending', 'documents_uploaded', 'in_progress', 'completed']} onClose={() => setSectionEdit(false)} onSave={next => { onChange(() => next); setSectionEdit(false); }} />}
  </section>;
}

function Picker({ types, existing, onPick, onClose }: { types: ItemType[]; existing: string[]; onPick: (item: HomeItem, label: Labels[string]) => void; onClose: () => void }) {
  const kinds = types.filter(type => type !== 'variant' && type !== 'banner') as ('category' | 'service' | 'bundle' | 'campaign')[];
  const [kind, setKind] = useState(types.includes('banner') ? 'banner' : kinds[0]), [query, setQuery] = useState(''), [rows, setRows] = useState<PickerRow[]>([]), [banners, setBanners] = useState<Banner[]>([]);
  const [service, setService] = useState<PickerRow | null>(null), [variants, setVariants] = useState<PickerRow[]>([]), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (kind === 'banner') void listBanners().then(list => { if (active) setBanners(list.filter(b => b.title.toLowerCase().includes(query.toLowerCase()))); }).catch(err => setError(workspaceError(err)));
      else void searchHome(kind === 'category' ? 'categories' : `${kind}s` as 'services' | 'bundles' | 'campaigns', { q: query }).then(list => { if (active) setRows(list); }).catch(err => setError(workspaceError(err)));
    }, 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [kind, query]);
  const pickService = async (row: PickerRow) => { setService(row); if (types.includes('variant')) { try { setVariants(await searchHome('variants', { service_id: row.id })); } catch (err) { setError(workspaceError(err)); } } };
  const add = (item: HomeItem, label: Labels[string]) => { if (existing.includes(`${item.item_type}:${item[`${item.item_type}_id` as keyof HomeItem]}`)) { setError('This item is already in the section.'); return; } onPick(item, label); setError(''); };
  return <Drawer title="Add item" onClose={onClose}><div className="sm-form">
    {(kinds.length + (types.includes('banner') ? 1 : 0)) > 1 && <label>Type<select value={kind} onChange={event => { setKind(event.target.value as typeof kind); setService(null); }}>{types.includes('banner') && <option value="banner">Banner</option>}{kinds.map(type => <option key={type} value={type}>{type}</option>)}</select></label>}
    <label className="sm-search"><Search size={16} /><input autoFocus placeholder={`Search ${kind}s…`} value={query} onChange={event => setQuery(event.target.value)} /></label>
    {error && <ErrorState message={error} />}
    {service ? <div><button className="sm-text-btn" onClick={() => setService(null)}>← Back to results</button><h4>{service.name}</h4>
      <button className="sm-btn" onClick={() => add({ item_type: 'service', service_id: service.id, is_active: 1 }, { name: service.name || '', live: Boolean(service.live), image_url: service.image_url })}>Use the service (lowest-priced live variant)</button>
      {variants.map(variant => <button key={variant.id} className="shm-pick" onClick={() => add({ item_type: 'variant', variant_id: variant.id, service_id: service.id, is_active: 1 }, { name: `${service.name} — ${variant.title}`, live: Boolean(service.live) && Number(variant.status) === 1, image_url: variant.image_url })}><span><strong>{variant.title}</strong><small>{variant.variant_code || variant.variant_name}</small></span>{Number(variant.status) === 1 && service.live ? <StatusBadge status="Active" /> : <small className="sm-error-text">Not live</small>}</button>)}
    </div> : kind === 'banner' ? banners.map(banner => <button key={banner.id} className="shm-pick" onClick={() => add({ item_type: 'banner', banner_id: banner.id, is_active: 1 }, { name: banner.title, live: banner.live, image_url: banner.image_public_url })}><img src={banner.image_public_url} alt="" className="shm-pick-banner" /><span><strong>{banner.title}</strong><small>{banner.redirect_type}</small></span><StatusBadge status={banner.publication_status} />{!banner.destination_valid && <small className="sm-error-text">Destination unavailable</small>}</button>)
      : rows.map(row => <button key={row.id} className="shm-pick" onClick={() => kind === 'service' ? void pickService(row) : add({ item_type: kind, [`${kind}_id`]: row.id, is_active: 1 } as HomeItem, { name: row.name || '', live: Boolean(row.live), image_url: row.image_url || row.icon_url })}>
        {(row.image_url || row.icon_url) ? <img src={row.image_url || row.icon_url || undefined} alt="" className="shm-pick-img" /> : <span className="shm-pick-img" />}
        <span><strong>{row.name}</strong><small>{[row.service_code, row.category_name, row.type, row.display_type, row.publication_status].filter(Boolean).join(' · ')}</small></span>
        {row.live ? <StatusBadge status="Active" /> : <small className="sm-error-text">Not live — stays hidden</small>}</button>)}
    {kind !== 'banner' && !rows.length && !service && <EmptyState title="No matches" />}
    <p className="sm-help">Draft or inactive items can be added in advance; customers only see them once they are live.</p>
  </div></Drawer>;
}

function ItemDrawer({ def, item, name, onSave, onClose }: { def: SectionDef; item: HomeItem; name?: string; onSave: (item: HomeItem) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<HomeItem>(clone(item)), [uploading, setUploading] = useState(false), [error, setError] = useState('');
  const set = (patch: Partial<HomeItem>) => setDraft(current => ({ ...current, ...patch }));
  const upload = async (file?: File) => { if (!file) return; setUploading(true); setError(''); try { const stored = await uploadHomeMedia(file, def.renderer === 'category_grid' || def.renderer === 'quick_picks_grid' ? 'icon' : 'artwork'); set({ image_url: stored.path }); } catch (err) { setError(workspaceError(err)); } finally { setUploading(false); } };
  const gradient = (draft.background_config || {}) as { type?: string; from?: string; to?: string };
  return <Drawer title={`Edit ${name || 'item'}`} onClose={onClose}><form className="sm-form" onSubmit={(event: FormEvent) => { event.preventDefault(); onSave(draft); }}>
    <label>Display name override<input maxLength={255} value={draft.display_name || ''} placeholder={name} onChange={event => set({ display_name: event.target.value || null })} /></label>
    {def.renderer !== 'category_grid' && def.renderer !== 'quick_picks_grid' && <label>Short subtitle<input maxLength={255} value={draft.subtitle || ''} onChange={event => set({ subtitle: event.target.value || null })} /></label>}
    <fieldset><legend>{def.renderer === 'category_grid' || def.renderer === 'quick_picks_grid' ? 'Icon' : 'Artwork'}</legend>
      {assetPreview(draft.image_url) && <img className="sm-image-preview" src={assetPreview(draft.image_url)} alt="" />}
      <label>Upload (PNG, JPEG or WebP, up to 5 MB)<input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading} onChange={event => void upload(event.target.files?.[0])} /></label>
      <p className="sm-help">{def.image_hint || 'Optional.'} Without an upload, the existing service, category or bundle image is used. Removing it here does not delete the shared image.</p>
      {draft.image_url && <button type="button" className="sm-text-btn" onClick={() => set({ image_url: null })}>Use the default image</button>}
    </fieldset>
    <label>Background colour<span className="shm-color"><input type="color" value={draft.background_color || '#F3E8FF'} onChange={event => set({ background_color: event.target.value.toUpperCase() })} /><input maxLength={9} value={draft.background_color || ''} placeholder="#F3E8FF" onChange={event => set({ background_color: event.target.value || null })} /></span></label>
    {def.renderer === 'service_offer_cards' && <fieldset><legend>Card background</legend>
      <label>Type<select value={gradient.type || 'solid'} onChange={event => set({ background_config: event.target.value === 'gradient' ? { type: 'gradient', from: gradient.from || '#FDE68A', to: gradient.to || '#F59E0B' } : null })}><option value="solid">Solid colour</option><option value="gradient">Gradient</option></select></label>
      {gradient.type === 'gradient' && <span className="shm-color"><input type="color" aria-label="Gradient start" value={gradient.from || '#FDE68A'} onChange={event => set({ background_config: { ...gradient, from: event.target.value } })} /><input type="color" aria-label="Gradient end" value={gradient.to || '#F59E0B'} onChange={event => set({ background_config: { ...gradient, to: event.target.value } })} /></span>}
    </fieldset>}
    {def.renderer !== 'category_grid' && <label>CTA label<input maxLength={60} value={draft.cta_text || ''} placeholder="Book Now / Enquire Now (automatic)" onChange={event => set({ cta_text: event.target.value || null })} /><small className="sm-help">Enquiry-only services always show Enquire Now.</small></label>}
    <label>Show from (optional)<input type="datetime-local" value={(draft.start_at || '').slice(0, 16)} onChange={event => set({ start_at: event.target.value || null })} /></label>
    <label>Show until (optional)<input type="datetime-local" value={(draft.end_at || '').slice(0, 16)} onChange={event => set({ end_at: event.target.value || null })} /></label>
    <label className="sm-checkbox"><input type="checkbox" checked={Number(draft.is_active) === 1} onChange={event => set({ is_active: event.target.checked ? 1 : 0 })} />Active</label>
    {error && <ErrorState message={error} />}
    <footer><button type="button" className="sm-btn" onClick={onClose}>Cancel</button><button className="sm-btn sm-primary" disabled={uploading}>Apply to draft</button></footer>
  </form></Drawer>;
}

// ------------------------------------------------------------------ banners
function BannersTab({ config, snapshot, labels, onSection, onAdd, addLabel, onNotice }: { config: HomeConfig; snapshot: Snapshot; labels: Labels; onSection: (change: (section: HomeSection) => HomeSection) => void; onAdd: () => void; addLabel: (key: string, value: Labels[string]) => void; onNotice: (message: string) => void }) {
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<Banner | null | 'new'>(null), [action, setAction] = useState<{ banner: Banner; action: 'publish' | 'unpublish' | 'archive' } | null>(null);
  const bannerQuery = useServiceRead('banners', status, () => listBanners(status || undefined), { keepPrevious: true });
  const banners: Banner[] = bannerQuery.data || [], loading = bannerQuery.isPending;
  const error = !bannerQuery.data && bannerQuery.error ? workspaceError(bannerQuery.error) : '';
  const load = () => bannerQuery.refetch({ cancelRefetch: false });
  const section = snapshot.sections.find(row => row.section_key === 'home_banners');
  const placed = new Set((section?.items || []).map(item => Number(item.banner_id)));
  return <>
    <SectionItemsTab def={config.registry.home_banners} section={section} labels={labels} addLabel={addLabel} onChange={onSection} onAdd={onAdd} />
    <section className="sm-panel">
      <div className="sm-toolbar"><div><strong>Banner library</strong><small> Artwork 1080 × 472 px (16:7). Publishing a banner makes it eligible; it appears in the app only when it is placed in Main Banners above and the layout is published.</small></div>
        <div className="sm-actions"><select aria-label="Banner status" value={status} onChange={event => setStatus(event.target.value)}><option value="">Draft and published</option><option value="published">Published</option><option value="draft">Draft</option><option value="archived">Archived</option></select><button className="sm-btn" onClick={() => void load()}><RefreshCw size={15} /></button><button className="sm-btn sm-primary" onClick={() => setEditing('new')}><Plus size={15} />New banner</button></div></div>
      {error ? <ErrorState message={error} retry={() => void load()} /> : loading ? <LoadingState /> : <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>Banner</th><th>Destination</th><th>Schedule</th><th>Status</th><th>Placed</th><th>Updated</th><th>Actions</th></tr></thead><tbody>
        {banners.map(banner => <tr key={banner.id}>
          <td><div className="sm-entity"><img src={banner.image_public_url} alt="" className="shm-banner-thumb" /><div><strong>{banner.title}</strong><small>{banner.subtitle || ''}{banner.cta_label ? ` · CTA ${banner.cta_label}` : ''}</small></div></div></td>
          <td>{banner.redirect_type.replace('_', ' ')} {banner.redirect_id ? `#${banner.redirect_id}` : banner.redirect_ids ? `(${banner.redirect_ids.length})` : banner.redirect_url || ''}{!banner.destination_valid && <small className="sm-error-text">Destination unavailable — banner is suppressed</small>}</td>
          <td><small>{banner.start_at ? dateLabel(banner.start_at) : 'Now'} → {banner.end_at ? dateLabel(banner.end_at) : 'No end'}</small></td>
          <td><StatusBadge status={banner.publication_status} />{banner.publication_status === 'published' && !banner.live && <small>Not showing (inactive, scheduled or invalid)</small>}</td>
          <td>{placed.has(banner.id) ? 'In Main Banners' : '—'}</td>
          <td><small>{dateLabel(banner.updated_at)}{banner.updated_by_name ? ` · ${banner.updated_by_name}` : ''}</small></td>
          <td><div className="sm-actions"><button className="sm-text-btn" onClick={() => setEditing(banner)}>Edit</button>
            {banner.publication_status !== 'published' && banner.publication_status !== 'archived' && <button className="sm-text-btn" onClick={() => setAction({ banner, action: 'publish' })}>Publish</button>}
            {banner.publication_status === 'published' && <button className="sm-text-btn" onClick={() => setAction({ banner, action: 'unpublish' })}>Unpublish</button>}
            {banner.publication_status !== 'archived' && <button className="sm-text-btn" onClick={() => setAction({ banner, action: 'archive' })}>Archive</button>}</div></td>
        </tr>)}</tbody></table>{!banners.length && <EmptyState title="No banners" />}</div>}
    </section>
    {editing && <BannerDrawer banner={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={message => { setEditing(null); onNotice(message); void load(); }} />}
    {action && <ReasonDialog title={`${action.action[0].toUpperCase()}${action.action.slice(1)} banner`} action={action.action} description={action.action === 'archive' ? 'Archived banners are hidden and kept for history. Images are not deleted.' : action.action === 'publish' ? 'The destination is checked before publishing.' : 'The banner stops showing immediately.'} onClose={() => setAction(null)} onSubmit={async reason => { await api.post(`${homeApi}/banners/${action.banner.id}/${action.action}`, { reason }); setAction(null); onNotice(`Banner ${action.action}ed.`); await load(); }} />}
  </>;
}

function BannerDrawer({ banner, onClose, onSaved }: { banner: Banner | null; onClose: () => void; onSaved: (message: string) => void }) {
  const [type, setType] = useState(banner?.redirect_type || 'service'), [targets, setTargets] = useState<PickerRow[]>([]), [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number[]>(banner?.redirect_ids || (banner?.redirect_id ? [banner.redirect_id] : [])), [saving, setSaving] = useState(false), [error, setError] = useState(''), [image, setImage] = useState<string | undefined>(banner?.image_public_url);
  const kind = useMemo(() => ({ service: 'services', services: 'services', variant: 'services', service_category: 'categories', bundle: 'bundles', campaign: 'campaigns' } as Record<string, 'services' | 'categories' | 'bundles' | 'campaigns'>)[type], [type]);
  const [variantService, setVariantService] = useState<number | null>(null);
  useEffect(() => { if (!kind) return; let active = true; const timer = window.setTimeout(() => { void searchHome(kind, { q: query }).then(rows => { if (active) setTargets(rows); }).catch(err => setError(workspaceError(err))); }, 200); return () => { active = false; window.clearTimeout(timer); }; }, [kind, query]);
  useEffect(() => { if (type === 'variant' && variantService) void searchHome('variants', { service_id: variantService }).then(setTargets).catch(err => setError(workspaceError(err))); }, [type, variantService]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setSaving(true); setError('');
    const body = new FormData(event.currentTarget);
    body.set('redirect_type', type);
    if (type === 'services') body.set('redirect_ids', selected.join(',')); else if (type !== 'external') body.set('redirect_id', String(selected[0] || ''));
    body.set('text_in_artwork', body.get('text_in_artwork') === 'on' ? '1' : '0'); body.set('is_active', body.get('is_active') === 'on' ? '1' : '0');
    for (const key of ['start_at', 'end_at']) { const value = body.get(key); body.set(key, value ? new Date(String(value)).toISOString() : ''); }
    try { if (banner) await api.patch(`${homeApi}/banners/${banner.id}`, body); else await api.post(`${homeApi}/banners`, body); onSaved(banner ? 'Banner updated.' : 'Banner created as a draft. Publish it, then place it in Main Banners.'); }
    catch (err) { setError(workspaceError(err)); } finally { setSaving(false); }
  };
  const toLocal = (value?: string | null) => value ? new Date(value).toISOString().slice(0, 16) : '';
  return <Drawer title={banner ? 'Edit banner' : 'New banner'} onClose={onClose}><form className="sm-form" onSubmit={event => void submit(event)}>
    {image && <img className="sm-image-preview shm-banner-preview" src={image} alt="Banner preview" />}
    <label>Artwork (1080 × 472 px, 16:7; at least 800 × 350){!banner && ' — required'}<input name="image" type="file" accept="image/png,image/jpeg,image/webp" required={!banner} onChange={event => { const file = event.target.files?.[0]; if (file) setImage(URL.createObjectURL(file)); }} /></label>
    <p className="sm-help">Keep important content inside the central 80%; the carousel crops slightly on narrow phones.</p>
    <label>Title<input name="title" required maxLength={255} defaultValue={banner?.title} /></label>
    <label>Subtitle<input name="subtitle" maxLength={255} defaultValue={banner?.subtitle || ''} /></label>
    <label>CTA label<input name="cta_label" maxLength={60} defaultValue={banner?.cta_label || ''} /></label>
    <label className="sm-checkbox"><input type="checkbox" name="text_in_artwork" defaultChecked={banner ? Number(banner.text_in_artwork) === 1 : true} />The artwork already shows the title and CTA (the app will not overlay text)</label>
    <label>Opens<select value={type} onChange={event => { setType(event.target.value); setSelected([]); setVariantService(null); }}><option value="service">A service</option><option value="variant">A specific variant</option><option value="services">Several services</option><option value="service_category">A service category</option><option value="bundle">A bundle</option><option value="campaign">A campaign</option><option value="external">An approved external link</option></select></label>
    {type === 'external' ? <label>External URL (https, approved domains only)<input name="redirect_url" type="url" required defaultValue={banner?.redirect_url || ''} /></label> : <fieldset><legend>Destination</legend>
      <label className="sm-search"><Search size={16} /><input placeholder="Search…" value={query} onChange={event => setQuery(event.target.value)} /></label>
      {type === 'variant' && variantService && <button type="button" className="sm-text-btn" onClick={() => setVariantService(null)}>← Choose another service</button>}
      <div className="shm-pick-list">{targets.map(row => { const isServiceStep = type === 'variant' && !variantService; const checked = !isServiceStep && selected.includes(row.id); return <button type="button" key={row.id} className={`shm-pick ${checked ? 'shm-picked' : ''}`} onClick={() => isServiceStep ? setVariantService(row.id) : setSelected(type === 'services' ? (checked ? selected.filter(id => id !== row.id) : [...selected, row.id]) : [row.id])}><span><strong>{row.name || row.title}</strong><small>{[row.variant_code, row.category_name, row.publication_status].filter(Boolean).join(' · ')}</small></span>{row.live === false || (row.status !== undefined && Number(row.status) === 0) ? <small className="sm-error-text">Not live</small> : checked ? <StatusBadge status="Active" /> : null}</button>; })}</div>
      <p className="sm-help">{selected.length ? `Selected: ${selected.join(', ')}` : 'Nothing selected.'} Banners pointing to unavailable destinations are hidden automatically.</p>
    </fieldset>}
    <label>Show from<input name="start_at" type="datetime-local" defaultValue={toLocal(banner?.start_at)} /></label>
    <label>Show until<input name="end_at" type="datetime-local" defaultValue={toLocal(banner?.end_at)} /></label>
    <label className="sm-checkbox"><input type="checkbox" name="is_active" defaultChecked={banner ? Number(banner.is_active) === 1 : true} />Active</label>
    <input type="hidden" name="reason" value="Banner saved from Service dashboard" />
    {error && <ErrorState message={error} />}
    <footer><button type="button" className="sm-btn" onClick={onClose}>Cancel</button><button className="sm-btn sm-primary" disabled={saving}><Upload size={15} />{saving ? 'Saving…' : 'Save banner'}</button></footer>
  </form></Drawer>;
}

// ------------------------------------------------------------------ promotions
function PromotionsTab({ config, snapshot, onChange }: { config: HomeConfig; snapshot: Snapshot; onChange: (snapshot: Snapshot) => void }) {
  const [cms, setCms] = useState<Awaited<ReturnType<typeof cmsContent>> | null>(null), [error, setError] = useState(''), [editing, setEditing] = useState<HomeSection | null>(null);
  useEffect(() => { void cmsContent().then(setCms).catch(err => setError(workspaceError(err))); }, []);
  const zones = Object.entries(config.registry).filter(([, def]) => def.cms_zone);
  const replace = (next: HomeSection) => onChange({ sections: snapshot.sections.some(row => row.section_key === next.section_key) ? snapshot.sections.map(row => row.section_key === next.section_key ? next : row) : [...snapshot.sections, next] });
  return <section className="sm-panel">
    <div className="sm-notice">Artwork, schedules, targeting and publishing for these placements belong to the Vendor Manager CMS. Here you control whether each placement appears on the Service home, its heading, position (Home Layout tab) and how many items show. Placements with no live CMS content are omitted from the app automatically.</div>
    {error && <ErrorState message={error} />}
    {zones.map(([key, def]) => {
      const section = snapshot.sections.find(row => row.section_key === key);
      const entries = (cms?.entries || []).filter(entry => entry.zone === def.cms_zone);
      const resolved = cms?.resolved_content_ids?.[def.cms_zone || ''];
      return <div key={key} className="shm-zone">
        <div className="sm-toolbar"><div><strong>{section?.title || def.label}</strong><small> zone <code>{def.cms_zone}</code> · {section ? (Number(section.is_active) ? 'visible' : 'hidden') : 'not in layout'} · {resolved ? `showing CMS entry #${resolved}` : 'no live CMS content right now'}</small></div>
          <button className="sm-btn" onClick={() => setEditing(section || newSection(key, def, snapshot.sections.length))}><Pencil size={14} />Placement settings</button></div>
        <div className="sm-table-wrap"><table className="sm-table"><thead><tr><th>CMS entry</th><th>Published</th><th>Schedule</th><th>Images</th><th>Owner</th></tr></thead><tbody>{entries.map(entry => <tr key={entry.content_id}><td>#{entry.content_id} {entry.title}{resolved === entry.content_id && <small>Live now</small>}</td><td>{Number(entry.is_published) ? 'Yes' : 'No'}</td><td><small>{entry.start_at ? dateLabel(entry.start_at) : '—'} → {entry.end_at ? dateLabel(entry.end_at) : '—'}</small></td><td>{entry.images}</td><td>{entry.created_by_name || 'Vendor Manager'}</td></tr>)}</tbody></table>{!entries.length && <EmptyState title="No CMS content for this zone" description="Vendor Managers create it in the CMS." />}</div>
      </div>;
    })}
    {editing && <SectionDrawer def={config.registry[editing.section_key]} section={editing} orderStatuses={config.order_statuses} onClose={() => setEditing(null)} onSave={next => { replace(next); setEditing(null); }} />}
  </section>;
}

// ------------------------------------------------------------------ preview
function PreviewPanel({ preview, onClose, onRefresh }: { preview: PreviewResult | null; onClose: () => void; onRefresh: (state: 'draft' | 'published') => void }) {
  return <aside className="shm-preview" aria-label="Mobile preview">
    <div className="sm-toolbar"><strong>Mobile preview · {preview?.state === 'published' ? `published v${preview.version_no}` : 'draft'}</strong><div className="sm-actions"><button className="sm-text-btn" onClick={() => onRefresh('draft')}>Draft</button><button className="sm-text-btn" onClick={() => onRefresh('published')}>Published</button><button className="sm-text-btn" onClick={onClose}>Close</button></div></div>
    {!preview ? <LoadingState /> : <>
      <div className="shm-phone">{preview.sections.map(section => <PreviewSection key={section.section_key} section={section} />)}{!preview.sections.length && <EmptyState title="Nothing to show" />}</div>
      {preview.errors.length > 0 && <ErrorState message={preview.errors.join(' ')} />}
      {(preview.warnings.length > 0 || preview.skipped.length > 0) && <details className="shm-diag"><summary>{preview.skipped.length} hidden items · {preview.warnings.length} notes</summary><ul>{preview.warnings.map((warning, i) => <li key={`w${i}`}>{warning}</li>)}{preview.skipped.map((skip, i) => <li key={`s${i}`}><code>{skip.section_key}</code>: {skip.reason}</li>)}</ul></details>}
      <p className="sm-help">Rendered from the same server response customers receive. Prices are calculated by Service Master pricing; "with coins" assumes enough reward balance.</p>
    </>}
  </aside>;
}
function PreviewSection({ section }: { section: PreviewResult['sections'][number] }) {
  const head = <div className="shm-p-head"><strong>{section.title}</strong>{section.see_all.enabled && <span>See All</span>}</div>;
  const price = (item: NonNullable<PreviewResult['sections'][number]['items']>[number]) => item.pricing?.enquiry_only ? <span className="shm-p-price">Enquire Now</span> : item.pricing?.from_price ? <span className="shm-p-price">From {inr(item.pricing.from_price)}</span> : item.pricing?.payable ? <span className="shm-p-price">{inr(item.pricing.payable)}{item.pricing.discount_percent ? <em> {item.pricing.discount_percent}% OFF</em> : null}</span> : null;
  if (section.content) { const content = section.content as { title?: string; images?: { image_url: string }[]; image_url?: string }; const image = content.images?.[0]?.image_url || content.image_url; return <div className="shm-p-section">{image ? <img className="shm-p-banner" src={image} alt={content.title || ''} /> : <div className="shm-p-cms">{content.title}</div>}</div>; }
  const items = section.items || [];
  switch (section.renderer) {
    case 'banner_carousel': return <div className="shm-p-section"><div className="shm-p-carousel">{items.map((item, i) => <img key={i} className="shm-p-banner" src={item.image_url || ''} alt={item.title} />)}</div><div className="shm-p-dots">{items.map((_, i) => <span key={i} />)}</div></div>;
    case 'category_grid': return <div className="shm-p-section">{head}<div className="shm-p-grid" style={{ gridTemplateColumns: `repeat(${section.columns || 3}, 1fr)` }}>{items.map((item, i) => <div key={i} className="shm-p-tile shm-p-rect"><span style={{ background: item.background_color || '#EEF2FF' }}>{item.icon_url && <img src={item.icon_url} alt="" />}</span><small>{item.title}</small></div>)}</div></div>;
    case 'quick_picks_grid': return <div className="shm-p-section">{head}<div className="shm-p-grid" style={{ gridTemplateColumns: `repeat(${section.columns || 3}, 1fr)` }}>{items.map((item, i) => <div key={i} className="shm-p-tile shm-p-round"><span style={{ background: item.background_color || '#FFF7ED' }}>{item.image_url && <img src={item.image_url} alt="" />}</span><small>{item.title}</small></div>)}</div></div>;
    case 'bundle_horizontal_cards': return <div className="shm-p-section">{head}<div className="shm-p-row">{items.map((item, i) => <div key={i} className="shm-p-bundle" style={{ background: item.background_color || '#F5F3FF' }}>{item.label && <small className="shm-p-pill">{item.label}</small>}<strong>{item.title}</strong><span>{item.subtitle || `${item.service_count} services`}</span><div className="shm-p-bundle-foot">{price(item)}<span className="shm-p-cta">{item.cta_label || 'View Pack'}</span></div></div>)}</div></div>;
    case 'service_offer_cards': return <div className="shm-p-section">{head}{items.map((item, i) => { const bg = (item as { background?: { type?: string; from?: string; to?: string } | null }).background; return <div key={i} className="shm-p-coupon" style={{ background: bg?.type === 'gradient' ? `linear-gradient(135deg, ${bg.from}, ${bg.to})` : item.background_color || '#FFF4DE' }}>
      <div className="shm-p-coupon-top"><div><strong>{item.title}</strong><small>{item.subtitle || ''}</small></div>{item.image_url && <img src={item.image_url} alt="" />}</div>
      <div className="shm-p-coupon-tear" aria-hidden="true" />
      <div className="shm-p-coupon-bottom">{price(item)}<span className="shm-p-cta">{item.cta_label}</span></div>
    </div>; })}</div>;
    default: return <div className="shm-p-section">{head}<div className="shm-p-row">{items.map((item, i) => <div key={i} className="shm-p-mini">{item.image_url && <img src={item.image_url} alt="" />}<small>{item.title}</small>{price(item)}</div>)}</div></div>;
  }
}

// ------------------------------------------------------------------ dialogs
function ReasonDialog({ title, action, description, onClose, onSubmit }: { title: string; action: string; description: string; onClose: () => void; onSubmit: (reason: string) => Promise<void> }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  return <Drawer title={title} onClose={onClose}><form className="sm-form" onSubmit={async event => { event.preventDefault(); setSaving(true); setError(''); try { await onSubmit(String(new FormData(event.currentTarget).get('reason'))); } catch (err) { setError(workspaceError(err)); } finally { setSaving(false); } }}>
    <p className="sm-help">{description}</p><input type="hidden" name="reason" value={`${title} from Service dashboard`} />{error && <ErrorState message={error} />}
    <footer><button type="button" className="sm-btn" onClick={onClose}>Cancel</button><button className="sm-btn sm-primary" disabled={saving}>{saving ? 'Working…' : action}</button></footer></form></Drawer>;
}
function PublishDialog({ dirty, save, token, onClose, onDone }: { dirty: boolean; save: () => Promise<boolean>; token?: string; onClose: () => void; onDone: (message: string) => void }) {
  const [check, setCheck] = useState<{ errors: string[]; warnings: string[] } | null>(null), [error, setError] = useState('');
  useEffect(() => { void (async () => { if (dirty && !(await save())) { setError('Save the draft before publishing.'); return; } try { setCheck(await validateHomeDraft()); } catch (err) { setError(workspaceError(err)); } })(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <ReasonDialog title="Publish home layout" action="Publish changes" description={check ? check.errors.length ? `Cannot publish: ${check.errors.join(' ')}` : `The layout is valid. ${check.warnings.length ? `Notes: ${check.warnings.join(' ')}` : ''} Customers will see it within a minute.` : error || 'Validating…'} onClose={onClose}
    onSubmit={async reason => { if (!check || check.errors.length) throw new Error('Fix the validation errors first.'); const result = await publishHome(reason, token); onDone(`Published version ${result.version_no}.`); }} />;
}
function HistoryDrawer({ hasDraft, onClose, onRestored }: { hasDraft: boolean; onClose: () => void; onRestored: (message: string) => void }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof homeVersions>>>([]), [error, setError] = useState(''), [restoring, setRestoring] = useState<number | null>(null);
  useEffect(() => { void homeVersions().then(setRows).catch(err => setError(workspaceError(err))); }, []);
  return <Drawer title="Published layouts" onClose={onClose}><div className="sm-form">
    <p className="sm-help">Restoring copies a version into the draft. It is validated again and uses today's prices and availability before you publish it.</p>
    {error && <ErrorState message={error} />}
    {rows.map(row => <div key={row.id} className="shm-version"><div><strong>Version {row.version_no}</strong> <StatusBadge status={row.state === 'published' ? 'Active' : 'Inactive'} /><small>{dateLabel(row.published_at)} · {row.published_by_name || '—'} · {row.note || ''}</small><small>{row.summary.sections.filter(s => s.active).map(s => `${s.key} (${s.items})`).join(', ')}</small></div>
      {row.state !== 'published' && <button className="sm-btn" disabled={restoring !== null} onClick={async () => { if (hasDraft && !window.confirm('Replace the current draft with this version?')) return; setRestoring(row.id); try { await restoreHomeVersion(row.id, `Restore version ${row.version_no}`, hasDraft); onRestored(`Version ${row.version_no} copied into the draft. Review and publish it.`); } catch (err) { setError(workspaceError(err)); } finally { setRestoring(null); } }}><Undo2 size={14} />Restore to draft</button>}</div>)}
  </div></Drawer>;
}
