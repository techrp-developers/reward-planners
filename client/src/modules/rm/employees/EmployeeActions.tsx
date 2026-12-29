import { useState } from "react";
import { FiBriefcase, FiMapPin, FiUser, FiUserPlus, FiDownload, FiPlus, FiUploadCloud, FiX } from "react-icons/fi";
import * as XLSX from "xlsx";
import { api } from "../../../common/api/api";
interface EmployeeForm {
  company_id: string;
  name: string;
  email: string;
  phone: string;
  department: string;
  role: string;
  dob: string;
  date_of_joining: string;
  reporting_manager: string;
  address1: string;
  address2: string;
  ctc: string;
}

const inputStyle = "mt-1.5 block h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 shadow-sm transition placeholder:text-slate-400 focus:border-[#852BAF] focus:outline-none focus:ring-4 focus:ring-purple-100";
const requiredMark = <span className="text-[#852BAF]" aria-hidden="true">*</span>;

function showEmployeeDialog(dialog: HTMLDialogElement | null) {
  if (dialog && !dialog.open) dialog.showModal();
}

interface ImportResult {
  created_count: number;
  skipped_count: number;
  skipped: Array<{ row: number; reason: string }>;
}
const emptyEmployeeForm: EmployeeForm = {
  company_id: "",
  name: "",
  email: "",
  phone: "",
  department: "",
  role: "",
  dob: "",
  date_of_joining: "",
  reporting_manager: "",
  address1: "",
  address2: "",
  ctc: "",
};

interface Props {
  companies: { company_id: number; company_name: string }[];
  companyId?: string;
  onAdded: () => void;
}

