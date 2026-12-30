import { useEffect, useState } from "react";
import Swal from "sweetalert2";
import { api } from "../../../common/api/api";

/** Booking journey details returned by /v1/service-orders/admin-order-details as `booking`. */
export interface BookingView {
  available: boolean;
  items?: {
    service_order_id: number; order_ref: string; status: string; service_name: string; variant_title: string | null;
    assigned_to: { user_id: number; name: string | null } | null; has_booking_details: boolean; booking_ref: string | null;
    form_version: number | null; booked_at: string | null;
    applicant: { applicant_type: "self" | "someone_else"; name?: string; mobile?: string; email?: string | null; relationship?: string } | null;
    answers: { key: string; label: string; display: string }[];
  }[];
  document_mode?: "legacy" | "applicant_slots";
  documents?: {
    /** Identifier for verify/reject: the slot_ref for multi-applicant orders, else the document_key. */
    document_ref?: string;
    document_status?: string;
    applicant?: { applicant_ref: string; applicant_type: "self" | "someone_else"; name: string | null; relationship: string | null };
    document_key: string; document_name: string; requirement: "mandatory" | "optional"; for_services?: string[];
    uploaded: boolean; uploaded_at: string | null; verification_status: "pending" | "verified" | "rejected" | null;
    rejection_reason: string | null; verified_at: string | null; verified_by: string | null;
  }[];
  timeline?: { id: number; service_order_id: number | null; event_type: string; actor_type: string; actor_name: string | null; note: string | null; created_at: string }[];
}

