import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { partnerApi, apiError, inr, dateTime, VERTICAL_LABELS, type PartnerOrder, type PartnerProfile } from "./partnerApi";
import { Card, PageTitle, Loading, ErrorBox, StatusPill, PaymentPill, Empty } from "./ui";
import { btn, input } from "./styles";
import { routes } from "../../../../routes";

const STATUS_OPTIONS = [
  ["", "All statuses"],
  ["NEW", "New"],
  ["CONTACTED", "Contacted"],
  ["FOLLOW_UP", "Follow-up"],
  ["PAYMENT_PENDING", "Payment pending"],
  ["PAID", "Paid"],
  ["CLOSED", "Completed"],
  ["CANCELLED", "Cancelled"],
];
const LIMIT = 20;

export default function PartnerOrders() {
  const [params, setParams] = useSearchParams();
  const [profile, setProfile] = useState<PartnerProfile | null>(null);
  const [rows, setRows] = useState<PartnerOrder[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [search, setSearch] = useState(params.get("search") || "");

  const filters = {
    vertical: params.get("vertical") || "",
    status: params.get("status") || "",
    search: params.get("search") || "",
    from: params.get("from") || "",
    to: params.get("to") || "",
    page: Number(params.get("page") || 1),
  };

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    if (!("page" in patch)) next.delete("page");
    setParams(next, { replace: true });
  };

  const key = params.toString();
  const load = useCallback(async () => {
    try {
      const p = new URLSearchParams(key);
      const q: Record<string, string | number> = { limit: LIMIT, page: Number(p.get("page") || 1) };
      for (const k of ["vertical", "status", "search", "from", "to"]) { const v = p.get(k); if (v) q[k] = v; }
      const data = await partnerApi.orders(q);
      setRows(data.orders);
      setTotal(data.total);
      setError("");
    } catch (e) {
      setError(apiError(e, "Could not load orders."));
    }
  }, [key]);

  useEffect(() => { partnerApi.me().then(setProfile).catch(() => {}); }, []);
  // Load now, then keep the list fresh while the partner works on it.
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => { if (!document.hidden) void load(); }, 60000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  const pages = Math.max(1, Math.ceil(total / LIMIT));
  const liveVerticals = (profile?.verticals || []).filter((v) => v.isLive && v.status === "ACTIVE");

  return (
    <div className="space-y-6">
      <PageTitle eyebrow="Order manager" title="Orders" subtitle="Every customer order across your services. Open an order to update its status, send the final bill or download the invoice." />

      {liveVerticals.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {[{ code: "", name: "All services" }, ...liveVerticals].map((v) => (
            <button key={v.code} onClick={() => set({ vertical: v.code })}
              className={`px-4 py-1.5 text-sm font-semibold rounded-full border cursor-pointer ${filters.vertical === v.code ? "text-white bg-[#852BAF] border-[#852BAF]" : "text-gray-600 bg-white border-gray-200 hover:border-[#852BAF]"}`}>
              {v.name}
            </button>
          ))}
        </div>
      )}

      <Card>
        <form className="grid grid-cols-1 gap-3 mb-4 md:grid-cols-5" onSubmit={(e) => { e.preventDefault(); set({ search: search.trim() }); }}>
          <input className={`${input} md:col-span-2`} placeholder="Search order no, customer name or mobile" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className={input} value={filters.status} onChange={(e) => set({ status: e.target.value })}>
            {STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input type="date" className={input} value={filters.from} onChange={(e) => set({ from: e.target.value })} aria-label="From date" />
          <input type="date" className={input} value={filters.to} onChange={(e) => set({ to: e.target.value })} aria-label="To date" />
        </form>

        {error ? <ErrorBox message={error} retry={load} /> : !rows ? <Loading /> : rows.length === 0 ? (
          <Empty title="No orders match these filters" text={key ? "Try clearing the filters." : "New customer orders will show up here."} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-left text-gray-400 uppercase">
                    <th className="py-2">Order</th><th>Service</th><th>Customer</th><th>Status</th><th>Payment</th><th className="text-right">B2B amount</th><th className="text-right">Received</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((o) => (
                    <tr key={o.vertical + o.id} className="align-top border-t border-gray-100 hover:bg-purple-50/30">
                      <td className="py-3">
                        <Link className="font-semibold text-[#852BAF]" to={routes.servicePartner.orders.details.replace(":vertical", o.vertical).replace(":id", o.id)}>{o.orderNo}</Link>
                        <p className="max-w-xs text-xs text-gray-400 truncate">{o.summary}</p>
                      </td>
                      <td className="py-3 text-gray-600">{VERTICAL_LABELS[o.vertical] || o.vertical}</td>
                      <td className="py-3"><p className="font-medium text-gray-800">{o.customerName}</p><p className="text-xs text-gray-400">{o.location}</p></td>
                      <td className="py-3"><StatusPill status={o.status} label={o.statusLabel} />{o.status === "FOLLOW_UP" && o.nextFollowUpAt && <p className="mt-1 text-[11px] text-amber-700">Due {dateTime(o.nextFollowUpAt)}</p>}{o.work && <p className="mt-1 text-[11px] font-semibold text-[#852BAF]">Work: {o.work.label}</p>}</td>
                      <td className="py-3"><PaymentPill state={o.paymentState} /></td>
                      <td className="py-3 font-semibold text-right">{inr(o.amount)}</td>
                      <td className="py-3 text-right text-gray-500">{dateTime(o.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between mt-4 text-sm text-gray-500">
              <span>{total} order{total === 1 ? "" : "s"}</span>
              <div className="flex items-center gap-2">
                <button className={btn.ghost} disabled={filters.page <= 1} onClick={() => set({ page: String(filters.page - 1) })}>Previous</button>
                <span>Page {filters.page} of {pages}</span>
                <button className={btn.ghost} disabled={filters.page >= pages} onClick={() => set({ page: String(filters.page + 1) })}>Next</button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
