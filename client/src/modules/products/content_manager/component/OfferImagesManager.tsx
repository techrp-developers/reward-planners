import ContentTargetSelector from "./ContentTargetSelector";
import { saveImageTarget, type ContentModule } from "../api/ContentApi";
import { useState } from "react";
import { isAxiosError } from "axios";
import { FaSpinner } from "react-icons/fa";
import { FiAlertTriangle, FiArrowLeft, FiArrowRight, FiCheckCircle, FiPlus, FiTrash2 } from "react-icons/fi";
import { toast } from "sonner";
import type { ContentTargetType, ContentZoneImage, Zone } from "../types";
import { addEntryImages, deleteEntryImage, reorderEntryImages, setEntryImageActive } from "../api/ContentApi";
import { ARTWORK_ACCEPT, ARTWORK_LABEL, aspectRatioLabel, getZoneImageSpec, ratioStatus, useImageDimensions } from "../utils/imageDimensions";


function OfferImageThumb({ image, order, zone, module }: { image: ContentZoneImage; order: number; zone: Zone; module: ContentModule }) {
  const SPEC = getZoneImageSpec(zone, module);
  const dims = useImageDimensions(image.imageUrl);
  const status = dims ? ratioStatus(dims.width / dims.height, SPEC.recommendedRatio) : null;

  return (
    <>
      <div
        className="w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
        style={{ aspectRatio: dims ? `${dims.width} / ${dims.height}` : `${SPEC.recommendedWidth} / ${SPEC.recommendedHeight}` }}
      >
        <img src={image.imageUrl} alt="" className="h-full w-full object-contain" />
      </div>
      <div className="px-1 pt-1 text-center text-[10px] leading-tight text-slate-500">
        {dims ? (
          <>
            <p className="font-semibold text-slate-600">{dims.width} × {dims.height}</p>
            <p className="flex items-center justify-center gap-1">
              {status === "match" ? (
                <span className="flex items-center gap-0.5 text-emerald-600"><FiCheckCircle size={10} /> {aspectRatioLabel(dims.width, dims.height)}</span>
              ) : (
                <span className="flex items-center gap-0.5 text-amber-600"><FiAlertTriangle size={10} /> Ratio differs from {SPEC.recommendedRatioLabel}</span>
              )}
            </p>
          </>
        ) : (
          <p>Reading size…</p>
        )}
        <p className="text-slate-400">Order {order}</p>
      </div>
    </>
  );
}

interface Props {
  module?: ContentModule;
  contentId: number;
  images: ContentZoneImage[];
  onChange: (images: ContentZoneImage[]) => void;
  allowActivation?: boolean;
  zone?: Zone;
}

