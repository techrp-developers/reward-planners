import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Chart as ChartJS, BarElement, CategoryScale, LinearScale, LineElement, PointElement, Filler, Tooltip,
  type ChartOptions, type Plugin, type ScriptableContext,
} from "chart.js";
import { Bar, Line } from "react-chartjs-2";
import { FiActivity, FiArrowRight, FiArrowUpRight, FiClock, FiCreditCard, FiInbox, FiList, FiBarChart2, FiTrendingUp } from "react-icons/fi";
import { partnerApi, apiError, inr, dateOnly, dateTime, type Dashboard, type PartnerOrder, type PartnerProfile } from "./partnerApi";
import { Card, Metric, CountUp, Loading, ErrorBox, StatusPill, PaymentPill, Empty } from "./ui";
import { routes } from "../../../../routes";

ChartJS.register(BarElement, CategoryScale, LinearScale, LineElement, PointElement, Filler, Tooltip);

// One brand hue for magnitude (single-series charts need no legend; text stays in text inks).
const BRAND = "#852BAF";
const INK = "#6B7280";
const GRID = "rgba(17, 24, 39, 0.06)";

// Order mix: categorical slots 1-3 in fixed order (validated), neutral gray for cancelled.
const MIX = [
  { key: "open", label: "Open (new, contacted, visit)", statuses: ["NEW", "CONTACTED", "FOLLOW_UP"], color: "#257de0" },
  { key: "billing", label: "Awaiting payment", statuses: ["PAYMENT_PENDING"], color: "#f47230" },
  { key: "done", label: "Paid / completed", statuses: ["PAID", "CLOSED"], color: "#00b894" },
  { key: "cancelled", label: "Cancelled", statuses: ["CANCELLED"], color: "#A3A3A3" },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type Point = { month: string; net: number; orders: number; received: number };
type MetricKey = "net" | "orders" | "avg" | "received";
type View = "area" | "bar" | "table";
const METRICS: Record<MetricKey, { label: string; get: (m: Point) => number; fmt: (n: number) => string }> = {
  net: { label: "B2B earnings", get: (m) => m.net, fmt: (n) => inr(Math.round(n * 100) / 100) },
  orders: { label: "Paid orders", get: (m) => m.orders, fmt: (n) => String(Math.round(n)) },
  avg: { label: "Avg order value", get: (m) => (m.orders ? m.net / m.orders : 0), fmt: (n) => inr(Math.round(n)) },
  received: { label: "Orders received", get: (m) => m.received, fmt: (n) => String(Math.round(n)) },
};

function Segmented({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, React.ReactNode][] }) {
  return (
    <div className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-gray-100/80">
      {options.map(([v, l]) => (
        <button key={v} aria-pressed={value === v} onClick={() => onChange(v)}
          className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all cursor-pointer ${value === v ? "bg-white shadow-sm text-[#852BAF]" : "text-gray-500 hover:text-gray-800"}`}>{l}</button>
      ))}
    </div>
  );
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
const monthLabel = (m: string, withYear = false) => {
  const [y, mo] = m.split("-").map(Number);
  return MONTHS[mo - 1] + (withYear ? ` ${y}` : "");
};
const compactInr = (n: number) => (n >= 100000 ? `₹${(n / 100000).toFixed(1)}L` : n >= 1000 ? `₹${(n / 1000).toFixed(1)}k` : `₹${Math.round(n)}`);
const money = (n: number) => inr(Math.round(n * 100) / 100);

function lastMonths(points: Dashboard["monthly"], n: number): Point[] {
  const out: Point[] = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const p = points.find((x) => x.month === key);
    out.push({ month: key, net: p?.net || 0, orders: p?.orders || 0, received: p?.received || 0 });
  }
  return out;
}

const areaFill = (c: ScriptableContext<"line">) => {
  const { ctx, chartArea } = c.chart;
  if (!chartArea) return "rgba(133,43,175,0.12)";
  const g = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
  g.addColorStop(0, "rgba(133,43,175,0.28)");
  g.addColorStop(1, "rgba(133,43,175,0)");
  return g;
};

function barOptions(label: string, fmt: (n: number) => string, empty: boolean): ChartOptions<"bar"> {
  return {
    maintainAspectRatio: false,
    animation: { duration: 800, easing: "easeOutQuart", delay: (c) => c.dataIndex * 50 },
    plugins: { legend: { display: false }, tooltip: { ...tooltipStyle, callbacks: { label: (c) => `${label}  ${fmt(Number(c.raw))}` } } },
    scales: {
      y: { beginAtZero: true, suggestedMax: empty ? 4 : undefined, border: { display: false }, grid: { color: GRID }, ticks: { color: INK, maxTicksLimit: 5, precision: 0, callback: (v) => fmt(Number(v)) } },
      x: { border: { display: false }, grid: { display: false }, ticks: { color: INK } },
    },
  };
}

// Vertical hover guide for the line chart.
const crosshair: Plugin<"line"> = {
  id: "spCrosshair",
  afterDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.();
    if (!active?.length) return;
    const { ctx, chartArea } = chart;
    const x = active[0].element.x;
    ctx.save();
    ctx.strokeStyle = "rgba(133,43,175,0.35)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, chartArea.top);
    ctx.lineTo(x, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

const tooltipStyle = {
  backgroundColor: "#1F1530",
  titleColor: "#fff",
  bodyColor: "#E9DDF3",
  padding: 10,
  cornerRadius: 10,
  displayColors: false,
  titleFont: { weight: "bold" as const },
};

export default function PartnerDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [profile, setProfile] = useState<PartnerProfile | null>(null);
  const [recent, setRecent] = useState<PartnerOrder[]>([]);
  const [error, setError] = useState("");
  const [metric, setMetric] = useState<MetricKey>("net");
  const [range, setRange] = useState<3 | 6 | 12>(6);
  const [view, setView] = useState<View>("area");

  const fetchAll = () => Promise.all([partnerApi.dashboard(), partnerApi.me(), partnerApi.orders({ limit: 6 })]);
  const apply = ([d, p, o]: Awaited<ReturnType<typeof fetchAll>>) => { setData(d); setProfile(p); setRecent(o.orders); setError(""); };
  const load = useCallback(async () => {
    try { apply(await fetchAll()); } catch (e) { setError(apiError(e, "Could not load your dashboard.")); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fetchAll().then(apply).catch((e) => setError(apiError(e, "Could not load your dashboard.")));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const year = useMemo(() => lastMonths(data?.monthly || [], 12), [data]);
  const months = year.slice(-6);
  const series = year.slice(-range);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const v of data?.verticals || []) for (const [k, n] of Object.entries(v.counts || {})) c[k] = (c[k] || 0) + n;
    return c;
  }, [data]);

  if (error) return <ErrorBox message={error} retry={load} />;
  if (!data || !profile) return <Loading label="Loading dashboard…" />;

  const t = data.totals;
  const thisMonth = months[5].net;
  const lastMonth = months[4].net;
  const change = lastMonth > 0 ? Math.round(((thisMonth - lastMonth) / lastMonth) * 100) : null;
  const M = METRICS[metric];
  const labels = series.map((m) => monthLabel(m.month));
  const values = series.map(M.get);
  const isEmpty = values.every((v) => !v);
  const sumNet = series.reduce((a, m) => a + m.net, 0);
  const sumOrders = series.reduce((a, m) => a + m.orders, 0);
  const periodTotal = metric === "avg" ? (sumOrders ? sumNet / sumOrders : 0) : values.reduce((a, b) => a + b, 0);
  const mix = MIX.map((g) => ({ ...g, n: g.statuses.reduce((a, s) => a + (counts[s] || 0), 0) }));
  const mixTotal = Math.max(1, mix.reduce((a, g) => a + g.n, 0));
  const completed = (counts.CLOSED || 0) + (counts.PAID || 0);
  const completionRate = t.totalOrders ? Math.round((completed / t.totalOrders) * 100) : 0;
  const live = data.verticals.filter((v) => v.live);

  const lineOptions: ChartOptions<"line"> = {
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    animation: { duration: 900, easing: "easeOutQuart" },
    plugins: { legend: { display: false }, tooltip: { ...tooltipStyle, callbacks: { label: (c) => `${M.label}  ${M.fmt(Number(c.raw))}` } } },
    scales: {
      y: { beginAtZero: true, suggestedMax: isEmpty ? 4 : undefined, border: { display: false }, grid: { color: GRID }, ticks: { color: INK, maxTicksLimit: 5, precision: 0, callback: (v) => (metric === "net" || metric === "avg" ? compactInr(Number(v)) : String(v)) } },
      x: { border: { display: false }, grid: { display: false }, ticks: { color: INK } },
    },
    elements: { line: { tension: 0.38, borderWidth: 2 }, point: { radius: 0, hoverRadius: 6, hitRadius: 18, hoverBorderWidth: 2, hoverBorderColor: "#fff" } },
  };

  return (
    <div className="space-y-6">
      {/* Hero */}
      <section className="relative overflow-hidden text-white sp-enter rounded-3xl bg-gradient-to-br from-[#2D1846] via-[#5B1F86] to-[#852BAF] p-6 md:p-8 shadow-[0_20px_50px_-24px_rgba(133,43,175,0.7)]">
        <div className="absolute rounded-full -top-16 -right-10 w-64 h-64 bg-[#C64EFE]/30 blur-3xl sp-float" />
        <div className="absolute rounded-full -bottom-20 left-1/3 w-72 h-72 bg-[#FC3F78]/20 blur-3xl sp-float" style={{ animationDelay: "-4s" }} />
        <div className="relative flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex items-center justify-center w-16 h-16 p-2 overflow-hidden bg-white shadow-lg rounded-2xl shrink-0">
              {profile.logoUrl ? <img src={profile.logoUrl} alt="" className="object-contain max-w-full max-h-full" /> : <span className="text-2xl font-extrabold text-[#852BAF]">{profile.businessName.charAt(0)}</span>}
            </div>
            <div>
              <p className="text-sm text-purple-200">{greeting()} 👋</p>
              <h1 className="text-2xl font-extrabold tracking-tight md:text-3xl">{profile.businessName}</h1>
              <p className="mt-1 text-xs text-purple-200">
                Partner ID {profile.partnerCode} · {live.length} live service{live.length === 1 ? "" : "s"}
                <span className="inline-flex items-center gap-1.5 ml-2"><span className="w-2 h-2 rounded-full bg-emerald-400 sp-live-dot" /> Online</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <div className="px-4 py-3 border rounded-2xl bg-white/10 border-white/15 backdrop-blur">
              <p className="text-[11px] uppercase tracking-wider text-purple-200">New today</p>
              <p className="text-2xl font-extrabold tabular-nums"><CountUp value={t.newToday} /></p>
            </div>
            <div className="px-4 py-3 border rounded-2xl bg-white/10 border-white/15 backdrop-blur">
              <p className="text-[11px] uppercase tracking-wider text-purple-200">This month</p>
              <p className="text-2xl font-extrabold tabular-nums"><CountUp value={t.monthNet} format={money} /></p>
            </div>
            <Link to={routes.servicePartner.orders.list} className="inline-flex items-center gap-2 px-5 py-3 font-semibold text-[#5B1F86] bg-white rounded-2xl hover:bg-purple-50 transition-colors self-center">
              View orders <FiArrowRight />
            </Link>
          </div>
        </div>
      </section>

      {t.overdueFollowUps > 0 && (
        <Link to={`${routes.servicePartner.orders.list}?status=FOLLOW_UP`} className="flex items-center justify-between gap-3 p-4 text-sm border sp-enter border-amber-200 bg-amber-50 rounded-2xl text-amber-800 hover:bg-amber-100/70 transition-colors">
          <span className="flex items-center gap-2"><FiClock /> {t.overdueFollowUps} follow-up{t.overdueFollowUps > 1 ? "s are" : " is"} overdue. Contact the customer{t.overdueFollowUps > 1 ? "s" : ""} today.</span>
          <FiArrowRight />
        </Link>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric index={0} icon={<FiActivity />} tone="blue" label="Active orders" value={<CountUp value={t.activeOrders} />} hint={`${t.totalOrders} orders in total`} />
        <Metric index={1} icon={<FiInbox />} tone="amber" label="Awaiting payment" value={<CountUp value={t.pendingPayments} format={money} />} hint="Bills sent, customer yet to pay" />
        <Metric index={2} icon={<FiTrendingUp />} tone="green" label="Earned this month" value={<CountUp value={t.monthNet} format={money} />}
          hint={change == null ? "B2B amount" : `${change >= 0 ? "▲" : "▼"} ${Math.abs(change)}% vs last month`} />
        <Metric index={3} icon={<FiCreditCard />} tone="purple" label="Payout balance" value={<CountUp value={t.payoutBalance} format={money} />} hint={t.lastPayoutAt ? `Last payout ${dateOnly(t.lastPayoutAt)}` : "No payouts yet"} />
      </div>

      {/* Performance + order mix */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card index={4} className="xl:col-span-2" title="Performance" subtitle={`${METRICS[metric].label} · last ${range} months · ${METRICS[metric].fmt(periodTotal)}${metric === "avg" ? " average" : " total"}`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Segmented value={String(range)} onChange={(v) => setRange(Number(v) as 3 | 6 | 12)} options={[["3", "3M"], ["6", "6M"], ["12", "12M"]]} />
              <Segmented value={view} onChange={(v) => setView(v as View)} options={[["area", <FiTrendingUp key="a" title="Area" />], ["bar", <FiBarChart2 key="b" title="Bars" />], ["table", <FiList key="t" title="Table" />]]} />
            </div>
          }>
          <div className="flex flex-wrap gap-2 mb-4">
            {(Object.keys(METRICS) as MetricKey[]).map((k) => (
              <button key={k} onClick={() => setMetric(k)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-full border transition-all cursor-pointer ${metric === k ? "bg-[#852BAF] text-white border-[#852BAF] shadow-sm" : "border-gray-200 text-gray-600 hover:border-purple-300 hover:text-[#852BAF]"}`}>
                {METRICS[k].label}
              </button>
            ))}
          </div>
          {view === "table" ? (
            <div className="overflow-y-auto max-h-64">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-white"><tr className="text-xs text-left text-gray-400 uppercase"><th className="py-2">Month</th><th className="text-right">Received</th><th className="text-right">Paid orders</th><th className="text-right">B2B earnings</th><th className="text-right">Avg order</th></tr></thead>
                <tbody>{series.map((m) => (
                  <tr key={m.month} className="border-t border-gray-100 sp-row"><td className="py-2">{monthLabel(m.month, true)}</td><td className="text-right tabular-nums">{m.received}</td><td className="text-right tabular-nums">{m.orders}</td><td className="font-semibold text-right tabular-nums">{inr(m.net)}</td><td className="text-right tabular-nums">{inr(m.orders ? Math.round((m.net / m.orders) * 100) / 100 : 0)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          ) : (
            <div className="relative h-64" role="img" aria-label={`${METRICS[metric].label} by month: ${series.map((m) => `${monthLabel(m.month)} ${METRICS[metric].fmt(METRICS[metric].get(m))}`).join(", ")}`}>
              {view === "area"
                ? <Line key={metric + range} plugins={[crosshair]} options={lineOptions} data={{ labels, datasets: [{ label: METRICS[metric].label, data: values, borderColor: BRAND, pointBackgroundColor: BRAND, fill: true, backgroundColor: areaFill }] }} />
                : <Bar key={metric + range} options={barOptions(METRICS[metric].label, METRICS[metric].fmt, isEmpty)} data={{ labels, datasets: [{ label: METRICS[metric].label, data: values, backgroundColor: "rgba(133,43,175,0.72)", hoverBackgroundColor: BRAND, borderRadius: 4, borderSkipped: "bottom", maxBarThickness: 34 }] }} />}
              {isEmpty && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                  <div className="px-5 py-4 border border-purple-100 shadow-sm bg-white/90 backdrop-blur rounded-2xl">
                    <p className="font-semibold text-gray-800">No {METRICS[metric].label.toLowerCase()} yet</p>
                    <p className="mt-1 text-xs text-gray-500">{metric === "received" ? "New orders will be charted here." : "Figures appear once customers pay their bills."}</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>

        <Card index={5} title="Order mix" subtitle={`${t.totalOrders} orders across all stages`}>
          {/* Completion meter */}
          <div className="flex items-center gap-4 p-3 mb-5 rounded-2xl bg-purple-50/50">
            <svg viewBox="0 0 36 36" className="w-16 h-16 -rotate-90 shrink-0" aria-hidden="true">
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="#EDE4F4" strokeWidth="3.5" />
              <circle cx="18" cy="18" r="15.5" fill="none" stroke={BRAND} strokeWidth="3.5" strokeLinecap="round" pathLength={100} strokeDasharray={`${completionRate} 100`} className="sp-meter" />
            </svg>
            <div>
              <p className="text-2xl font-extrabold text-gray-900 tabular-nums"><CountUp value={completionRate} />%</p>
              <p className="text-xs text-gray-500">of orders paid or completed</p>
            </div>
          </div>
          {/* Thin segmented bar + labelled rows (names and figures carry identity, not colour alone) */}
          <div className="flex h-3 gap-[2px] overflow-hidden rounded-full bg-gray-100">
            {mix.filter((g) => g.n > 0).map((g, i) => (
              <div key={g.key} className="h-full sp-bar first:rounded-l-full last:rounded-r-full" title={`${g.label}: ${g.n}`} style={{ width: `${(g.n / mixTotal) * 100}%`, background: g.color, animationDelay: `${300 + i * 90}ms` }} />
            ))}
          </div>
          <ul className="mt-4 space-y-1">
            {mix.map((g) => (
              <li key={g.key}>
                <Link to={`${routes.servicePartner.orders.list}?status=${g.statuses[0]}`} className="flex items-center justify-between px-2 py-2 text-sm transition-colors rounded-xl hover:bg-gray-50 group">
                  <span className="flex items-center gap-2.5 text-gray-700 group-hover:text-gray-900"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: g.color }} />{g.label}</span>
                  <span className="tabular-nums"><b className="text-gray-900">{g.n}</b><span className="ml-2 text-xs text-gray-400">{mixTotal ? Math.round((g.n / mixTotal) * 100) : 0}%</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {/* Orders received + lifetime */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card index={6} className="xl:col-span-2" title="Orders received" subtitle="New customer orders by month, last 12 months">
          <div className="h-48" role="img" aria-label={`Orders received by month: ${year.map((m) => `${monthLabel(m.month)} ${m.received}`).join(", ")}`}>
            <Bar options={barOptions("Orders received", (n) => String(Math.round(n)), year.every((m) => !m.received))} data={{
              labels: year.map((m) => monthLabel(m.month)),
              datasets: [{ label: "Orders received", data: year.map((m) => m.received), backgroundColor: year.map((_, i) => (i === year.length - 1 ? BRAND : "rgba(133,43,175,0.35)")), hoverBackgroundColor: BRAND, borderRadius: 4, borderSkipped: "bottom", maxBarThickness: 26 }],
            }} />
          </div>
        </Card>

        <Card index={7} title="Lifetime">
          <dl className="space-y-1">
            {([
              ["Total orders", <CountUp key="a" value={t.totalOrders} />],
              ["Paid orders", <CountUp key="b" value={t.paidOrders} />],
              ["B2B earned", <CountUp key="c" value={t.netEarnings} format={money} />],
              ["Paid out to you", <CountUp key="d" value={t.paidOut} format={money} />],
            ] as const).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-purple-50/50 transition-colors">
                <dt className="text-sm text-gray-500">{k}</dt>
                <dd className="font-bold text-gray-900 tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <Link to={routes.servicePartner.earnings} className="flex items-center justify-center gap-1 mt-3 py-2 text-sm font-semibold text-[#852BAF] rounded-xl bg-purple-50 hover:bg-purple-100 transition-colors">
            Earnings & payouts <FiArrowUpRight />
          </Link>
        </Card>
      </div>

      {/* Services */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.verticals.map((v, i) => (
          <Card key={v.vertical} index={8 + i} hover className={v.live ? "" : "opacity-70"}>
            <div className="flex items-center justify-between">
              <p className="font-bold text-gray-900">{v.name}</p>
              {v.live
                ? <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-50 text-emerald-700"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 sp-live-dot" />Live</span>
                : <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-gray-100 text-gray-500">Coming soon</span>}
            </div>
            {v.live ? (
              <>
                <div className="grid grid-cols-3 gap-2 mt-4">
                  {[["Active", <CountUp key="a" value={v.activeOrders || 0} />], ["Paid", <CountUp key="p" value={v.paidOrders || 0} />], ["This month", <CountUp key="m" value={v.monthNet || 0} format={compactInr} />]].map(([l, val]) => (
                    <div key={String(l)} className="p-2.5 text-center rounded-xl bg-gray-50">
                      <p className="text-lg font-extrabold text-gray-900 tabular-nums">{val}</p>
                      <p className="text-[11px] text-gray-500">{l}</p>
                    </div>
                  ))}
                </div>
                <Link to={`${routes.servicePartner.orders.list}?vertical=${v.vertical}`} className="inline-flex items-center gap-1 mt-4 text-sm font-semibold text-[#852BAF] group">
                  Open orders <FiArrowRight className="transition-transform group-hover:translate-x-1" />
                </Link>
              </>
            ) : <p className="mt-3 text-sm text-gray-500">Orders will appear here once this service goes live.</p>}
          </Card>
        ))}
      </div>

      {/* Recent orders */}
      <Card index={10} title="Recent orders" subtitle="Latest customer orders across your services" action={<Link to={routes.servicePartner.orders.list} className="text-sm font-semibold text-[#852BAF] inline-flex items-center gap-1">All orders <FiArrowRight /></Link>}>
        {recent.length === 0 ? (
          <Empty title="No orders yet" text="New customer orders will show up here." />
        ) : (
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-[11px] tracking-wider text-left text-gray-400 uppercase bg-gray-50/70"><th className="px-5 py-2.5">Order</th><th>Customer</th><th>Status</th><th>Payment</th><th className="text-right">B2B amount</th><th className="px-5 text-right">Received</th></tr></thead>
              <tbody>
                {recent.map((o) => (
                  <tr key={o.vertical + o.id} className="border-t border-gray-100 sp-row">
                    <td className="px-5 py-3"><Link className="font-semibold text-[#852BAF] hover:underline" to={routes.servicePartner.orders.details.replace(":vertical", o.vertical).replace(":id", o.id)}>{o.orderNo}</Link><p className="text-xs text-gray-400 truncate max-w-[220px]">{o.summary}</p></td>
                    <td className="text-gray-800">{o.customerName}</td>
                    <td><StatusPill status={o.status} label={o.statusLabel} />{o.work && <p className="mt-1 text-[11px] text-gray-500">Work: {o.work.label}</p>}</td>
                    <td><PaymentPill state={o.paymentState} /></td>
                    <td className="font-semibold text-right tabular-nums">{inr(o.amount)}</td>
                    <td className="px-5 text-right text-gray-500 whitespace-nowrap">{dateTime(o.createdAt)}</td>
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
