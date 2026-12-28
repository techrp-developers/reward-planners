import { useEffect, useState } from "react";
import { api } from "../../common/api/api";
import { notificationApi, type AnalyticsData } from "../rm/notifications/notificationApi";
import type { AudiencePreview, Campaign, CampaignSummary } from "../rm/notifications/notificationTypes";
import { AUDIENCE_LABELS, toNumber } from "../rm/notifications/notificationUtils";
import { BarList, ChartCard, Donut, LineChart, SegmentBars } from "./MarketingCharts";

/* How many people each push or email campaign selected, and what happened to
   them. Every selected person has exactly one outcome per campaign. */

const outcomes = [
  { key: "reached", name: "Sent", color: "var(--mk-1)" },
  { key: "inbox", name: "In-app inbox only", color: "var(--mk-3)" },
  { key: "waiting", name: "Waiting", color: "var(--mk-2)" },
  { key: "notSent", name: "Not sent", color: "var(--mk-axis)" },
  { key: "failed", name: "Failed", color: "var(--mk-bad)" },
] as const;
type Outcomes = Record<(typeof outcomes)[number]["key"], number>;
export type PeopleRow = Outcomes & { id: string; name: string; audience: string; people: number };
export type EmailPromotion = { id: number; name: string; status: string; audience?: string | null; total: number | string; sent: number | string | null; failed: number | string | null; uncertain: number | string | null };

const emailAudiences: Record<string, string> = { custom: "Selected employees", all: "All company employees", company: "Company contact email" };
const percent = (part: number, whole: number) => whole ? `${Math.round(part / whole * 100)}%` : "0%";
const segments = (row: Outcomes) => outcomes.map(item => ({ name: item.name, color: item.color, value: row[item.key] }));

function pushRow(campaign: Campaign & { inbox_only?: number | string | null }): PeopleRow {
  return {
    id: `push-${campaign.campaign_id}`, name: campaign.name, audience: AUDIENCE_LABELS[campaign.audience_type] ?? campaign.audience_type,
    people: toNumber(campaign.recipients), reached: toNumber(campaign.firebase_accepted), inbox: toNumber(campaign.inbox_only),
    waiting: toNumber(campaign.queued), notSent: toNumber(campaign.skipped) + toNumber(campaign.recipients_cancelled), failed: toNumber(campaign.failed),
  };
}

// An email whose delivery was interrupted ("uncertain") counts as not confirmed, so it is grouped with failed.
function emailRow(item: EmailPromotion): PeopleRow {
  const people = toNumber(item.total), reached = toNumber(item.sent), failed = toNumber(item.failed) + toNumber(item.uncertain);
  const rest = Math.max(0, people - reached - failed);
  const cancelled = item.status === "cancelled";
  return {
    id: `email-${item.id}`, name: item.name, audience: emailAudiences[item.audience ?? ""] ?? "Email audience",
    people, reached, inbox: 0, failed, waiting: cancelled ? 0 : rest, notSent: cancelled ? rest : 0,
  };
}

function PeopleCharts({ rows, scope, empty }: { rows: PeopleRow[]; scope: string; empty?: string }) {
  const sent = rows.filter(row => row.people > 0).sort((a, b) => b.people - a.people);
  const total = Object.fromEntries(outcomes.map(item => [item.key, sent.reduce((sum, row) => sum + row[item.key], 0)])) as Outcomes;
  const people = sent.reduce((sum, row) => sum + row.people, 0);
  const audiences = new Map<string, { people: number; reached: number }>();
  sent.forEach(row => {
    const entry = audiences.get(row.audience) ?? { people: 0, reached: 0 };
    audiences.set(row.audience, { people: entry.people + row.people, reached: entry.reached + row.reached });
  });
  const byAudience = [...audiences].sort((a, b) => b[1].people - a[1].people);
  const message = empty ?? (!sent.length && "No campaign has recipients yet.");
  // Hide outcomes that never occur, such as inbox-only for email.
  const used = outcomes.filter(item => total[item.key]);
  return <div className="mk grid gap-5 lg:grid-cols-2" data-testid="people-report">
    <ChartCard title="What happened to selected people" subtitle={`${scope}. A person is counted once per campaign`} empty={message}
      head={["Outcome", "People", "Share"]} rows={outcomes.map(item => [item.name, total[item.key], percent(total[item.key], people)])}>
      <Donut caption="selected" slices={used.map(item => ({ name: item.name, color: item.color, value: total[item.key] }))} />
    </ChartCard>
    <ChartCard delay={1} title="People by audience" subtitle="How many people each type of audience selected" empty={message}
      head={["Audience", "People", "Sent"]} rows={byAudience.map(([name, value]) => [name, value.people, value.reached])}>
      <BarList rows={byAudience.map(([name, value]) => ({ key: name, label: name, value: value.people }))} />
    </ChartCard>
    <ChartCard delay={2} className="lg:col-span-2" title="People per campaign" empty={message}
      subtitle={sent.length > 8 ? `Largest 8 of ${sent.length}; all are in View data` : "Selected people and what happened to them"}
      head={["Campaign name", "Audience", "People", ...outcomes.map(item => item.name)]}
      rows={sent.map(row => [row.name, row.audience, row.people, ...outcomes.map(item => row[item.key])])}>
      <SegmentBars legend={[...used]} rows={sent.slice(0, 8).map(row => ({ key: row.id, label: row.name, note: row.audience, segments: segments(row) }))} />
    </ChartCard>
  </div>;
}

