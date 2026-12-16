import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FiBarChart2, FiBell, FiBriefcase, FiCalendar, FiClock, FiEdit3, FiGrid, FiLayers, FiList, FiSettings, FiUploadCloud } from "react-icons/fi";
import { notificationApi } from "./notificationApi";
import type { ManagerMeta } from "./notificationTypes";
import { Notice, Spinner } from "./components";
import { apiErrorMessage } from "./notificationUtils";
import OverviewTab from "./tabs/OverviewTab";
import HistoryTab from "./tabs/HistoryTab";
import TemplatesTab from "./tabs/TemplatesTab";
import ComposeTab from "./tabs/ComposeTab";
import CampaignsTab from "./tabs/CampaignsTab";
import AnalyticsTab from "./tabs/AnalyticsTab";
import SettingsTab from "./tabs/SettingsTab";
import CompaniesTab from "./tabs/CompaniesTab";
import BulkTab from "./tabs/BulkTab";
import NotificationAccessDenied from "./NotificationAccessDenied";
import { primaryBtn } from "./components";

const TABS = [
  { key: "overview", label: "Overview", Icon: FiGrid },
  { key: "history", label: "All Notifications", Icon: FiList },
  { key: "templates", label: "Templates", Icon: FiLayers },
  { key: "compose", label: "Create Notification", Icon: FiEdit3 },
  { key: "bulk", label: "Bulk Upload", Icon: FiUploadCloud },
  { key: "scheduled", label: "Scheduled", Icon: FiCalendar },
  { key: "campaigns", label: "Campaign History", Icon: FiClock },
  { key: "analytics", label: "Analytics", Icon: FiBarChart2 },
  { key: "companies", label: "Manage Companies", Icon: FiBriefcase },
  { key: "settings", label: "Settings", Icon: FiSettings },
] as const;
export type TabKey = (typeof TABS)[number]["key"];

// An older backend build may omit newer fields; default them so a version
// mismatch shows reduced features instead of crashing a tab.
function normalizeMeta(data: Partial<ManagerMeta>): ManagerMeta {
  const meta = data as ManagerMeta;
  return {
    ...meta,
    modules: meta.modules ?? [],
    categories: meta.categories ?? ["marketing", "engagement", "announcement"],
    audienceTypes: meta.audienceTypes ?? ["company"],
    targetScreens: meta.targetScreens ?? [],
    contentTypes: meta.contentTypes ?? ["standard"],
    announcementTypes: meta.announcementTypes ?? [],
    destinations: meta.destinations ?? [],
    imageHosts: meta.imageHosts ?? [],
    testUsers: meta.testUsers ?? [],
    permissions: { send: false, sendAllCompanies: false, approveTranslations: false, manageCompanyAssignments: false, ...(data.permissions ?? {}) },
    limits: { promotionalDailyCap: 2, largeSendThreshold: 200, employeeTimezone: "Asia/Kolkata", ...(data.limits ?? {}) },
    infrastructure: { campaignTables: false, attemptsTable: false, mediaTables: false, ...(data.infrastructure ?? {}) },
    serverOutdated: !data.destinations || !data.permissions,
  };
}

export interface TabNavigation {
  go: (tab: TabKey, params?: Record<string, string>) => void;
}

