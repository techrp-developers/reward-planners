import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { api } from "../../common/api/api";

type Access = {
  accounts: { user_id: number; name: string; email: string; is_verified: number }[];
  companies: { company_id: number; company_name: string }[];
  access: { user_id: number; company_id: number }[];
};
const field = "mt-1 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm";
const button = "rounded-xl bg-purple-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const endpoint = "/auth/marketing/access";

export default function MarketingAccess() {
  const { data, isError, refetch } = useQuery({
    queryKey: ["marketing-access"],
    queryFn: async () => (await api.get<Access>(endpoint)).data,
  });
  const [id, setId] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>, create: boolean) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setNotice("");
    try {
      if (create) {
        const response = await api.post("/auth/marketing/register", Object.fromEntries(new FormData(form)));
        setId(Number(response.data.data.user_id));
        setSelected([]);
        form.reset();
        setNotice("Account created. Ask the manager to verify their email when signing in. Select their companies below.");
      } else {
        await api.put(endpoint + "/" + id, { companyIds: selected });
        setNotice("Company access saved.");
      }
      await refetch();
    } catch (err) {
      setNotice((isAxiosError(err) && err.response?.data?.message) || "Unable to save marketing access.");
    } finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-4xl space-y-5 text-slate-800">
    <h1 className="text-2xl font-semibold">Marketing access</h1>
    <p className="text-sm">Managers can publish shared app content directly. Company assignments control push and email audiences only.</p>
    {isError && <p role="alert">Unable to load access. Check that the marketing migration has run.</p>}
    {notice && <p role="status" className="rounded-xl bg-purple-50 p-4 text-sm">{notice}</p>}
    <form onSubmit={event => void submit(event, true)} className="space-y-4 rounded-2xl border bg-white p-5">
      <h2 className="font-semibold">Create a Marketing Manager</h2>
      <div className="grid gap-4 text-sm sm:grid-cols-3">
        <label>Full name<input required name="name" maxLength={100} className={field} /></label>
        <label>Work email<input required name="email" type="email" className={field} /></label>
        <label>Password<input required name="password" type="password" autoComplete="new-password" minLength={8} className={field} /></label>
      </div>
      <button className={button} disabled={busy || !data}>Create account</button>
    </form>
    <form onSubmit={event => void submit(event, false)} className="space-y-4 rounded-2xl border bg-white p-5">
      <h2 className="font-semibold">Company access</h2>
      <label className="block text-sm">Manager<select required disabled={busy} className={field} value={id || ""} onChange={event => {
        const next = Number(event.target.value);
        setId(next);
        setNotice("");
        setSelected(data?.access.filter(row => Number(row.user_id) === next).map(row => Number(row.company_id)) ?? []);
      }}>
        <option value="">Choose a manager</option>
        {data?.accounts.map(account => <option value={account.user_id} key={account.user_id}>{account.name} ({account.email}){account.is_verified ? "" : " · Pending verification"}</option>)}
      </select></label>
      {!!id && <fieldset disabled={busy} className="max-h-72 space-y-2 overflow-y-auto">
        <legend className="mb-2 text-sm text-slate-500">{selected.length} companies selected. Clear all to remove audience access.</legend>
        <button type="button" className="text-sm font-semibold text-purple-800" onClick={() => setSelected(
          selected.length === data?.companies.length ? [] : data?.companies.map(company => Number(company.company_id)) ?? [])}>
          {selected.length === data?.companies.length ? "Clear all" : `Select all ${data?.companies.length ?? 0} companies`}
        </button>
        {data?.companies.map(company => {
          const key = Number(company.company_id);
          return <label key={key} className="flex gap-2 text-sm"><input type="checkbox" checked={selected.includes(key)}
            onChange={event => setSelected(event.target.checked ? [...selected, key] : selected.filter(value => value !== key))} />{company.company_name}</label>;
        })}
      </fieldset>}
      <button className={button} disabled={busy || !id}>Save company access</button>
    </form>
  </div>;
}
