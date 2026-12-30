import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "../../common/auth/useAuth";
import { notificationApi } from "../rm/notifications/notificationApi";
import { BarList, ChartCard, Donut, LineChart, Meter, StackedColumns } from "./MarketingCharts";

export type ReportRow = { channel: string; kind: string; state: string; start: Date | null };
type Booking = { sponsor: string; fee_inr: string; paid_inr: string };

// Fixed colour per channel, so a channel keeps its colour in every chart.
const channels = [
  { name: "Ads", color: "var(--mk-1)" }, { name: "Banners", color: "var(--mk-2)" },
  { name: "Push", color: "var(--mk-3)" }, { name: "Email", color: "var(--mk-4)" },
];
const readable = (value: string) => value.replaceAll("_", " ");
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

function tally(values: string[]) {
  const counts = new Map<string, number>();
  values.forEach(value => counts.set(value, (counts.get(value) ?? 0) + 1));
  return [...counts].sort((a, b) => b[1] - a[1]).map(([key, value]) => ({ key, label: readable(key), value }));
}

/** Campaign starts per month: the last six months and the next two. */
export function ActivityReport({ rows, month, onMonth }: { rows: ReportRow[]; month?: string; onMonth?: (month: string) => void }) {
  const today = new Date();
  const months = Array.from({ length: 8 }, (_, i) => new Date(today.getFullYear(), today.getMonth() - 5 + i, 1));
  const keys = months.map(item => `${item.getFullYear()}-${String(item.getMonth() + 1).padStart(2, "0")}`);
  const labels = months.map(item => item.toLocaleString("en-IN", { month: "short", year: "2-digit" }));
  const series = channels.map(channel => ({
    ...channel, values: months.map(item => rows.filter(row => row.channel === channel.name && row.start
      && row.start.getFullYear() === item.getFullYear() && row.start.getMonth() === item.getMonth()).length),
  }));
  const undated = rows.filter(row => !row.start).length;
  return <ChartCard className="lg:col-span-3" delay={2} title="Campaign activity"
    subtitle={`Campaigns by start month${onMonth ? ". Select a month to filter the schedule" : ""}${undated ? `. ${undated} without a start date not shown` : ""}`}
    empty={!series.some(item => item.values.some(Boolean)) && "No campaigns start in this eight-month window."}
    head={["Month", ...channels.map(item => item.name)]} rows={labels.map((label, i) => [label, ...series.map(item => item.values[i])])}>
    <StackedColumns labels={labels} series={series} current={5} selected={month ? keys.indexOf(month) : undefined}
      onSelect={onMonth && (i => onMonth(keys[i] === month ? "" : keys[i]))} />
  </ChartCard>;
}

export function ChannelReport({ rows }: { rows: ReportRow[] }) {
  const slices = channels.map(channel => ({ ...channel, value: rows.filter(row => row.channel === channel.name).length }));
  return <ChartCard className="lg:col-span-2" delay={3} title="Channel mix" subtitle="Share of all campaigns by channel"
    empty={!rows.length && "No campaigns yet."} head={["Channel", "Campaigns"]} rows={slices.map(item => [item.name, item.value])}>
    <Donut slices={slices} caption="campaigns" />
  </ChartCard>;
}

export function StatusReport({ rows, selected, onSelect, className = "lg:col-span-2" }: {
  rows: ReportRow[]; selected: string; onSelect: (state: string) => void; className?: string;
}) {
  const bars = tally(rows.map(row => row.state));
  return <ChartCard className={className} delay={4} title="Campaign status" subtitle="Select a status to filter the list below"
    empty={!bars.length && "No campaigns yet."} head={["Status", "Campaigns"]} rows={bars.map(row => [row.label, row.value])}>
    <BarList rows={bars} selected={selected} onSelect={key => onSelect(key === selected ? "" : key)} />
  </ChartCard>;
}

