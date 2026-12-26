import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FiArrowLeft, FiDownload, FiPhone, FiSend } from "react-icons/fi";
import { partnerApi, apiError, inr, dateTime, VERTICAL_LABELS } from "./partnerApi";
import { Card, PageTitle, Loading, ErrorBox, StatusPill, PaymentPill, Empty } from "./ui";
import { btn, input, label } from "./styles";
import { routes } from "../../../../routes";

type Answer = { label: string; value: unknown; valueLabels?: string[] };
type Item = { id: string; categoryName: string; itemName: string; quantity: number; notes?: string; answers: Record<string, Answer>; photos?: { url: string }[] };
type Activity = { id: string; activityType: string; staffName?: string; note?: string; fromStatus?: string; toStatus?: string; createdAt: string };
type Bill = { totalAmount: number; pickupFee: number; note?: string; billedAt?: string; billedBy?: string; paidAt?: string; items: { itemId: string; finalPrice: number }[] };
type WorkEntry = { id: string; stage: string; label: string; note?: string | null; createdAt: string; updatedBy?: string | null };
type Order = {
  workStages?: { code: string; label: string }[]; workHistory?: WorkEntry[]; work?: WorkEntry | null;
  id: string; enquiryNo: string; status: string; statusLabel: string; createdAt: string; customerName: string; customerMobile: string;
  cityArea: string; pincode: string; pickupRequired: boolean | number; customerNotes?: string; addressSnapshot?: Record<string, unknown> | null;
  nextFollowUpAt?: string | null; serviceTypeName?: string; items: Item[]; activities?: Activity[]; finalBill?: Bill | null;
  paymentState: "PAID" | "PAYMENT_PENDING" | "NOT_BILLED"; pricingSummary?: { pickupFee?: number | string | null } | null;
};

// Every status move the order allows (same rules as the service manager). Sending the bill moves it to payment pending.
const NEXT: Record<string, [string, string][]> = {
  NEW: [["CONTACTED", "Mark as contacted"], ["FOLLOW_UP", "Schedule follow-up / visit"], ["CLOSED", "Mark as completed"], ["CANCELLED", "Cancel order"]],
  CONTACTED: [["FOLLOW_UP", "Schedule follow-up / visit"], ["CLOSED", "Mark as completed"], ["CANCELLED", "Cancel order"]],
  FOLLOW_UP: [["CONTACTED", "Mark as contacted"], ["FOLLOW_UP", "Reschedule follow-up"], ["CLOSED", "Mark as completed"], ["CANCELLED", "Cancel order"]],
  PAYMENT_PENDING: [["CANCELLED", "Cancel order"]],
  PAID: [["CLOSED", "Mark as completed"]],
};
const STEPS = ["NEW", "CONTACTED", "FOLLOW_UP", "PAYMENT_PENDING", "PAID", "CLOSED"];
const STEP_LABEL: Record<string, string> = { NEW: "Received", CONTACTED: "Contacted", FOLLOW_UP: "Visit / follow-up", PAYMENT_PENDING: "Bill sent", PAID: "Paid", CLOSED: "Completed" };
const BILLABLE = ["NEW", "CONTACTED", "FOLLOW_UP", "PAYMENT_PENDING"];