export default function NotificationManager() {
  const [params, setParams] = useSearchParams();
  const [meta, setMeta] = useState<ManagerMeta | null>(null);
  const [error, setError] = useState("");
  // The server refuses everyone but RMs (403); show that, not a generic error.
  const [denied, setDenied] = useState(false);
  // Manage Companies is a server-granted permission (relationship managers).
  const canManageCompanies = Boolean(meta?.permissions.manageCompanyAssignments);
  const tabs = TABS.filter((item) => item.key !== "companies" || canManageCompanies);
  const requested = TABS.find((item) => item.key === params.get("tab"))?.key;
  const tab = (requested && (requested !== "companies" || canManageCompanies) ? requested : "overview") as TabKey;

  const loadMeta = useCallback(() => notificationApi.meta()
    .then((data) => { setMeta(normalizeMeta(data)); setError(""); })
    .catch((requestError) => {
      if ((requestError as { response?: { status?: number } }).response?.status === 403) { setDenied(true); return; }
      setError(apiErrorMessage(requestError, "The Notification Manager could not be loaded."));
    }), []);
  useEffect(() => { void loadMeta(); }, [loadMeta]);

  // The server verifies Firebase credentials in the background after start-up,
  // and the worker reports its state on its next tick (once a minute). Keep
  // re-reading while either is settling, so Send now turns on by itself
  // instead of showing a stale "worker unavailable" until a manual reload.
  const credentialPending = meta?.firebase.credentialCheck === "pending";
  const workerSettling = ["waiting_for_firebase", "starting"].includes(String(meta?.scheduler?.state || ""));
  const settling = credentialPending || workerSettling;
  useEffect(() => {
    if (!settling) return undefined;
    const timer = setInterval(() => { void loadMeta(); }, credentialPending ? 5000 : 15000);
    return () => clearInterval(timer);
  }, [settling, credentialPending, loadMeta]);

  const nav: TabNavigation = {
    go: (next, extra = {}) => setParams({ tab: next, ...extra }),
  };

  if (denied) return <NotificationAccessDenied />;

  return (
    <div className="rm-notifications mx-auto w-full max-w-7xl space-y-6 pb-8">
      <section className="flex items-start gap-4 rounded-2xl border border-purple-100 bg-white/70 p-5 shadow-sm sm:items-center">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-purple-50 text-[#852BAF]"><FiBell aria-hidden="true" size={20} /></span>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Push Notification Manager</h1>
          <p className="mt-0.5 text-xs font-medium text-gray-500">Create, schedule and track notifications in each employee’s preferred language.</p>
        </div>
      </section>

      <nav className="flex gap-1 overflow-x-auto rounded-xl bg-gray-100 p-1" aria-label="Notification Manager sections">
        {tabs.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => nav.go(key)}
            aria-current={tab === key ? "page" : undefined}
            className={`flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition ${tab === key ? "bg-white text-[#852BAF] shadow-sm" : "text-gray-500 hover:text-gray-800"}`}
          >
            <Icon /> {label}
          </button>
        ))}
      </nav>

      {error && <Notice tone="red">{error}</Notice>}
      {!meta && !error && <Spinner />}
      {meta && (
        <>
          {meta.serverOutdated && (
            <Notice tone="red">The backend is running an older version than this dashboard, so some features are hidden. Restart the server (npm run dev) and reload.</Notice>
          )}
          {!meta.permissions.send && !meta.serverOutdated && (
            <Notice tone="blue">Your account can prepare notifications, but not send campaigns.</Notice>
          )}
          {!meta.infrastructure.campaignTables && (
            <Notice>Campaign tables are not installed yet, so drafts, scheduling and reports are unavailable. The server team must apply <code>migrations/20261027_01_create_notification_campaigns.sql</code>. Templates, history and overview still work.</Notice>
          )}
          {meta.role === "rm" && !meta.scope.global && meta.scope.companyCount === 0 && tab !== "companies" && (
            meta.scope.assignmentsAvailable ? (
              <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-purple-100 bg-white p-5 shadow-sm">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-purple-50 text-xl text-[#852BAF]"><FiBriefcase /></span>
                <div className="min-w-0 flex-1">
                  <p className="font-extrabold text-gray-900">No companies assigned yet</p>
                  <p className="text-sm text-gray-500">
                    {canManageCompanies
                      ? "Assign companies to start selecting employees and creating notifications. Until then you can prepare campaign drafts."
                      : "You can prepare campaign drafts, but employee audiences stay locked until companies are assigned to you."}
                  </p>
                </div>
                {canManageCompanies && <button type="button" className={primaryBtn} onClick={() => nav.go("companies")}><FiBriefcase /> Manage Companies</button>}
              </div>
            ) : (
              <Notice tone="blue">RM company assignments are not configured yet. You can prepare drafts, but cannot send to employees until assignments are configured.</Notice>
            )
          )}
          {tab === "overview" && <OverviewTab meta={meta} nav={nav} />}
          {tab === "history" && <HistoryTab meta={meta} />}
          {tab === "templates" && <TemplatesTab meta={meta} nav={nav} />}
          {tab === "compose" && <ComposeTab meta={meta} nav={nav} campaignId={Number(params.get("campaign")) || null} templateId={Number(params.get("template")) || null} />}
          {tab === "bulk" && <BulkTab meta={meta} nav={nav} />}
          {tab === "scheduled" && <CampaignsTab meta={meta} nav={nav} mode="scheduled" onRefreshMeta={loadMeta} />}
          {tab === "campaigns" && <CampaignsTab meta={meta} nav={nav} mode="history" onRefreshMeta={loadMeta} />}
          {tab === "analytics" && <AnalyticsTab meta={meta} />}
          {tab === "settings" && <SettingsTab meta={meta} onRefresh={loadMeta} />}
          {tab === "companies" && canManageCompanies && <CompaniesTab meta={meta} onChanged={loadMeta} />}
        </>
      )}
    </div>
  );
}