/** Offers Banner only - lets the admin add/remove/reorder the campaign's images via their own endpoints. */
export default function OfferImagesManager({ module = "product", contentId, images, onChange, allowActivation = false, zone = "offers_banner" }: Props) {
  const [editingImageId, setEditingImageId] = useState<number | null>(null);
  const editingImage = images.find(image => image.imageId === editingImageId);
  const SPEC = getZoneImageSpec(zone, module);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);

  const sorted = [...images].sort((a, b) => a.sortOrder - b.sortOrder);

  const handleAdd = async (fileList: FileList | null) => {
    if (!fileList || !fileList.length) return;
    if (images.length + fileList.length > 10) {
      toast.error(`This campaign has ${images.length} of 10 images. Remove images before adding ${fileList.length} more.`);
      return;
    }
    setUploading(true);
    try {
      const added = await addEntryImages(contentId, Array.from(fileList));
      onChange([
        ...sorted,
        ...added.map((image) => ({ imageId: image.image_id, imageUrl: image.image_url, sortOrder: image.sort_order, isActive: !!image.is_active })),
      ]);
      toast.success(added.length > 1 ? "Images added" : "Image added");
    } catch (error) {
      const message = isAxiosError(error) ? error.response?.data?.message : undefined;
      toast.error(typeof message === "string" && message ? message : "Failed to add image(s)");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (image: ContentZoneImage) => {
    if (image.imageId == null || busy) return;
    setBusy(true);
    try {
      await deleteEntryImage(contentId, image.imageId);
      onChange(sorted.filter((img) => img.imageId !== image.imageId));
      toast.success("Image removed");
    } catch {
      toast.error("Failed to remove image");
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    if (busy) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sorted.length) return;

    const reordered = [...sorted];
    [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];

    if (reordered.some((img) => img.imageId == null)) {
      toast.error("Save the campaign first to finish setting up this image before reordering.");
      return;
    }

    const optimistic = reordered.map((img, i) => ({ ...img, sortOrder: i }));
    onChange(optimistic);

    setBusy(true);
    try {
      await reorderEntryImages(
        contentId,
        optimistic.map((img) => ({ image_id: img.imageId as number, sort_order: img.sortOrder })),
      );
    } catch {
      onChange(sorted);
      toast.error("Failed to reorder images");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sm:col-span-2">
      <p className="text-xs font-bold text-slate-500">Offer Images ({images.length}/10)</p>
      <p className="mt-1 text-[11px] text-slate-400">Add one or more images for this campaign - rendered using the selected display mode.</p>

      <p className="mt-1 text-xs text-slate-500">Recommended: {SPEC.recommendedWidth} × {SPEC.recommendedHeight} px · Ratio {SPEC.recommendedRatioLabel} · {ARTWORK_LABEL}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        {sorted.map((image, index) => (
          <div key={image.imageId ?? image.imageUrl} className="w-32 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
            <OfferImageThumb image={image} order={index + 1} zone={zone} module={module} />
            {(module === "product" || module === "service" || module === "mobile_dashboard") && <button type="button" disabled={busy || image.imageId == null} onClick={() => setEditingImageId(image.imageId)} className="w-full px-1 py-2 text-xs font-semibold text-purple-700">{image.targetType ? "Edit destination" : "Set destination"}</button>}
            {image.isActive === false && <p className="text-center text-xs text-slate-500">Inactive</p>}
            {allowActivation && <button type="button" disabled={busy || image.imageId == null} className="w-full py-1 text-xs font-semibold" onClick={async () => {
              if (image.imageId == null) return;
              setBusy(true);
              try {
                const active = image.isActive === false;
                await setEntryImageActive(contentId, image.imageId, active);
                onChange(images.map((item) => item.imageId === image.imageId ? { ...item, isActive: active } : item));
              } catch { toast.error("Failed to change image status"); }
              finally { setBusy(false); }
            }}>{image.isActive === false ? "Activate" : "Deactivate"}</button>}
            <div className="flex items-center justify-between gap-1 px-1.5 py-1">
              <button
                type="button"
                onClick={() => void handleMove(index, -1)}
                disabled={index === 0 || busy}
                title="Move left"
                className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
              >
                <FiArrowLeft size={12} />
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(image)}
                disabled={image.imageId == null || busy}
                title="Delete"
                className="rounded p-1 text-red-500 hover:bg-red-50 disabled:opacity-30"
              >
                <FiTrash2 size={12} />
              </button>
              <button
                type="button"
                onClick={() => void handleMove(index, 1)}
                disabled={index === sorted.length - 1 || busy}
                title="Move right"
                className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
              >
                <FiArrowRight size={12} />
              </button>
            </div>
          </div>
        ))}

        <label
          className={`grid w-32 shrink-0 cursor-pointer place-items-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-slate-400 hover:border-purple-300 hover:text-[#852BAF] ${uploading ? "pointer-events-none opacity-50" : ""}`}
          style={{ aspectRatio: `${SPEC.recommendedWidth} / ${SPEC.recommendedHeight}` }}
        >
          {uploading ? (
            <FaSpinner className="animate-spin" />
          ) : (
            <span className="flex flex-col items-center gap-1 text-[11px] font-bold">
              <FiPlus /> Add Image
            </span>
          )}
          <input
            type="file"
            accept={ARTWORK_ACCEPT}
            multiple
            className="hidden"
            disabled={uploading}
            onChange={(event) => { void handleAdd(event.target.files); event.target.value = ""; }}
          />
        </label>
      </div>
      {editingImage && (module === "product" || module === "service" || module === "mobile_dashboard") && <ImageDestinationEditor key={editingImage.imageId} image={editingImage} module={module} contentId={contentId} onCancel={() => setEditingImageId(null)} onSaved={(updated) => { onChange(images.map(image => image.imageId === updated.imageId ? updated : image)); setEditingImageId(null); }} />}
    </div>
  );
}

function ImageDestinationEditor({ image, module, contentId, onSaved, onCancel }: { image: ContentZoneImage; module: "product" | "service" | "mobile_dashboard"; contentId: number; onSaved: (image: ContentZoneImage) => void; onCancel: () => void }) {
  const [type, setType] = useState<ContentTargetType | "">(image.targetType || "");
  const [id, setId] = useState<number | null>(image.targetId ?? null);
  const [ids, setIds] = useState<number[]>(image.targetIds?.length ? image.targetIds : image.targetId ? [image.targetId] : []);
  const [saving, setSaving] = useState(false);
  return <div className="mt-4 rounded-xl border border-purple-200 p-3">
    <img src={image.imageUrl} alt="Banner being configured" className="mb-3 h-20 max-w-full object-contain" />
    <p className="mb-2 text-xs text-slate-500">This destination applies only to this image. Choose Use campaign fallback to inherit the campaign destination.</p>
    <ContentTargetSelector perImage module={module} targetType={type} targetId={id} targetIds={ids} multiple onChange={(nextType, nextId, nextIds = nextId ? [nextId] : []) => { setType(nextType); setId(nextId); setIds(nextIds); }} />
    <div className="mt-3 flex gap-3">
      <button type="button" disabled={saving || (!!type && !id)} className="rounded-lg bg-purple-700 px-4 py-2 text-sm text-white disabled:opacity-50" onClick={async () => {
        if (image.imageId == null) return;
        setSaving(true);
        try { await saveImageTarget(contentId, image.imageId, type, id, ids); onSaved({ ...image, targetType: type, targetId: id, targetIds: ids }); toast.success("Image destination saved"); }
        catch { toast.error("Unable to save image destination"); }
        finally { setSaving(false); }
      }}>Save image destination</button>
      <button type="button" disabled={saving} onClick={onCancel}>Cancel</button>
    </div>
  </div>;
}
