import { useCallback, useEffect, useState, type ComponentType } from "react";
import {
  FiBriefcase,
  FiCalendar,
  FiDollarSign,
  FiGift,
  FiHome,
  FiLock,
  FiMail,
  FiMapPin,
  FiPhone,
  FiShield,
  FiTag,
  FiUser,
  FiUserCheck,
  FiUsers,
} from "react-icons/fi";
import { toast } from "sonner";
import { hrApi } from "../../../common/api/hrApi";
import { Card, EmptyState, IconTile, LoadingRow, PageHeader } from "../components/ui";
import { brandGradient, button } from "../components/styles";

interface DataField {
  key: string;
  label: string;
  group: string;
  sensitive: boolean;
  enabled: boolean;
}

type IconComponent = ComponentType<{ className?: string }>;

// Fields and groups added later fall back to a generic icon.
const fieldIcons: Record<string, IconComponent> = {
  name: FiUser,
  contact: FiPhone,
  email: FiMail,
  dob: FiGift,
  address1: FiHome,
  address2: FiMapPin,
  department: FiUsers,
  role: FiTag,
  reporting_manager: FiUserCheck,
  date_of_joining: FiCalendar,
  status: FiShield,
  ctc: FiDollarSign,
};

const groupIcons: Record<string, IconComponent> = {
  "Basic details": FiUser,
  "Personal details": FiLock,
  "Work details": FiBriefcase,
  Compensation: FiDollarSign,
};

function errorMessage(error: unknown) {
  const candidate = error as { response?: { data?: { message?: string } } };
  return candidate.response?.data?.message || "Something went wrong. Please try again.";
}

function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (value: boolean) => void;
}) {
  return (
    <span className="relative inline-flex h-6 w-11 shrink-0">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="peer absolute inset-0 z-10 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        aria-hidden="true"
        className={`absolute inset-0 rounded-full transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-[#852BAF]/40 peer-focus-visible:ring-offset-2 peer-disabled:opacity-50 ${
          checked ? brandGradient : "bg-slate-300"
        }`}
      />
      <span
        aria-hidden="true"
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] peer-active:scale-90 motion-reduce:transition-none ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </span>
  );
}

export default function AccessControl() {
  const [fields, setFields] = useState<DataField[]>([]);
  // Only the switches that differ from what is saved.
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadFields = useCallback(async () => {
    try {
      const response = await hrApi.get("/employees/data-access");
      setFields(response.data?.data || []);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadFields(); }, [loadFields]);

  const isOn = (field: DataField) => changes[field.key] ?? field.enabled;

  const setValues = (targets: DataField[], value: boolean) => {
    setChanges((current) => {
      const next = { ...current };
      for (const field of targets) {
        if (value === field.enabled) delete next[field.key];
        else next[field.key] = value;
      }
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const response = await hrApi.put("/employees/data-access", { fields: changes });
      setFields(response.data?.data || []);
      setChanges({});
      toast.success(response.data?.message || "Access settings saved");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const groups = [...new Set(fields.map((field) => field.group))];
  const changeCount = Object.keys(changes).length;
  const enabledCount = fields.filter(isOn).length;
  const percent = fields.length ? Math.round((enabledCount / fields.length) * 100) : 0;

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Access control"
        description="Choose which employee details we may fetch from your HRMS. Anything switched off is not shared."
      />

      {loading ? (
        <Card><LoadingRow text="Loading access settings…" /></Card>
      ) : fields.length === 0 ? (
        <Card><EmptyState title="Access settings are unavailable" hint="Refresh the page to try again." /></Card>
      ) : (
        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <IconTile icon={FiShield} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">
                    {enabledCount} of {fields.length} details switched on
                  </p>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-purple-50">
                    <div className={`h-full rounded-full transition-all duration-500 ${brandGradient}`} style={{ width: `${percent}%` }} />
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" disabled={saving || enabledCount === fields.length} onClick={() => setValues(fields, true)} className={button.secondary}>Turn all on</button>
                <button type="button" disabled={saving || enabledCount === 0} onClick={() => setValues(fields, false)} className={button.ghost}>Turn all off</button>
              </div>
            </div>
          </Card>

          {groups.map((group) => {
            const groupFields = fields.filter((field) => field.group === group);
            const groupOn = groupFields.filter(isOn).length;
            return (
              <Card key={group} className="p-4 sm:p-5">
                <div className="mb-4 flex items-center gap-3">
                  <IconTile icon={groupIcons[group] || FiTag} size="sm" />
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold text-slate-900">{group}</h2>
                    <p className="text-xs text-slate-500">{groupOn} of {groupFields.length} on</p>
                  </div>
                  <span className="text-xs font-medium text-slate-500">All</span>
                  <Switch
                    label={`Turn all ${group.toLowerCase()} on or off`}
                    checked={groupOn === groupFields.length}
                    disabled={saving}
                    onChange={(value) => setValues(groupFields, value)}
                  />
                </div>

                <ul className="grid gap-3 md:grid-cols-2">
                  {groupFields.map((field) => {
                    const on = isOn(field);
                    const Icon = fieldIcons[field.key] || FiTag;
                    return (
                      <li key={field.key}>
                        <label
                          className={`flex h-full cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 transition-all hover:-translate-y-0.5 hover:shadow-md hover:shadow-purple-100 motion-reduce:transform-none ${
                            on ? "border-purple-300 bg-purple-50/50" : "border-slate-200 bg-white"
                          }`}
                        >
                          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${on ? "bg-white text-[#852BAF] shadow-sm" : "bg-slate-100 text-slate-400"}`}>
                            <Icon className="h-4 w-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-slate-900">{field.label}</span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                              <span className={on ? "text-[#852BAF]" : "text-slate-400"}>{on ? "Shared" : "Not shared"}</span>
                              {field.sensitive && (
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700">Sensitive</span>
                              )}
                              {field.key in changes && <span className="text-amber-700">• Unsaved</span>}
                            </span>
                          </span>
                          <Switch label={field.label} checked={on} disabled={saving} onChange={(value) => setValues([field], value)} />
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}

          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-purple-100 bg-white/95 px-4 py-3 shadow-lg shadow-purple-100/60 backdrop-blur">
            <p className={`mr-auto text-sm ${changeCount ? "font-medium text-amber-700" : "text-slate-500"}`} aria-live="polite">
              {changeCount ? `${changeCount} unsaved ${changeCount === 1 ? "change" : "changes"}` : "No unsaved changes"}
            </p>
            <button type="button" disabled={saving || !changeCount} onClick={() => setChanges({})} className={button.secondary}>Discard</button>
            <button type="button" disabled={saving || !changeCount} onClick={() => void save()} className={button.primary}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