export function TypeReport({ rows }: { rows: ReportRow[] }) {
  const bars = tally(rows.map(row => row.kind));
  return <ChartCard delay={2} title="Ads by placement" subtitle="Number of campaigns per placement type"
    empty={!bars.length && "No advertisements yet."} head={["Placement", "Campaigns"]} rows={bars.map(row => [row.label, row.value])}>
    <BarList rows={bars} />
  </ChartCard>;
}

export function SponsorReport({ bookings }: { bookings: Booking[] }) {
  const totals = new Map<string, { booked: number; received: number }>();
  bookings.forEach(item => {
    const entry = totals.get(item.sponsor) ?? { booked: 0, received: 0 };
    totals.set(item.sponsor, { booked: entry.booked + Number(item.fee_inr), received: entry.received + Number(item.paid_inr) });
  });
  const sponsors = [...totals].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.booked - a.booked);
  return <ChartCard delay={3} title="Collections by sponsor"
    subtitle={sponsors.length > 6 ? `Top 6 of ${sponsors.length} sponsors by booked value; all are in View data` : "Received against booked value"}
    empty={!sponsors.length && "No sponsorships recorded yet."}
    head={["Sponsor name", "Booked", "Received"]} rows={sponsors.map(item => [item.name, money.format(item.booked), money.format(item.received)])}>
    <div className="space-y-4">{sponsors.slice(0, 6).map(item => <Meter key={item.name} label={item.name} value={item.received} total={item.booked}
      display={`${money.format(item.received)} of ${money.format(item.booked)}`} />)}</div>
  </ChartCard>;
}

/** Push delivery for the last 30 days, from the notification analytics endpoint. */
export function PushReport() {
  const { user } = useAuth();
  const today = new Date();
  // en-CA formats as YYYY-MM-DD in local time.
  const days = Array.from({ length: 30 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29 + i).toLocaleDateString("en-CA"));
  const { data, isPending, isError } = useQuery({
    queryKey: ["marketing-push-analytics", user?.user_id, days[29]], retry: false, refetchInterval: 60000,
    queryFn: async () => (await notificationApi.analytics({ from: days[0], to: days[29] })) ?? null,
  });
  const byDay = new Map((data?.byDay ?? []).map(row => [String(row.day).slice(0, 10), row]));
  const accepted = days.map(day => Number(byDay.get(day)?.firebase_accepted ?? 0));
  const failed = days.map(day => Number(byDay.get(day)?.failed ?? 0));
  const labels = days.map(day => new Date(day + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" }));
  const summary = data?.summary;
  const empty = isPending ? "Loading push delivery…" : isError || !data ? "Push analytics are unavailable right now."
    : !byDay.size && "No push notifications were sent in the last 30 days.";
  return <ChartCard className="lg:col-span-3" delay={5} title="Push delivery" subtitle="Recipients per day, last 30 days" empty={empty}
    head={["Day", "Accepted", "Failed"]} rows={labels.map((label, i) => [label, accepted[i], failed[i]])}>
    <LineChart labels={labels} label="Push recipients accepted by Firebase and failed, per day. Use the arrow keys to read each day."
      series={[{ name: "Accepted by Firebase", color: "var(--mk-3)", values: accepted }, { name: "Failed", color: "var(--mk-bad)", values: failed }]} />
    {summary && <div className="mt-12 grid gap-4 sm:grid-cols-2">
      <Meter label="Accepted by Firebase" value={Number(summary.firebaseAccepted)} total={Number(summary.recipients)}
        display={`${Number(summary.firebaseAccepted).toLocaleString("en-IN")} of ${Number(summary.recipients).toLocaleString("en-IN")}`} />
      {summary.openRate !== null && <Meter label="Open rate" value={Number(summary.openRate)} total={100} display={`${summary.openRate}%`} />}
    </div>}
    <Link className="mt-4 inline-block text-sm font-semibold text-purple-800" to="/marketing/notifications?tab=analytics">Full push analytics →</Link>
  </ChartCard>;
}
