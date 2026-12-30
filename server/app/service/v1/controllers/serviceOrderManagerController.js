// Manager order actions for the booking journey: document verification, internal notes and
// staff assignment. Routes reuse the existing admin order guards (authenticateToken,
// authorizeRoles admin/vendor_manager/service_manager, managerScope).
const db = require("../../../../config/database");
const P = require("../utils/managerPolicy");
const { bookingSchemaReady } = require("../utils/serviceBookingSchema");
const { requirementsForParent } = require("../utils/serviceOrderRequirements");
const { notifyUser } = require("../../../common/utils/notification");
const Slots = require("../utils/serviceDocumentSlots");

const STAFF_ROLES = ["service_manager", "vendor_manager", "admin"];
const PARENT = /^[0-9a-f-]{36}$/i;

const send = (fn) => async (req, res) => {
  try {
    if (!(await bookingSchemaReady(db))) throw P.invalid("Service booking migration 20261203_01 is required.", 503);
    res.json({ success: true, data: await fn(req) });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error("[service order manager]", error.code || error.message);
    res.status(status).json({ success: false, message: status >= 500 ? "Unable to update the order. Please retry." : error.message });
  }
};

async function withTx(work) {
  const conn = await db.getConnection();
  try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; }
  catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}

const event = (conn, parentOrderId, orderId, type, actor, note, metadata) => conn.execute(
  "INSERT INTO service_order_events (parent_order_id,service_order_id,event_type,actor_type,actor_id,note,metadata) VALUES (?,?,?,'manager',?,?,?)",
  [parentOrderId, orderId, type, actor, note, metadata ? JSON.stringify(metadata) : null],
);
const audit = (conn, actor, entity, id, action, reason, before, after) => conn.execute(
  `INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json) VALUES (?,'in_house',?,?,?,?,?,?)`,
  [actor, entity, id, action, String(reason).slice(0, 500), JSON.stringify(before), JSON.stringify(after)],
);

/**
 * POST /service-orders/admin-orders/:parentOrderId/documents/:documentKey/verify
 * body: { decision: 'verified' | 'rejected', reason? (required when rejected; shown to the customer) }
 * Rejecting a mandatory document returns Documents Uploaded orders to Documents Pending and
 * tells the customer that additional documents are required.
 */
