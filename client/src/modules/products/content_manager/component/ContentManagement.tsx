import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { FiList, FiPlus } from "react-icons/fi";
import type { AxiosError } from "axios";
import Swal from "sweetalert2";
import { toast } from "sonner";
import type { ContentEntry } from "../types";
import { blankEntry } from "../types";
import type { ContentModule } from "../api/ContentApi";
import { buildEntryFormData, createEntry, deactivateEntry, deleteEntry, duplicateEntry, getEntry, listEntries, updateEntry } from "../api/ContentApi";
import { getResolvedModules } from "../api/ModuleIconApi";
import { fromApiEntry } from "../store/mappers";
import { isGradientConfig, isValidHexColor } from "../utils/cmsColor";
import { getZoneImageSpec } from "../utils/imageDimensions";
import ContentForm from "./ContentForm";
import ContentTable from "./ContentTable";
import LivePreviewPanel from "./LivePreviewPanel";
import ExploreLayoutEditor from "./ExploreLayoutEditor";
import StoreSectionsCms from "./StoreSectionsCms";

import FestivalCollections from "./FestivalCollections";

type View = "festivals" | "table" | "form" | "sections" | "explore";

interface ApiErrorBody {
  message?: string;
  data?: {
    conflicts?: { title: string }[];
  };
}

const asApiError = (err: unknown) => err as AxiosError<ApiErrorBody>;
const errorMessage = (err: unknown, fallback: string) => asApiError(err).response?.data?.message || fallback;
const IMAGE_GALLERY_ZONES = ["offers_banner", "promotional_banner", "brand_promotional_banner"];

const MODULE_LABELS: Record<ContentModule, string> = {
  product: "Product",
  service: "Service",
  payment: "Payment",
  bus_booking: "Bus Booking",
  dineout: "DineOut",
  mobile_dashboard: "Mobile Dashboard",
};

interface ContentManagementProps {
  module: ContentModule;
}

