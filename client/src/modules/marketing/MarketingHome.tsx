import { useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { isAxiosError } from "axios";
import { FiArrowUpRight, FiBell, FiCheckCircle, FiClock, FiCreditCard, FiEdit3, FiImage, FiLayers, FiMail, FiRadio, FiStar } from "react-icons/fi";
import { useAuth } from "../../common/auth/useAuth";
import { api } from "../../common/api/api";
import { routes } from "../../routes";
import { ActivityReport, ChannelReport, PushReport, SponsorReport, StatusReport, TypeReport, type ReportRow } from "./MarketingReports";
import { CampaignPeopleReport } from "./PeopleReports";
import "./marketing.css";

type Campaign = {
  id: number; kind: string; module?: string; status: string; title: string;
  start_at: string | number | null; end_at?: string | number | null;
};
type Booking = { campaign_id: number; sponsor: string; invoice_ref: string; fee_inr: string; paid_inr: string };
type Overview = {
  festivals?: Campaign[];
  ads: Campaign[]; mobile?: Campaign[]; channels?: Campaign[]; banners: Campaign[]; push: Campaign[]; email: Campaign[];
  sponsorships: Booking[]; companies: { company_name: string }[]; unavailable: string[];
};
const { content, posters, flashSales, featuredProducts } = routes.manager;
const destinations: Record<string, string> = {
  product: content.product, service: content.service, mobile_dashboard: content.mobileDashboard,
  payment: content.payment, bus_booking: content.busBooking, busbooking: content.busBooking,
};
const actions = [
  ["Manage mobile offers", "/marketing/mobile-ads", FiCreditCard],
  ["Create a banner", content.product, FiImage],
  ["Feature products", featuredProducts.create, FiStar],
  ["Create notification", "/marketing/notifications?tab=compose", FiBell],
  ["Create an email", "/marketing/email", FiMail],
] as const;
const tiles = [["All campaigns", FiLayers], ["live", FiRadio], ["scheduled", FiClock], ["draft", FiEdit3]] as const;
const order = (i: number) => ({ "--i": i }) as CSSProperties;
const panel = "mk-card mk-enter";
const input = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm";
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const date = (value: Campaign["start_at"]) => value ? new Date(/^\d+$/.test(String(value)) ? Number(value) : value) : null;
const displayDate = (value: Campaign["start_at"]) => date(value)?.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) ?? "—";

function target(row: Campaign) {
  if (row.kind === "offer_page") return "/marketing/offer-pages?module=" + (row.module === "service" ? "service" : "product");
  if (row.kind === "festival_collection") return "/marketing/festival-collections?module=" + (row.module === "service" ? "service" : "product");
  if(row.kind==="flea_market")return "/marketing/flea-market";
  if (row.kind === "mobile_ad" || row.kind.startsWith("channel_")) return "/marketing/mobile-ads";
  if (row.kind === "email") return "/marketing/email";
  if (row.kind === "push") return "/marketing/notifications?tab=campaigns";
  if (row.kind === "splash") return content.splashscreens;
  const editor = row.kind === "featured" ? featuredProducts : row.kind === "flash_sale" ? flashSales
    : ["poster", "dashboard_poster"].includes(row.kind) ? posters : null;
  return editor ? editor.edit.replace(":id", String(row.id)) : destinations[row.module ?? ""] ?? content.product;
}

function state(row: Campaign) {
  if (row.status !== "active") return row.status;
  if (row.end_at && (date(row.end_at)?.getTime() ?? Infinity) <= Date.now()) return "expired";
  if ((date(row.start_at)?.getTime() ?? 0) > Date.now()) return "scheduled";
  return "live";
}

