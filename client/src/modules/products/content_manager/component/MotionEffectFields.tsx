import { useEffect, useRef, useState, type CSSProperties } from "react";
import { MOTION_EFFECTS, type ContentEntry, type MotionEffect, type MotionIntensity, type MotionSpeed } from "../types";
import type { ContentModule } from "../api/ContentApi";
import { formatFileSize, getZoneImageSpec } from "../utils/imageDimensions";
import "./MotionEffectFields.css";

const selectClass = "mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-purple-400";

export default function MotionEffectFields({ draft, onChange, module }: {
  module: ContentModule;
  draft: ContentEntry;
  onChange: (patch: Partial<ContentEntry>) => void;
}) {
  const spec = getZoneImageSpec("promotional_banner", module);
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [pageVisible, setPageVisible] = useState(!document.hidden);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    if (ref.current) observer.observe(ref.current);
    const onVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const [previewIndex, setPreviewIndex] = useState(0);
  const gallery = draft.images?.filter(image => image.imageUrl) ?? [];
  const current = Math.min(previewIndex, Math.max(0, gallery.length - 1));
  const artwork = draft.contentType === "image" ? gallery[current]?.imageUrl || draft.imageUrl : "";
  const count = { low: 3, medium: 6, high: 10 }[draft.motionIntensity] ?? 6;
  const speed = { slow: 1.5, normal: 1, fast: 0.7 }[draft.motionSpeed] ?? 1;
  const effect = MOTION_EFFECTS.some(option => option.value === draft.motionEffect) ? draft.motionEffect : "none";
  const style = {
    aspectRatio: spec.recommendedRatio,
    "--motion-duration": `${6 * speed}s`,
    animationPlayState: visible && pageVisible ? "running" : "paused",
  } as CSSProperties;

  return (
    <div className="cms-motion-fields sm:col-span-2 space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="text-xs font-bold text-slate-500">
          Motion Effect
          <select required value={effect} onChange={event => onChange({ motionEffect: event.target.value as MotionEffect })} className={selectClass}>
            {MOTION_EFFECTS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        {effect !== "none" && <>
          <label className="text-xs font-bold text-slate-500">
            Intensity
            <select value={draft.motionIntensity} onChange={event => onChange({ motionIntensity: event.target.value as MotionIntensity })} className={selectClass}>
              <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
            </select>
          </label>
          <label className="text-xs font-bold text-slate-500">
            Speed
            <select value={draft.motionSpeed} onChange={event => onChange({ motionSpeed: event.target.value as MotionSpeed })} className={selectClass}>
              <option value="slow">Slow</option><option value="normal">Normal</option><option value="fast">Fast</option>
            </select>
          </label>
        </>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">Motion preview</span>
        {gallery.length > 1 && <select aria-label="Preview banner" value={current} className="rounded-lg border p-2 text-xs"
          onChange={event => setPreviewIndex(Number(event.target.value))}>
          {gallery.map((_, i) => <option key={i} value={i}>Image {i + 1} of {gallery.length}</option>)}
        </select>}
      </div>
      <div ref={ref} className="cms-motion-preview rounded-2xl bg-slate-100" data-empty={!artwork} data-effect={artwork ? effect : "none"} style={style}>
        {artwork ? <>
          <img src={artwork} alt="Promotional banner motion preview" />
          <div key={`${effect}-${count}-${speed}`} className="cms-motion-overlay" aria-hidden="true">
            {(effect === "falling_petals" || effect === "twinkle") && Array.from({ length: count }, (_, index) => (
              <span key={index} className={effect === "falling_petals" ? "cms-motion-petal" : "cms-motion-star"} style={{
                left: `${5 + ((index * 37) % 90)}%`,
                top: effect === "twinkle" ? `${10 + ((index * 29) % 75)}%` : "-10%",
                animationDelay: `${-index * 0.73 * speed}s`,
                backgroundColor: effect === "falling_petals" ? (index % 2 ? "#FFB52E" : "#E0115F") : undefined,
              }}>{effect === "twinkle" ? "✦" : null}</span>
            ))}
            {effect === "shine_sweep" && <span className="cms-motion-shine" />}
            {effect === "glow_pulse" && <span className="cms-motion-glow" style={{ opacity: { low: 0.35, medium: 0.6, high: 0.9 }[draft.motionIntensity] }} />}
          </div>
        </> : <span className="flex h-full items-center justify-center text-sm text-slate-500">Upload a banner image to preview motion.</span>}
      </div>
      <p className="text-xs text-slate-500">
        Recommended size {spec.recommendedWidth} × {spec.recommendedHeight} px, under {module === "mobile_dashboard" ? formatFileSize(spec.maxFileSize) : "500 KB"}
      </p>
    </div>
  );
}
