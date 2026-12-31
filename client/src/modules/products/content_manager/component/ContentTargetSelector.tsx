import { useEffect, useState } from "react";
import { FiLink, FiSearch } from "react-icons/fi";
import { toast } from "sonner";
import { listContentTargetOptions, type ContentTargetOption } from "../api/ContentApi";
import type { ContentTargetType } from "../types";
import ProductSelectionPicker from "./ProductSelectionPicker";

interface Props {
  fixed?: boolean;
  perImage?: boolean;
  module?: "product" | "service" | "mobile_dashboard";
  excludeBundles?: boolean;
  title?: string;
  description?: string;
  targetType: ContentTargetType | "";
  targetId: number | null;
  targetIds: number[];
  multiple?: boolean;
  onChange: (targetType: ContentTargetType | "", targetId: number | null, targetIds?: number[]) => void;
}

const fieldClass = "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-purple-400 focus:ring-4 focus:ring-purple-100";
// const R2_BASE_URL = "https://cdn.rewardplanners.com";
// const productImageUrl = (path?: string | null) => !path ? "" : /^https?:\/\//i.test(path) ? path : `${R2_BASE_URL}/${path.replace(/^\/+/, "")}`;

export default function ContentTargetSelector({ fixed, perImage = false, module = "product", excludeBundles = false, title, description, targetType, targetId, targetIds, multiple = false, onChange }: Props) {
  const destinationLabel = targetType.replaceAll("_", " ");
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<ContentTargetOption[]>([]);
  const [loading, setLoading] = useState(false);

  const [selectedLabels, setSelectedLabels] = useState<Record<number, string>>({});
  const isMultiSelection = multiple && ["product", "service"].includes(targetType);
  const selectedId = isMultiSelection ? targetIds[0] : targetId;

  useEffect(() => {
    let active = true;
    setOptions([]);
    setLoading(Boolean(targetType));
    if (!targetType) return;
    const timer = window.setTimeout(async () => {
      try {
        const matches = await listContentTargetOptions(targetType, search, selectedId);
        if (active) setOptions(matches);
      } catch {
        if (!active) return;
        toast.error("Unable to load content destinations");
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, selectedId, targetType]);

  const toggleSelection = (id: number) => {
    const option = options.find(item => item.id === id);
    if (option) setSelectedLabels(labels => ({ ...labels, [id]: option.label }));
    const next = targetIds.includes(id) ? targetIds.filter((value) => value !== id) : [...targetIds, id];
    onChange(targetType, next[0] ?? null, next);
  };

  return (
    <div className="sm:col-span-2 rounded-2xl border border-purple-100 bg-purple-50/40 p-4">
      <div className="flex items-center gap-2"><FiLink className="text-[#852BAF]" /><p className="text-xs font-black text-slate-700">{title ?? (perImage ? "This image's destination" : "Campaign destination")}</p></div>
      <p className="mt-1 text-[11px] text-slate-500">{description ?? <>{module === "service" ? "Choose a service category, individual service, or bundle to open when this banner is tapped." : module === "mobile_dashboard" ? "Choose products, services, or a category to open when this banner is tapped." : "Choose products, a category, or a subcategory to open when this banner is tapped."} {perImage ? "This destination applies only to this image." : "Images without their own destination use this campaign destination."}</>}</p>
      {multiple && module !== "service" && <ProductSelectionPicker onUse={products => {
        const current = targetType === "product" ? targetIds : [];
        const ids = [...new Set([...current, ...products.map(product => product.id)])];
        setSearch("");
        setSelectedLabels(labels => ({ ...labels, ...Object.fromEntries(products.map(product => [product.id, product.label])) }));
        onChange("product", ids[0], ids);
      }} />}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <select hidden={fixed} aria-label="Destination type" value={targetType} onChange={(event) => { onChange(event.target.value as ContentTargetType | "", null, []); setSearch(""); setSelectedLabels({}); }} className={fieldClass}>
          <option value="">{perImage ? "Use campaign fallback" : "No destination"}</option>
          {module !== "service" && <>
            <option value="product">{multiple ? "Products" : "Product"}</option>
            <option value="category">Category</option>
            <option value="subcategory">Subcategory</option>
          </>}
          {module !== "product" && <>
            <option value="service_category">Service category</option>
            <option value="service">Services</option>
            {!excludeBundles && <option value="service_bundle">Service bundle</option>}
          </>}
        </select>
        {targetType && (
          <>
            <label className="relative"><FiSearch className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={targetType === "product" ? "Search product or brand..." : `Search ${destinationLabel}...`} className={`${fieldClass} pl-10`} /></label>
            {isMultiSelection && <p className="text-xs text-slate-500 sm:col-span-2">Choose one {targetType} to open its details or several to open an offer page.</p>}
            {isMultiSelection && targetIds.length > 0 && <div className="flex flex-wrap gap-2 sm:col-span-2">
              {targetType === "product" && <button type="button" className="text-xs font-semibold text-purple-800 underline" onClick={() => {
                setSelectedLabels({}); setSearch(""); onChange("product", null, []);
              }}>Choose different products</button>}
              {targetIds.map(id => {
                const name = options.find(item => item.id === id)?.label ?? selectedLabels[id] ?? (destinationLabel + " #" + id);
                return <button type="button" key={id} onClick={() => toggleSelection(id)} aria-label={"Remove " + name}
                  className="rounded-full bg-purple-100 px-3 py-1 text-xs text-purple-900">{name} &times;</button>;
              })}
            </div>}
            {isMultiSelection ? (
              <div className="max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 sm:col-span-2">
                <p className="px-2 pb-2 text-[11px] font-semibold text-slate-500">{targetIds.length} {targetType}{targetIds.length === 1 ? "" : "s"} selected</p>
                {options.map((option) => (
                  <label key={option.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-purple-50">
                    <input type="checkbox" checked={targetIds.includes(option.id)} onChange={() => toggleSelection(option.id)} className="h-4 w-4 accent-[#852BAF]" />
                    <span>{option.label}</span>
                  </label>
                ))}
                {!loading && !options.length && <p className="px-2 py-3 text-xs text-slate-400">No matching items found.</p>}
              </div>
            ) : (
              <select value={targetId ?? ""} onChange={(event) => onChange(targetType, event.target.value ? Number(event.target.value) : null)} className={fieldClass}>
                <option value="">{loading ? "Loading..." : `Select ${destinationLabel}`}</option>
                {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            )}
          </>
        )}
      </div>
    </div>
  );
}