const verifyDocument = send(async (req) => {
  const parentOrderId = String(req.params.parentOrderId || "");
  if (!PARENT.test(parentOrderId)) throw P.invalid("Invalid order.");
  const key = String(req.params.documentKey || "");
  const decision = req.body?.decision;
  if (!["verified", "rejected"].includes(decision)) throw P.invalid("Choose verified or rejected.");
  const reason = decision === "rejected" ? P.text(req.body?.reason, "Reason shown to the customer", 500) : null;
  const actor = req.user.user_id;
  const result = await withTx(async (conn) => {
    if (await Slots.slotMode(conn, parentOrderId)) {
      // Multi-applicant order: :documentKey is the slot_ref (document_ref in the booking view).
      // A plain document_key is accepted only when one slot has it. Only the order items
      // linked to this slot move back to Documents Pending.
      const slot = Slots.slotForField(await Slots.listSlots(conn, parentOrderId, { lock: true }), key);
      if (!slot || !Number(slot.uploaded)) throw P.invalid("This document has not been uploaded.", 404);
      if (slot.verification_status === "rejected") throw P.invalid("Wait for the customer to resubmit this document.", 409);
      if (decision === "rejected" && !slot.items.some(item => ["documents_pending", "documents_uploaded"].includes(item.status)))
        throw P.invalid("This order is no longer open for document review.", 409);
      await conn.execute("UPDATE service_order_document_slots SET verification_status = ?, verified_by = ?, verified_at = NOW(), rejection_reason = ? WHERE id = ?", [decision, actor, reason, slot.id]);
      const moved = await Slots.refreshItemStatuses(conn, parentOrderId, { final: false });
      await event(conn, parentOrderId, null, decision === "verified" ? "document_verified" : "document_rejected", actor, reason, { slot_ref: slot.slot_ref, document_key: slot.document_key, reopened_orders: moved.reopened });
      await audit(conn, actor, "service_order_document_slots", slot.id, `document_${decision}`, reason || "Document verified", { verification_status: slot.verification_status }, { verification_status: decision, slot_ref: slot.slot_ref, document_key: slot.document_key });
      const [[owner]] = await conn.execute("SELECT user_id FROM service_orders WHERE parent_order_id = ? LIMIT 1", [parentOrderId]);
      const who = slot.applicant?.applicant_type === "someone_else" && slot.applicant.name ? ` for ${slot.applicant.name}` : "";
      return { owner: owner.user_id, reopened: moved.reopened.length, reopenedIds: moved.reopened, slot_ref: slot.slot_ref, document_key: slot.document_key, document_name: `${slot.document_name}${who}` };
    }
    const [[doc]] = await conn.execute("SELECT id, uploaded, verification_status FROM parent_order_documents WHERE parent_order_id = ? AND document_key = ? FOR UPDATE", [parentOrderId, key]);
    if (!doc || !Number(doc.uploaded)) throw P.invalid("This document has not been uploaded.", 404);
    if (doc.verification_status === "rejected") throw P.invalid("Wait for the customer to resubmit this document.", 409);
    const { orders, documents } = await requirementsForParent(conn, parentOrderId);
    if (!orders.length) throw P.invalid("Order not found.", 404);
    const requirement = documents.find((item) => item.document_key === key);
    await conn.execute("UPDATE parent_order_documents SET verification_status = ?, verified_by = ?, verified_at = NOW(), rejection_reason = ? WHERE id = ?", [decision, actor, reason, doc.id]);
    let reopened = 0;
    if (decision === "rejected" && requirement?.requirement === "mandatory") {
      const [update] = await conn.execute("UPDATE service_orders SET status = 'documents_pending' WHERE parent_order_id = ? AND status = 'documents_uploaded' AND payment_status = 'paid'", [parentOrderId]);
      reopened = update.affectedRows;
    }
    await event(conn, parentOrderId, null, decision === "verified" ? "document_verified" : "document_rejected", actor, reason, { document_key: key, reopened_orders: reopened });
    await audit(conn, actor, "parent_order_documents", doc.id, `document_${decision}`, reason || "Document verified", { verification_status: doc.verification_status }, { verification_status: decision, document_key: key });
    const [[owner]] = await conn.execute("SELECT user_id FROM service_orders WHERE parent_order_id = ? LIMIT 1", [parentOrderId]);
    return { owner: owner.user_id, reopened, requirement, document_name: requirement?.document_name || key };
  });
  if (decision === "rejected") {
    notifyUser({
      userId: result.owner, module: "service", type: "service_documents_required",
      title: "Document resubmission required",
      message: `Please upload ${result.document_name} again: ${reason}`,
      icon: "file-warning", reference_type: "service_order", reference_id: parentOrderId,
      action_url: `/service-order-documents/parent-documents/${parentOrderId}`,
      // One message per rejection of this document; a repeated click is not sent twice.
      idempotency_key: `${result.owner}:service:service_documents_required:${parentOrderId}:${result.slot_ref || key}:${Date.now() - (Date.now() % 60000)}`,
    }).catch?.(() => {});
  }
  if (result.slot_ref) return { document_ref: result.slot_ref, slot_ref: result.slot_ref, document_key: result.document_key, verification_status: decision, reopened_orders: result.reopened, reopened_service_order_ids: result.reopenedIds };
  return { document_key: key, verification_status: decision, reopened_orders: result.reopened };
});

/** POST /service-orders/admin-orders/:parentOrderId/notes  body: { note } — internal, never shown to customers. */
const addNote = send(async (req) => {
  const parentOrderId = String(req.params.parentOrderId || "");
  if (!PARENT.test(parentOrderId)) throw P.invalid("Invalid order.");
  const note = P.text(req.body?.note, "Note", 1000);
  const orderId = req.body?.service_order_id ? P.id(req.body.service_order_id) : null;
  return withTx(async (conn) => {
    const [[order]] = await conn.execute(`SELECT id FROM service_orders WHERE parent_order_id = ?${orderId ? " AND id = ?" : ""} LIMIT 1`, orderId ? [parentOrderId, orderId] : [parentOrderId]);
    if (!order) throw P.invalid("Order not found.", 404);
    const [result] = await conn.execute("INSERT INTO service_order_events (parent_order_id,service_order_id,event_type,actor_type,actor_id,note) VALUES (?,?,'note','manager',?,?)", [parentOrderId, orderId, req.user.user_id, note]);
    return { id: result.insertId };
  });
});

