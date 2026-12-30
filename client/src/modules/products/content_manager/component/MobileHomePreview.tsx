import { useRef, useState } from "react";
import { FiArrowLeft, FiBell, FiChevronsRight, FiUser } from "react-icons/fi";
import { defaultOrder, exploreLabels, isBanner, type ExploreKey } from "../api/exploreLayout";
import { getZoneImageSpec } from "../utils/imageDimensions";
import { extractPromotionalImages } from "../utils/promotionalBanner";
import { cmsColorToBackground } from "../utils/cmsColor";
import type { ContentEntry, Zone } from "../types";
import type { ResolvedModuleIcon } from "../api/ModuleIconApi";
import MobileStatusBar from "./MobileStatusBar";
import MobileNavbarPreview from "./MobileNavbarPreview";
import BrandPromotionalBanner from "./BrandPromotionalBanner";
import PromotionalBanner from "./PromotionalBanner";
import MobileOffersPreview from "./MobileOffersPreview";
import MobileBottomNav from "./MobileBottomNav";

interface Props {
  order?: ExploreKey[];
  dashboard: boolean;
  startOnExplore: boolean;
  resolve: (zone: Zone) => ContentEntry | undefined;
  moduleIcons: ResolvedModuleIcon[];
  previewModule: string;
  onSelectModule: (moduleKey: string) => void;
}

function ExploreSlider({ slider, onOpen }: { slider?: ContentEntry; onOpen: () => void }) {
  const start = useRef<number | null>(null);
  const [offset, setOffset] = useState(0);
  return (
    <div className="shrink-0 bg-white p-3">
      <button type="button"
        className="relative mx-auto flex w-full max-w-[257px] touch-pan-y select-none items-center overflow-hidden rounded-full bg-violet-900 p-1"
        style={{ aspectRatio: getZoneImageSpec("bottom_slider", "mobile_dashboard").recommendedRatio }}
        onPointerDown={event => {
          start.current = event.clientX;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          if (start.current === null) return;
          const width = event.currentTarget.getBoundingClientRect().width;
          setOffset(Math.min(1, Math.max(0, (event.clientX - start.current) / (width * 0.78))));
        }}
        onPointerCancel={() => { start.current = null; setOffset(0); }}
        onPointerUp={event => {
          if (start.current === null) return;
          const distance = event.clientX - start.current;
          start.current = null;
          setOffset(0);
          if (Math.abs(distance) < 6 || distance >= event.currentTarget.getBoundingClientRect().width * 0.6) onOpen();
        }}
        onClick={event => { if (event.detail === 0) onOpen(); }}>
        {slider?.imageUrl && <img src={slider.imageUrl} draggable={false} alt="Bottom slider background" className="absolute inset-0 h-full w-full object-cover" />}
        <span className="relative grid aspect-square h-full shrink-0 place-items-center rounded-full border border-[#F5CB78] bg-[#FFF5DD] text-[#211509]"
          style={{ left: (offset * 80) + "%" }}><FiChevronsRight size={22} /></span>
        <span className="relative flex-1 truncate px-2 text-center text-sm font-bold text-white drop-shadow-md"
          style={{ opacity: 1 - offset }}>{slider?.ctaText || "Slide to Explore"}</span>
      </button>
    </div>
  );
}

