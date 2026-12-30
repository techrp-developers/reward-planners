import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FiArrowDown, FiArrowUp, FiMenu } from "react-icons/fi";
import { toast } from "sonner";
import { getResolvedZones, updateEntry } from "../api/ContentApi";
import { defaultOrder, exploreLabels, isBanner, orderQuery, publishOrder, type ExploreKey } from "../api/exploreLayout";
import BannerDisplayMode from "./BannerDisplayMode";
import { type ContentDisplayMode, type ContentEntry, type Zone } from "../types";
import { fromApiEntry } from "../store/mappers";
import { extractPromotionalImages } from "../utils/promotionalBanner";
import PhoneFrame from "./PhoneFrame";
import MobileHomePreview from "./MobileHomePreview";

function Row({ id, entry, move, setMode, first, last, busy }: {
  id: ExploreKey; entry?: ContentEntry; move: (delta: number) => void;
  setMode: (mode: ContentDisplayMode) => void; first: boolean; last: boolean; busy: boolean;
}) {
  const banner = isBanner(id);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id, disabled: { draggable: !banner || busy, droppable: false },
  });
  const label = exploreLabels[id];
  const images = extractPromotionalImages(entry);
  return <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
    className={isDragging ? "relative z-10 shadow-lg" : ""}>
    {banner ? <div className="flex flex-wrap items-center gap-3 rounded-xl border border-purple-200 bg-white p-3">
      <button type="button" {...attributes} {...listeners} aria-label={"Drag " + label}
        className="touch-none cursor-grab p-2 text-purple-700"><FiMenu /></button>
      {images[0] && <img alt="" src={images[0].imageUrl} className="h-12 w-14 rounded-lg bg-slate-50 object-contain" />}
      <div className="min-w-32 flex-1">
        <p className="text-sm font-semibold">{label}</p>
        <p className="text-xs text-slate-500">{!entry ? "No active campaign" : entry.contentType === "color" ? "Color" : images.length + " active images"}</p>
      </div>
      {entry?.contentType === "image" && <BannerDisplayMode dashboard mode={entry.displayMode}
        label={label + " display mode"} disabled={busy} onChange={setMode}
        className="rounded-lg border border-slate-200 bg-white p-2 text-xs" />}
      <div className="flex gap-1">
        <button type="button" disabled={busy || first} aria-label={"Move " + label + " up"} className="rounded-lg border p-2 disabled:opacity-30" onClick={() => move(-1)}><FiArrowUp /></button>
        <button type="button" disabled={busy || last} aria-label={"Move " + label + " down"} className="rounded-lg border p-2 disabled:opacity-30" onClick={() => move(1)}><FiArrowDown /></button>
      </div>
    </div> : <div className="rounded-lg bg-slate-100 px-4 py-3 text-sm font-medium text-slate-600">{label}</div>}
  </div>;
}

export default function ExploreLayoutEditor() {
  const cache = useQueryClient();
  const saved = useQuery({ ...orderQuery, refetchOnWindowFocus: false });
  const zones = useQuery({ queryKey: ["content", "preview-zones", "mobile_dashboard"],
    queryFn: () => getResolvedZones("mobile_dashboard"), refetchOnWindowFocus: false });
  const [draft, setDraft] = useState<ExploreKey[]>();
  const [modes, setModes] = useState<Partial<Record<number, ContentDisplayMode>>>({});
  const [busy, setBusy] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const order = draft ?? saved.data ?? defaultOrder;
  const resolve = (zone: Zone) => {
    const row = zones.data?.[zone];
    if (!row) return undefined;
    const entry = fromApiEntry(row);
    return { ...entry, displayMode: modes[entry.id] ?? entry.displayMode };
  };
  const changed = order.filter(isBanner).filter(key => {
    const row = zones.data?.[key];
    return row && modes[row.content_id] && modes[row.content_id] !== (row.display_mode ?? "carousel");
  });
  const moved = order.join() !== saved.data?.join();
  function move(from: number, to: number) {
    if (!busy && from >= 0 && to >= 0 && from !== to && isBanner(order[from])) setDraft(arrayMove(order, from, to));
  }
  async function publish() {
    setBusy(true);
    let applied = 0;
    try {
      for (const key of changed) {
        const entry = resolve(key)!;
        const data = new FormData();
        data.append("display_mode", entry.displayMode);
        await updateEntry(entry.id, data);
        applied++;
      }
      if (moved) {
        await publishOrder(order);
        cache.setQueryData(orderQuery.queryKey, order);
      }
      toast.success("Explore layout published");
      setDraft(undefined);
      setModes({});
    } catch {
      toast.error(applied ? "Some modes were saved. Retry to publish the remaining changes." : "Unable to publish. Please retry.");
    } finally {
      await zones.refetch();
      setBusy(false);
    }
  }
  if (saved.isError || zones.isError) return <button onClick={() => { void saved.refetch(); void zones.refetch(); }}>Unable to load Explore. Retry</button>;
  if (!saved.data || !zones.data) return <p role="status">Loading Explore...</p>;
  return <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-bold">Explore layout</h2>
      <p className="text-sm text-slate-500">Drag banners between sections or use the arrows. Positions apply to future campaigns too. Display modes apply to active campaigns.</p>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (over) move(order.indexOf(active.id as ExploreKey), order.indexOf(over.id as ExploreKey));
      }}>
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          <div className="space-y-2">{order.map((key, index) => {
            const entry = isBanner(key) ? resolve(key) : undefined;
            return <Row key={key} id={key} entry={entry} busy={busy} first={!index} last={index === order.length - 1}
              move={delta => move(index, index + delta)}
              setMode={mode => entry && setModes(prev => ({ ...prev, [entry.id]: mode }))} />;
          })}</div>
        </SortableContext>
      </DndContext>
      <div className="flex flex-wrap justify-end gap-2 text-sm">
        <button disabled={busy} className="rounded-lg border px-3 py-2" onClick={() => setDraft(defaultOrder)}>Default order</button>
        <button disabled={busy} className="rounded-lg border px-3 py-2" onClick={() => { setDraft(undefined); setModes({}); }}>Discard</button>
        <button disabled={busy || (!moved && !changed.length)} className="rounded-lg bg-purple-700 px-4 py-2 font-semibold text-white disabled:opacity-40" onClick={publish}>
          {busy ? "Publishing..." : "Publish layout"}
        </button>
      </div>
    </section>
    <div className="min-w-0 self-start lg:sticky lg:top-6">
      <h3 className="mb-3 text-center text-sm font-bold">Live Explore preview</h3>
      <PhoneFrame width={390}><MobileHomePreview dashboard startOnExplore order={order} resolve={resolve} moduleIcons={[]} previewModule="mobile_dashboard" onSelectModule={() => {}} /></PhoneFrame>
    </div>
  </div>;
}

