import { FiBell, FiChevronsRight, FiUser } from "react-icons/fi";
import { getZoneImageSpec } from "../utils/imageDimensions";
import type { ContentEntry, Zone } from "../types";
import type { ResolvedModuleIcon } from "../api/ModuleIconApi";
import MobileStatusBar from "./MobileStatusBar";
import MobileNavbarPreview from "./MobileNavbarPreview";
import BrandPromotionalBanner from "./BrandPromotionalBanner";
import PromotionalBanner from "./PromotionalBanner";
import MobileOffersPreview from "./MobileOffersPreview";
import MobileBottomNav from "./MobileBottomNav";

interface Props {
  dashboard: boolean;
  resolve: (zone: Zone) => ContentEntry | undefined;
  moduleIcons: ResolvedModuleIcon[];
  previewModule: string;
  onSelectModule: (moduleKey: string) => void;
}

/** Composes the CMS-controlled zones into one scrollable "home screen" - the same shape as the real app's layout. */
export default function MobileHomePreview({ dashboard, resolve, moduleIcons, previewModule, onSelectModule }: Props) {
  const slider = dashboard ? resolve("bottom_slider") : undefined;
  const navbar = resolve("navbar_background");
  const promo = resolve("promotional_banner");
  const brand = resolve("brand_promotional_banner");
  const offers = resolve("offers_banner");

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0B0617]">
      {dashboard && navbar?.contentType === "image" && navbar.imageUrl ? (
        <div className="relative shrink-0" style={{ aspectRatio: getZoneImageSpec("navbar_background", "mobile_dashboard").recommendedRatio }}>
          <img src={navbar.imageUrl} alt="Top header background" className="absolute inset-0 h-full w-full object-cover" />
          <div className="relative flex h-full flex-col justify-between pb-3" style={{ color: navbar.textColor || "#fff" }}>
            <MobileStatusBar />
            <div className="flex items-center gap-2 px-4 text-sm font-bold">
              <FiUser /><span className="flex-1 truncate">{navbar.title || "Hello, there!"}</span><FiBell />
            </div>
          </div>
        </div>
      ) : <div className="shrink-0 text-white"><MobileStatusBar /></div>}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!(dashboard && navbar?.contentType === "image" && navbar.imageUrl) && <MobileNavbarPreview entry={navbar} moduleIcons={moduleIcons} previewModule={previewModule} onSelectModule={onSelectModule} />}
        <div className="space-y-4 pb-4">
        <PromotionalBanner entry={promo ?? null} />
        <BrandPromotionalBanner entry={brand ?? null} />
        <MobileOffersPreview entry={offers} />
        </div>
      </div>

      {slider?.imageUrl ? (
        <div className="shrink-0 bg-white p-3">
          <div className="relative mx-auto flex w-full max-w-[257px] items-center overflow-hidden rounded-full bg-slate-800 p-1"
            style={{ aspectRatio: getZoneImageSpec("bottom_slider", "mobile_dashboard").recommendedRatio }}>
            <img src={slider.imageUrl} alt="Bottom slider background" className="absolute inset-0 h-full w-full object-cover" />
            <span className="relative grid aspect-square h-full shrink-0 place-items-center rounded-full bg-white text-slate-900"><FiChevronsRight size={22} /></span>
            <span className="relative flex-1 truncate px-2 text-center text-sm font-bold text-white drop-shadow-md">{slider.ctaText || "Slide to Explore"}</span>
          </div>
        </div>
      ) : <div className="shrink-0"><MobileBottomNav /></div>}
    </div>
  );
}
