import { useState, type FormEvent } from "react";
import { isAxiosError } from "axios";
import { FiDownload, FiPlus, FiUploadCloud, FiX } from "react-icons/fi";
import * as XLSX from "xlsx";
import { api } from "../../../common/api/api";

interface Props {
  companies: { company_id: number; company_name: string }[];
  fixedCompanyId?: string;
  onAdded: () => void;
}

interface ImportResult {
  created_count: number;
  skipped_count: number;
  skipped: { row: number; reason: string }[];
}

const fields = [
  ["name", "Employee name", "text", true],
  ["email", "Email", "email", true],
  ["phone", "Phone", "tel", true],
  ["dob", "Date of birth", "date", true],
  ["department", "Department", "text", false],
  ["role", "Role", "text", false],
  ["date_of_joining", "Date of joining", "date", false],
  ["reporting_manager", "Reporting manager", "text", false],
  ["address1", "Address line 1", "text", false],
  ["address2", "Address line 2", "text", false],
  ["ctc", "CTC", "number", false],
] as const;

function downloadTemplate(format: "xlsx" | "csv") {
  const headers = [...fields.map(([name]) => name), "status"];
  const sheet = XLSX.utils.aoa_to_sheet([headers]);
  sheet["!cols"] = headers.map(name => ({ wch: name === "email" ? 32 : 20 }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Employees");
  XLSX.writeFile(book, "employee-import-template." + format);
}

const inputStyle = "mt-1 block w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-normal focus:border-purple-600 focus:outline-none focus:ring-4 focus:ring-purple-100";
const primary = "inline-flex items-center justify-center gap-2 rounded-xl bg-[#852BAF] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#702393] disabled:opacity-60";
const secondary = "inline-flex items-center justify-center gap-2 rounded-xl border border-purple-200 bg-white px-4 py-2.5 text-sm font-bold text-[#852BAF] hover:bg-purple-50 disabled:opacity-60";

export default function EmployeeActions({ companies, fixedCompanyId, onAdded }: Props) {
  const [mode, setMode] = useState<"manual" | "bulk" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const bulk = mode === "bulk";

  function close() {
    setMode(null);
    setError("");
    setResult(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const payload = new FormData(event.currentTarget);
    if (fixedCompanyId) payload.set("company_id", fixedCompanyId);
    setError("");
    setResult(null);
    if (bulk) {
      const file = event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]')?.files?.[0];
      if (!(file instanceof File) || !/\.(csv|xlsx?)$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024) {
        setError("Choose a non-empty CSV, XLS, or XLSX file up to 5 MB.");
        return;
      }
      payload.set("file", file);
    }

    setBusy(true);
    try {
      const endpoint = "/manager/employee-directory/employees";
      if (bulk) {
        const response = await api.post<{ data: ImportResult }>(endpoint + "/import", payload);
        const summary = response.data.data;
        setResult(summary);
        if (summary.created_count) onAdded();
      } else {
        await api.post(endpoint, Object.fromEntries(payload));
        close();
        onAdded();
      }
    } catch (err) {
      setError((isAxiosError(err) && err.response?.data?.message) || "Unable to save employees. Check your details and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className={secondary} onClick={() => setMode("bulk")}><FiUploadCloud /> Bulk Import</button>
    <button type="button" className={primary} onClick={() => setMode("manual")}><FiPlus /> Add Employee</button>
    {mode && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/45 p-4 backdrop-blur-sm">
        <form role="dialog" aria-modal="true" aria-labelledby="employee-action-title" onSubmit={submit}
          onKeyDown={event => { if (event.key === "Escape" && !busy) close(); }}
          className="max-h-[90vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-2xl bg-white p-6 text-left shadow-2xl">
          <div className="flex items-center justify-between">
            <h2 id="employee-action-title" className="text-lg font-semibold text-gray-900">{bulk ? "Import Employees" : "Add Employee"}</h2>
            <button type="button" aria-label="Dismiss" disabled={busy} onClick={close}><FiX size={20} /></button>
          </div>
          <fieldset disabled={busy} className="space-y-4 text-xs font-bold text-gray-700"
            onChange={() => { setError(""); setResult(null); }}>
            <label className="block">Company *
              <select name="company_id" required disabled={!!fixedCompanyId} defaultValue={fixedCompanyId || ""} className={inputStyle}>
                <option value="">Select a company</option>
                {companies.map(company => <option key={company.company_id} value={company.company_id}>{company.company_name}</option>)}
              </select>
            </label>
            {bulk ? <>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={secondary} onClick={() => downloadTemplate("xlsx")}><FiDownload /> Download Excel template</button>
                <button type="button" className={secondary} onClick={() => downloadTemplate("csv")}><FiDownload /> Download CSV template</button>
              </div>
              <p className="font-normal leading-5">Keep the headers and enter one employee per row on the first sheet. Include <b>name</b> and <b>email</b>. Use YYYY-MM-DD for dates and active or inactive for status. Duplicate emails or phone numbers are skipped.</p>
              <label className="block rounded-xl border-2 border-dashed border-purple-200 bg-purple-50/40 p-5">
                Choose employee file (CSV, XLS or XLSX, up to 5 MB and 1,000 employees)
                <input required type="file" name="file" accept=".csv,.xls,.xlsx" className="mt-3 block w-full file:mr-3 file:rounded-lg file:bg-white file:px-3 file:py-2 file:text-purple-800" />
              </label>
            </> : <div className="grid gap-4 sm:grid-cols-2">
              {fields.map(([name, label, type, required]) => (
                <label key={name}>{label}{required && " *"}
                  <input name={name} required={required} type={type} className={inputStyle}
                    min={name === "ctc" ? 0 : undefined} step={name === "ctc" ? "0.01" : undefined}
                    max={name === "dob" ? new Date().toISOString().slice(0, 10) : undefined} />
                </label>
              ))}
            </div>}
          </fieldset>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          {result && <div role="status" className="rounded-xl bg-gray-50 p-4 text-sm">
            <b>Imported {result.created_count} employee(s). {result.skipped_count} skipped.</b>
            <ul className="mt-2 max-h-32 overflow-y-auto text-xs text-amber-800">
              {result.skipped.map(item => <li key={item.row}>Row {item.row}: {item.reason}</li>)}
            </ul>
          </div>}
          <div className="flex justify-end gap-3 border-t border-gray-100 pt-4">
            <button type="button" disabled={busy} onClick={close} className={secondary}>{bulk ? "Close" : "Cancel"}</button>
            <button type="submit" disabled={busy || !!result} className={primary}>
              {bulk ? (busy ? "Importing..." : "Import Employees") : (busy ? "Adding..." : "Add Employee")}
            </button>
          </div>
        </form>
      </div>
    )}
  </>;
}
