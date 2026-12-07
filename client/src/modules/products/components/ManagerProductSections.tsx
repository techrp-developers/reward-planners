import { useState } from "react";
import { api } from "../../../common/api/api";
import ProductSectionsDisplay, { type ProductSection } from "./ProductSectionsDisplay";

export default function ManagerProductSections({ productId, sections, onSaved }: {
  productId: string;
  sections: ProductSection[];
  onSaved: (sections: ProductSection[]) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<ProductSection[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function edit() {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const [catalogue, assignments] = await Promise.all([
        api.get("/store-sections"), api.get(`/store-sections/products/${productId}`),
      ]);
      if (!catalogue.data.success || !assignments.data.success) throw new Error("Unable to load sections");
      const assigned: ProductSection[] = assignments.data.data;
      setOptions(catalogue.data.data.filter((section: ProductSection) => Number(section.is_active) === 1 || assigned.some(item => item.section_id === section.section_id)));
      setSelected(assigned.map(section => section.section_id));
      setEditing(true);
    } catch {
      setError("Unable to load sections. Please try again.");
    } finally { setBusy(false); }
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.put(`/store-sections/products/${productId}`, { section_ids: selected });
      if (!data.success) throw new Error("Unable to save sections");
      onSaved(options.filter(section => data.section_ids.includes(section.section_id)));
      setEditing(false);
      setSaved(true);
    } catch {
      setError("Unable to save sections. Please retry, or cancel and reopen to reload available sections.");
    } finally { setBusy(false); }
  }

  return <div className="mb-5 rounded-lg border border-gray-200 p-4">
    {!editing ? <>
      <ProductSectionsDisplay sections={sections} />
      <button type="button" disabled={busy} onClick={edit} className="text-sm font-semibold text-purple-700 disabled:opacity-50">{busy ? "Loading…" : "Edit sections"}</button>
    </> : <fieldset disabled={busy}>
      <legend className="mb-2 text-sm font-semibold text-gray-700">Suitable for</legend>
      <p className="mb-3 text-sm text-gray-500">Choose all applicable sections. This saves directly without vendor resubmission or changing approval status.</p>
      <div className="flex flex-wrap gap-4">
        {options.map(section => <label key={section.section_id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={selected.includes(section.section_id)}
            disabled={Number(section.is_active) === 0 && !selected.includes(section.section_id)}
            onChange={event => setSelected(ids => event.target.checked ? [...ids, section.section_id] : ids.filter(id => id !== section.section_id))} />
          {section.name}{Number(section.is_active) === 0 && " (inactive)"}
        </label>)}
      </div>
      {!selected.length && <p className="mt-3 text-sm text-gray-500">No sections selected — general catalogue only.</p>}
      <div className="mt-4 flex gap-3">
        <button type="button" onClick={save} className="rounded-lg bg-purple-700 px-4 py-2 text-sm text-white">{busy ? "Saving…" : "Save sections"}</button>
        <button type="button" onClick={() => { setEditing(false); setError(""); }} className="px-3 py-2 text-sm">Cancel</button>
      </div>
    </fieldset>}
    {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
    {saved && <p role="status" className="mt-3 text-sm text-green-700">Sections saved.</p>}
  </div>;
}