export default function EmployeeActions({ companies, companyId = "", onAdded }: Props) {
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [employeeForm, setEmployeeForm] = useState<EmployeeForm>(emptyEmployeeForm);
  const [savingEmployee, setSavingEmployee] = useState(false);
  const [employeeFormError, setEmployeeFormError] = useState("");
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importCompanyId, setImportCompanyId] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  function openCreateEmployee() {
    setEmployeeForm({ ...emptyEmployeeForm, company_id: companyId });
    setEmployeeFormError("");
    setEmployeeModalOpen(true);
  }

  async function saveEmployee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!employeeForm.dob) {
      setEmployeeFormError("Date of birth is required.");
      return;
    }
    setSavingEmployee(true);
    setEmployeeFormError("");
    try {
      await api.post("/manager/employee-directory/employees", employeeForm);
      setEmployeeModalOpen(false);
      onAdded();
    } catch (requestError) {
      console.error("Unable to add employee:", requestError);
      setEmployeeFormError("Unable to add the employee. The email or phone may already exist.");
    } finally {
      setSavingEmployee(false);
    }
  }

  function openImport() {
    setImportCompanyId(companyId);
    setImportFile(null);
    setImportError("");
    setImportResult(null);
    setImportModalOpen(true);
  }

  function downloadTemplate() {
    const columns = "name,email,contact,department,role,dob,date_of_joining,address1,address2,reporting_manager,ctc,status\n";
    const url = URL.createObjectURL(new Blob([columns], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "employee-import-template.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  function downloadExcelTemplate() {
    const worksheet = XLSX.utils.json_to_sheet([{
      name: "Jane Doe",
      email: "jane@example.com",
      phone: "9876543210",
      department: "Sales",
      role: "Executive",
      dob: "1995-04-20",
      date_of_joining: "2026-08-01",
      address1: "",
      address2: "",
      reporting_manager: "John Manager",
      ctc: 600000,
      status: "active",
    }]);
    worksheet["!cols"] = [
      { wch: 22 }, { wch: 28 }, { wch: 16 }, { wch: 18 }, { wch: 18 }, { wch: 14 },
      { wch: 18 }, { wch: 24 }, { wch: 24 }, { wch: 22 }, { wch: 14 }, { wch: 12 },
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Employees");
    XLSX.writeFile(workbook, "employee-import-template.xlsx");
  }

  async function importEmployees(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!importCompanyId || !importFile) {
      setImportError("Select a company and a CSV or Excel file.");
      return;
    }
    setImporting(true);
    setImportError("");
    setImportResult(null);
    try {
      const payload = new FormData();
      payload.append("company_id", importCompanyId);
      payload.append("file", importFile);
      const response = await api.post("/manager/employee-directory/employees/import", payload);
      setImportResult(response.data?.data ?? null);
      setImportFile(null);
      if (response.data.data.created_count) onAdded();
    } catch (requestError) {
      console.error("Unable to import employees:", requestError);
      const message = (requestError as { response?: { data?: { message?: string } } }).response?.data?.message;
      setImportError(message || "Unable to import the file. Check its format and try again.");
    } finally {
      setImporting(false);
    }
  }

  function chooseFile(file?: File) {
    setImportResult(null);
    const valid = file && /\.(csv|xlsx?)$/i.test(file.name) && file.size <= 5242880;
    setImportError(file && !valid ? "Choose a CSV or Excel file up to 5 MB." : "");
    setImportFile(valid ? file : null);
  }

  function field(
    key: Exclude<keyof EmployeeForm, "company_id">,
    label: string,
    placeholder: string,
    type = "text",
    maxLength?: number,
  ) {
    const required = ["name", "email", "phone", "dob"].includes(key);
    return (
      <label className="block min-w-0 text-sm font-medium text-slate-700">
        {label} {required && requiredMark}
        <input
          className={inputStyle}
          name={key}
          type={type}
          required={required}
          maxLength={maxLength}
          placeholder={placeholder}
          max={key === "dob" ? new Date().toISOString().slice(0, 10) : undefined}
          min={key === "ctc" ? 0 : undefined}
          step={key === "ctc" ? "0.01" : undefined}
          value={employeeForm[key]}
          onChange={event => setEmployeeForm({ ...employeeForm, [key]: event.target.value })}
        />
      </label>
    );
  }

  return (
    <>
      <button onClick={openImport} className="inline-flex items-center justify-center gap-2 rounded-xl border border-purple-200 bg-white px-4 py-2.5 text-sm font-bold text-[#852BAF] transition hover:bg-purple-50"><FiUploadCloud /> Bulk import</button><button onClick={openCreateEmployee} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#852BAF] hover:bg-[#702393] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition "><FiPlus /> Add Employee</button>
      {employeeModalOpen && (
        <dialog
          ref={showEmployeeDialog}
          aria-labelledby="add-employee-title"
          onCancel={event => {
            event.preventDefault();
            if (!savingEmployee) setEmployeeModalOpen(false);
          }}
          className="m-auto w-[calc(100%-1.5rem)] max-w-3xl overflow-hidden rounded-2xl bg-white p-0 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-sm"
        >
          <form onSubmit={saveEmployee} className="flex max-h-[90dvh] flex-col text-left">
            <header className="flex shrink-0 items-center gap-3 border-b border-purple-100 bg-purple-50/60 px-4 py-4 sm:px-7">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#852BAF] text-xl text-white">
                <FiUserPlus />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="add-employee-title" className="text-xl font-bold tracking-tight text-slate-900">Add Employee</h2>
                <p className="truncate text-sm text-slate-600">
                  {companyId ? companies[0]?.company_name : "Create an employee record for a company"}
                </p>
              </div>
              <button type="button" aria-label="Close" disabled={savingEmployee}
                onClick={() => setEmployeeModalOpen(false)}
                className="rounded-full p-2 text-xl text-slate-500 hover:bg-purple-100 hover:text-purple-900">
                <FiX />
              </button>
            </header>

            <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-7">
              {!companyId && (
                <label className="block text-sm font-medium text-slate-700">
                  Company {requiredMark}
                  <select required className={inputStyle} value={employeeForm.company_id}
                    onChange={event => setEmployeeForm({ ...employeeForm, company_id: event.target.value })}>
                    <option value="">Select a company</option>
                    {companies.map(company => (
                      <option key={company.company_id} value={company.company_id}>{company.company_name}</option>
                    ))}
                  </select>
                </label>
              )}
              <section>
                <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-[#732499]">
                  <FiUser /> Personal details
                  <span className="ml-auto text-xs font-normal text-slate-500">{requiredMark} Required</span>
                </h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  {field("name", "Full name", "Priya Sharma", "text", 100)}
                  {field("dob", "Date of birth", "", "date")}
                  {field("email", "Email address", "priya@company.com", "email", 100)}
                  {field("phone", "Phone number", "98765 43210", "tel", 20)}
                </div>
              </section>
              <section className="border-t border-slate-100 pt-5">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-[#732499]">
                  <FiBriefcase /> Employment details
                </h3>
                <div className="grid gap-4 sm:grid-cols-6">
                  <div className="sm:col-span-3">{field("department", "Department", "Sales", "text", 50)}</div>
                  <div className="sm:col-span-3">{field("role", "Job title", "Sales executive", "text", 50)}</div>
                  <div className="sm:col-span-2">{field("reporting_manager", "Reporting manager", "Manager name", "text", 100)}</div>
                  <div className="sm:col-span-2">{field("date_of_joining", "Joining date", "", "date")}</div>
                  <div className="sm:col-span-2">{field("ctc", "CTC", "600000", "number")}</div>
                </div>
              </section>
              <section className="border-t border-slate-100 pt-5">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-[#732499]">
                  <FiMapPin /> Address
                </h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  {field("address1", "Address line 1", "House number and street", "text", 255)}
                  {field("address2", "Address line 2", "Locality, city and PIN code", "text", 255)}
                </div>
              </section>
            </div>

            <footer className="shrink-0 border-t border-slate-200 bg-slate-50 px-4 py-4 sm:px-7">
              {employeeFormError && <p role="alert" className="mb-3 text-sm font-medium text-red-700">{employeeFormError}</p>}
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setEmployeeModalOpen(false)} disabled={savingEmployee}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100">
                  Cancel
                </button>
                <button type="submit" disabled={savingEmployee}
                  className="flex items-center gap-2 rounded-xl bg-[#852BAF] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#702393] disabled:opacity-60">
                  <FiPlus /> {savingEmployee ? "Adding..." : "Add Employee"}
                </button>
              </div>
            </footer>
          </form>
        </dialog>
      )}

      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/45 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-100 px-6 py-5"><div><h2 className="text-lg font-semibold text-gray-900">Import Employees</h2><p className="mt-0.5 text-xs text-gray-500">Upload up to 1,000 records from CSV, XLS, or XLSX.</p></div><button onClick={() => setImportModalOpen(false)} disabled={importing} className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><FiX size={20} /></button></div>
            <form onSubmit={importEmployees} className="space-y-4 p-6">
              <label className="block"><span className="mb-1.5 block text-xs font-bold text-gray-700">Company *</span><select disabled={!!companyId} required value={importCompanyId} onChange={(event) => setImportCompanyId(event.target.value)} className="w-full rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-[#852BAF] focus:ring-4 focus:ring-purple-100"><option value="">Select a company</option>{companies.map((company) => <option key={company.company_id} value={company.company_id}>{company.company_name}</option>)}</select></label>
              <label className="block cursor-pointer rounded-2xl border-2 border-dashed border-purple-200 bg-purple-50/40 p-6 text-center hover:bg-purple-100 focus-within:ring-2"
                onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  if (!importing) chooseFile(event.dataTransfer.files[0]);
                }}>
                <FiUploadCloud className="mx-auto text-3xl text-[#852BAF]" />
                <span className="mt-2 block text-sm font-bold">{importFile?.name || "Drop a CSV here or click to browse"}</span>
                <span className="text-xs text-gray-500">CSV, XLS or XLSX up to 5 MB and 1,000 employees</span>
                <input className="sr-only" type="file" disabled={importing} accept=".csv,.xls,.xlsx"
                  onChange={event => {
                    chooseFile(event.target.files?.[0]);
                    event.target.value = "";
                  }} />
              </label>
              <div className="flex flex-wrap gap-3"><button type="button" onClick={downloadTemplate} className="inline-flex items-center gap-2 rounded-lg border border-purple-200 px-3 py-2 text-xs font-bold text-[#852BAF] hover:bg-purple-50"><FiDownload /> Download CSV template</button><button type="button" onClick={downloadExcelTemplate} className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50"><FiDownload /> Download Excel template</button></div>
              <p className="text-xs leading-5 text-gray-500">Required columns: <b>name</b> and <b>email</b>. Use YYYY-MM-DD for dates. Optional fields include contact (or phone), department, role, dob, date_of_joining, reporting_manager, ctc, and status.</p>
              {importError && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-600">{importError}</p>}
              {importResult && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm"><p className="font-bold text-emerald-800">Imported {importResult.created_count} employee(s). {importResult.skipped_count} skipped.</p>{importResult.skipped.length > 0 && <ul className="mt-2 max-h-28 list-disc overflow-y-auto pl-5 text-xs text-amber-700">{importResult.skipped.map((item) => <li key={`${item.row}-${item.reason}`}>Row {item.row}: {item.reason}</li>)}</ul>}</div>}
              <div className="flex justify-end gap-3 border-t border-gray-100 pt-4"><button type="button" onClick={() => setImportModalOpen(false)} disabled={importing} className="rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-bold text-gray-600 hover:bg-gray-50">Close</button><button type="submit" disabled={importing || !importFile} className="rounded-xl bg-[#852BAF] hover:bg-[#702393] px-5 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60">{importing ? "Importing..." : "Import Employees"}</button></div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
