import { useEffect, useState } from "react";
import { listProductSelections, type ContentTargetOption, type ProductSelection } from "../api/ContentApi";

const labels = {
  promotional_banner: "Promotion", offers_banner: "Offer", brand_promotional_banner: "Brand promotion",
  featured: "Featured products", flash_sale: "Flash sale", poster: "Poster", dashboard_poster: "Dashboard poster",
  splash: "Splash screen", navbar_background: "Navigation", bottom_slider: "Bottom slider",
};

const rowKey = (row: ProductSelection) => row.zone + "-" + row.contentId + "-" + (row.allProducts ? "all" : row.imageId);

interface Props {
  onUse: (products: ContentTargetOption[]) => void;
  /** Explains what "Use" does with the chosen products (replace or add). */
  note?: string;
}

export default function ProductSelectionPicker({ onUse, note }: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ selections: ProductSelection[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  // The saved list being reviewed and which of its products are ticked.
  const [expanded, setExpanded] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());

  const changePage = (nextPage: number) => {
    setPage(nextPage);
    setResult(null);
    setFailed(false);
    setExpanded(null);
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = window.setTimeout(() => {
      listProductSelections(search.trim(), page)
        .then(data => { if (active) setResult(data); })
        .catch(() => { if (active) setFailed(true); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, search, page]);

  const expand = (row: ProductSelection) => {
    const key = rowKey(row);
    if (expanded === key) { setExpanded(null); return; }
    setExpanded(key);
    setChecked(new Set(row.products.map(product => product.id)));
  };

  const toggle = (id: number) => setChecked(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return <div className="mt-3">
    <button type="button" aria-expanded={open} onClick={() => { changePage(page); setOpen(!open); }}
      className="rounded-lg border border-purple-200 bg-white px-3 py-2 text-xs font-semibold text-purple-800">
      {open ? "Close product lists" : "Reuse products"}
    </button>
    {open && <div className="mt-2 space-y-2 rounded-xl border border-purple-100 bg-white p-3 text-xs">
      <p>{note ?? "Add products from saved campaigns or images. Existing products stay selected and duplicates are skipped. Prices and schedules stay with the original campaign."}</p>
      <input className="w-full rounded-lg border border-slate-200 px-3 py-2" aria-label="Search saved campaigns"
        placeholder="Search by campaign title" value={search} onChange={e => { setSearch(e.target.value); changePage(1); }} />
      {failed ? <p role="alert">Could not load saved products. Reopen this list to retry.</p>
        : !result ? <p>Loading products…</p>
        : !result.selections.length ? <p>No available product selections on this page.</p>
        : <div className="max-h-80 divide-y overflow-y-auto">
          {result.selections.map(row => {
            const key = rowKey(row);
            const isOpen = expanded === key;
            const allTicked = row.products.every(product => checked.has(product.id));
            const count = row.products.filter(product => checked.has(product.id)).length;
            return <div key={key} className="py-1">
              <button type="button" aria-expanded={isOpen} className="block w-full rounded-lg p-2 text-left hover:bg-purple-50" onClick={() => expand(row)}>
                <span className="block font-semibold">{row.title} · {labels[row.zone]}{row.allProducts ? " · All products" : row.imageId ? " · Image #" + row.imageId : ""}</span>
                <span className="block truncate text-slate-600">{row.products.map(product => product.label).join(", ")}</span>
                <span className="font-semibold text-purple-800">{isOpen ? "Hide products" : `Choose from ${row.products.length} product${row.products.length === 1 ? "" : "s"}`}</span>
              </button>
              {isOpen && <div className="mx-2 mb-2 rounded-lg border border-purple-100 bg-purple-50/40 p-2">
                <label className="flex cursor-pointer items-center gap-2 border-b border-purple-100 px-1 pb-2 font-semibold">
                  <input type="checkbox" className="h-4 w-4 accent-[#852BAF]" checked={allTicked}
                    ref={el => { if (el) el.indeterminate = count > 0 && !allTicked; }}
                    onChange={() => setChecked(allTicked ? new Set() : new Set(row.products.map(product => product.id)))} />
                  Select all ({count}/{row.products.length})
                </label>
                <div className="max-h-48 overflow-y-auto pt-1">
                  {row.products.map(product => <label key={product.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 hover:bg-white">
                    <input type="checkbox" className="h-4 w-4 accent-[#852BAF]" checked={checked.has(product.id)} onChange={() => toggle(product.id)} />
                    {product.imageUrl && <img src={product.imageUrl} alt="" className="h-7 w-7 rounded object-cover" />}
                    <span className="truncate">{product.label}</span>
                  </label>)}
                </div>
                <button type="button" disabled={!count}
                  className="mt-2 w-full rounded-lg bg-[#852BAF] px-3 py-2 font-semibold text-white disabled:opacity-40"
                  onClick={() => { onUse(row.products.filter(product => checked.has(product.id))); setOpen(false); }}>
                  Use {count} selected product{count === 1 ? "" : "s"}
                </button>
              </div>}
            </div>;
          })}
        </div>}
      {result && <div className="flex justify-between text-purple-800">
        {page > 1 && <button type="button" onClick={() => changePage(page - 1)}>Previous lists</button>}
        {result.more && <button type="button" onClick={() => changePage(page + 1)}>More lists</button>}
      </div>}
    </div>}
  </div>;
}