function Sponsorships({ data, refresh }: { data: Overview; refresh: () => Promise<unknown> }) {
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const booking = data.sponsorships.find(item => String(item.campaign_id) === id);
  const billed = data.sponsorships.reduce((total, item) => total + Number(item.fee_inr), 0);
  const paid = data.sponsorships.reduce((total, item) => total + Number(item.paid_inr), 0);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      await api.put("/auth/marketing/sponsorships/" + id, Object.fromEntries(new FormData(event.currentTarget)));
      await refresh();
      setNotice("Booking saved.");
    } catch (err) {
      setNotice(isAxiosError(err) && err.response?.data?.message || "Unable to save this booking.");
    } finally { setBusy(false); }
  }
  if (data.unavailable.includes("sponsorships")) return null;
  return <section className={panel}>
    <h2 className="font-semibold">Fixed-price sponsorships</h2>
    <p className="mt-1 text-sm text-slate-600">Link a sponsor to a featured collection, poster or flash sale. Record payments received externally. Use the campaign editor to publish.</p>
    <div className="my-5 grid gap-3 sm:grid-cols-3">
      {([["Booked", billed, FiCreditCard], ["Received", paid, FiCheckCircle], ["Outstanding", billed - paid, FiClock]] as const).map(([label, value, Icon]) =>
        <div key={label} className="mk-stat mk-stat-money"><span><span>{label}</span><strong>{money.format(value)}</strong></span><i className="mk-icon"><Icon /></i></div>)}
    </div>
    <label className="block text-sm">Campaign<select className={input + " mt-1 block w-full"} value={id} disabled={busy}
      onChange={event => { setId(event.target.value); setNotice(""); }}>
      <option value="">Select an existing campaign</option>
      {data.ads.map(ad => <option key={ad.id} value={ad.id}>#{ad.id} · {ad.title} · {ad.kind.replaceAll("_", " ")}</option>)}
    </select></label>
    {id && <form key={id} onSubmit={save} className="mt-4 grid items-end gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <label>Sponsor<input className={input + " block w-full"} required maxLength={150} name="sponsor" defaultValue={booking?.sponsor} /></label>
      <label>Fee (₹)<input className={input + " block w-full"} required type="number" min="0" step="0.01" name="fee" defaultValue={booking?.fee_inr} /></label>
      <label>Received (₹)<input className={input + " block w-full"} required type="number" min="0" step="0.01" name="paid" defaultValue={booking?.paid_inr ?? 0} /></label>
      <label>Invoice reference<input className={input + " block w-full"} name="invoice" maxLength={100} defaultValue={booking?.invoice_ref} /></label>
      <button disabled={busy} className="rounded-lg bg-purple-800 p-2 text-white">{busy ? "Saving…" : "Save booking"}</button>
    </form>}
    {notice && <p role="status" className="mt-3 text-sm">{notice}</p>}
    {data.sponsorships.map(item => <div key={item.campaign_id} className="mt-3 flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-3 text-sm">
      <span>#{item.campaign_id} · {item.sponsor} · {item.invoice_ref}</span>
      <span>{money.format(Number(item.paid_inr))} received of {money.format(Number(item.fee_inr))}</span>
    </div>)}
  </section>;
}

export default function MarketingHome({ view = "home" }: { view?: "calendar" | "ads" | "home" }) {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [month, setMonth] = useState("");
  const list = useRef<HTMLElement>(null);
  const { data, refetch, isError } = useQuery({
    queryKey: ["marketing-overview", user?.user_id], refetchInterval: 60000,
    queryFn: async () => (await api.get<Overview>("/auth/marketing/overview")).data,
  });
  if (isError) return <button className="mk mk-card" onClick={() => void refetch()}>Unable to load campaigns. Retry</button>;
  if (!data) return <p role="status">Loading campaigns…</p>;
  const campaigns = [...data.ads, ...(data.mobile ?? []), ...(data.festivals ?? []), ...(view==="calendar" ? data.channels ?? [] : [])];
  const collections = [
    { title: "Promotions & Offers", detail: "Shoppable pages for banners and posters", path: "/marketing/offer-pages",
      rows: (data.festivals ?? []).filter(row=>row.kind==="offer_page"), Icon: FiImage, unavailable: data.unavailable.includes("festivals") },
    { title: "Festival collections", detail: "Shopping and Services", path: "/marketing/festival-collections",
      rows: (data.festivals ?? []).filter(row=>row.kind==="festival_collection"), Icon: FiStar, unavailable: data.unavailable.includes("festivals") },
    { title: "Flea Market", detail: "Company events and local sellers", path: "/marketing/flea-market",
      rows: (data.mobile ?? []).filter(row => row.kind === "flea_market"), Icon: FiLayers, unavailable: data.unavailable.includes("mobile") },
  ];
  const all = view === "ads" ? campaigns : [...campaigns, ...data.banners, ...data.push, ...data.email];
  const report: ReportRow[] = ([["Ads", campaigns], ["Banners", data.banners], ["Push", data.push], ["Email", data.email]] as const)
    .flatMap(([channel, rows]) => rows.map(row => ({ channel, kind: row.kind, state: state(row), start: date(row.start_at) })));
  const ads = report.filter(row => row.channel === "Ads");
  const pick = (status: string) => {
    setSearch("");
    setFilter(status);
    list.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  };
  const visible = all.filter(row => {
    const start = date(row.start_at);
    if (month && (!start || start.getFullYear() !== Number(month.slice(0, 4)) || start.getMonth() + 1 !== Number(month.slice(5)))) return false;
    return (!filter || state(row) === filter) && [row.title, row.kind.replaceAll("_", " "), row.module].join(" ").toLowerCase().includes(search.toLowerCase().trim());
  }).sort((a, b) => {
    const direction = view === "calendar" ? 1 : -1;
    const fallback = direction * Infinity;
    return direction * ((date(a.start_at)?.getTime() ?? fallback) - (date(b.start_at)?.getTime() ?? fallback));
  });
  return <div className="mk space-y-5">
    <header className="mk-hero mk-enter">
      <div><h1>{{ home: "Marketing dashboard", ads: "Advertisements & revenue", calendar: "Campaign calendar" }[view]}</h1>
        <p>{view === "ads" ? "Manage placements and record sponsorship fees." : "Shared storefront campaigns and your own push and email campaigns."}</p></div>
      <Link className="mk-hero-action" to={posters.create}>Create poster</Link>
    </header>
    {!!data.unavailable.length && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm">Some data is unavailable ({data.unavailable.join(", ")}). Totals include loaded records only.</p>}
    {view === "home" && <>
      <div className="grid gap-3 lg:grid-cols-3">
        {collections.map(({ title, detail, path, rows, Icon, unavailable }) => (
          <Link key={path} className="mk-action" to={path}>
            <i className="mk-icon"><Icon /></i>
            <span>
              <strong className="block text-base">{title}</strong>
              <span className="block text-xs font-normal text-slate-600">{detail}</span>
              <span className="mt-2 block text-xs text-purple-800">
                {unavailable ? "Counts unavailable" : rows.length ?
                  ["live", "scheduled", "draft"].map(label => rows.filter(row => state(row) === label).length + " " + label).join(" · ")
                  : "Create your first campaign"}
              </span>
            </span>
            <FiArrowUpRight />
          </Link>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([label, Icon], i) => <button key={label} type="button" style={order(i)} onClick={() => pick(i ? label : "")}
          className={"mk-stat mk-enter" + (i && filter === label ? " is-selected" : "")}>
          <span><span className="capitalize">{label}</span><strong>{i ? all.filter(row => state(row) === label).length : all.length}</strong></span>
          <i className="mk-icon"><Icon /></i>
        </button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{actions.map(([label, to, Icon]) =>
        <Link key={to} to={to} className="mk-action"><i className="mk-icon"><Icon /></i>{label}<FiArrowUpRight /></Link>)}</div>
      <div className="grid gap-5 lg:grid-cols-5">
        <ActivityReport rows={report} />
        <ChannelReport rows={report} />
        <PushReport />
        <StatusReport rows={report} selected={filter} onSelect={pick} />
      </div>
      <CampaignPeopleReport email />
      <div className="text-sm">
        <details><summary className="cursor-pointer">{data.companies.length} companies assigned for messaging</summary>
          <p className="mt-2 text-slate-600">{data.companies.map(item => item.company_name).join(", ") || "Assign companies through Admin → Marketing access."}</p></details>
      </div>
    </>}
    {view === "ads" && <div className="flex flex-wrap gap-4 text-sm font-semibold text-purple-800">
      <Link to="/marketing/mobile-ads">Manage mobile ads & offers</Link>
      <Link to={featuredProducts.create}>Create featured collection</Link>
      <Link to={flashSales.create}>Create flash sale</Link>
      <Link to={content.product}>Product banners</Link>
      <Link to={content.service}>Service banners</Link>
    </div>}
    {view === "calendar" && <ActivityReport rows={report} month={month} onMonth={setMonth} />}
    {view === "ads" && <div className="grid gap-5 lg:grid-cols-2">
      <TypeReport rows={ads} />
      {data.unavailable.includes("sponsorships")
        ? <StatusReport className="" rows={ads} selected={filter} onSelect={pick} />
        : <SponsorReport bookings={data.sponsorships} />}
    </div>}
    {view === "ads" && <Sponsorships data={data} refresh={refetch} />}
    <section ref={list} className={panel + " scroll-mt-20"}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">{view === "calendar" ? "Schedule" : "Campaigns"} ({visible.length})</h2>
        {view === "calendar" && <label className="text-sm">Start month <input type="month" className={input} value={month} onChange={e => setMonth(e.target.value)} /></label>}
        <input type="search" aria-label="Search campaigns" placeholder="Search campaigns" className={input} value={search} onChange={e => setSearch(e.target.value)} />
        <select className={input} aria-label="Status" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All statuses</option>{[...new Set(["live", "draft", "scheduled", ...all.map(state)])].map(value => <option key={value}>{value}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto"><table className="mk-table w-full whitespace-nowrap text-left text-sm">
        <thead className="bg-slate-50 text-xs text-slate-500"><tr>{["Campaign", "Type", "Status", "Starts", "Ends"].map(name => <th className="p-3" key={name}>{name}</th>)}</tr></thead>
        <tbody>{visible.map(row => <tr key={row.kind + "-" + row.id} className="border-b border-slate-100">
          <td className="p-3"><Link className="font-semibold text-purple-800 hover:underline" to={target(row)}>{row.title || "Untitled"}</Link></td>
          <td className="p-3 capitalize">{row.kind.replaceAll("_", " ")}</td>
          <td className="p-3"><span className="mk-status" data-state={state(row)}><i />{state(row).replaceAll("_", " ")}</span></td>
          <td className="p-3">{displayDate(row.start_at)}</td><td className="p-3">{displayDate(row.end_at ?? null)}</td>
        </tr>)}</tbody>
      </table></div>
      {!visible.length && <p className="p-8 text-center text-sm text-slate-500">No campaigns to show.</p>}
    </section>
  </div>;
}
