import { useCallback, useEffect, useRef, useState } from "react";
import { FiArrowLeft, FiBriefcase, FiCreditCard, FiKey, FiMapPin, FiPlus, FiSearch, FiUpload, FiUser } from "react-icons/fi";
import { api } from "../../../../common/api/api";
import { apiError, inr, dateOnly, dateTime, VERTICAL_LABELS, type PartnerProfile as PartnerView, type PartnerVertical, type PartnerOrder } from "../../servicePartner/portal/partnerApi";
import { Card, PageTitle, Loading, ErrorBox, Empty, Metric, StatusPill } from "../../servicePartner/portal/ui";
import { btn, input, label } from "../../servicePartner/portal/styles";

// Service partners are created and managed by the service manager only.
// Manager view includes commission and customer (RP) value, which partners never see.
type PartnerProfile = Omit<PartnerView, "verticals"> & { verticals: (PartnerVertical & { commissionPercent: number })[] };
type Meta = {
  verticals: { code: string; name: string; isLive: boolean }[];
  providers: Record<string, { id: string; code: string; name: string; isActive: number; linkedPartner: string | null }[]>;
};
type Row = PartnerProfile & { verticalNames: string; paidOut: number; activeOrders?: number; totalOrders?: number; netEarnings?: number; payoutBalance?: number; monthNet?: number };
type ServiceStats = { vertical: string; name: string; live: boolean; activeOrders?: number; paidOrders?: number; grossRevenue?: number; netEarnings?: number; monthNet?: number; pendingPayments?: number };
type Detail = PartnerProfile & {
  dashboard: { totalOrders: number; activeOrders: number; paidOrders: number; grossRevenue: number; netEarnings: number; monthNet: number; pendingPayments: number; paidOut: number; payoutBalance: number };
  byService: ServiceStats[];
  recentOrders: PartnerOrder[];
  payouts: { id: string; amount: number; paidAt: string; reference: string | null; note: string | null; periodFrom: string | null; periodTo: string | null }[];
};
type VerticalForm = { code: string; enabled: boolean; providerRefId: string; commissionPercent: string; status: "ACTIVE" | "SUSPENDED" };
type Field = [keyof PartnerProfile, string, { span?: boolean; placeholder?: string; upper?: boolean }?];
type Credentials = { email: string; temporaryPassword: string | null; title: string };

const SECTIONS: { title: string; icon: React.ReactNode; fields: Field[] }[] = [
  { title: "Business details", icon: <FiBriefcase />, fields: [
    ["businessName", "Business / brand name *"], ["legalName", "Legal name (as on GST)"], ["contactName", "Contact person"],
    ["phone", "Mobile", { placeholder: "10-digit mobile" }], ["gstin", "GSTIN", { placeholder: "27ABCDE1234F1Z5", upper: true }], ["pan", "PAN", { upper: true }],
  ] },
  { title: "Business address", icon: <FiMapPin />, fields: [
    ["addressLine", "Address", { span: true }], ["city", "City"], ["state", "State"], ["pincode", "PIN code"],
  ] },
  { title: "Payout account", icon: <FiCreditCard />, fields: [
    ["bankAccountName", "Account holder name"], ["bankAccountNumber", "Account number"], ["bankIfsc", "IFSC", { upper: true }], ["upiId", "UPI ID"],
  ] },
];
const PROFILE_KEYS = SECTIONS.flatMap((s) => s.fields.map((f) => f[0]));
const base = "/admin/service-partners";