function DashboardHome({ resolve, onOpen }: Pick<Props, "resolve"> & { onOpen: () => void }) {
  const navbar = resolve("navbar_background");
  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="relative shrink-0 bg-violet-900" style={{
        aspectRatio: getZoneImageSpec("navbar_background", "mobile_dashboard").recommendedRatio,
        ...(navbar?.contentType === "color" ? cmsColorToBackground(navbar.colorValue) : {}),
      }}>
        {navbar?.contentType === "image" && navbar.imageUrl && (
          <img src={navbar.imageUrl} alt="Top header background" className="absolute inset-0 h-full w-full object-cover" />
        )}
        <div className="relative flex h-full flex-col justify-between pb-3" style={{ color: navbar?.textColor || (navbar?.imageUrl ? "#171717" : "#fff") }}>
          <MobileStatusBar />
          <div className="flex items-center gap-2 px-4 text-sm font-bold">
            <FiUser /><span className="flex-1 truncate">{navbar?.title || "Hello, there!"}</span><FiBell />
          </div>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-evenly gap-4 overflow-y-auto p-4 text-slate-900">
        <div className="mx-auto grid aspect-square w-1/2 shrink-0 place-content-center rounded-full border-8 border-dashed border-slate-200 text-center">
          <strong className="text-3xl">0%</strong><span className="text-sm">Daily target</span>
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm font-semibold">
          {["Daily Steps", "Calories", "Active time", "Heart rate"].map((label, i) => (
            <div key={label} className={"rounded-2xl p-4 " + ["bg-emerald-200", "bg-orange-200", "bg-purple-200", "bg-violet-600 text-white"][i]}>
              {label}<div className="mt-4">&mdash;</div>
            </div>
          ))}
        </div>
      </div>
      <ExploreSlider slider={resolve("bottom_slider")} onOpen={onOpen} />
    </div>
  );
}

function visibleBanner(entry?: ContentEntry) {
  return entry?.contentType === "color" || extractPromotionalImages(entry).length ? entry : undefined;
}

export default function MobileHomePreview({ dashboard, order = defaultOrder, startOnExplore, resolve, moduleIcons, previewModule, onSelectModule }: Props) {
  const [exploring, setExploring] = useState(startOnExplore);
  if (dashboard && !exploring) return <DashboardHome resolve={resolve} onOpen={() => setExploring(true)} />;

  if (dashboard) {
    const banners = order.filter(isBanner).map(key => visibleBanner(resolve(key)));
    return (
      <div className="flex h-full flex-col bg-white text-slate-900">
        <div className="bg-[#29041D] text-white"><MobileStatusBar /></div>
        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-5">
          <button type="button" aria-label="Back to dashboard" className="absolute left-3 top-2 z-10 rounded-full bg-black/50 p-2 text-white" onClick={() => setExploring(false)}>
            <FiArrowLeft />
          </button>
          {(!isBanner(order[0]) || !banners[0]) && <h3 className="bg-[#29041D] py-3 pl-14 font-bold text-white">Explore</h3>}
          {!banners.some(Boolean) && <p className="p-3 text-center text-xs text-slate-500">No banners to preview on Explore.</p>}
          {order.map((key, index) => {
            if (isBanner(key)) {
              const entry = visibleBanner(resolve(key));
              return entry && <PromotionalBanner key={key} module="mobile_dashboard" entry={entry} className={index ? "mx-4 mt-5" : ""} />;
            }
            return <section key={key} className="mt-5 px-4">
              <h4 className="mb-3 text-base font-bold">{exploreLabels[key]}</h4>
              <div className="flex gap-3" aria-hidden="true">
                {Array.from({ length: key === "travel_play" ? 2 : 4 }, (_, i) => <div key={i} className="flex-1">
                  <div className={key === "discover_products" ? "aspect-square rounded-full bg-purple-50" : "h-14 rounded-xl bg-slate-100"} />
                  <div className="mx-auto mt-2 h-2 w-2/3 rounded bg-slate-100" />
                </div>)}
              </div>
            </section>;
          })}
        </div>
      </div>
    );
  }
  const promo = visibleBanner(resolve("promotional_banner"));
  const brand = visibleBanner(resolve("brand_promotional_banner"));
  const offers = visibleBanner(resolve("offers_banner"));
  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0B0617]">
      <div className="shrink-0 text-white"><MobileStatusBar /></div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <MobileNavbarPreview entry={resolve("navbar_background")} moduleIcons={moduleIcons} previewModule={previewModule} onSelectModule={onSelectModule} />
        <div className="space-y-4 pb-4">
          <PromotionalBanner entry={promo ?? null} />
          <BrandPromotionalBanner entry={brand ?? null} />
          <MobileOffersPreview entry={offers} />

        </div>
      </div>
      <div className="shrink-0"><MobileBottomNav /></div>
    </div>
  );
}
