import { useEffect, useState } from "react";
import { api } from "../../../common/api/api";

interface SectionOption {
  section_id: number;
  name: string;
  is_active: number;
  selected: number;
}

export default function ProductSectionPicker({ productId, value, onChange, disabled }: {
  productId?: string;
  value: number[] | undefined;
  onChange: (ids: number[] | undefined) => void;
  disabled?: boolean;
}) {
  const [options, setOptions] = useState<SectionOption[]>([]);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    onChange(undefined);
    setError(false);
    api.get("/product/section-options", { params: productId ? { product_id: productId } : {} })
      .then(({ data }) => {
        if (cancelled) return;
        if (!data.success || !Array.isArray(data.data)) throw new Error("Unable to load sections");
        setOptions(data.data);
        onChange(data.data.filter((section: SectionOption) => section.selected).map((section: SectionOption) => section.section_id));
      })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [productId, onChange, attempt]);

  return <fieldset className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" disabled={disabled}>
    <legend className="px-2 text-sm font-semibold text-gray-700">Suitable for (optional)</legend>
    <p className="text-sm text-gray-500">Choose all sections that fit this product. Leave blank for products such as appliances.</p>
    {error ? <p role="alert" className="text-sm text-red-600">Unable to load sections. <button type="button" className="underline" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>
      : value === undefined ? <p role="status" className="text-sm text-gray-500">Loading sections…</p>
      : <div className="flex flex-wrap gap-4">{options.map(section => <label key={section.section_id} className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={value.includes(section.section_id)}
          disabled={!section.is_active && !value.includes(section.section_id)}
          onChange={event => onChange(event.target.checked ? [...value, section.section_id] : value.filter(id => id !== section.section_id))}
          className="h-4 w-4 accent-[#852BAF]" />
        {section.name}{!section.is_active && " (inactive)"}
      </label>)}{!options.length && <p className="text-sm text-gray-500">No sections available.</p>}</div>}
  </fieldset>;
}
