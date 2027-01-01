import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FiArrowDown, FiArrowUp, FiPlus, FiTrash2, FiUpload, FiStar } from 'react-icons/fi';
import { toast } from 'sonner';
import { api } from '../../../../common/api/api';
import ContentTargetSelector from './ContentTargetSelector';
import './festival.css';

type Module = 'product' | 'service';
type Section = {
  title: string;
  image: string;
  layout: 'grid' | 'rail' | 'category' | 'banner' | 'brand';
  ids: number[];
  visible: boolean;
};
type Collection = {
  pageType?: 'festival' | 'promotion';
  id?: number;
  revision?: number;
  title: string;
  subtitle: string;
  image: string;
  background: string;
  accent: string;
  starts: number;
  ends: number;
  priority: number;
  home: boolean;
  countdown: boolean;
  published: boolean;
  sections: Section[];
};
const url = '/content/festivals';
const link = 'rewardplanners://festival/';
const local = (time: number) =>
  Number.isFinite(time)
    ? new Date(time - new Date(time).getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    : '';
const status = (row: Collection) =>
  !row.published
    ? 'Draft'
    : row.ends <= Date.now()
    ? 'Expired'
    : row.starts > Date.now()
    ? 'Scheduled'
    : 'Live';
const themes = [
  ['Evergreen', '#103d34', '#ffdc95'],
  ['Cranberry', '#831638', '#ffe6a6'],
  ['Midnight', '#32204f', '#ffd785'],
  ['Rose', '#801838', '#ffe2bf'],
  ['Peacock', '#064943', '#a2f5d5'],
  ['Indigo', '#192e66', '#c3eaff'],
];
const newSection = (): Section => ({ title: '', layout: 'rail', image: '', ids: [], visible: true });
function useCollections(module: Module) {
  return useQuery({
    queryKey: ['festivals', module],
    queryFn: async () => (await api.get<{ data: Collection[] }>(url, { params: { module } })).data.data,
    refetchInterval: 60000,
  });
}

export function FestivalDestination({
  module,
  value,
  change,
}: {
  module: Module;
  value: string;
  change: (url: string) => void;
}) {
  const [rows, setRows] = useState<Collection[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    async function fetchOptions() {
      try {
        const result = await api.get<{ data: Collection[] }>(url, {
          params: { module },
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setRows(result.data.data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void fetchOptions();
    return () => controller.abort();
  }, [module]);
  return (
    <label className="grid gap-1 text-sm font-medium">
      Promotion, offer or festival page
      <select
        className="rounded-lg border border-slate-200 bg-white p-2"
        value={value.startsWith(link) ? value : ''}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">Use other destination</option>
        {rows.map((row) => (
          <option key={row.id} value={link + row.id}>
            {row.pageType === 'promotion' ? 'Offer' : 'Festival'} / {row.title} · {status(row)}
          </option>
        ))}
      </select>
      <small className="text-slate-500">
        {failed
          ? 'Unable to load collections.'
          : 'Match the banner dates to the collection. Individual image destinations take precedence.'}
      </small>
    </label>
  );
}

function Artwork({
  image,
  change,
  onBusy,
}: {
  image: string;
  change: (url: string) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function upload(file: File) {
    if (file.size > 6 * 1024 * 1024) return toast.error('Use an image under 6 MB.');
    setBusy(true);
    onBusy(true);
    try {
      const data = new FormData();
      data.append('image', file);
      change((await api.post(url + '/artwork', data)).data.data.url);
    } catch {
      toast.error('Upload failed. Use PNG, JPEG or WebP.');
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <div className="fc-art">
      {image && <img src={image} alt="Uploaded artwork" />}
      <label>
        <FiUpload />
        {busy ? 'Uploading…' : image ? 'Replace artwork' : 'Upload artwork'}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
            e.target.value = '';
          }}
        />
      </label>
      {image && (
        <button type="button" onClick={() => change('')}>
          Remove
        </button>
      )}
    </div>
  );
}

function contrast(hex: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179 ? '#000000' : '#ffffff';
}

function Preview({ row, module }: { row: Collection; module: Module }) {
  const ids = [...new Set(row.sections.filter(s=>s.visible && (s.layout==='grid'||s.layout==='rail'))
    .flatMap(s=>s.ids.slice(0,s.layout==='grid'?4:3)))];
  const preview = useQuery({
    queryKey: ['collection-preview',module,ids],
    enabled: ids.length>0,
    queryFn: async () => (await api.get<{data:{id:number;title:string;image:string|null}[]}>(
      url+'/preview-items',{params:{module,ids:ids.join(',')}}
    )).data.data,
  });
  const cards = new Map(preview.data?.map(item=>[item.id,item]));
  const visible = row.sections.filter((s) => s.visible);
  return (
    <aside className="fc-preview">
      <small>MOBILE PREVIEW</small>
      <div className="fc-phone">
        <div
          style={{
            background: row.background,
            color: contrast(row.background),
            textAlign: 'center',
            paddingBottom: 20,
          }}
        >
          <div className="fc-bar">
            <span>←</span>
            <small>{row.pageType === 'promotion' ? 'Special offers' : 'Festival collection'}</small>
            <span>✧</span>
          </div>
          {row.image && <img src={row.image} alt="" />}
          <div style={{ color: row.accent, marginTop: 16 }}>✦　✧　✦</div>
          <h2>{row.title || 'Your collection'}</h2>
          <p>{row.subtitle}</p>
          {row.countdown && (
            <small
              style={{
                display: 'inline-block',
                marginTop: 10,
                padding: '5px 10px',
                borderRadius: 16,
                background: row.accent,
                color: contrast(row.accent),
              }}
            >
              Ends {new Date(row.ends).toLocaleString()}
            </small>
          )}
        </div>
        {visible.some(s => s.layout === 'brand') && <div className="fc-logos">
          {visible.filter(s => s.layout === 'brand').map((s,i) => <div key={i}>
            {s.image ? <img src={s.image} alt="" /> : <b>{s.title.slice(0,1)}</b>}
            <strong>{s.title || 'Brand'}</strong>
          </div>)}
        </div>}
        <div className="fc-chips">
          {visible
            .filter((s) => s.layout === 'category')
            .map((s, i) => (
              <span key={i}>{s.title || 'Category'}</span>
            ))}
        </div>
        {visible
          .filter((s) => s.layout !== 'category' && s.layout !== 'brand')
          .map((s, i) => (
            <div className="fc-sample" key={i}>
              {s.image && <img src={s.image} alt="" />}
              <div className="fc-bar">
                <b>{s.title || 'New section'}</b>
                <small>{s.ids.length} selected</small>
              </div>
              {s.layout !== 'banner' && <div style={{ gridTemplateColumns: s.layout === 'grid' ? '1fr 1fr' : '42% 42% 42%' }}>
                {s.ids.slice(0, s.layout === 'grid' ? 4 : 3).map((id) => (
                  <span key={id} className="fc-product">
                    {cards.get(id)?.image && <img src={cards.get(id)?.image || ''} alt="" />}
                    <b>{cards.get(id)?.title ?? (preview.isSuccess ? 'Unavailable #' + id : '#' + id)}</b>
                  </span>
                ))}
              </div>}
            </div>
          ))}
        {!visible.length && <p className="p-5 text-center text-sm">Add sections to preview the layout.</p>}
      </div>
      <p>Preview shows placement. Prices and availability come from the live catalogue.</p>
    </aside>
  );
}

export default function FestivalCollections({ module, pageType = 'festival' }: { module: Module; pageType?: 'festival' | 'promotion' }) {
  const promotion = pageType === 'promotion';
  const query = useCollections(module);
  const pages = query.data?.filter(item => (item.pageType ?? 'festival') === pageType);
  const cache = useQueryClient();
  const [row, setRow] = useState<Collection | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const locked = busy || uploading;
  const [filter, setFilter] = useState('All');
  const patch = (data: Partial<Collection>) => setRow((old) => old && { ...old, ...data });
  const edit = (index: number, data: Partial<Section>) =>
    setRow(
      (old) => old && { ...old, sections: old.sections.map((s, i) => (i === index ? { ...s, ...data } : s)) }
    );
  function create() {
    const starts = Math.floor(Date.now() / 60000) * 60000;
    setRow({
      pageType,
      title: '',
      subtitle: '',
      image: '',
      background: themes[promotion ? 0 : 2][1],
      accent: themes[promotion ? 0 : 2][2],
      starts,
      ends: starts + 7 * 86400000,
      priority: 0,
      countdown: true,
      home: !promotion,
      published: false,
      sections: [{ ...newSection(), title: module === 'product' ? 'Deals of the day' : 'Featured services' }],
    });
  }
  async function save(published: boolean) {
    if (!row) return;
    if (!row.title.trim() || row.sections.some((s) => !s.title.trim()))
      return toast.error('Name the collection and each section.');
    if (!(row.starts < row.ends) || (published && row.ends <= Date.now()))
      return toast.error('Check the start and end dates.');
    if (!published && row.published && !window.confirm('Unpublish this collection and move it to drafts?'))
      return;
    setBusy(true);
    try {
      const body = { ...row, module, published };
      if (row.id) await api.put(url + '/' + row.id, body);
      else await api.post(url, body);
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['festivals', module] }),
        cache.invalidateQueries({ queryKey: ['marketing-overview'] }),
        cache.invalidateQueries({ queryKey: ['offer-page-destinations'] }),
      ]);
      toast.success(published ? 'Collection published to its schedule.' : 'Draft saved.');
      setRow(null);
      setFilter('All');
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { message?: string } } }).response?.data?.message ||
          'Could not save collection.'
      );
    } finally {
      setBusy(false);
    }
  }
  if (!row)
    return (
      <div className="festival">
        <div className="fc-intro fc-bar">
          <div>
            <small>✦　{module.toUpperCase()} HOME</small>
            <h2>{promotion ? 'Promotions & Offers' : 'Festival Collections'}</h2>
            <p>{promotion ? 'Design a page, then link it to a poster, promotional banner or offer.' : 'Group seasonal picks, set the theme and schedule the launch.'}</p>
          </div>
          <button className="fc-action" onClick={create}>
            <FiPlus /> {promotion ? 'Create offer page' : 'Create collection'}
          </button>
        </div>
        <div className="fc-tabs">
          {['All', 'Draft', 'Scheduled', 'Live', 'Expired'].map((tab) => (
            <button key={tab} aria-pressed={filter === tab} onClick={() => setFilter(tab)}>
              {tab}
            </button>
          ))}
        </div>
        {query.isError ? (
          <button onClick={() => void query.refetch()}>Could not load collections. Retry</button>
        ) : query.isLoading ? (
          <p>Loading collections…</p>
        ) : (
          <div className="fc-list">
            {pages
              ?.filter((item) => filter === 'All' || status(item) === filter)
              .map((item) => (
                <article key={item.id}>
                  <div style={{ background: item.background, color: item.accent }}>
                    {item.image ? <img src={item.image} alt="" /> : <FiStar size={34} />}
                  </div>
                  <section>
                    <small>
                      {status(item)} · {item.sections.length} sections
                    </small>
                    <h3>{item.title}</h3>
                    <p>
                      {new Date(item.starts).toLocaleDateString()} –{' '}
                      {new Date(item.ends).toLocaleDateString()}
                    </p>
                    <div className="fc-bar">
                      <button onClick={() => setRow(item)}>Edit collection</button>
                      <button
                        onClick={() =>
                          setRow({
                            ...item,
                            id: undefined,
                            revision: undefined,
                            published: false,
                            title: (item.title + ' copy').slice(0, 60),
                          })
                        }
                      >
                        Duplicate
                      </button>
                    </div>
                  </section>
                </article>
              ))}
            {!pages?.some((item) => filter === 'All' || status(item) === filter) && (
              <p>No collections here yet.</p>
            )}
          </div>
        )}
      </div>
    );
  return (
    <div className="festival fc-layout">
      <div>
        <div className="fc-bar">
          <button disabled={locked} onClick={() => setRow(null)}>
            ← Collections
          </button>
          <small>{status(row)}</small>
        </div>
        <fieldset disabled={locked}>
          <h3>Campaign details</h3>
          {promotion && <p>Use the hero for your main promotion. Brand logos appear together below it. Reorder the banners, carousels and grids with the arrows.</p>}
          <label>
            Collection title
            <input
              maxLength={60}
              value={row.title}
              placeholder="New Year Sale"
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          <label>
            Offer or message
            <input
              maxLength={90}
              value={row.subtitle}
              placeholder="Explore the festive edit"
              onChange={(e) => patch({ subtitle: e.target.value })}
            />
          </label>
          <p>Hero artwork · 1440 × 576 recommended. Add the headline separately.</p>
          <Artwork onBusy={setUploading} image={row.image} change={(image) => patch({ image })} />
          <div className="fc-tabs">
            {themes.map(([name, background, accent]) => (
              <button
                key={name}
                style={{ background, color: accent }}
                onClick={() => patch({ background, accent })}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="fc-fields">
            <label>
              Background
              <input
                type="color"
                value={row.background}
                onChange={(e) => patch({ background: e.target.value })}
              />
            </label>
            <label>
              Accent
              <input type="color" value={row.accent} onChange={(e) => patch({ accent: e.target.value })} />
            </label>
          </div>
        </fieldset>
        <fieldset disabled={locked}>
          <h3>Schedule</h3>
          <p>Times use {Intl.DateTimeFormat().resolvedOptions().timeZone}. Higher priority appears first.</p>
          <div className="fc-fields">
            {(['starts', 'ends'] as const).map((k) => (
              <label key={k}>
                {k === 'starts' ? 'Starts' : 'Ends'}
                <input
                  type="datetime-local"
                  value={local(row[k])}
                  onChange={(e) => patch({ [k]: Date.parse(e.target.value) })}
                />
              </label>
            ))}
          </div>
          <label>
            Priority
            <input
              type="number"
              min={0}
              max={999}
              value={row.priority}
              onChange={(e) => patch({ priority: Number(e.target.value) })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={row.countdown}
              onChange={(e) => patch({ countdown: e.target.checked })}
            />{' '}
            Show countdown
          </label>
          <label>
            <input type="checkbox" checked={row.home} onChange={(e) => patch({ home: e.target.checked })} />{' '}
            Feature on {module} home
          </label>
        </fieldset>
        <h3>Sections</h3>
        <p>
          Category shortcuts appear above the selections. Choose up to 100 distinct items across 12 sections.
          {module === 'service' && ' Up to 30 services per section.'}
        </p>
        {row.sections.map((s, i) => (
          <fieldset key={i} disabled={busy}>
            <div className="fc-bar">
              <b>Section {i + 1}</b>
              <div className="fc-tabs">
                {[-1, 1].map((step) => (
                  <button
                    key={step}
                    aria-label={step < 0 ? 'Move up' : 'Move down'}
                    disabled={!row.sections[i + step]}
                    onClick={() => {
                      const sections = [...row.sections];
                      [sections[i], sections[i + step]] = [sections[i + step], sections[i]];
                      patch({ sections });
                    }}
                  >
                    {step < 0 ? <FiArrowUp /> : <FiArrowDown />}
                  </button>
                ))}
                <button
                  aria-label="Remove section"
                  onClick={() => patch({ sections: row.sections.filter((_, j) => j !== i) })}
                >
                  <FiTrash2 />
                </button>
              </div>
            </div>
            <div className="fc-fields">
              <label>
                Title
                <input maxLength={60} value={s.title} onChange={(e) => edit(i, { title: e.target.value })} />
              </label>
              <label>
                Layout
                <select
                  value={s.layout}
                  onChange={(e) => {
                    const layout = e.target.value as Section['layout'];
                    edit(i, {
                      layout,
                      ids: (layout === 'category') !== (s.layout === 'category') ? [] : s.ids,
                    });
                  }}
                >
                  <option value="rail">Horizontal carousel</option>
                  <option value="grid">Two-column grid</option>
                  <option value="brand">Brand logo with selected items</option>
                  <option value="banner">Shoppable banner</option>
                  <option value="category">Category shortcut</option>
                </select>
              </label>
            </div>
            <label>
              <input
                type="checkbox"
                checked={s.visible}
                onChange={(e) => edit(i, { visible: e.target.checked })}
              />{' '}
              Visible
            </label>
            {s.layout === 'brand' && <p>Enter the brand name as the title. Upload a square logo and select the items that open when tapped.</p>}
            {s.layout === 'banner' && <p>Upload a wide poster (1440 x 576). Tapping it opens only the items selected below.</p>}
            <Artwork onBusy={setUploading} image={s.image} change={(image) => edit(i, { image })} />
            <ContentTargetSelector
              module={module}
              fixed
              title={s.layout === 'category' ? 'Choose category' : 'Select ' + module + 's'}
              description="Selections follow your chosen order. Live prices apply."
              targetType={
                s.layout === 'category' ? (module === 'product' ? 'category' : 'service_category') : module
              }
              multiple={s.layout !== 'category'}
              targetId={s.ids[0] ?? null}
              targetIds={s.ids}
              onChange={(_, id, ids) => edit(i, { ids: ids ?? (id ? [id] : []) })}
            />
          </fieldset>
        ))}
        <button
          disabled={row.sections.length >= 12 || locked}
          onClick={() => patch({ sections: [...row.sections, newSection()] })}
        >
          <FiPlus /> Add section
        </button>
        <div className="fc-actions">
          <button disabled={locked} onClick={() => void save(false)}>
            {row.published ? 'Move to draft' : 'Save draft'}
          </button>
          <button className="fc-action" disabled={locked} onClick={() => void save(true)}>
            {uploading
              ? 'Uploading…'
              : busy
              ? 'Saving…'
              : row.starts > Date.now()
              ? 'Schedule collection'
              : 'Publish collection'}
          </button>
        </div>
      </div>
      <Preview row={row} module={module} />
    </div>
  );
}
