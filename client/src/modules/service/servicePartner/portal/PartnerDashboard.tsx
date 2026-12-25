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

const PIPELINE: [string, string][] = [
  ["NEW", "New"], ["CONTACTED", "Contacted"], ["FOLLOW_UP", "Follow-up / visit"], ["PAYMENT_PENDING", "Awaiting payment"],
  ["PAID", "Paid"], ["CLOSED", "Completed"], ["CANCELLED", "Cancelled"],
];

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString("en-IN", { month: "short" });
};
const compactInr = (n: number) => (n >= 100000 ? `₹${(n / 100000).toFixed(1)}L` : n >= 1000 ? `₹${(n / 1000).toFixed(1)}k` : `₹${Math.round(n)}`);
const money = (n: number) => inr(Math.round(n * 100) / 100);

function lastSixMonths(points: Dashboard["monthly"]) {
  const out = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    out.push(points.find((p) => p.month === key) || { month: key, net: 0, orders: 0 });
  }
  return out;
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
  const [tableView, setTableView] = useState(false);

  const fetchAll = () => Promise.all([partnerApi.dashboard(), partnerApi.me(), partnerApi.orders({ limit: 6 })]);
  const apply = ([d, p, o]: Awaited<ReturnType<typeof fetchAll>>) => { setData(d); setProfile(p); setRecent(o.orders); setError(""); };
  const load = useCallback(async () => {
    try { apply(await fetchAll()); } catch (e) { setError(apiError(e, "Could not load your dashboard.")); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fetchAll().then(apply).catch((e) => setError(apiError(e, "Could not load your dashboard.")));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const months = useMemo(() => lastSixMonths(data?.monthly || []), [data]);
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
  const sixMonthTotal = months.reduce((a, m) => a + m.net, 0);
  const pipelineMax = Math.max(1, ...PIPELINE.map(([k]) => counts[k] || 0));
  const completed = (counts.CLOSED || 0) + (counts.PAID || 0);
  const completionRate = t.totalOrders ? Math.round((completed / t.totalOrders) * 100) : 0;
  const live = data.verticals.filter((v) => v.live);

  const lineOptions: ChartOptions<"line"> = {
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    animation: { duration: 900, easing: "easeOutQuart" },
    plugins: { legend: { display: false }, tooltip: { ...tooltipStyle, callbacks: { label: (c) => `B2B earnings  ${inr(Number(c.raw))}` } } },
    scales: {
      y: { beginAtZero: true, border: { display: false }, grid: { color: GRID }, ticks: { color: INK, maxTicksLimit: 5, callback: (v) => compactInr(Number(v)) } },
      x: { border: { display: false }, grid: { display: false }, ticks: { color: INK } },
    },
    elements: { line: { tension: 0.38, borderWidth: 2 }, point: { radius: 0, hoverRadius: 6, hitRadius: 18, hoverBorderWidth: 2, hoverBorderColor: "#fff" } },
  };
  const barOptions: ChartOptions<"bar"> = {
    maintainAspectRatio: false,
    animation: { duration: 800, easing: "easeOutQuart", delay: (c) => c.dataIndex * 60 },
    plugins: { legend: { display: false }, tooltip: { ...tooltipStyle, callbacks: { label: (c) => `${c.raw} order${Number(c.raw) === 1 ? "" : "s"} paid` } } },
    scales: {
      y: { beginAtZero: true, border: { display: false }, grid: { color: GRID }, ticks: { color: INK, precision: 0, maxTicksLimit: 4 } },
      x: { border: { display: false }, grid: { display: false }, ticks: { color: INK } },
    },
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

      {/* Earnings trend + pipeline */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card index={4} className="xl:col-span-2" title="B2B earnings" subtitle={`Last 6 months · ${inr(Math.round(sixMonthTotal))} total`}
          action={
            <div className="flex items-center gap-1 p-1 rounded-xl bg-gray-50">
              <button aria-pressed={!tableView} onClick={() => setTableView(false)} className={`p-1.5 rounded-lg cursor-pointer ${!tableView ? "bg-white shadow-sm text-[#852BAF]" : "text-gray-400"}`} title="Chart view"><FiBarChart2 /></button>
              <button aria-pressed={tableView} onClick={() => setTableView(true)} className={`p-1.5 rounded-lg cursor-pointer ${tableView ? "bg-white shadow-sm text-[#852BAF]" : "text-gray-400"}`} title="Table view"><FiList /></button>
            </div>
          }>
          {tableView ? (
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-left text-gray-400 uppercase"><th className="py-2">Month</th><th className="text-right">Paid orders</th><th className="text-right">B2B earnings</th></tr></thead>
              <tbody>{months.map((m) => (
                <tr key={m.month} className="border-t border-gray-100"><td className="py-2">{monthLabel(m.month)} {m.month.slice(0, 4)}</td><td className="text-right tabular-nums">{m.orders}</td><td className="font-semibold text-right tabular-nums">{inr(m.net)}</td></tr>
              ))}</tbody>
            </table>
          ) : (
            <div className="h-64" role="img" aria-label={`B2B earnings by month: ${months.map((m) => `${monthLabel(m.month)} ${inr(m.net)}`).join(", ")}`}>
              <Line
                plugins={[crosshair]}
                options={lineOptions}
                data={{
                  labels: months.map((m) => monthLabel(m.month)),
                  datasets: [{
                    label: "B2B earnings",
                    data: months.map((m) => m.net),
                    borderColor: BRAND,
                    pointBackgroundColor: BRAND,
                    fill: true,
                    backgroundColor: (c: ScriptableContext<"line">) => {
                      const { ctx, chartArea } = c.chart;
                      if (!chartArea) return "rgba(133,43,175,0.12)";
                      const g = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                      g.addColorStop(0, "rgba(133,43,175,0.28)");
                      g.addColorStop(1, "rgba(133,43,175,0)");
                      return g;
                    },
                  }],
                }}
              />
            </div>
          )}
        </Card>

        <Card index={5} title="Order pipeline" subtitle={`${completionRate}% paid or completed`}>
          <ul className="space-y-3">
            {PIPELINE.map(([k, label], i) => {
              const n = counts[k] || 0;
              return (
                <li key={k}>
                  <Link to={`${routes.servicePartner.orders.list}?status=${k}`} className="block group">
                    <div className="flex items-center justify-between mb-1 text-sm">
                      <span className="text-gray-600 group-hover:text-[#852BAF] transition-colors">{label}</span>
                      <span className="font-semibold text-gray-900 tabular-nums">{n}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                      <div className="h-full rounded-full sp-bar" style={{ width: `${(n / pipelineMax) * 100}%`, background: k === "CANCELLED" ? "#9CA3AF" : BRAND, opacity: k === "CANCELLED" ? 1 : 0.45 + 0.55 * (n / pipelineMax), animationDelay: `${300 + i * 60}ms` }} />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      {/* Orders per month + lifetime */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card index={6} className="xl:col-span-2" title="Paid orders per month" subtitle="Orders paid by customers">
          <div className="h-48" role="img" aria-label={`Paid orders by month: ${months.map((m) => `${monthLabel(m.month)} ${m.orders}`).join(", ")}`}>
            <Bar options={barOptions} data={{
              labels: months.map((m) => monthLabel(m.month)),
              datasets: [{ label: "Paid orders", data: months.map((m) => m.orders), backgroundColor: "rgba(133,43,175,0.75)", hoverBackgroundColor: BRAND, borderRadius: 4, borderSkipped: "bottom", maxBarThickness: 30 }],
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