export function EmailPeopleReport({ promotions }: { promotions: EmailPromotion[] }) {
  return <PeopleCharts rows={promotions.map(emailRow)} scope="Your latest 100 email promotions" />;
}

/** Loads the campaign lists itself, so it can sit on any marketing or push page. */
export function CampaignPeopleReport({ email = false }: { email?: boolean }) {
  const [state, setState] = useState<{ rows: PeopleRow[]; missing: string[] } | null>(null);
  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      notificationApi.campaigns({ page: 1, limit: 100 }),
      email ? api.get<{ data: EmailPromotion[] }>("/manager/promotions") : null,
    ]).then(([push, mail]) => {
      if (!active) return;
      setState({
        rows: [
          ...(push.status === "fulfilled" ? push.value?.rows ?? [] : []).map(pushRow),
          ...(mail.status === "fulfilled" ? mail.value?.data?.data ?? [] : []).map(emailRow),
        ],
        missing: [...(push.status === "rejected" ? ["push"] : []), ...(mail.status === "rejected" ? ["email"] : [])],
      });
    });
    return () => { active = false; };
  }, [email]);
  const failed = state?.missing.length === (email ? 2 : 1);
  return <>
    {!!state?.missing.length && !failed && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm">The {state.missing[0]} campaign report could not be loaded, so these charts leave it out.</p>}
    <PeopleCharts rows={state?.rows ?? []} scope={email ? "Your latest 100 push and 100 email campaigns" : "Your latest 100 push campaigns"}
      empty={!state ? "Loading people…" : failed ? "This report could not be loaded." : undefined} />
  </>;
}

/** Live view of who the audience chosen in the composer will reach. */
export function AudienceReach({ audience }: { audience: AudiencePreview }) {
  const total = audience.total ?? 0;
  const steps: [string, number | null | undefined][] = [
    ["People selected", total], ["Allowed to receive", audience.eligible],
    ["Have a current device", audience.reachable], ["Can receive today", audience.cappedToday ? audience.reachableAfterCap : undefined],
  ];
  return <div className="mk mt-3">
    <BarList rows={steps.filter(([, value]) => value != null).map(([label, value]) =>
      ({ key: label, label, value: Number(value), display: `${Number(value).toLocaleString("en-IN")} · ${percent(Number(value), total)}` }))} />
  </div>;
}

/** One campaign's outcome ring for the campaign details window. */
export function CampaignOutcome({ summary }: { summary: CampaignSummary }) {
  const values: Outcomes = {
    reached: summary.firebaseAccepted, inbox: summary.inboxOnly ?? 0, waiting: summary.queued,
    notSent: summary.skipped + summary.cancelled, failed: summary.failed,
  };
  return <div className="mk rounded-xl border border-gray-100 p-4">
    <Donut caption="selected" slices={segments(values).filter(item => item.value)} />
  </div>;
}

/** Charts for the push Analytics tab; they follow the date range chosen there. */
export function PushAnalyticsCharts({ data }: { data: AnalyticsData }) {
  const days: string[] = [];
  const results = new Map(data.byDay.map(row => [String(row.day).slice(0, 10), row]));
  const known = [...results.keys()].sort();
  if (known.length) {
    // The server returns only days with activity; the gaps between them are real zeros.
    const last = known[known.length - 1];
    for (const day = new Date(known[0] + "T00:00:00Z"); ; day.setUTCDate(day.getUTCDate() + 1)) {
      const key = day.toISOString().slice(0, 10);
      days.push(key);
      if (key >= last) break;
    }
  }
  const labels = days.map(day => new Date(day + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }));
  const accepted = days.map(day => toNumber(results.get(day)?.firebase_accepted));
  const failed = days.map(day => toNumber(results.get(day)?.failed));
  const modules = data.byModule.map(row => ({ key: row.module, label: row.module.replaceAll("_", " "), value: toNumber(row.recipients) }));
  return <div className="mk grid gap-5 lg:grid-cols-5">
    <ChartCard className="lg:col-span-3" title="Delivery trend" subtitle="People per day, up to the latest 31 days with activity" empty={!days.length && "No push results in this period."}
      head={["Day", "Accepted", "Failed"]} rows={labels.map((label, i) => [label, accepted[i], failed[i]])}>
      <LineChart labels={labels} label="People per day whose push was accepted or failed. Use the arrow keys to read each day."
        series={[{ name: "Accepted by Firebase", color: "var(--mk-3)", values: accepted }, { name: "Failed", color: "var(--mk-bad)", values: failed }]} />
    </ChartCard>
    <ChartCard className="lg:col-span-2" delay={1} title="People by module" subtitle="People selected in this period" empty={!modules.length && "No push results in this period."}
      head={["Module", "People"]} rows={modules.map(row => [row.label, row.value])}>
      <BarList rows={modules} />
    </ChartCard>
  </div>;
}