/** PUT /service-orders/admin-orders/item/:id/assignee  body: { user_id | null, reason? } */
const assign = send(async (req) => {
  const orderId = P.id(req.params.id);
  const assignee = req.body?.user_id == null || req.body.user_id === "" ? null : P.id(req.body.user_id);
  const actor = req.user.user_id;
  return withTx(async (conn) => {
    const [[order]] = await conn.execute("SELECT id, parent_order_id, assigned_to FROM service_orders WHERE id = ? FOR UPDATE", [orderId]);
    if (!order) throw P.invalid("Order not found.", 404);
    let name = null;
    if (assignee) {
      const [[staff]] = await conn.execute(`SELECT user_id, name FROM eusers WHERE user_id = ? AND role IN (${STAFF_ROLES.map(() => "?").join(",")})`, [assignee, ...STAFF_ROLES]);
      if (!staff) throw P.invalid("Choose an active service team member.");
      name = staff.name;
    }
    await conn.execute("UPDATE service_orders SET assigned_to = ? WHERE id = ?", [assignee, orderId]);
    await event(conn, order.parent_order_id, orderId, "assigned", actor, null, { from: order.assigned_to, to: assignee });
    await audit(conn, actor, "orders", orderId, "assign", req.body?.reason || "Order assignment", { assigned_to: order.assigned_to }, { assigned_to: assignee });
    return { service_order_id: orderId, assigned_to: assignee ? { user_id: assignee, name } : null };
  });
});

/** GET /service-orders/admin-orders/assignable-staff */
const staff = send(async () => {
  const [rows] = await db.execute(`SELECT user_id, name, role FROM eusers WHERE role IN (${STAFF_ROLES.map(() => "?").join(",")}) ORDER BY name LIMIT 500`, STAFF_ROLES);
  return rows;
});

const requestDocument = send(async (req) => {
  const parent = req.params.parentOrderId;
  const id = Number(req.body?.service_order_id);
  if (!PARENT.test(parent) || !Number.isSafeInteger(id) || id <= 0) throw P.invalid("Invalid order.");
  const name = P.text(req.body?.document_name, "Document name", 150);
  const actor = req.user.user_id;
  const ref = require("node:crypto").randomUUID();
  const key = "requested_" + ref.replaceAll("-", "");
  const owner = await withTx(async conn => {
    if (!(await Slots.slotMode(conn, parent))) throw P.invalid("This booking does not support additional documents.", 409);
    const slots = await Slots.listSlots(conn, parent, { lock: true });
    const [[order]] = await conn.execute(
      `SELECT so.user_id, so.service_id, so.variant_id, so.status, bd.applicant_ref
       FROM service_orders so JOIN service_order_booking_details bd ON bd.service_order_id=so.id
       WHERE so.parent_order_id=? AND so.id=? AND so.payment_status='paid' FOR UPDATE`, [parent, id]);
    if (!order?.applicant_ref || !["documents_uploaded", "documents_pending"].includes(order.status))
      throw P.invalid("This order is not open for document review.", 409);
    if (slots.some(s => s.document_name.toLowerCase() === name.toLowerCase() &&
        s.items.some(i => Number(i.service_order_id) === id)))
      throw P.invalid("This document already exists. Reject the upload to request a replacement.", 409);
    const [slot] = await conn.execute(
      `INSERT INTO service_order_document_slots
       (slot_ref,parent_order_id,applicant_ref,subject,document_key,document_name,requirement,instructions)
       VALUES (?,?,?,'order',?,?,'mandatory','New document requested by the service team.')`,
      [ref, parent, order.applicant_ref, key, name]);
    await conn.execute(
      `INSERT INTO service_order_document_requirements
       (slot_id,parent_order_id,service_order_id,service_id,variant_id,document_key,requirement,requirement_type)
       VALUES (?,?,?,?,?,?,'mandatory','requested')`,
      [slot.insertId, parent, id, order.service_id, order.variant_id, key]);
    await conn.execute("UPDATE service_orders SET status='documents_pending' WHERE id=?", [id]);
    await event(conn, parent, id, "document_requested", actor, name, { slot_ref: ref });
    await audit(conn, actor, "service_order_document_slots", slot.insertId, "document_requested", name, null, { slot_ref: ref });
    return order.user_id;
  });
  notifyUser({
    userId: owner, module: "service", type: "service_documents_required",
    title: "New document requested", message: "Please upload " + name + " and submit your documents.",
    icon: "file-warning", reference_type: "service_order", reference_id: parent,
    action_url: "/service-order-documents/parent-documents/" + parent,
    idempotency_key: "service:document_requested:" + ref,
  }).catch?.(() => {});
  return { slot_ref: ref, document_status: "new_document_requested" };
});

module.exports = { requestDocument, verifyDocument, addNote, assign, staff };