const card = "mb-5 rounded-3xl border border-purple-100 bg-white p-6 shadow-[0_18px_55px_rgba(67,31,91,0.08)]";
const heading = "text-sm font-bold text-gray-400 uppercase tracking-widest mb-4";
const button = "rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50";
const when = (value: string | null) => (value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—");
const eventLabel: Record<string, string> = {
  order_placed: "Order placed", payment_verified: "Payment verified", documents_saved: "Documents saved", documents_submitted: "Documents submitted",
  document_requested: "New document requested", document_verified: "Document verified", document_rejected: "Document rejected", status_changed: "Status changed", assigned: "Assignment changed", note: "Internal note",
};
const apiError = (error: unknown) => (error as { response?: { data?: { message?: string } } }).response?.data?.message || "Unable to update the order.";

export default function ServiceOrderBookingPanel({ parentOrderId, booking, onChanged }: { parentOrderId: string; booking?: BookingView; onChanged: () => void }) {
  const [staff, setStaff] = useState<{ user_id: number; name: string; role: string }[]>([]);
  const [note, setNote] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { if (booking?.available) api.get("/v1/service-orders/admin-orders/assignable-staff").then(res => setStaff(res.data.data || [])).catch(() => setStaff([])); }, [booking?.available]);
  if (!booking?.available) return null;

  const act = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try { await work(); await Swal.fire({ icon: "success", titleText: success, timer: 1400, showConfirmButton: false }); onChanged(); }
    catch (error) { Swal.fire({ icon: "error", title: "Not updated", text: apiError(error) }); }
    finally { setBusy(false); }
  };
  const verify = (key: string, name: string) => act(() => api.post(`/v1/service-orders/admin-orders/${parentOrderId}/documents/${encodeURIComponent(key)}/verify`, { decision: "verified" }), `${name} verified`);
  const reject = async (key: string, name: string) => {
    const { value: reason } = await Swal.fire({ titleText: `Reject ${name}?`, input: "textarea", inputLabel: "Reason shown to the customer", inputPlaceholder: "e.g. The image is blurred; upload a clear copy.", showCancelButton: true, confirmButtonText: "Reject and request again", inputValidator: v => (!v?.trim() ? "Enter a reason" : null) });
    if (reason) await act(() => api.post(`/v1/service-orders/admin-orders/${parentOrderId}/documents/${encodeURIComponent(key)}/verify`, { decision: "rejected", reason }), "Customer asked to upload again");
  };
  const requestDocument = async (orderId: number) => {
    const { value } = await Swal.fire({
      title: "Request a new document", input: "text", inputLabel: "Required document name shown to the customer",
      inputAttributes: { maxlength: "150" }, showCancelButton: true, confirmButtonText: "Send request",
      inputValidator: v => v?.trim() ? null : "Enter a document name",
    });
    if (value) await act(() => api.post(`/v1/service-orders/admin-orders/${parentOrderId}/documents/request`,
      { service_order_id: orderId, document_name: value.trim() }), "Document requested");
  };
  const assign = (orderId: number, userId: string) => act(() => api.put(`/v1/service-orders/admin-orders/item/${orderId}/assignee`, { user_id: userId || null }), userId ? "Assigned" : "Assignment removed");

  return <>
    <div className={card}>
      <h3 className={heading}>Booking Details</h3>
      <div className="grid gap-4 md:grid-cols-2">
        {booking.items!.map(item => <div key={item.service_order_id} className="rounded-2xl border border-gray-100 p-4 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><p className="font-bold text-gray-800">{item.service_name}</p><p className="text-xs text-gray-500">{item.variant_title || ""} · {item.order_ref}{item.form_version ? ` · form v${item.form_version}` : ""}</p></div>
            <label className="text-xs text-gray-500">Assigned to{" "}
              <select aria-label={`Assign ${item.service_name}`} className="ml-1 rounded-lg border border-gray-200 px-2 py-1 text-xs" disabled={busy} value={item.assigned_to?.user_id ?? ""} onChange={event => void assign(item.service_order_id, event.target.value)}>
                <option value="">Unassigned</option>
                {staff.map(member => <option key={member.user_id} value={member.user_id}>{member.name} ({member.role.replaceAll("_", " ")})</option>)}
                {item.assigned_to && !staff.some(member => member.user_id === item.assigned_to!.user_id) && <option value={item.assigned_to.user_id}>{item.assigned_to.name || `User ${item.assigned_to.user_id}`}</option>}
              </select>
            </label>
          </div>
          {booking.document_mode === "applicant_slots" && ["documents_uploaded", "documents_pending"].includes(item.status) &&
            <button disabled={busy} className={`${button} mt-3 bg-purple-700 text-white`} onClick={() => void requestDocument(item.service_order_id)}>Request new document</button>}
          {item.applicant ? <div className="mt-3 rounded-xl bg-purple-50/60 p-3">
            <p className="text-xs font-bold uppercase text-gray-500">Applicant · {item.applicant.applicant_type === "self" ? "Customer (myself)" : `Someone else${item.applicant.relationship ? ` · ${item.applicant.relationship}` : ""}`}</p>
            <p className="font-semibold text-gray-800">{item.applicant.name || "—"}</p>
            <p className="text-gray-600">{[item.applicant.mobile, item.applicant.email].filter(Boolean).join(" · ") || "—"}</p>
          </div> : <p className="mt-3 text-xs text-gray-500">{item.has_booking_details ? "No applicant recorded." : "Booked before booking forms were introduced; the customer is the applicant."}</p>}
          {item.answers.length > 0 && <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-3 gap-y-1">
            {item.answers.map(answer => <div key={answer.key} className="contents"><dt className="text-gray-500">{answer.label}</dt><dd className="font-medium text-gray-800 break-words">{answer.display || "—"}</dd></div>)}
          </dl>}
        </div>)}
      </div>
    </div>

    {!!booking.documents?.length && <div className={card}>
      <h3 className={heading}>Document Verification</h3>
      <div className="overflow-x-auto rounded-xl border border-gray-100"><table className="w-full text-sm">
        <thead className="bg-purple-50/60"><tr>{["Document", "Requirement", "Upload", "Verification", ""].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-500">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-gray-50">{booking.documents.map(doc => <tr key={doc.document_ref || doc.document_key}>
          <td className="px-4 py-3"><p className="font-semibold text-gray-800">{doc.document_name}</p>{doc.applicant && <p className="text-xs text-purple-700">{doc.applicant.applicant_type === "self" ? "Customer (myself)" : `${doc.applicant.name || "Someone else"}${doc.applicant.relationship ? ` · ${doc.applicant.relationship}` : ""}`}</p>}{doc.for_services && doc.for_services.length > 1 && <p className="text-xs text-gray-500">For {doc.for_services.join(", ")}</p>}</td>
          <td className="px-4 py-3">{doc.requirement === "mandatory" ? <span className="text-xs font-semibold text-red-500">Mandatory</span> : <span className="text-xs text-gray-500">Optional</span>}</td>
          <td className="px-4 py-3">{doc.uploaded ? when(doc.uploaded_at) : <span className="text-amber-600">{doc.document_status === "new_document_requested" ? "New document requested" : "Not uploaded"}</span>}</td>
          <td className="px-4 py-3">{doc.verification_status === "verified" ? <span className="text-green-700">Verified{doc.verified_by ? ` by ${doc.verified_by}` : ""}</span> : doc.verification_status === "rejected" ? <span className="text-red-600">Resubmission required: {doc.rejection_reason}</span> : doc.uploaded ? "Pending review" : "—"}</td>
          <td className="px-4 py-3 whitespace-nowrap">{doc.uploaded && doc.verification_status === "pending" && <button disabled={busy} className={`${button} mr-2 bg-green-600 text-white`} onClick={() => void verify(doc.document_ref || doc.document_key, doc.document_name)}>Verify</button>}
            {doc.uploaded && doc.verification_status !== "rejected" && <button disabled={busy} className={`${button} border border-red-200 text-red-600`} onClick={() => void reject(doc.document_ref || doc.document_key, doc.document_name)}>Reject</button>}</td>
        </tr>)}</tbody>
      </table></div>
      <p className="mt-2 text-xs text-gray-500">{booking.document_mode === "applicant_slots" ? "Documents are kept per applicant. Rejecting a mandatory document returns only the services that use it to Documents Pending and notifies the customer with your reason." : "Rejecting a mandatory document returns the order to Documents Pending and notifies the customer with your reason."}</p>
    </div>}

    <div className={card}>
      <h3 className={heading}>Timeline &amp; Internal Notes</h3>
      <form className="mb-4 flex gap-2" onSubmit={event => { event.preventDefault(); if (note.trim()) void act(() => api.post(`/v1/service-orders/admin-orders/${parentOrderId}/notes`, { note }), "Note added").then(() => setNote("")); }}>
        <input aria-label="Internal note" className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm" maxLength={1000} placeholder="Add an internal note (not visible to the customer)" value={note} onChange={event => setNote(event.target.value)} />
        <button disabled={busy || !note.trim()} className="rounded-xl bg-[#852BAF] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Add note</button>
      </form>
      {booking.timeline?.length ? <ol className="space-y-2 text-sm">{[...booking.timeline].reverse().map(event => <li key={event.id} className="flex gap-3">
        <span className="w-40 shrink-0 text-xs text-gray-500">{when(event.created_at)}</span>
        <span><strong className="text-gray-800">{eventLabel[event.event_type] || event.event_type.replaceAll("_", " ")}</strong>{" "}
          <span className="text-xs text-gray-500">{event.actor_type === "manager" ? event.actor_name || "Team member" : event.actor_type}</span>
          {event.note && <span className="block text-gray-600">{event.note}</span>}</span>
      </li>)}</ol> : <p className="text-sm text-gray-500">No activity recorded yet.</p>}
    </div>
  </>;
}