export default function PartnerAccounts() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<{ mode: "list" } | { mode: "form"; id: string | null } | { mode: "detail"; id: string }>({ mode: "list" });
  const [creds, setCreds] = useState<Credentials | null>(null);

  const load = useCallback(async () => {
    try {
      const [m, l] = await Promise.all([api.get(`${base}/meta`), api.get(base, { params: search ? { search } : {} })]);
      setMeta(m.data.data);
      setRows(l.data.data);
      setError("");
    } catch (e) {
      setError(apiError(e, "Could not load service partners."));
    }
  }, [search]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const toggleStatus = async (r: Row) => {
    const next = r.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    if (!window.confirm(`${next === "SUSPENDED" ? "Suspend" : "Re-activate"} ${r.businessName}?${next === "SUSPENDED" ? " They will not be able to sign in to the partner portal." : ""}`)) return;
    try { await api.patch(`${base}/${r.id}/status`, { status: next }); await load(); } catch (e) { setError(apiError(e)); }
  };

  const banner = creds && <CredentialsBanner creds={creds} onClose={() => setCreds(null)} />;

  if (view.mode === "form" && meta) {
    return (
      <div className="p-6 space-y-6">
        {banner}
        <PartnerForm
          meta={meta}
          id={view.id}
          onClose={() => setView({ mode: "list" })}
          onSaved={async (id, c) => { if (c) setCreds(c); await load(); setView({ mode: "detail", id }); }}
        />
      </div>
    );
  }
  if (view.mode === "detail") {
    return (
      <div className="p-6 space-y-6">
        {banner}
        <PartnerDetail id={view.id} onBack={() => setView({ mode: "list" })} onEdit={() => setView({ mode: "form", id: view.id })} onChanged={load} onCreds={setCreds} />
      </div>
    );
  }

  const list = rows || [];
  const sum = (k: keyof Row) => list.reduce((a, r) => a + Number(r[k] || 0), 0);

  return (
    <div className="p-6 space-y-6">
      <PageTitle eyebrow="Essential" title="Service partners" subtitle="Create partner profiles and logins, link their services and B2B commission, follow their orders and settle payouts.">
        <button className={btn.primary} onClick={() => { setCreds(null); setView({ mode: "form", id: null }); }}><FiPlus /> New partner</button>
      </PageTitle>
      {banner}

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Metric label="Partners" value={list.length} hint={`${list.filter((r) => r.status === "ACTIVE").length} active`} tone="purple" />
        <Metric label="Active orders" value={sum("activeOrders")} hint="Across all partners" tone="blue" />
        <Metric label="B2B earned this month" value={inr(sum("monthNet"))} tone="green" />
        <Metric label="Payout balance due" value={inr(sum("payoutBalance"))} hint="Earned minus paid out" tone="amber" />
      </div>

      <Card>
        <form className="flex gap-2 mb-4" onSubmit={(e) => { e.preventDefault(); void load(); }}>
          <div className="relative flex-1">
            <FiSearch className="absolute text-gray-400 -translate-y-1/2 left-3 top-1/2" />
            <input className={`${input} pl-9`} placeholder="Search by name, partner ID, email or mobile" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <button className={btn.ghost}>Search</button>
        </form>
        {error ? <ErrorBox message={error} retry={load} /> : !rows ? <Loading /> : list.length === 0 ? <Empty title="No service partners yet" text="Create the first partner profile and login." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-left text-gray-400 uppercase"><th className="py-2">Partner</th><th>Login</th><th>Services</th><th className="text-right">Active orders</th><th className="text-right">Balance due</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="border-t border-gray-100 hover:bg-purple-50/30">
                    <td className="py-3">
                      <button className="flex items-center gap-3 text-left cursor-pointer" onClick={() => setView({ mode: "detail", id: r.id })}>
                        <Logo url={r.logoUrl} name={r.businessName} />
                        <div><p className="font-semibold text-gray-900">{r.businessName}</p><p className="text-xs text-gray-400">{r.partnerCode}{r.gstin ? ` · ${r.gstin}` : ""}</p></div>
                      </button>
                    </td>
                    <td className="py-3"><p>{r.email}</p><p className="text-xs text-gray-400">{r.phone}</p></td>
                    <td className="py-3 text-gray-600">{r.verticalNames || "—"}</td>
                    <td className="py-3 text-right">{r.activeOrders ?? "—"}</td>
                    <td className="py-3 font-semibold text-right">{inr(r.payoutBalance)}</td>
                    <td className="py-3">{r.status === "ACTIVE" ? <span className="font-semibold text-emerald-600">Active</span> : <span className="font-semibold text-red-600">Suspended</span>}</td>
                    <td className="py-3 space-x-3 text-right whitespace-nowrap">
                      <button className="font-semibold text-[#852BAF] cursor-pointer" onClick={() => setView({ mode: "detail", id: r.id })}>Dashboard</button>
                      <button className="font-semibold text-[#852BAF] cursor-pointer" onClick={() => { setCreds(null); setView({ mode: "form", id: r.id }); }}>Edit</button>
                      <button className={`font-semibold cursor-pointer ${r.status === "ACTIVE" ? "text-red-600" : "text-emerald-600"}`} onClick={() => void toggleStatus(r)}>{r.status === "ACTIVE" ? "Suspend" : "Activate"}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Logo({ url, name, size = "w-12 h-9" }: { url: string | null; name: string; size?: string }) {
  return <div className={`flex items-center justify-center ${size} overflow-hidden bg-white border rounded-lg shrink-0`}>{url ? <img src={url} alt="" className="object-contain max-w-full max-h-full" /> : <span className="font-bold text-[#852BAF]">{name.charAt(0)}</span>}</div>;
}

function CredentialsBanner({ creds, onClose }: { creds: Credentials; onClose: () => void }) {
  return (
    <div className="p-4 text-sm border border-emerald-200 bg-emerald-50 rounded-2xl text-emerald-900">
      <p className="font-semibold">{creds.title}</p>
      <p className="mt-1">Login email: <b>{creds.email}</b>{creds.temporaryPassword && <> · Password: <code className="px-1.5 py-0.5 bg-white rounded border">{creds.temporaryPassword}</code></>}</p>
      {creds.temporaryPassword && <p className="mt-1 text-xs">Share this with the partner securely. It will not be shown again.</p>}
      <p className="mt-1 text-xs">The partner signs in on the normal login page and lands on their partner dashboard.</p>
      <button className="mt-2 text-xs font-semibold underline cursor-pointer" onClick={onClose}>Dismiss</button>
    </div>
  );
}

function PartnerForm({ meta, id, onClose, onSaved }: { meta: Meta; id: string | null; onClose: () => void; onSaved: (id: string, creds?: Credentials) => Promise<void> }) {
  const [form, setForm] = useState<Record<string, string>>({ email: "", password: "" });
  const [verticals, setVerticals] = useState<VerticalForm[]>(meta.verticals.map((v) => ({ code: v.code, enabled: v.isLive, providerRefId: "", commissionPercent: "15", status: "ACTIVE" })));
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(!!id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!id) return;
    api.get(`${base}/${id}`).then((r) => {
      const p: Detail = r.data.data;
      const f: Record<string, string> = { email: p.email || "" };
      for (const k of PROFILE_KEYS) f[k] = (p[k] as string | null) || "";
      setForm(f);
      setLogoUrl(p.logoUrl);
      setVerticals(meta.verticals.map((v) => {
        const link = p.verticals.find((x) => x.code === v.code);
        return { code: v.code, enabled: !!link, providerRefId: link?.providerRefId || "", commissionPercent: String(link?.commissionPercent ?? 15), status: link?.status || "ACTIVE" };
      }));
    }).catch((e) => setError(apiError(e))).finally(() => setLoading(false));
  }, [id, meta.verticals]);

  const pickLogo = (file?: File) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError("Logo must be 5 MB or smaller.");
    setLogoFile(file);
    setLogoUrl(URL.createObjectURL(file));
  };

  const save = async () => {
    if (!form.businessName?.trim()) return setError("Enter the business / brand name.");
    if (!id && !form.email?.trim()) return setError("Enter the partner's login email.");
    const linked = verticals.filter((v) => v.enabled);
    const bad = linked.find((v) => meta.providers[v.code] && !v.providerRefId);
    if (bad) return setError(`Select the provider listing for ${VERTICAL_LABELS[bad.code] || bad.code}.`);
    setSaving(true);
    setError("");
    try {
      const body: Record<string, unknown> = {};
      for (const k of PROFILE_KEYS) body[k] = form[k]?.trim() || (id ? null : undefined);
      body.verticals = linked.map((v) => ({ code: v.code, providerRefId: v.providerRefId || null, commissionPercent: Number(v.commissionPercent || 0), status: v.status }));
      let partnerId = id;
      let creds: Credentials | undefined;
      if (id) {
        await api.patch(`${base}/${id}`, body);
      } else {
        body.email = form.email.trim();
        if (form.password) body.password = form.password;
        const r = await api.post(base, body);
        partnerId = r.data.data.id;
        creds = { email: r.data.data.email, temporaryPassword: r.data.data.temporaryPassword ?? (form.password || null), title: "Partner profile and login created" };
      }
      if (logoFile && partnerId) {
        const fd = new FormData();
        fd.append("logo", logoFile);
        await api.post(`${base}/${partnerId}/logo`, fd);
      }
      await onSaved(partnerId!, creds);
    } catch (e) {
      setError(apiError(e));
    } finally {
      setSaving(false);
    }
  };

  const setV = (code: string, patch: Partial<VerticalForm>) => setVerticals(verticals.map((v) => (v.code === code ? { ...v, ...patch } : v)));
  const field = ([k, l, o = {}]: Field) => (
    <div key={k} className={o.span ? "md:col-span-2" : ""}>
      <label className={label}>{l}</label>
      <input className={input} placeholder={o.placeholder} value={form[k] || ""} onChange={(e) => setForm({ ...form, [k]: o.upper ? e.target.value.toUpperCase() : e.target.value })} />
    </div>
  );

  if (loading) return <Loading />;

  return (
    <div className="space-y-6">
      <button onClick={onClose} className="inline-flex items-center gap-1 text-sm font-semibold text-[#852BAF] cursor-pointer"><FiArrowLeft /> Back to partners</button>
      <PageTitle eyebrow="Service partners" title={id ? `Edit ${form.businessName || "partner"}` : "New service partner"} subtitle="Profile details appear on the partner's dashboard and on every invoice. The partner sees them read-only.">
        <button className={btn.ghost} onClick={onClose} disabled={saving}>Cancel</button>
        <button className={btn.primary} onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : id ? "Save changes" : "Create partner & login"}</button>
      </PageTitle>
      {error && <ErrorBox message={error} />}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {!id && (
            <Card title="Partner login">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div><label className={label}>Login email *</label><input className={input} type="email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                <div><label className={label}>Password</label><input className={input} type="text" autoComplete="new-password" placeholder="Leave empty to generate one" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
              </div>
              <p className="mt-2 text-xs text-gray-500"><FiUser className="inline mr-1" />Role is set to Service Partner. They sign in on the normal login page.</p>
            </Card>
          )}
          {SECTIONS.map((s) => (
            <Card key={s.title} title={s.title}>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{s.fields.map(field)}</div>
            </Card>
          ))}
        </div>

        <div className="space-y-6">
          <Card title="Logo">
            <div className="flex flex-col items-center gap-3">
              <div className="flex items-center justify-center w-full h-28 overflow-hidden bg-white border border-gray-200 border-dashed rounded-xl">
                {logoUrl ? <img src={logoUrl} alt="Partner logo" className="object-contain max-w-full max-h-full p-2" /> : <span className="text-xs text-gray-400">No logo</span>}
              </div>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => pickLogo(e.target.files?.[0])} />
              <button className={`${btn.ghost} w-full justify-center`} onClick={() => fileRef.current?.click()}><FiUpload /> {logoUrl ? "Change logo" : "Upload logo"}</button>
              <p className="text-xs text-center text-gray-500">PNG, JPEG or WebP up to 5 MB. Shown on the partner dashboard and invoices.</p>
            </div>
          </Card>

          <Card title="Services & B2B commission">
            <div className="space-y-3">
              {meta.verticals.map((mv) => {
                const v = verticals.find((x) => x.code === mv.code)!;
                const providers = meta.providers[mv.code];
                const pct = Number(v.commissionPercent) || 0;
                return (
                  <div key={mv.code} className={`p-3 border rounded-xl ${v.enabled ? "border-purple-200 bg-purple-50/30" : "border-gray-100"}`}>
                    <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                      <input type="checkbox" checked={v.enabled} onChange={(e) => setV(mv.code, { enabled: e.target.checked })} />
                      {mv.name} {!mv.isLive && <span className="text-xs font-normal text-gray-400">(coming soon)</span>}
                    </label>
                    {v.enabled && (
                      <div className="mt-3 space-y-2">
                        {providers ? (
                          <select className={input} value={v.providerRefId} onChange={(e) => setV(mv.code, { providerRefId: e.target.value })}>
                            <option value="">Select provider listing *</option>
                            {providers.map((p) => <option key={p.id} value={p.id} disabled={!!p.linkedPartner && p.linkedPartner !== form.businessName}>{p.name}{p.linkedPartner && p.linkedPartner !== form.businessName ? ` (linked to ${p.linkedPartner})` : ""}</option>)}
                          </select>
                        ) : <p className="text-xs text-gray-400">Provider listing is set up when this service launches.</p>}
                        <div className="flex gap-2">
                          <div className="flex items-center flex-1 gap-1"><input className={input} type="number" min="0" max="99" step="0.5" value={v.commissionPercent} onChange={(e) => setV(mv.code, { commissionPercent: e.target.value })} /><span className="text-sm text-gray-500">%</span></div>
                          <select className={`${input} flex-1`} value={v.status} onChange={(e) => setV(mv.code, { status: e.target.value as VerticalForm["status"] })}><option value="ACTIVE">Active</option><option value="SUSPENDED">Paused</option></select>
                        </div>
                        <p className="text-[11px] text-gray-500">Example: customer pays {inr(1000)} → partner B2B {inr(Math.round(1000 * (1 - pct / 100) * 100) / 100)}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function PartnerDetail({ id, onBack, onEdit, onChanged, onCreds }: { id: string; onBack: () => void; onEdit: () => void; onChanged: () => void; onCreds: (c: Credentials) => void }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [payout, setPayout] = useState({ amount: "", reference: "", periodFrom: "", periodTo: "", paidOn: "", note: "" });
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => api.get(`${base}/${id}`).then((r) => setData(r.data.data)).catch((e) => setError(apiError(e))), [id]);
  useEffect(() => { void load(); }, [load]);

  const record = async () => {
    if (!(Number(payout.amount) > 0)) return setError("Enter the payout amount.");
    if (!window.confirm(`Record a payout of ${inr(Number(payout.amount))} to ${data?.businessName}?`)) return;
    setSaving(true);
    setError("");
    try {
      const body = Object.fromEntries(Object.entries(payout).filter(([, v]) => v !== ""));
      await api.post(`${base}/${id}/payouts`, { ...body, amount: Number(payout.amount) });
      setPayout({ amount: "", reference: "", periodFrom: "", periodTo: "", paidOn: "", note: "" });
      await load();
      onChanged();
    } catch (e) {
      setError(apiError(e));
    } finally {
      setSaving(false);
    }
  };

  const resetPassword = async () => {
    const entered = window.prompt("New password for this partner (8+ characters). Leave empty to generate one.");
    if (entered === null) return;
    try {
      const r = await api.post(`${base}/${id}/password`, entered ? { password: entered } : {});
      onCreds({ email: r.data.data.email, temporaryPassword: r.data.data.temporaryPassword ?? entered, title: "Partner password reset" });
    } catch (e) {
      setError(apiError(e));
    }
  };

  if (!data) return error ? <ErrorBox message={error} retry={load} /> : <Loading />;
  const d = data.dashboard;
  const address = [data.addressLine, data.city, data.state, data.pincode].filter(Boolean).join(", ");

  return (
    <div className="space-y-6">
      <button onClick={onBack} className="inline-flex items-center gap-1 text-sm font-semibold text-[#852BAF] cursor-pointer"><FiArrowLeft /> Back to partners</button>
      {error && <ErrorBox message={error} />}

      <div className="flex flex-col gap-4 p-5 bg-white border border-purple-100 shadow-sm md:flex-row md:items-center rounded-2xl">
        <Logo url={data.logoUrl} name={data.businessName} size="w-24 h-16" />
        <div className="flex-1">
          <p className="text-xs font-semibold tracking-wider text-[#852BAF] uppercase">{data.partnerCode}</p>
          <h1 className="text-xl font-bold text-gray-900">{data.businessName}</h1>
          <p className="text-sm text-gray-500">{[data.email, data.phone, data.gstin && `GSTIN ${data.gstin}`].filter(Boolean).join(" · ")}</p>
          {address && <p className="text-xs text-gray-400">{address}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <span className={`px-3 py-1 text-xs font-semibold border rounded-full ${data.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-red-50 text-red-700 border-red-200"}`}>{data.status === "ACTIVE" ? "Active" : "Suspended"}</span>
          <button className={btn.ghost} onClick={() => void resetPassword()}><FiKey /> Reset password</button>
          <button className={btn.primary} onClick={onEdit}>Edit profile</button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-6">
        <Metric label="Orders" value={d.totalOrders} hint={`${d.activeOrders} active`} tone="blue" />
        <Metric label="Customer value" value={inr(d.grossRevenue)} hint="RP price, paid orders" tone="purple" />
        <Metric label="Partner B2B earned" value={inr(d.netEarnings)} hint={`${inr(d.monthNet)} this month`} tone="green" />
        <Metric label="RP margin" value={inr(Math.round((d.grossRevenue - d.netEarnings) * 100) / 100)} tone="purple" />
        <Metric label="Paid out" value={inr(d.paidOut)} tone="blue" />
        <Metric label="Balance due" value={inr(d.payoutBalance)} tone="amber" />
      </div>

      <Card title="By service">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.byService.map((s) => {
            const link = data.verticals.find((v) => v.code === s.vertical);
            return (
              <div key={s.vertical} className="p-4 border border-purple-100 rounded-xl">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-gray-900">{s.name}</p>
                  {s.live ? <span className="text-xs font-semibold text-emerald-600">{link?.commissionPercent ?? 0}% commission</span> : <span className="text-xs text-gray-400">Not live</span>}
                </div>
                {s.live && (
                  <dl className="grid grid-cols-2 mt-3 text-sm gap-y-1">
                    <dt className="text-gray-500">Active orders</dt><dd className="font-semibold text-right">{s.activeOrders}</dd>
                    <dt className="text-gray-500">Paid orders</dt><dd className="font-semibold text-right">{s.paidOrders}</dd>
                    <dt className="text-gray-500">Customer value</dt><dd className="font-semibold text-right">{inr(s.grossRevenue)}</dd>
                    <dt className="text-gray-500">Partner B2B</dt><dd className="font-semibold text-right text-emerald-700">{inr(s.netEarnings)}</dd>
                  </dl>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Recent orders">
        {data.recentOrders.length === 0 ? <Empty title="No orders yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-left text-gray-400 uppercase"><th className="py-2">Order</th><th>Service</th><th>Customer</th><th>Status</th><th className="text-right">B2B amount</th><th className="text-right">Received</th></tr></thead>
              <tbody>{data.recentOrders.map((o) => (
                <tr key={o.vertical + o.id} className="border-t border-gray-100">
                  <td className="py-2 font-semibold">{o.orderNo}</td>
                  <td className="text-gray-500">{VERTICAL_LABELS[o.vertical] || o.vertical}</td>
                  <td>{o.customerName}</td>
                  <td><StatusPill status={o.status} label={o.statusLabel} /></td>
                  <td className="text-right">{inr(o.amount)}</td>
                  <td className="text-right text-gray-500">{dateTime(o.createdAt)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Payouts">
        <div className="grid grid-cols-1 gap-3 mb-5 md:grid-cols-6">
          <input className={input} type="number" min="0" step="0.01" placeholder="Amount ₹" value={payout.amount} onChange={(e) => setPayout({ ...payout, amount: e.target.value })} />
          <input className={input} placeholder="UTR / reference" value={payout.reference} onChange={(e) => setPayout({ ...payout, reference: e.target.value })} />
          <input className={input} type="date" title="Period from" value={payout.periodFrom} onChange={(e) => setPayout({ ...payout, periodFrom: e.target.value })} />
          <input className={input} type="date" title="Period to" value={payout.periodTo} onChange={(e) => setPayout({ ...payout, periodTo: e.target.value })} />
          <input className={input} type="date" title="Paid on" value={payout.paidOn} onChange={(e) => setPayout({ ...payout, paidOn: e.target.value })} />
          <button className={btn.primary} onClick={() => void record()} disabled={saving}>Record payout</button>
          <input className={`${input} md:col-span-6`} placeholder="Note (optional)" value={payout.note} onChange={(e) => setPayout({ ...payout, note: e.target.value })} />
        </div>
        {data.payouts.length === 0 ? <Empty title="No payouts recorded" /> : (
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-left text-gray-400 uppercase"><th className="py-2">Paid on</th><th>Period</th><th>Reference</th><th>Note</th><th className="text-right">Amount</th></tr></thead>
            <tbody>{data.payouts.map((p) => (
              <tr key={p.id} className="border-t border-gray-100"><td className="py-2">{dateOnly(p.paidAt)}</td><td>{p.periodFrom ? `${dateOnly(p.periodFrom)} – ${dateOnly(p.periodTo)}` : "—"}</td><td>{p.reference || "—"}</td><td className="text-gray-500">{p.note || "—"}</td><td className="font-semibold text-right">{inr(p.amount)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
