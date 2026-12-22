import { Fragment, useRef, useState } from "react";
import { FiDownload, FiUpload } from "react-icons/fi";
import { toast } from "sonner";
import { notificationApi, type BulkOptions, type BulkEdits, type BulkCampaignResult, type BulkCampaignRow } from "../notificationApi";
import type { ManagerMeta } from "../notificationTypes";
import { Card, Metric, Notice, Tag, primaryBtn, secondaryBtn, labelCls } from "../components";
import { apiErrorMessage } from "../notificationUtils";
import { deleteCampaigns } from "../deleteCampaigns";
import type { TabNavigation } from "../NotificationManager";

const COLUMN_GUIDE: [string, string][] = [
  ["Campaign name *", "Your own name, e.g. Weekend shopping offer (customers do not see it)."],
  ["Module *", "Dropdown: Common / General, Products & E-commerce, Services… (the app category, not the audience)."],
  ["Category *", "Dropdown: Marketing (employees can opt out), Engagement, or Announcement."],
  ["Announcement type", "Dropdown, only for Announcement rows."],
  ["Opens (tap destination)", "Dropdown: the screen that opens on tap. Blank = the module's default screen."],
  ["Destination Item Name / ID", "Choose an item by name after selecting Opens. Leave ID blank for automatic lookup. Leave both blank for Home and other screens without items."],
  ["English title * / English message *", "What the employee sees in the push."],
  ["Audience / Company", "Choose Selected companies and pick a company, or leave both blank for your default audience."],
  ["Department / Designation", "Blank means everyone in scope. Separate multiple selections with semicolons. The preview filters choices by company and department."],
  ["Send date * / Send time *", "YYYY-MM-DD and HH:MM (24h). One row per send: plan a whole month in one file."],
  ["Expiry date / time", "Optional. Date alone expires at 23:59 in the row timezone. Allow at least 10 minutes after sending."],
  ["Timezone", "Defaults to Asia/Kolkata. Schedule more than five minutes ahead."],
  ["Image ID (optional)", "Use an image ID from the notification media library. Leave blank for text only."],
];

