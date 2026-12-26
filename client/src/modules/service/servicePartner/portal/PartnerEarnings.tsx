import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import * as XLSX from "xlsx";
import { FiDownload } from "react-icons/fi";
import { partnerApi, apiError, inr, dateOnly, dateTime, VERTICAL_LABELS, type Earnings } from "./partnerApi";
import { Card, Metric, PageTitle, Loading, ErrorBox, Empty } from "./ui";
import { btn, input } from "./styles";
import { routes } from "../../../../routes";

const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; };
const today = () => new Date().toISOString().slice(0, 10);

export default function PartnerEarnings() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [data, setData] = useState<Earnings | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const next = await partnerApi.earnings({ from: from || undefined, to: to || undefined });
      setData(next);
      setError("");
    } catch (e) {
      setError(apiError(e, "Could not load earnings."));
    }
  }, [from, to]);
  useEffect(() => { void load(); }, [load]);

  const exportSheet = () => {
    if (!data) return;
    const rows = data.transactions.map((r) => ({
      "Paid on": dateTime(r.paidAt), Service: VERTICAL_LABELS[r.vertical] || r.vertical, Order: r.orderNo, Invoice: r.invoiceNo, Customer: r.customerName,
      "B2B amount": r.net,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Earnings");
    if (data.payouts.length) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.payouts.map((p) => ({
        "Paid on": dateOnly(p.paidAt), Amount: p.amount, From: p.periodFrom || "", To: p.periodTo || "", Reference: p.reference || "", Note: p.note || "",
      }))), "Payouts");
    }
    XLSX.writeFile(wb, `earnings-${from || "all"}-to-${to || "today"}.xlsx`);
  };

  const invoice = async (vertical: string, id: string, orderNo: string) => {
    setBusy(id);
    try { await partnerApi.downloadInvoice(vertical, id, orderNo); } catch (e) { setError(apiError(e)); } finally { setBusy(""); }
  };

  return (
    <div className="space-y-6">
      <PageTitle eyebrow="Income" title="Earnings & payouts" subtitle="B2B amounts for paid orders and settlements from Reward Planners.">
        <button className={btn.ghost} onClick={exportSheet} disabled={!data?.transactions.length}><FiDownload /> Export Excel</button>
      </PageTitle>

      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <div><label className="block mb-1 text-xs font-semibold text-gray-600">From</label><input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className="block mb-1 text-xs font-semibold text-gray-600">To</label><input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <button className={btn.ghost} onClick={() => { setFrom(monthStart()); setTo(today()); }}>This month</button>
          <button className={btn.ghost} onClick={() => { setFrom(""); setTo(""); }}>All time</button>
        </div>
      </Card>

      {error ? <ErrorBox message={error} retry={load} /> : !data ? <Loading /> : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Metric label="Paid orders" value={data.totals.orders} tone="blue" />
            <Metric label="B2B earnings" value={inr(data.totals.net)} hint="For the selected period" tone="green" />
            <Metric label="Paid out to you" value={inr(data.paidOut)} hint="All time" tone="purple" />
          </div>

          <Card title="Paid orders">
            {data.transactions.length === 0 ? <Empty title="No paid orders in this period" /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-left text-gray-400 uppercase">
                      <th className="py-2">Paid on</th><th>Order</th><th>Customer</th><th className="text-right">B2B amount</th><th className="text-right">B2B invoice</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.transactions.map((r) => (
                      <tr key={r.invoiceNo} className="border-t border-gray-100">
                        <td className="py-3 text-gray-500">{dateTime(r.paidAt)}</td>
                        <td className="py-3"><Link className="font-semibold text-[#852BAF]" to={routes.servicePartner.orders.details.replace(":vertical", r.vertical).replace(":id", r.id)}>{r.orderNo}</Link><p className="text-xs text-gray-400">{VERTICAL_LABELS[r.vertical] || r.vertical}</p></td>
                        <td className="py-3">{r.customerName}</td>
                        <td className="py-3 font-semibold text-right text-emerald-700">{inr(r.net)}</td>
                        <td className="py-3 text-right"><button className="text-sm font-semibold text-[#852BAF] cursor-pointer disabled:opacity-50" disabled={busy === r.id} onClick={() => void invoice(r.vertical, r.id, r.orderNo)}>{r.invoiceNo}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Payouts received">
            {data.payouts.length === 0 ? <Empty title="No payouts yet" text="Settlements from Reward Planners will be listed here." /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-xs text-left text-gray-400 uppercase"><th className="py-2">Paid on</th><th>Period</th><th>Reference</th><th>Note</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>
                    {data.payouts.map((p) => (
                      <tr key={p.id} className="border-t border-gray-100">
                        <td className="py-3">{dateOnly(p.paidAt)}</td>
                        <td className="py-3 text-gray-500">{p.periodFrom ? `${dateOnly(p.periodFrom)} – ${dateOnly(p.periodTo)}` : "—"}</td>
                        <td className="py-3">{p.reference || "—"}</td>
                        <td className="py-3 text-gray-500">{p.note || "—"}</td>
                        <td className="py-3 font-semibold text-right">{inr(p.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