export default function PartnerOrderDetail() {
  const { vertical = "", id = "" } = useParams();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [when, setWhen] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [workStage, setWorkStage] = useState("");
  const [workNote, setWorkNote] = useState("");
  const [noteType, setNoteType] = useState<"CALL" | "NOTE">("CALL");
  const [note, setNote] = useState("");
  const [billing, setBilling] = useState(false);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [pickup, setPickup] = useState("");
  const [billNote, setBillNote] = useState("");

  const load = useCallback(async () => {
    try {
      setOrder(await partnerApi.order(vertical, id));
      setError("");
    } catch (e) {
      setError(apiError(e, "Could not load this order."));
    }
  }, [vertical, id]);
  useEffect(() => { void load(); }, [load]);

  const startBill = () => {
    if (!order) return;
    const existing = new Map((order.finalBill?.items || []).map((i) => [i.itemId, i.finalPrice]));
    setPrices(Object.fromEntries(order.items.map((i) => [i.id, existing.has(i.id) ? String(existing.get(i.id)) : ""])));
    const fee = order.finalBill?.pickupFee ?? (order.pickupRequired ? order.pricingSummary?.pickupFee : 0);
    setPickup(fee == null ? "" : String(fee));
    setBillNote(order.finalBill?.note || "");
    setBilling(true);
  };

  const billTotal = useMemo(
    () => Object.values(prices).reduce((s, v) => s + (Number(v) || 0), 0) + (Number(pickup) || 0),
    [prices, pickup],
  );

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    if (pending) return;
    setPending(true);
    setNotice(null);
    try {
      await fn();
      await load();
      setNotice({ ok: true, text: ok });
      return true;
    } catch (e) {
      setNotice({ ok: false, text: apiError(e) });
      await load();
      return false;
    } finally {
      setPending(false);
    }
  };

  const saveStatus = async () => {
    if (!status) return setNotice({ ok: false, text: "Choose what to do with this order." });
    if (status === "FOLLOW_UP" && (!when || new Date(when).getTime() <= Date.now())) return setNotice({ ok: false, text: "Choose a future date and time for the follow-up." });
    if (status === "CANCELLED" && !window.confirm("Cancel this order? The customer will see it as cancelled.")) return;
    if (status === "CLOSED" && order?.paymentState !== "PAID" && !window.confirm("This order is not paid. Mark it as completed without a payment?")) return;
    const done = await run(() => partnerApi.setStatus(vertical, id, {
      status, ...(status === "FOLLOW_UP" ? { nextFollowUpAt: new Date(when).toISOString() } : {}), ...(statusNote.trim() ? { note: statusNote.trim() } : {}),
    }), "Order status updated.");
    if (done) { setStatus(""); setWhen(""); setStatusNote(""); }
  };

  const saveWork = async (stage: string) => {
    if (!stage) return setNotice({ ok: false, text: "Choose the work stage." });
    const done = await run(() => partnerApi.setWork(vertical, id, { stage, ...(workNote.trim() ? { note: workNote.trim() } : {}) }), "Work progress updated.");
    if (done) { setWorkStage(""); setWorkNote(""); }
  };

  const saveNote = async () => {
    if (!note.trim()) return setNotice({ ok: false, text: "Write a note first." });
    const done = await run(() => partnerApi.addNote(vertical, id, { activityType: noteType, note: note.trim() }), noteType === "CALL" ? "Call logged." : "Note added.");
    if (done) setNote("");
  };

  const sendBill = async () => {
    if (!order) return;
    const items = order.items.map((i) => ({ itemId: i.id, finalPrice: Number(prices[i.id]) }));
    if (items.some((i) => !Number.isFinite(i.finalPrice) || i.finalPrice < 0 || prices[i.itemId] === "")) return setNotice({ ok: false, text: "Enter the B2B price for every item." });
    if (billTotal <= 0) return setNotice({ ok: false, text: "The bill total must be more than ₹0." });
    if (!window.confirm(`Send the final bill at a B2B amount of ${inr(billTotal)}? Reward Planners will bill ${order.customerName} in the app.`)) return;
    const done = await run(() => partnerApi.finalBill(vertical, id, { items, pickupFee: Number(pickup) || 0, note: billNote.trim() || undefined }), "Final bill sent. Reward Planners has asked the customer to pay.");
    if (done) setBilling(false);
  };

  const invoice = () => run(() => partnerApi.downloadInvoice(vertical, id, order?.enquiryNo || id), "B2B invoice downloaded.");

  if (error) return <div className="space-y-4"><BackLink /><ErrorBox message={error} retry={load} /></div>;
  if (!order) return <Loading label="Loading order…" />;

  const stepIndex = STEPS.indexOf(order.status);
  const address = order.addressSnapshot ? Object.values(order.addressSnapshot).filter((v) => typeof v === "string" && v).join(", ") : "";
  const actions = NEXT[order.status] || [];
  const billed = new Map((order.finalBill?.items || []).map((i) => [i.itemId, i.finalPrice]));

  return (
    <div className="space-y-6">
      <BackLink />
      <PageTitle eyebrow={VERTICAL_LABELS[vertical] || vertical} title={`Order ${order.enquiryNo}`} subtitle={`${order.serviceTypeName || "Service"} · received ${dateTime(order.createdAt)}`}>
        <StatusPill status={order.status} label={order.statusLabel} />
        <PaymentPill state={order.paymentState} />
        {order.paymentState === "PAID" && <button className={btn.primary} onClick={() => void invoice()} disabled={pending}><FiDownload /> B2B invoice</button>}
      </PageTitle>

      {notice && <div role="status" className={`p-3 text-sm rounded-xl border ${notice.ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"}`}>{notice.text}</div>}

      {order.status === "CANCELLED" ? (
        <div className="p-4 text-sm text-red-700 border border-red-200 bg-red-50 rounded-2xl">This order was cancelled.</div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 p-4 bg-white border border-purple-100 rounded-2xl">
          {STEPS.map((s, i) => (
            <div key={s} className="flex items-center gap-2">
              <span className={`flex items-center justify-center w-6 h-6 text-xs font-bold rounded-full ${i <= stepIndex ? "bg-[#852BAF] text-white" : "bg-gray-100 text-gray-400"}`}>{i + 1}</span>
              <span className={`text-sm ${i <= stepIndex ? "font-semibold text-gray-900" : "text-gray-400"}`}>{STEP_LABEL[s]}</span>
              {i < STEPS.length - 1 && <span className={`w-6 h-px ${i < stepIndex ? "bg-[#852BAF]" : "bg-gray-200"}`} />}
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card title="Customer">
            <div className="grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
              <div><p className={label}>Name</p><p className="font-semibold text-gray-900">{order.customerName}</p></div>
              <div><p className={label}>Mobile</p><a href={`tel:${order.customerMobile}`} className="inline-flex items-center gap-1 font-semibold text-[#852BAF]"><FiPhone /> {order.customerMobile}</a></div>
              <div><p className={label}>Area</p><p>{order.cityArea} - {order.pincode}</p></div>
              <div><p className={label}>Pickup</p><p>{order.pickupRequired ? "Pickup & delivery required" : "No pickup"}</p></div>
              {address && <div className="md:col-span-2"><p className={label}>Address</p><p>{address}</p></div>}
              {order.customerNotes && <div className="md:col-span-2"><p className={label}>Customer notes</p><p className="whitespace-pre-line">{order.customerNotes}</p></div>}
              {order.status === "FOLLOW_UP" && order.nextFollowUpAt && <div><p className={label}>Next follow-up</p><p className="font-semibold text-amber-700">{dateTime(order.nextFollowUpAt)}</p></div>}
            </div>
          </Card>

          <Card title={`Items (${order.items.length})`}>
            <div className="space-y-4">
              {order.items.map((item) => (
                <article key={item.id} className="pb-4 border-b border-gray-100 last:border-0 last:pb-0">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="font-semibold text-gray-900">{item.itemName} <span className="text-gray-400">× {item.quantity}</span></p>
                      <p className="text-xs text-gray-500">{item.categoryName}</p>
                    </div>
                    {billed.has(item.id) && <p className="font-semibold">{inr(billed.get(item.id))}</p>}
                  </div>
                  <dl className="grid grid-cols-1 mt-2 text-sm md:grid-cols-2 gap-x-4 gap-y-1">
                    {Object.entries(item.answers || {}).map(([k, a]) => (
                      <div key={k}><dt className="inline text-gray-500">{a.label}: </dt><dd className="inline text-gray-800">{a.valueLabels?.length ? a.valueLabels.join(", ") : typeof a.value === "boolean" ? (a.value ? "Yes" : "No") : String(a.value)}</dd></div>
                    ))}
                  </dl>
                  {item.notes && <p className="mt-2 text-sm text-gray-600">{item.notes}</p>}
                  {!!item.photos?.length && (
                    <div className="flex flex-wrap gap-2 mt-3">
                      {item.photos.map((p) => <a key={p.url} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="Customer photo" className="object-cover w-20 h-20 border rounded-lg" /></a>)}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </Card>

          <Card title="Final bill" action={BILLABLE.includes(order.status) && !billing && <button className={btn.ghost} onClick={startBill}>{order.finalBill ? "Revise bill" : "Create final bill"}</button>}>
            {billing ? (
              <div className="space-y-3">
                <p className="text-sm text-gray-500">Enter your <b>B2B price</b> for each item once the work is done. Reward Planners prepares the customer bill and collects payment in the app.</p>
                {order.items.map((i) => (
                  <div key={i.id} className="flex items-center justify-between gap-4">
                    <span className="text-sm">{i.itemName} <span className="text-gray-400">× {i.quantity}</span></span>
                    <input type="number" min="0" step="0.01" className={`${input} max-w-[160px] text-right`} placeholder="B2B ₹ for line" value={prices[i.id] ?? ""} onChange={(e) => setPrices({ ...prices, [i.id]: e.target.value })} />
                  </div>
                ))}
                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm">Pickup & delivery</span>
                  <input type="number" min="0" step="0.01" className={`${input} max-w-[160px] text-right`} value={pickup} onChange={(e) => setPickup(e.target.value)} />
                </div>
                <div><label className={label}>Note (optional, shown to the customer)</label><textarea className={input} rows={2} maxLength={500} value={billNote} onChange={(e) => setBillNote(e.target.value)} /></div>
                <div className="flex items-center justify-between pt-3 border-t border-gray-100">
                  <p className="font-bold">B2B total {inr(billTotal)}</p>
                  <div className="flex gap-2">
                    <button className={btn.ghost} onClick={() => setBilling(false)} disabled={pending}>Cancel</button>
                    <button className={btn.primary} onClick={() => void sendBill()} disabled={pending}><FiSend /> Send bill</button>
                  </div>
                </div>
              </div>
            ) : order.finalBill ? (
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between"><dt className="text-gray-500">Pickup & delivery</dt><dd>{inr(order.finalBill.pickupFee)}</dd></div>
                <div className="flex justify-between text-base font-bold"><dt>B2B total</dt><dd>{inr(order.finalBill.totalAmount)}</dd></div>
                {order.finalBill.note && <p className="text-gray-600">Note: {order.finalBill.note}</p>}
                <p className="text-xs text-gray-400">Sent {dateTime(order.finalBill.billedAt)}{order.finalBill.billedBy ? ` by ${order.finalBill.billedBy}` : ""}{order.finalBill.paidAt ? ` · paid ${dateTime(order.finalBill.paidAt)}` : ""}</p>
              </dl>
            ) : (
              <Empty title="No bill yet" text="Create the final bill once the service is complete." />
            )}
          </Card>
        </div>

        <div className="space-y-6">
          {!!order.workStages?.length && (
            <Card title="Your work progress">
              <div className="space-y-3">
                <p className="text-sm">Current stage: <b className="text-[#852BAF]">{order.work?.label || "Not started"}</b>{order.work && <span className="block text-xs text-gray-400">Updated {dateTime(order.work.createdAt)}</span>}</p>
                {["CANCELLED", "CLOSED"].includes(order.status) ? (
                  <p className="text-xs text-gray-500">This order is closed, so work progress is locked.</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {order.workStages.map((s) => (
                        <button key={s.code} type="button" onClick={() => setWorkStage(s.code)}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-full border cursor-pointer ${workStage === s.code ? "bg-[#852BAF] text-white border-[#852BAF]" : order.work?.stage === s.code ? "bg-purple-50 text-[#852BAF] border-purple-300" : "border-gray-200 text-gray-600 hover:border-purple-300"}`}>
                          {s.label}
                        </button>
                      ))}
                    </div>
                    {workStage && <textarea className={input} rows={2} maxLength={500} placeholder="Note (optional), e.g. pickup slot, delay reason" value={workNote} onChange={(e) => setWorkNote(e.target.value)} />}
                    <button className={`${btn.primary} w-full justify-center`} disabled={pending || !workStage} onClick={() => void saveWork(workStage)}>Update work stage</button>
                  </>
                )}
                {!!order.workHistory?.length && (
                  <ol className="pt-3 space-y-2 border-t border-gray-100">
                    {order.workHistory.slice(0, 6).map((w) => (
                      <li key={w.id} className="text-xs"><span className="font-semibold text-gray-800">{w.label}</span>{w.note ? <span className="text-gray-600"> · {w.note}</span> : null}<span className="block text-gray-400">{dateTime(w.createdAt)}{w.updatedBy ? ` · ${w.updatedBy}` : ""}</span></li>
                    ))}
                  </ol>
                )}
              </div>
            </Card>
          )}

          {actions.length > 0 && (
            <Card title="Order status">
              <div className="space-y-3">
                <select className={input} value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">Choose an action</option>
                  {actions.map(([v, l]) => <option key={v + l} value={v}>{l}</option>)}
                </select>
                {status === "FOLLOW_UP" && <div><label className={label}>Visit / follow-up date and time</label><input type="datetime-local" className={input} value={when} onChange={(e) => setWhen(e.target.value)} /></div>}
                {status && <textarea className={input} rows={2} maxLength={4000} placeholder="Note (optional)" value={statusNote} onChange={(e) => setStatusNote(e.target.value)} />}
                <button className={`${btn.primary} w-full justify-center`} disabled={pending || !status} onClick={() => void saveStatus()}>Update</button>
              </div>
            </Card>
          )}

          <Card title="Log call or note">
            <div className="space-y-3">
              <div className="flex gap-2">
                {(["CALL", "NOTE"] as const).map((t) => (
                  <button key={t} onClick={() => setNoteType(t)} className={`flex-1 py-1.5 text-sm font-semibold rounded-lg border cursor-pointer ${noteType === t ? "bg-purple-50 border-[#852BAF] text-[#852BAF]" : "border-gray-200 text-gray-500"}`}>{t === "CALL" ? "Call" : "Note"}</button>
                ))}
              </div>
              <textarea className={input} rows={3} maxLength={4000} placeholder={noteType === "CALL" ? "What did the customer say?" : "Internal note"} value={note} onChange={(e) => setNote(e.target.value)} />
              <button className={`${btn.ghost} w-full justify-center`} disabled={pending} onClick={() => void saveNote()}>Save</button>
            </div>
          </Card>

          <Card title="Activity">
            {order.activities?.length ? (
              <ol className="space-y-4">
                {order.activities.map((a) => (
                  <li key={a.id} className="relative pl-5">
                    <span className="absolute left-0 top-1.5 w-2 h-2 rounded-full bg-[#852BAF]" />
                    <p className="text-sm font-semibold text-gray-800">{a.activityType.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}{a.staffName ? ` · ${a.staffName}` : ""}</p>
                    {a.fromStatus && <p className="text-xs text-gray-500">{a.fromStatus.replaceAll("_", " ")} → {(a.toStatus || "").replaceAll("_", " ")}</p>}
                    {a.note && <p className="text-sm text-gray-600 whitespace-pre-line">{a.note}</p>}
                    <p className="text-[11px] text-gray-400">{dateTime(a.createdAt)}</p>
                  </li>
                ))}
              </ol>
            ) : <Empty title="No activity yet" />}
          </Card>
        </div>
      </div>
    </div>
  );
}

function BackLink() {
  return <Link to={routes.servicePartner.orders.list} className="inline-flex items-center gap-1 text-sm font-semibold text-[#852BAF]"><FiArrowLeft /> Back to orders</Link>;
}