function RowEditor({ row, options, patch, change }: {
  row: BulkCampaignRow; options: BulkOptions; patch?: Record<string, string>; change: (values: Record<string, string>) => void;
}) {
  const values = { ...row.input, ...patch };
  const { lists, catalog, audienceOptions } = options;
  const split = (key: string) => (values[key] || "").toLowerCase().split(";").map(v => v.trim()).filter(Boolean);
  const companies = split("company");
  const departments = split("department").filter(v => v !== "all departments");
  const companyLabel = (o: BulkOptions["audienceOptions"][number]) => o.company_name + " [#" + o.company_id + "]";
  const pool = audienceOptions.filter(o => !companies.length || companies.includes(companyLabel(o).toLowerCase()) || companies.includes(o.company_name.toLowerCase()));
  const roles = pool.filter(o => !departments.length || departments.includes(o.department?.toLowerCase() || ""));
  const labels = (key: string) => lists[key].map(o => o.label);
  const destination = lists.destinations.find(d => [d.label, d.key].some(v => v?.toLowerCase() === values.destination?.toLowerCase()));
  const items = destination?.needsItem && destination.entity ? catalog[destination.entity] || [] : [];
  const itemLabel = (item: typeof items[number]) => item.name + " [#" + item.id + "]";
  const field = (key: string, title: string, choices?: (string | null)[]) => {
    const id = "bulk-" + row.row_number + "-" + key;
    const selected = values[key] || "";
    const suggestions = choices && [...new Set(choices.filter(Boolean))].slice();
    return <label className="block text-xs font-medium text-gray-700" key={key}>{title}
      <input className="mt-1 block w-full rounded border bg-white p-2" value={selected} list={choices ? id : undefined}
        readOnly={key === "destination_id"} placeholder={key === "timezone" ? "Asia/Kolkata" : undefined}
        onChange={event => {
          const value = event.target.value;
          const next: Record<string, string> = { [key]: value };
          if (key === "destination") { next.destination_item = ""; next.destination_id = ""; }
          if (key === "destination_item") next.destination_id = String(items.find(item => itemLabel(item) === value)?.id ?? "");
          if (key === "company" && value) next.audience = "Selected companies";
          change(next);
        }} />
      {suggestions && <datalist id={id}>{suggestions.map(option => <option key={option} value={option || ""} />)}</datalist>}
    </label>;
  };
  return <div className="grid grid-cols-4 gap-3 bg-gray-50 p-4">
    {field("name", "Campaign name")}{field("module", "Module", labels("modules"))}
    {field("category", "Category", labels("categories"))}{field("announcement_type", "Announcement type", labels("announcementTypes"))}
    {field("destination", "Opens", labels("destinations"))}
    {field("destination_item", "Destination Item Name", items.map(itemLabel))}
    {field("destination_id", "Destination ID")}
    <button type="button" className={secondaryBtn} onClick={() => change({ destination_item: "", destination_id: "" })}>Clear item and ID</button>
    {field("audience", "Audience", labels("audiences"))}{field("company", "Company", audienceOptions.map(companyLabel))}
    {field("department", "Department", ["All departments", ...pool.map(o => o.department)])}
    {field("designation", "Designation", ["All designations", ...roles.map(o => o.designation)])}
    {field("send_date", "Send date")}{field("send_time", "Send time")}{field("expiry_date", "Expiry date")}{field("expiry_time", "Expiry time")}
    {field("timezone", "Timezone")}{field("title_en", "English title")}
    {field("media_id", "Image ID (optional)")}
    <label className="col-span-2 text-xs">English message<textarea className="block w-full rounded border p-2" value={values.body_en || ""} onChange={e => change({ body_en: e.target.value })} /></label>
  </div>;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function rowState(row: BulkCampaignRow, committed: boolean) {
  if (committed) {
    if (row.result === "deleted") return <Tag>Deleted</Tag>;
    if (row.result === "scheduled") return <Tag tone="green">Scheduled</Tag>;
    if (row.result === "draft") return <Tag tone="blue">Saved as draft</Tag>;
    if (row.result === "failed") return <Tag tone="red">Failed</Tag>;
    return <Tag tone="red">Not created</Tag>;
  }
  if (row.status === "invalid") return <Tag tone="red">Fix errors</Tag>;
  if (row.warnings.length) return <Tag tone="amber">Ready, check note</Tag>;
  return <Tag tone="green">Ready</Tag>;
}

export default function BulkTab({ meta, nav }: { meta: ManagerMeta; nav: TabNavigation }) {
  const canSend = meta.permissions.send;
  const fileInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [edits, setEdits] = useState<BulkEdits>({});
  const [dirty, setDirty] = useState(false);
  const clearReview = () => { setEditing(null); setEdits({}); setDirty(false); setConfirmLarge(false); };
  const [file, setFile] = useState<File | null>(null);
  const [schedule, setSchedule] = useState(canSend);
  const [confirmLarge, setConfirmLarge] = useState(false);
  const [result, setResult] = useState<BulkCampaignResult | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "create" | "download" | "delete">("");
  const activeRows = result?.rows.filter(row => row.campaign_id && (row.result === "scheduled" || row.result === "draft")) ?? [];
  const removeRows = async (rows: BulkCampaignRow[]) => {
    if (busy || !result) return;
    setBusy("delete");
    try {
      const deleted = await deleteCampaigns(rows.map(row => ({ campaign_id: Number(row.campaign_id), name: row.name })),
        "Includes the selected upload results, even if a previous upload created them.");
      if (!deleted?.size) return;
      const summary = { ...result.summary };
      const updated = result.rows.map(row => {
        if (!deleted.has(Number(row.campaign_id))) return row;
        if (row.result === "scheduled") summary.scheduled--;
        if (row.result === "draft") summary.drafts--;
        return { ...row, result: "deleted" as const };
      });
      setResult({ ...result, summary, rows: updated });
    } finally {
      setBusy("");
    }
  };
  const [error, setError] = useState("");

  const getSheet = async (kind: "template" | "export", format: "xlsx" | "csv") => {
    setBusy("download");
    try {
      const blob = await notificationApi.bulkSheet(kind, format);
      download(blob, `notification-campaigns-${kind}.${format}`);
    } catch (err) {
      toast.error(apiErrorMessage(err, "The file could not be downloaded."));
    } finally {
      setBusy("");
    }
  };

  const run = async (commit: boolean, changes = edits) => {
    if (!file) { setError("Choose the filled .xlsx or .csv file first."); return; }
    setError("");
    setBusy(commit ? "create" : "check");
    try {
      const data = await notificationApi.bulkUpload(file, { commit, schedule, confirmLarge,
        ...(Object.keys(changes).length ? { edits: changes } : {}), ...(commit && result?.review ? { review: result.review } : {}),
      });
      setDirty(false); setConfirmLarge(false); setEditing(null);
      setResult(data);
      if (commit) {
        const { scheduled, drafts, failed } = data.summary;
        toast.success(`${scheduled} scheduled, ${drafts} saved as draft${failed ? `, ${failed} failed` : ""}.`);
      }
    } catch (err) {
      setError(apiErrorMessage(err, "The file could not be checked."));
    } finally {
      setBusy("");
    }
  };

  const reset = () => {
    clearReview(); setFile(null);
    setResult(null);
    setConfirmLarge(false);
    if (fileInput.current) fileInput.current.value = "";
  };

  const summary = result?.summary;
  const committed = Boolean(result?.committed);
  const globalRows = !committed && !meta.scope.global && result?.options
    ? result.rows.filter(row => row.audience === "All companies" && !row.input?.company && !edits[row.row_number]?.company
        && edits[row.row_number]?.audience === undefined)
    : [];
  const useAssignments = () => {
    const changes = { ...edits };
    for (const { row_number } of globalRows) {
      changes[row_number] = { ...changes[row_number], audience: "My assigned companies" };
    }
    setEdits(changes);
    setDirty(true);
    setConfirmLarge(false);
    void run(false, changes);
  };
  const needsConfirm = Boolean(summary && summary.large > 0 && schedule && !committed);

  return (
    <div className="space-y-5">
      <Card
        title="Bulk upload campaigns"
        subtitle="Plan many push notifications at once (for example a whole month) in Excel or CSV. Each row becomes one campaign, sent at its own date and time."
      >
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryBtn} disabled={busy !== ""} onClick={() => getSheet("template", "xlsx")}><FiDownload /> Template (.xlsx, with dropdowns)</button>
          <button type="button" className={secondaryBtn} disabled={busy !== ""} onClick={() => getSheet("template", "csv")}><FiDownload /> Template (.csv)</button>
          <button type="button" className={secondaryBtn} disabled={busy !== ""} onClick={() => getSheet("export", "xlsx")}><FiDownload /> Export campaigns (.xlsx)</button>
          <button type="button" className={secondaryBtn} disabled={busy !== ""} onClick={() => getSheet("export", "csv")}><FiDownload /> Export campaigns (.csv)</button>
        </div>
        <p className="mt-3 text-xs text-gray-500">
          Excel lists are a snapshot of the catalog and your employee audience. Choose Opens, then an item by name. Upload checks the ID and audience again. Consent, quiet hours and daily limits apply at delivery.
        </p>
        <details className="mt-3 rounded-xl border border-gray-100 bg-gray-50 p-3 text-sm">
          <summary className="cursor-pointer font-semibold text-gray-700">How to fill each column</summary>
          <table className="mt-2 w-full text-left text-xs">
            <tbody>
              {COLUMN_GUIDE.map(([column, help]) => (
                <tr key={column} className="border-t border-gray-100"><th className="py-1.5 pr-3 font-semibold text-gray-700">{column}</th><td className="py-1.5 text-gray-600">{help}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      </Card>

      <Card title="Upload and check" subtitle="Nothing is created until you confirm. Every row is checked with the same rules as Create Notification.">
        <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <label className={labelCls} htmlFor="bulk-campaign-file">Filled sheet (.xlsx or .csv, up to 500 rows)</label>
            <input
              disabled={!!busy} id="bulk-campaign-file" ref={fileInput} type="file" accept=".xlsx,.csv"
              className="block w-full text-sm text-gray-700 file:mr-3 file:rounded-lg file:border-0 file:bg-purple-50 file:px-3 file:py-2 file:font-semibold file:text-[#852BAF]"
              onChange={(event) => { clearReview(); setFile(event.target.files?.[0] ?? null); setResult(null); setError(""); }}
            />
          </div>
          <button type="button" className={primaryBtn} disabled={!file || busy !== ""} onClick={() => run(false)}>
            <FiUpload /> {busy === "check" ? "Checking…" : "Upload and check"}
          </button>
        </div>
        <fieldset className="mt-4 space-y-2 text-sm text-gray-700">
          <legend className={labelCls}>After confirming</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="bulk-mode" checked={schedule} disabled={!canSend || committed} onChange={() => setSchedule(true)} />
            Schedule each campaign at its send date and time
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="bulk-mode" checked={!schedule} disabled={committed} onChange={() => setSchedule(false)} />
            Save as drafts only (review and schedule them later)
          </label>
          {!canSend && <p className="text-xs text-amber-700">Your account cannot send notifications, so campaigns are saved as drafts.</p>}
        </fieldset>
        {error && <div className="mt-3"><Notice tone="red">{error}</Notice></div>}
      </Card>

      {result && summary && (
        <Card
          title={committed ? "Upload result" : "Check result"}
          subtitle={committed
            ? "Campaigns were created. Scheduled ones send automatically at their time."
            : summary.invalid
              ? `${summary.invalid} row(s) need fixing. Edit them below and recheck, or continue with the ${summary.ready} ready row(s).`
              : "All rows passed the checks. Confirm to create them."}
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {committed ? (
              <>
                <Metric label="Scheduled" value={summary.scheduled} tone="bg-emerald-600" />
                <Metric label="Saved as draft" value={summary.drafts} tone="bg-blue-600" />
                <Metric label="Failed" value={summary.failed} tone="bg-red-600" />
                <Metric label="Rows with errors (skipped)" value={summary.invalid} tone="bg-amber-500" />
              </>
            ) : (
              <>
                <Metric label="Rows in file" value={summary.total} />
                <Metric label="Ready" value={summary.ready} tone="bg-emerald-600" />
                <Metric label="With errors" value={summary.invalid} tone="bg-red-600" />
                <Metric label="Send window" value={summary.first_send ? `${summary.first_send.slice(0, 10)} → ${(summary.last_send ?? "").slice(0, 10)}` : "—"} hint={meta.limits.employeeTimezone} />
              </>
            )}
          </div>

          {globalRows.length > 0 && (
            <div className="mt-4 space-y-2 rounded-lg bg-amber-50 p-4 text-sm text-amber-950">
              <p>{globalRows.length} row(s) request All companies. Your RM account can reach employees at your assigned companies only.</p>
              {meta.scope.companyCount > 0 ? (
                <>
                  <p>Keep department and designation filters and preview the updated counts before confirming.</p>
                  <button type="button" className={secondaryBtn} disabled={!!busy} onClick={useAssignments}>
                    Use My assigned companies and recheck {globalRows.length} row(s)
                  </button>
                </>
              ) : (
                <p>No active companies are assigned to your RM account.
                  {meta.permissions.manageCompanyAssignments && <button type="button" className={secondaryBtn} onClick={() => nav.go("companies")}>Manage Companies</button>}
                </p>
              )}
            </div>
          )}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="px-3 py-2">Row</th><th className="px-3 py-2">Campaign</th><th className="px-3 py-2">Module / Category</th>
                  <th className="px-3 py-2">Opens</th><th className="px-3 py-2">Audience</th><th className="px-3 py-2">Send / Expiry</th>
                  <th className="px-3 py-2">Status</th><th className="px-3 py-2">What to check</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <Fragment key={row.row_number}><tr className={`border-t border-gray-100 align-top ${row.errors.length && !row.result ? "bg-red-50/40" : ""}`}>
                    <td className="px-3 py-2 text-gray-500">{row.row_number}
                      {result.options && !committed && <button type="button" disabled={!!busy} className="block font-semibold text-purple-800" onClick={() => setEditing(editing === row.row_number ? null : row.row_number)}>{editing === row.row_number ? "Close" : "Edit"}</button>}</td>
                    <td className="px-3 py-2">
                      <p className="font-semibold text-gray-900">{row.name || "(no name)"}</p>
                      <p className="text-xs text-gray-600">{row.title_en}</p>
                      <p className="line-clamp-2 text-xs text-gray-500">{row.body_en}</p>
                      {row.campaign_id && <p className="mt-1 text-xs font-semibold text-[#852BAF]">Campaign {row.campaign_id}</p>}
                      {row.input?.media_id && <p className="text-xs text-gray-600">Image ID {row.input.media_id}</p>}
                      {committed && activeRows.includes(row) && <div className="mt-1 flex gap-3">
                        <button type="button" disabled={!!busy} className="font-semibold text-purple-800" onClick={() => nav.go("compose", { campaign: String(row.campaign_id) })}>Edit</button>
                        <button type="button" disabled={!!busy} className="font-semibold text-red-700" onClick={() => removeRows([row])}>Delete</button>
                      </div>}
                    </td>
                    <td className="px-3 py-2 text-xs text-gray-700">{row.module}<br />{row.category}</td>
                    <td className="px-3 py-2 text-xs text-gray-700">{row.destination}<br />{row.destination_item || row.input?.destination_item} {(row.destination_id || row.input?.destination_id) && <strong>ID {row.destination_id || row.input?.destination_id}</strong>}</td>
                    <td className="px-3 py-2 text-xs text-gray-700">{row.audience}<br />{row.company || row.input?.company}<br />{row.department}<br />{row.designation}{row.recipients != null && <><br /><span className="text-gray-500">{row.recipients} employees</span></>}</td>
                    <td className="px-3 py-2 text-xs text-gray-700 whitespace-nowrap">Send {row.send_date} {row.send_time}<br />{row.expiry_date && <>Expires {row.expiry_date} {row.expiry_time}<br /></>}{row.timezone}</td>
                    <td className="px-3 py-2">{dirty && edits[row.row_number] ? "Recheck edits" : rowState(row, committed)}</td>
                    <td className="px-3 py-2 text-xs">
                      {row.errors.map((message) => <p key={message} className="text-red-700">• {message}</p>)}
                      {row.warnings.map((message) => <p key={message} className="text-amber-700">• {message}</p>)}
                      {!row.errors.length && !row.warnings.length && <span className="text-emerald-700">All checks passed.</span>}
                    </td>
                  </tr>
                  {!committed && result.options && editing === row.row_number && <tr><td colSpan={8}>
                    <fieldset disabled={!!busy}><RowEditor row={row} options={result.options} patch={edits[row.row_number]} change={values => {
                      setEdits(old => ({ ...old, [row.row_number]: { ...old[row.row_number], ...values } }));
                      setDirty(true); setConfirmLarge(false);
                    }} /></fieldset>
                  </td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

          {!committed ? (
            <div className="mt-4 space-y-3">
              {dirty && <button className={primaryBtn} disabled={!!busy} onClick={() => run(false)}>Recheck edits and refresh counts</button>}
              {!dirty && needsConfirm && (
                <label className="flex items-start gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={confirmLarge} onChange={(event) => setConfirmLarge(event.target.checked)} className="mt-1" />
                  I checked the recipient counts: {summary.large} campaign(s) reach more than {summary.large_threshold} employees.
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button" className={primaryBtn}
                  disabled={dirty || !summary.ready || busy !== "" || (needsConfirm && !confirmLarge)}
                  onClick={() => run(true)}
                >
                  {busy === "create" ? "Creating…" : `${schedule ? "Create & schedule" : "Save as draft"} ${summary.ready} campaign(s)${summary.invalid ? `, skip ${summary.invalid} with errors` : ""}`}
                </button>
                <button type="button" className={secondaryBtn} disabled={busy !== ""} onClick={reset}>Choose another file</button>
              </div>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={primaryBtn} onClick={() => nav.go("scheduled")}>View scheduled campaigns</button>
              <button type="button" className={secondaryBtn} disabled={!!busy} onClick={reset}>Upload another file</button>
              {activeRows.length > 0 && <button type="button" className={secondaryBtn + " text-red-700"} disabled={!!busy} onClick={() => removeRows(activeRows)}>Delete all from this upload ({activeRows.length})</button>}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
