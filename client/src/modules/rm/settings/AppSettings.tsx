import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import "./appSettings.css";
import { api } from "../../../common/api/api";

const ENDPOINT = "/manager/app-settings";
type Settings = Record<string, string | number | null>;
const sections = [
  { title: "Maintenance", fields: [
    ["maintenance_mode", "Maintenance now", "checkbox"], ["drain_mode", "Drain mode", "checkbox"],
    ["maintenance_start_at", "Scheduled start", "datetime-local"], ["maintenance_end_at", "Scheduled end", "datetime-local"],
  ] },
  { title: "Android updates", fields: [
    ["android_version", "Android version", "text"], ["android_version_code", "Android version code", "number"], ["android_force_update", "Require Android update", "checkbox"],
  ] },
  { title: "iOS updates", fields: [
    ["ios_version", "iOS version", "text"], ["ios_version_code", "iOS version code", "number"], ["ios_force_update", "Require iOS update", "checkbox"],
  ] },
  { title: "Company details", fields: [
    ["company_name", "Company name", "text"], ["company_email", "Company email", "email"], ["company_phone", "Company phone", "tel"],
    ["address1", "Address line 1", "text"], ["address2", "Address line 2", "text"],
  ] },
];

function localDate(value: string | number | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function toForm(settings: Settings): Settings {
  return Object.fromEntries(sections.flatMap(section => section.fields.map(([key, , type]) => [key,
    type === "datetime-local" ? localDate(settings[key]) : type === "checkbox" ? Number(settings[key]) === 1 ? 1 : 0 : settings[key] ?? "",
  ])));
}

export function changedSettings(form: Settings, saved: Settings): Settings {
  return Object.fromEntries(Object.entries(form).filter(([key, value]) => String(value) !== String(saved[key])).map(([key, value]) => [key,
    key.endsWith("_at") ? value ? new Date(String(value)).toISOString() : null : key.endsWith("_version_code") ? Number(value) : value,
  ]));
}

function message(error: unknown) {
  const detail = error as { response?: { data?: { message?: string } } };
  return detail.response?.data?.message || "Unable to load or save app settings. Please try again.";
}

export default function AppSettings() {
  const [form, setForm] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<Settings>({});
  const [effective, setEffective] = useState<Settings>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    api.get(ENDPOINT).then(({ data }) => {
      if (!active) return;
      const values = toForm(data.data);
      setForm(values); setSaved(values); setEffective(data.effective_status);
    }).catch(error => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [reload]);

  const dirty = form && Object.keys(changedSettings(form, saved)).length > 0;
  async function persist(payload: Settings) {
    setBusy(true); setError(""); setSuccess("");
    try {
      await api.patch(ENDPOINT, payload);
      const { data } = await api.get(ENDPOINT);
      const values = toForm(data.data);
      setForm(values); setSaved(values); setEffective(data.effective_status);
      setSuccess("Settings saved.");
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    if ((form.maintenance_mode === 1 || form.drain_mode === 1) && form.maintenance_end_at && new Date(String(form.maintenance_end_at)).getTime() <= Date.now()) {
      setError("Clear or move the scheduled end into the future to enable maintenance or drain mode."); return;
    }
    if (form.maintenance_start_at && form.maintenance_end_at && new Date(String(form.maintenance_end_at)) <= new Date(String(form.maintenance_start_at))) {
      setError("Scheduled end must be later than scheduled start."); return;
    }
    void persist(changedSettings(form, saved));
  }

  const descriptions: Record<string, string> = {
    Maintenance: "Schedule downtime or pause new transactions.",
    "Android updates": "Set the supported Android release.",
    "iOS updates": "Set the supported iOS release.",
    "Company details": "Contact information shown in the app.",
  };
  const hints: Record<string, string> = {
    maintenance_mode: "Start maintenance as soon as you save.",
    drain_mode: "Pause new transactions. Existing payments can finish.",
    android_force_update: "Ask users to update before continuing.",
    ios_force_update: "Ask users to update before continuing.",
  };
  return <div className="rm-app-settings">
    <header className="settings-heading">
      <h1>App settings</h1>
      <p>Manage maintenance, app versions and company details.</p>
    </header>
    {error && <div role="alert" className="settings-message settings-error">{error}{!form && <button type="button" onClick={() => setReload(value => value + 1)}>Retry</button>}</div>}
    {success && <p role="status" className="settings-message settings-success">{success}</p>}
    {!form ? !error && <p role="status">Loading settings...</p> : <form onSubmit={submit}>
      <div className="settings-status">
        <span className={Number(effective.maintenance_mode) === 1 || Number(effective.drain_mode) === 1 ? "settings-dot settings-dot-paused" : "settings-dot"} aria-hidden="true" />
        <span>Current status: {Number(effective.maintenance_mode) === 1 ? "Under maintenance" : Number(effective.drain_mode) === 1 ? "Draining transactions" : "Available"}</span>
        <span className="settings-status-note">As of last refresh</span>
      </div>
      <fieldset disabled={busy} className="settings-fieldset">
        {sections.map(section => <section key={section.title} className="settings-section" aria-labelledby={section.title.replaceAll(" ", "-")}>
          <div className="settings-section-heading">
            <h2 id={section.title.replaceAll(" ", "-")}>{section.title}</h2>
            <p>{descriptions[section.title]}</p>
          </div>
          <div className="settings-section-body">
            <div className="settings-fields">{section.fields.map(([key, label, type]) => <div key={key} className={type === "checkbox" ? "settings-toggle-row" : "settings-field"}>
              <label htmlFor={key}>{label}</label>
              {hints[key] && <p id={key + "-hint"}>{hints[key]}</p>}
              <input id={key} type={type} aria-describedby={hints[key] ? key + "-hint" : undefined}
                checked={type === "checkbox" ? form[key] === 1 : undefined} value={type === "checkbox" ? undefined : String(form[key] ?? "")}
                min={type === "number" ? 1 : undefined} max={type === "number" ? 2147483647 : undefined} step={type === "number" ? 1 : undefined}
                required={type === "number" && String(form[key]) !== String(saved[key])}
                maxLength={type === "text" ? key.endsWith("_version") ? 20 : 255 : undefined}
                onChange={event => { setSuccess(""); setForm(current => ({ ...current, [key]: type === "checkbox" ? Number(event.target.checked) : event.target.value })); }}
                className={type === "checkbox" ? "settings-toggle" : "settings-input"} />
            </div>)}</div>
            {section.title === "Maintenance" && <>
              <p className="settings-note">Times are in {Intl.DateTimeFormat().resolvedOptions().timeZone}. The schedule starts maintenance automatically; enable drain mode separately. Both modes stop at the end time.</p>
              <div className="settings-stop">
                <button type="button" disabled={!!dirty} onClick={() => void persist({ maintenance_mode: 0, drain_mode: 0, maintenance_start_at: null, maintenance_end_at: null })} className="settings-button settings-button-secondary">Stop maintenance and clear schedule</button>
                <p className="settings-note">{dirty ? "Save or discard changes before stopping maintenance." : "Clears both modes and the saved schedule."}</p>
              </div>
            </>}
          </div>
        </section>)}
        <footer className="settings-actions">
          <span className="settings-note">{dirty ? "You have unsaved changes." : "Changes apply to all app users."}</span>
          <div>
            <button type="button" onClick={() => { setForm(saved); setSuccess(""); setError(""); setReload(value => value + 1); }} className="settings-button settings-button-secondary">Discard changes / refresh</button>
            <button type="submit" disabled={!dirty} className="settings-button settings-button-primary">{busy ? "Saving..." : "Save settings"}</button>
          </div>
        </footer>
      </fieldset>
    </form>}
  </div>;
}
