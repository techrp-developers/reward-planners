import { useEffect, useState } from "react";
import { api } from "../../../../common/api/api";

interface Section { section_id: number; name: string; slug: string; image: string | null; sort_order: number; is_active: number; }
interface Block { id: string; type: "banner" | "products" | "new_arrivals"; title: string; visible: boolean; layout: "grid" | "carousel"; image?: string; limit?: number; }
const input = "rounded-lg border border-gray-200 px-3 py-2 text-sm w-full";
const button = "rounded-lg border border-gray-200 px-3 py-2 text-sm disabled:opacity-40";

export default function StoreSectionsCms() {
  const [sections, setSections] = useState<Section[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  async function load() {
    setLoading(true); setError("");
    try {
      const { data } = await api.get("/store-sections");
      if (!data.success) throw new Error();
      setSections(data.data);
    } catch { setError("Unable to load sections. Please retry."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  const section = sections.find(item => item.section_id === selected);
  return <section className="space-y-4">
    <h2 className="text-lg font-semibold">Store sections</h2>
    <p className="text-sm text-slate-500">Control section visibility and order, then arrange the content inside each section. Changes are published when saved.</p>
    {loading && <p role="status">Loading sections…</p>}
    {error && <p role="alert">{error} <button className={button} onClick={load}>Retry</button></p>}
    {!loading && !error && <div className="flex flex-wrap gap-2">{sections.map(item => <button key={item.section_id} className={`${button} ${selected === item.section_id ? "bg-purple-100" : "bg-white"}`} onClick={() => setSelected(item.section_id)}>
      {item.name} · {Number(item.is_active) ? "Visible" : "Hidden"}
    </button>)}{!sections.length && <p>No sections have been created.</p>}</div>}
    {section && <SectionEditor key={section.section_id} section={section} onSaved={updated => setSections(items => items.map(item => item.section_id === updated.section_id ? updated : item).sort((a, b) => a.sort_order - b.sort_order || a.section_id - b.section_id))} />}
  </section>;
}

function SectionEditor({ section, onSaved }: { section: Section; onSaved: (section: Section) => void }) {
  const [draft, setDraft] = useState(section);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let cancelled = false;
    setReady(false); setError("");
    api.get(`/store-sections/${section.section_id}/content`).then(({ data }) => {
      if (cancelled) return;
      if (!data.success) throw new Error();
      setBlocks(data.data.blocks); setReady(true);
    }).catch(() => { if (!cancelled) setError("Unable to load section content."); });
    return () => { cancelled = true; };
  }, [section.section_id, attempt]);
  async function save(content: boolean) {
    setBusy(true); setError(""); setMessage("");
    try {
      const { data } = content
        ? await api.put(`/store-sections/${section.section_id}/content`, { blocks })
        : await api.put(`/store-sections/${section.section_id}`, { name: draft.name, slug: draft.slug, image: draft.image || null, sort_order: draft.sort_order, is_active: Boolean(draft.is_active) });
      if (!data.success) throw new Error();
      if (!content) onSaved(draft);
      setMessage(content ? "Section content saved." : "Section settings saved.");
    } catch { setError("Unable to save. Check the fields and try again. Images must use HTTPS URLs; product limits must be 1–50."); }
    finally { setBusy(false); }
  }
  function patch(index: number, values: Partial<Block>) { setBlocks(items => items.map((item, i) => i === index ? { ...item, ...values } : item)); }
  function move(index: number, offset: number) {
    setBlocks(items => { const copy = [...items]; [copy[index], copy[index + offset]] = [copy[index + offset], copy[index]]; return copy; });
  }
  return <div className="space-y-5 rounded-xl border bg-white p-5">
    <form onSubmit={event => { event.preventDefault(); void save(false); }}>
      <fieldset disabled={busy} className="space-y-3">
        <legend className="font-semibold">Section settings</legend>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-sm">Display name<input className={input} required maxLength={100} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
          <label className="text-sm">Display order<input className={input} type="number" required value={draft.sort_order} onChange={event => setDraft({ ...draft, sort_order: Number(event.target.value) })} /></label>
          <label className="text-sm">Section image URL<input className={input} type="url" value={draft.image || ""} onChange={event => setDraft({ ...draft, image: event.target.value })} placeholder="https://…" /></label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(draft.is_active)} onChange={event => setDraft({ ...draft, is_active: Number(event.target.checked) })} />Visible in the app</label>
        <p className="text-sm text-slate-500">Lower display order appears first. Hiding a section keeps its product assignments.</p>
        <button className={button} type="submit">Save section settings</button>
      </fieldset>
    </form>
    <form onSubmit={event => { event.preventDefault(); void save(true); }}>
      <fieldset disabled={busy || !ready} className="space-y-3">
        <legend className="mb-3 font-semibold">Content inside {draft.name}</legend>
        {blocks.map((block, index) => <div key={block.id} className="space-y-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm">{index + 1}. {block.type === "new_arrivals" ? "New arrivals" : block.type === "banner" ? "Banner" : "Products"}</strong>
            <button type="button" className={button} disabled={index === 0} aria-label={`Move block ${index + 1} up`} onClick={() => move(index, -1)}>↑</button>
            <button type="button" className={button} disabled={index === blocks.length - 1} aria-label={`Move block ${index + 1} down`} onClick={() => move(index, 1)}>↓</button>
            <button type="button" className={button} onClick={() => setBlocks(items => items.filter(item => item.id !== block.id))}>Remove</button>
            <label className="text-sm"><input type="checkbox" checked={block.visible} onChange={event => patch(index, { visible: event.target.checked })} /> Visible</label>
          </div>
          <label className="block text-sm">Heading<input className={input} maxLength={100} value={block.title} onChange={event => patch(index, { title: event.target.value })} /></label>
          {block.type === "banner" ? <label className="block text-sm">Banner image URL<input required type="url" className={input} value={block.image || ""} onChange={event => patch(index, { image: event.target.value })} placeholder="https://…" /></label>
            : <div className="grid gap-3 md:grid-cols-2">
              <label className="text-sm">Layout<select className={input} value={block.layout} onChange={event => patch(index, { layout: event.target.value as Block["layout"] })}><option value="grid">Grid</option><option value="carousel">Carousel</option></select></label>
              <label className="text-sm">Product count<input className={input} type="number" min={1} max={50} required value={block.limit} onChange={event => patch(index, { limit: Number(event.target.value) })} /></label>
            </div>}
        </div>)}
        {!blocks.length && ready && <p className="text-sm text-slate-500">No content blocks. Add a block below.</p>}
        <div className="flex flex-wrap gap-2">{(["banner", "products", "new_arrivals"] as const).map(type => <button key={type} className={button} type="button" disabled={blocks.length >= 30} onClick={() => setBlocks(items => [...items, { id: `block_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, type, title: type === "new_arrivals" ? "New arrivals" : type === "products" ? "Shop products" : "", visible: true, layout: "grid", ...(type === "banner" ? { image: "" } : { limit: 20 }) }])}>Add {type.replace("_", " ")}</button>)}</div>
        <button className="rounded-lg bg-purple-700 px-4 py-2 text-sm text-white disabled:opacity-50" type="submit">Save section content</button>
      </fieldset>
    </form>
    {!ready && <button className={button} onClick={() => setAttempt(value => value + 1)}>Reload section content</button>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}
  </div>;
}