export default function ContentManagement({ module }: ContentManagementProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [entries, setEntries] = useState<ContentEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>(() =>
    searchParams.get("view") === "festivals" && (module === "product" || module === "service")
      ? "festivals"
      : "table"
  );
  const [draft, setDraft] = useState<ContentEntry>(() => blankEntry("navbar_background"));
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(new Date());
  const moduleLabel = MODULE_LABELS[module];
  const changeView = (next: View) => {
    setView(next);
    const params = new URLSearchParams(searchParams);
    if (next === "festivals" && (module === "product" || module === "service")) params.set("view", "festivals");
    else params.delete("view");
    setSearchParams(params, { replace: true });
  };

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (module !== "product" && module !== "service") return;
    setView(searchParams.get("view") === "festivals" ? "festivals" : (current) => current === "festivals" ? "table" : current);
  }, [module, searchParams]);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listEntries({ pageSize: 200, module });
      setEntries(result.entries.map(fromApiEntry));
    } catch (err) {
      toast.error(errorMessage(err, "Failed to load content entries"));
    } finally {
      setLoading(false);
    }
  }, [module]);

  useEffect(() => { void loadEntries(); }, [loadEntries]);

  // What the mobile app's top navbar actually shows - fetched once here and passed down so
  // the preview never diverges from the real GET /content/resolved/modules response.
  const { data: moduleIcons = [] } = useQuery({
    queryKey: ["content", "resolved-modules"],
    queryFn: getResolvedModules,
  });

  const startAdd = () => { setDraft({ ...blankEntry("navbar_background"), contentType: module === "mobile_dashboard" ? "image" : "color" }); changeView("form"); };
  const startEdit = async (entry: ContentEntry) => {
    if (!entry.id) return;
    try {
      const detail = await getEntry(entry.id);
      setDraft(fromApiEntry(detail));
      changeView("form");
    } catch (err) {
      toast.error(errorMessage(err, "Failed to load content entry"));
    }
  };
  const patchDraft = (patch: Partial<ContentEntry>) => setDraft((prev) => ({ ...prev, ...patch }));

  const validate = (entry: ContentEntry, requireContentValue: boolean) => {
    if (!entry.title.trim()) return "Title / Label is required.";
    if (entry.targetType && !entry.targetId) return `Select a ${entry.targetType} for this content destination.`;
    if (requireContentValue) {
      if (entry.contentType === "color") {
        const colorValue = entry.colorValue.trim();
        if (!colorValue) return "Pick a color for this zone.";
        if (colorValue.startsWith("{")) {
          try {
            if (!isGradientConfig(JSON.parse(colorValue) as unknown)) {
              return "Gradient must have at least two valid HEX colors and a valid direction.";
            }
          } catch {
            return "Gradient color data is invalid.";
          }
        } else if (!isValidHexColor(colorValue)) {
          return "Enter a valid HEX color, for example #852BAF.";
        }
      }
      if (entry.contentType === "image" && IMAGE_GALLERY_ZONES.includes(entry.zone) && !(entry.images ?? []).length) {
        return "Add at least one campaign image.";
      }
      if (entry.contentType === "image" && !IMAGE_GALLERY_ZONES.includes(entry.zone) && !entry.imageUrl.trim()) {
        return "Upload an image for this zone.";
      }
    }
    if (entry.startAt && entry.endAt && new Date(entry.endAt) <= new Date(entry.startAt)) {
      return "End Date must be after Start Date.";
    }
    return null;
  };

  const handleSaveDraft = async () => {
    const error = validate(draft, false);
    if (error) { await Swal.fire("Can't save", error, "warning"); return; }

    setSaving(true);
    try {
      const fd = buildEntryFormData(draft, { isPublished: false, imageFile: draft.imageFile, module });
      if (draft.id) await updateEntry(draft.id, fd);
      else await createEntry(fd);
      await loadEntries();
      changeView("table");
      toast.success("Saved as draft");
    } catch (err) {
      toast.error(errorMessage(err, "Save failed"));
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = () => {
    toast.message("Live preview updated", { description: "This is a preview only — nothing has been saved yet." });
  };

  const handlePublish = async () => {
    const error = validate(draft, true);
    if (error) { await Swal.fire("Can't publish", error, "warning"); return; }

    setSaving(true);
    try {
      const fd = buildEntryFormData(draft, { isPublished: true, imageFile: draft.imageFile, module });
      if (draft.id) await updateEntry(draft.id, fd);
      else await createEntry(fd);
      await loadEntries();
      changeView("table");
      toast.success("Published");
    } catch (err: unknown) {
      const apiError = asApiError(err);
      if (apiError.response?.status === 409) {
        const conflicts = apiError.response.data?.data?.conflicts || [];
        const result = await Swal.fire({
          title: "Scheduling conflict detected",
          html: `This overlaps with <b>${conflicts.map((conflict) => conflict.title).join(", ")}</b> in the same zone. The higher priority entry will be shown. Publish anyway?`,
          icon: "warning",
          showCancelButton: true,
          confirmButtonText: "Publish anyway",
          confirmButtonColor: "#852BAF",
        });
        if (result.isConfirmed) {
          try {
            const fd = buildEntryFormData(draft, { isPublished: true, forcePublish: true, imageFile: draft.imageFile, module });
            if (draft.id) await updateEntry(draft.id, fd);
            else await createEntry(fd);
            await loadEntries();
            changeView("table");
            toast.success("Published");
          } catch (forceErr) {
            toast.error(errorMessage(forceErr, "Publish failed"));
          }
        }
      } else {
        toast.error(errorMessage(err, "Publish failed"));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (entry: ContentEntry) => {
    try {
      await duplicateEntry(entry.id);
      await loadEntries();
      toast.success("Duplicated as a new draft");
    } catch (err) {
      toast.error(errorMessage(err, "Duplicate failed"));
    }
  };

  const handleDelete = async (entry: ContentEntry) => {
    if (entry.isDefault) return;
    const result = await Swal.fire({
      title: `Remove "${entry.title}"?`,
      text: "This entry will no longer be shown in the app.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Remove",
      confirmButtonColor: "#DC2626",
    });
    if (!result.isConfirmed) return;
    try {
      await deleteEntry(entry.id);
      await loadEntries();
      toast.success("Removed");
    } catch (err) {
      toast.error(errorMessage(err, "Delete failed"));
    }
  };

  const handleDeactivateNow = async (entry: ContentEntry) => {
    try {
      await deactivateEntry(entry.id);
      await loadEntries();
      toast.success(`"${entry.title}" deactivated — zone reverts to Default`);
    } catch (err) {
      toast.error(errorMessage(err, "Deactivate failed"));
    }
  };

  return (
    <main className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Home screen content</h1>
          <p className="mt-1 text-sm text-slate-500">
            {module === "mobile_dashboard"
              ? "The header and slider appear on Home. Promotional banners, brand promotions and offers appear on Explore."
              : `Manage the navbar, promotional banner and offers banner shown on the ${moduleLabel} home screen.`}
          </p>
          {module === "mobile_dashboard" && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              {([["Top header", "navbar_background"], ["Bottom slider", "bottom_slider"], ["Promotional banner", "promotional_banner"]] as const).map(([label, zone]) => {
                const spec = getZoneImageSpec(zone, module);
                return <span key={zone}>{label} <b>{spec.recommendedWidth} &times; {spec.recommendedHeight} px</b> ({spec.recommendedRatioLabel})</span>;
              })}
            </div>
          )}
        </div>
          <div className="flex flex-wrap w-fit gap-1 rounded-lg border border-gray-200 bg-white p-1">
            {(module === "product" || module === "service") && <button onClick={() => changeView("festivals")} className={view === "festivals" ? "rounded-md bg-[#852BAF] px-3 py-2 text-sm text-white" : "px-3 py-2 text-sm"}>Festival Collections</button>}
            {module === "mobile_dashboard" && <button onClick={() => changeView("explore")} className={view === "explore" ? "rounded-md bg-[#852BAF] px-3 py-2 text-sm text-white" : "px-3 py-2 text-sm"}>Explore layout</button>}
            {module === "product" && <button onClick={() => changeView("sections")} className={`rounded-md px-3 py-2 text-sm font-medium ${view === "sections" ? "bg-[#852BAF] text-white" : "text-slate-600"}`}>Sections</button>}
            <button
              onClick={() => changeView("table")}
              className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition ${view === "table" ? "bg-[#852BAF] text-white" : "text-slate-600 hover:bg-purple-50"}`}
            >
              <FiList /> Content
            </button>
            <button
              onClick={startAdd}
              className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition ${view === "form" ? "bg-[#852BAF] text-white" : "text-slate-600 hover:bg-purple-50"}`}
            >
              <FiPlus /> Create
            </button>
          </div>
      </header>

      {view === "festivals" && (module === "product" || module === "service") ? <FestivalCollections key={module} module={module} /> : view === "explore" && module === "mobile_dashboard" ? <ExploreLayoutEditor /> : view === "sections" && module === "product" ? <StoreSectionsCms /> : view === "table" ? (
        <ContentTable
          module={module}
          entries={entries}
          now={now}
          loading={loading}
          onEdit={startEdit}
          onDuplicate={(entry) => void handleDuplicate(entry)}
          onDelete={(entry) => void handleDelete(entry)}
          onDeactivateNow={(entry) => void handleDeactivateNow(entry)}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
          <ContentForm
            draft={draft}
            entries={entries}
            now={now}
            module={module}
            onChange={patchDraft}
            onSaveDraft={() => void handleSaveDraft()}
            onPreview={handlePreview}
            onPublish={() => void handlePublish()}
            saving={saving}
          />
          <LivePreviewPanel entries={entries} draft={draft} now={now} module={module} moduleIcons={moduleIcons} />
        </div>
      )}
    </main>
  );
}
