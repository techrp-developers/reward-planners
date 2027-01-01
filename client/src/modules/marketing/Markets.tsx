import { createContext, useContext, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { api } from "../../common/api/api";
import { useAuth } from "../../common/auth/useAuth";
import { newAd, phase, placements, type Ad, type Creative, type Report } from "./mobileAd";
import { MarketPage, type Market, type Page, type MarketEvent, type Section, type Goods } from "./MarketPage";

const root = "/auth/marketing/mobile-ads";
const kinds = {
  text: "About the event",
  poster: "Poster",
  brands: "Participating brands",
  products: "Featured products",
  carousel: "Product carousel",
  gallery: "Gallery",
  countdown: "Opening in",
  button: "Explore",
};
type Company = { company_id: number; company_name: string };
const errorMessage = (err: unknown) =>
  (isAxiosError(err) && err.response?.data?.message) || "Could not complete the request. Please retry.";
const local = (value: number) =>
  value ? new Date(value - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
const section = (kind: keyof typeof kinds): Section => ({
  kind,
  title: kinds[kind],
  text: "",
  image: "",
  company: 0,
  items: [],
});
function create(): Ad {
  const ad = newAd();
  return {
    ...ad,
    creative: {
      ...ad.creative,
      brand: "Flea Market",
      format: "banner",
      button: "Explore market",
      coupon: false,
      placements: ["home", "shopping", "services", "offers"],
      market: {
        theme: "#472466",
        hero: "",
        events: [],
        banners: {},
        sections: [section("text"), section("brands"), section("products")],
      },
    },
  };
}
function toggle<T>(array: T[], value: T) {
  return array.includes(value) ? array.filter((v) => v !== value) : [...array, value];
}
const UploadBusy = createContext<(value: boolean) => void>(() => {});
function Upload({ label, value, onChange }: { label: string; value?: string; onChange: (key: string) => void }) {
  const uploading = useContext(UploadBusy);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <div>
      <label>
        {label}
        <input
          type="file"
          accept="image/jpeg,image/webp,image/png"
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            e.target.value = "";
            setError("");
            setBusy(true);
            uploading(true);
            const data = new FormData();
            data.append("media", file);
            try {
              onChange((await api.post(root + "/media", data)).data.media);
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
              uploading(false);
            }
          }}
        />
      </label>
      {busy && "Uploading…"}
      {error && <p role="alert">{error}</p>}
      {value && (
        <div className="flex gap-2 items-center">
          <img className="h-14 rounded" alt={label} src={"https://cdn.rewardplanners.com/" + value} />
          <button onClick={() => onChange("")}>Remove</button>
        </div>
      )}
    </div>
  );
}
function Items({
  s,
  events,
  update,
  owner,
}: {
  s: Section;
  events: number[];
  update: (items: Goods[]) => void;
  owner: number;
}) {
  const [search, setSearch] = useState("");
  const brands = s.kind === "brands",
    gallery = s.kind === "gallery";
  const [kind, setKind] = useState(gallery ? "local" : brands ? "brand" : "product");
  const results = useQuery({
    queryKey: ["market-items", owner, kind, events, search],
    enabled: kind !== "local",
    queryFn: async () =>
      (await api.get<Goods[]>(root + "/market/catalogue", { params: { events: events.join(","), kind, search } }))
        .data,
  });
  return (
    <div className="space-y-2">
      <select aria-label="Source" value={kind} onChange={(e) => setKind(e.target.value)}>
        {!gallery &&
          (brands ? (
            <>
              <option value="brand">Catalogue brands</option>
              <option value="vendor">Participating vendors</option>
            </>
          ) : (
            <>
              <option value="product">Onboarded products</option>
              <option value="event">Event stock</option>
            </>
          ))}
        <option value="local">{gallery ? "Gallery image" : brands ? "Local seller" : "Local product"}</option>
      </select>
      {kind === "local" ? (
        <button onClick={() => update([...s.items, { kind, id: 0, name: "" }])}>
          + Add {gallery ? "image" : brands ? "seller" : "product"}
        </button>
      ) : (
        <>
          <input placeholder="Search by name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="max-h-44 overflow-auto">
            {results.isError
              ? "Catalogue unavailable"
              : results.isLoading
              ? "Loading…"
              : !results.data?.length
              ? "No matches for these events"
              : results.data.map((row) => (
                  <label className="fm-option" key={row.id}>
                    <input
                      type="checkbox"
                      checked={s.items.some((i) => i.kind === kind && i.id === row.id)}
                      onChange={(e) =>
                        update(
                          e.target.checked
                            ? [...s.items, row]
                            : s.items.filter((i) => i.kind !== kind || i.id !== row.id)
                        )
                      }
                    />
                    {row.src && <img className="w-10 h-10 object-contain" src={row.src} alt="" />}
                    {row.schedule && (
                      <small>
                        Event #{row.schedule} / {row.sku}
                      </small>
                    )}
                    {row.name} · #{row.id} {row.brand} {row.price && "₹" + row.price}
                  </label>
                ))}
          </div>
        </>
      )}
      {s.items.map((item, i) => {
        const patch = (change: Partial<Goods>) =>
          update(s.items.map((v, n) => (n === i ? { ...v, ...change } : v)));
        return (
          <details key={i} className="rounded-xl border p-3" open={item.kind === "local" || undefined}>
            <summary>
              {item.name || "New item"} · {item.kind}
            </summary>
            {item.kind === "local" && (
              <>
                <label>
                  Name
                  <input value={item.name} onChange={(e) => patch({ name: e.target.value })} />
                </label>
                {!brands && !gallery && (
                  <>
                    <label>
                      Seller name
                      <input value={item.brand || ""} onChange={(e) => patch({ brand: e.target.value })} />
                    </label>
                    <label>
                      Price ₹
                      <input
                        type="number"
                        min="0"
                        value={item.price ?? ""}
                        onChange={(e) => patch({ price: e.target.value })}
                      />
                    </label>
                  </>
                )}
              </>
            )}
            <Upload label={brands ? "Logo" : "Image"} value={item.image} onChange={(image) => patch({ image })} />
            <label>
              Description
              <textarea value={item.text || ""} onChange={(e) => patch({ text: e.target.value })} />
            </label>
            {!gallery && (
              <label>
                Stall number
                <input value={item.stall || ""} onChange={(e) => patch({ stall: e.target.value })} />
              </label>
            )}
            <button onClick={() => update(s.items.filter((_, n) => n !== i))}>Remove item</button>
          </details>
        );
      })}
    </div>
  );
}
function ReportTable({ id }: { id: number }) {
  const report = useQuery({
    queryKey: ["market-report", id],
    queryFn: async () =>
      (
        await api.get<{ company_name: string; kind: string; event_type: string; total: number; people: number }[]>(
          root + "/" + id + "/market-report"
        )
      ).data,
  });
  if (!report.data?.length)
    return <p>{report.isError ? "Reports unavailable" : report.isLoading ? "Loading…" : "No activity yet"}</p>;
  return (
    <table className="w-full text-left">
      <thead>
        <tr>
          <th>Company</th>
          <th>Source</th>
          <th>Action</th>
          <th>Total</th>
          <th>People</th>
        </tr>
      </thead>
      <tbody>
        {report.data.map((r, i) => (
          <tr key={i}>
            <td>{r.company_name}</td>
            <td>{r.kind.slice(7)}</td>
            <td>{r.event_type}</td>
            <td>{r.total}</td>
            <td>{r.people}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
export default function Markets() {
  const { user } = useAuth(),
    cache = useQueryClient(),
    owner = Number(user?.user_id);
  const [draft, setDraft] = useState<Ad>(),
    [preview, setPreview] = useState<Page>(),
    [company, setCompany] = useState(0),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [report, setReport] = useState<number>();
  const list = useQuery({
    queryKey: ["mobile-ads", owner],
    refetchInterval: 60000,
    queryFn: async () => (await api.get<{ ads: Report[]; companies: Company[] }>(root)).data,
  });
  const schedules = useQuery({
    queryKey: ["market-events", owner],
    enabled: !!draft,
    queryFn: async () => (await api.get<MarketEvent[]>(root + "/market/schedules")).data,
  });
  const { data } = list;
  if (!data) return <p>{list.isError ? "Campaigns unavailable" : "Loading campaigns…"}</p>;
  const companies = data.companies;
  const ads = data.ads.filter((a) => a.creative.market);
  function edit(ad?: Ad) {
    setDraft(ad);
    setPreview(undefined);
    setCompany(0);
    setError("");
  }
  async function save(ad: Ad, status: Ad["status"], show = false) {
    setError("");
    setBusy(true);
    try {
      const payload = {
        ...ad,
        status,
        company: ad.companies.includes(company) ? company : ad.companies[0],
        creative: { ...ad.creative, cardStarts: ad.starts, cardEnds: ad.ends },
      };
      const response = await api.post(root + (show ? "/market/preview" : ""), payload);
      if (show) {
        setPreview(response.data);
        return;
      }
      edit();
      await cache.invalidateQueries({ queryKey: ["mobile-ads"] });
      await cache.invalidateQueries({ queryKey: ["marketing-overview"] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  if (!draft)
    return (
      <div className="mk fm-admin space-y-4">
        <header className="mk-hero">
          <div>
            <h1>Flea Market</h1>
            <p>Promote workplace events and curate each company's collection.</p>
          </div>
          <button onClick={() => edit(create())}>+ Create campaign</button>
        </header>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Object.entries({
            Campaigns: ads.length,
            Live: ads.filter((a) => phase(a) === "live").length,
            Views: ads.reduce((n, a) => n + a.views, 0),
            Clicks: ads.reduce((n, a) => n + a.clicks, 0),
          }).map(([k, v]) => (
            <div className="mk-card" key={k}>
              {k}
              <strong className="block text-2xl">{v}</strong>
            </div>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        {!ads.length && <p className="mk-card">Create your first campaign using a scheduled Flea Market event.</p>}
        {ads.map((a) => (
          <div key={a.id} className="mk-card space-y-3">
            <h2>
              {a.creative.title} · {phase(a)}
            </h2>
            <p>
              {a.companies.length} companies · {a.views} views · {a.clicks} clicks
            </p>
            <fieldset disabled={busy} className="flex flex-wrap gap-2">
              <button onClick={() => edit(a)}>Edit</button>
              <button onClick={() => edit({ ...a, id: undefined, revision: undefined, status: "draft" })}>
                Duplicate
              </button>
              <button onClick={() => save(a, a.status === "active" ? "paused" : "active")}>
                {a.status === "active" ? "Pause" : "Publish"}
              </button>
              {a.status !== "archived" && <button onClick={() => save(a, "archived")}>Archive</button>}
              <button onClick={() => setReport(report === a.id ? undefined : a.id)}>Analytics</button>
            </fieldset>
            {report === a.id && <ReportTable id={a.id} />}
          </div>
        ))}
      </div>
    );
  const c = draft.creative,
    m = c.market!;
  const change = (patch: Partial<Ad>) => {
    setDraft((prev) => prev && { ...prev, ...patch });
    setPreview(undefined);
  };
  const creative = (patch: Partial<Creative>) => change({ creative: { ...c, ...patch } });
  const market = (patch: Partial<Market>) => creative({ market: { ...m, ...patch } });
  const available = schedules.data?.filter((e) => draft.companies.includes(Number(e.company))) || [];
  function target(ids: number[]) {
    change({
      companies: ids,
      creative: {
        ...c,
        market: {
          ...m,
          events: m.events.filter((id) =>
            schedules.data?.some((e) => e.id === id && ids.includes(Number(e.company)))
          ),
        },
      },
    });
  }
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= m.sections.length) return;
    const sections = [...m.sections];
    sections.splice(to, 0, ...sections.splice(from, 1));
    market({ sections });
  }
  return (
    <div className="mk fm-admin space-y-4">
      <button disabled={busy} onClick={() => edit()}>
        ← Campaigns
      </button>
      <h1 className="text-2xl font-bold">{draft.id ? "Edit" : "Create"} Flea Market campaign</h1>
      <UploadBusy.Provider value={setBusy}>
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
          <fieldset disabled={busy} className="min-w-0 space-y-4">
            <div className="mk-card space-y-3">
              <h2>1 · Event details</h2>
              <label>
                Page title
                <input value={c.title} maxLength={120} onChange={(e) => creative({ title: e.target.value })} />
              </label>
              <label>
                Subtitle
                <textarea
                  value={c.description}
                  maxLength={500}
                  onChange={(e) => creative({ description: e.target.value })}
                />
              </label>
              <label>
                Terms
                <textarea value={c.terms} maxLength={1500} onChange={(e) => creative({ terms: e.target.value })} />
              </label>
              <div className="grid gap-3 md:grid-cols-2">
                {(["starts", "ends"] as const).map((k) => (
                  <label key={k}>
                    Promotion {k}
                    <input
                      type="datetime-local"
                      value={local(draft[k])}
                      onChange={(e) => change({ [k]: new Date(e.target.value).getTime() })}
                    />
                  </label>
                ))}
                <label>
                  Priority
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={draft.priority}
                    onChange={(e) => change({ priority: +e.target.value })}
                  />
                </label>
                <label>
                  Theme
                  <input type="color" value={m.theme} onChange={(e) => market({ theme: e.target.value })} />
                </label>
              </div>
              <Upload
                label="Hero image (defaults to banner)"
                value={m.hero}
                onChange={(hero) => market({ hero })}
              />
            </div>
            <div className="mk-card space-y-3">
              <h2>2 · Companies & schedules</h2>
              <label className="fm-option">
                <input
                  type="checkbox"
                  checked={!!companies.length && companies.every((co) => draft.companies.includes(co.company_id))}
                  onChange={(e) => target(e.target.checked ? companies.map((co) => co.company_id) : [])}
                />
                All assigned companies
              </label>
              {companies.map((co) => (
                <label key={co.company_id} className="fm-option">
                  <input
                    type="checkbox"
                    checked={draft.companies.includes(co.company_id)}
                    onChange={() => target(toggle(draft.companies, co.company_id))}
                  />
                  {co.company_name}
                </label>
              ))}
              <strong>Choose at least one event per company</strong>
              {schedules.isError
                ? "Schedules unavailable"
                : schedules.isLoading
                ? "Loading…"
                : !available.length
                ? "No upcoming events for this selection."
                : available.map((e) => (
                    <label className="fm-option" key={e.id}>
                      <input
                        type="checkbox"
                        checked={m.events.includes(e.id)}
                        onChange={() => market({ events: toggle(m.events, e.id) })}
                      />
                      #{e.id} {e.name} · {e.day} {e.opening} · {e.venue}
                    </label>
                  ))}
              {m.events.some((id) => !available.some((e) => e.id === id)) && (
                <button disabled={!schedules.data} onClick={() => target(draft.companies)}>
                  Clear unavailable schedules
                </button>
              )}
              {draft.companies.some((id) => !companies.some((co) => co.company_id === id)) && (
                <button
                  onClick={() =>
                    target(draft.companies.filter((id) => companies.some((co) => co.company_id === id)))
                  }
                >
                  Remove unassigned companies
                </button>
              )}
            </div>
            <div className="mk-card space-y-3">
              <h2>3 · Promotional banners</h2>
              <Upload label="Default banner" value={c.media} onChange={(media) => creative({ media })} />
              <label>
                Button text
                <input value={c.button} maxLength={32} onChange={(e) => creative({ button: e.target.value })} />
              </label>
              <button onClick={() => creative({ placements: Object.keys(placements) })}>
                Select all placements
              </button>
              {Object.entries(placements).map(([key, label]) => (
                <div key={key}>
                  <label className="fm-option">
                    <input
                      type="checkbox"
                      checked={c.placements.includes(key)}
                      onChange={() => creative({ placements: toggle(c.placements, key) })}
                    />
                    {label}
                  </label>
                  {c.placements.includes(key) && (
                    <details>
                      <summary>Custom image {m.banners[key] ? "✓" : ""}</summary>
                      <Upload
                        label={label}
                        value={m.banners[key]}
                        onChange={(image) => market({ banners: { ...m.banners, [key]: image } })}
                      />
                    </details>
                  )}
                </div>
              ))}
            </div>
            <h2>4 · Page designer</h2>
            {m.sections.map((s, i) => {
              const patch = (values: Partial<Section>) =>
                market({ sections: m.sections.map((v, n) => (i === n ? { ...v, ...values } : v)) });
              return (
                <div
                  className="mk-card space-y-3"
                  key={s.kind + i}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const index = e.dataTransfer.getData("market-section");
                    if (index) move(+index, i);
                  }}
                >
                  <div className="flex flex-wrap gap-2">
                    <strong draggable onDragStart={(e) => e.dataTransfer.setData("market-section", String(i))}>
                      ⠿ {i + 1} · {s.kind}
                    </strong>
                    <button onClick={() => move(i, i - 1)}>↑</button>
                    <button onClick={() => move(i, i + 1)}>↓</button>
                    <button onClick={() => patch({ hidden: !s.hidden })}>{s.hidden ? "Show" : "Hide"}</button>
                    <button onClick={() => market({ sections: [...m.sections, s] })}>Duplicate</button>
                    <button onClick={() => market({ sections: m.sections.filter((_, n) => n !== i) })}>
                      Delete
                    </button>
                  </div>
                  <label>
                    Visible to
                    <select value={s.company} onChange={(e) => patch({ company: +e.target.value })}>
                      <option value={0}>All targeted companies</option>
                      {s.company && !draft.companies.includes(s.company) ? (
                        <option value={s.company}>Reassign this section</option>
                      ) : null}
                      {companies
                        .filter((co) => draft.companies.includes(co.company_id))
                        .map((co) => (
                          <option key={co.company_id} value={co.company_id}>
                            {co.company_name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Heading
                    <input value={s.title} onChange={(e) => patch({ title: e.target.value })} />
                  </label>
                  <label>
                    Text
                    <textarea value={s.text} onChange={(e) => patch({ text: e.target.value })} />
                  </label>
                  {s.kind === "poster" && (
                    <Upload label="Poster image" value={s.image} onChange={(image) => patch({ image })} />
                  )}
                  {["poster", "button"].includes(s.kind) && (
                    <label>
                      HTTPS link
                      <input value={s.url || ""} onChange={(e) => patch({ url: e.target.value })} />
                    </label>
                  )}
                  {["products", "brands", "carousel", "gallery"].includes(s.kind) && (
                    <Items
                      owner={owner}
                      events={available
                        .filter((e) => m.events.includes(e.id) && (!s.company || s.company === Number(e.company)))
                        .map((e) => e.id)}
                      s={s}
                      update={(items) => patch({ items })}
                    />
                  )}
                </div>
              );
            })}
            <div className="mk-card flex flex-wrap gap-2">
              {(Object.keys(kinds) as (keyof typeof kinds)[]).map((kind) => (
                <button key={kind} onClick={() => market({ sections: [...m.sections, section(kind)] })}>
                  + {kind}
                </button>
              ))}
            </div>
          </fieldset>
          <aside className="space-y-3 xl:sticky xl:top-4 self-start max-h-[95vh] overflow-auto">
            <fieldset disabled={busy} className="mk-card space-y-3">
              <label>
                Preview as
                <select
                  value={draft.companies.includes(company) ? company : draft.companies[0] || 0}
                  onChange={(e) => {
                    setCompany(+e.target.value);
                    setPreview(undefined);
                  }}
                >
                  {draft.companies.map((id) => (
                    <option key={id} value={id}>
                      {companies.find((co) => co.company_id === id)?.company_name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => save(draft, "draft", true)}>Preview</button>
                <button onClick={() => save(draft, "draft")}>
                  {draft.status === "active" ? "Unpublish to draft" : "Save draft"}
                </button>
                <button className="fm-publish" onClick={() => save(draft, "active")}>
                  Publish
                </button>
              </div>
              {error && <p role="alert">{error}</p>}
            </fieldset>
            {preview && <MarketPage page={preview} />}
          </aside>
        </div>
      </UploadBusy.Provider>
    </div>
  );
}
