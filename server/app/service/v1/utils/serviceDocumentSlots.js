// Applicant-scoped document slots (migration 20261204_01).
//
// A parent order can contain services for different applicants (PAN for the customer,
// Passport for a parent). Each order item's frozen document requirements are linked to an
// upload SLOT. Two items share a slot only when the server can establish that the subject
// is the same: same applicant (same opaque applicant_ref) and same document_key, and the
// document is applicant-specific. Order-specific documents (subject = 'order') never share.
//
// Identifiers: slot_ref and applicant_ref are random UUIDs. Applicant matching uses
// personal data only in memory while the order is placed; nothing personal is stored in
// keys, URLs, events or logs.
//
// Orders placed before this migration have no slots and keep the legacy parent-level
// documents (parent_order_documents keyed by document_key).
const crypto = require('node:crypto');
const { readinessSchemaReady } = require('./serviceReadinessSchema');

const REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (message, status, code, extra = {}) => Object.assign(new Error(message), { status, code, ...extra });

/** Same person within one parent order? Self is the account holder; others match on mobile + name. */
function applicantKey(applicant) {
  if (!applicant || applicant.applicant_type !== 'someone_else') return 'self';
  const name = String(applicant.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const mobile = String(applicant.mobile || '').replace(/\D/g, '').slice(-10);
  return `other:${mobile}:${name}`;
}

/**
 * Creates slots and requirement links for newly placed orders (inside the place-order
 * transaction). entries: [{ orderId, serviceId, variantId, applicant|null, documents: resolved[] }]
 * Returns Map(orderId -> applicant_ref).
 */
async function createSlots(conn, parentOrderId, entries) {
  const applicantRefs = new Map(), slots = new Map(), byOrder = new Map();
  for (const entry of entries) {
    const key = applicantKey(entry.applicant);
    if (!applicantRefs.has(key)) applicantRefs.set(key, crypto.randomUUID());
    const applicantRef = applicantRefs.get(key);
    byOrder.set(entry.orderId, applicantRef);
    for (const doc of entry.documents || []) {
      const subject = doc.subject === 'order' ? 'order' : 'applicant';
      const slotKey = subject === 'order' ? `order:${entry.orderId}:${doc.document_key}` : `${key}|${doc.document_key}`;
      let slot = slots.get(slotKey);
      if (!slot) {
        const ref = crypto.randomUUID();
        const [result] = await conn.query(`INSERT INTO service_order_document_slots
          (slot_ref,parent_order_id,applicant_ref,subject,document_key,document_name,requirement,is_expirable,requires_document_number,number_label,instructions,condition_note,sort_order)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [ref, parentOrderId, applicantRef, subject, doc.document_key, doc.document_name, doc.requirement === 'mandatory' ? 'mandatory' : 'optional',
          doc.is_expirable ? 1 : 0, doc.requires_document_number ? 1 : 0, doc.number_label || null, doc.instructions || null, doc.condition_note || null, Number(doc.sort_order || 0)]);
        slot = { id: result.insertId, requirement: doc.requirement };
        slots.set(slotKey, slot);
      } else if (doc.requirement === 'mandatory' && slot.requirement !== 'mandatory') {
        // Mandatory for any linked service means the shared upload is mandatory.
        await conn.query("UPDATE service_order_document_slots SET requirement='mandatory' WHERE id=?", [slot.id]);
        slot.requirement = 'mandatory';
      }
      if (doc.is_expirable || doc.requires_document_number) {
        await conn.query('UPDATE service_order_document_slots SET is_expirable=GREATEST(is_expirable,?), requires_document_number=GREATEST(requires_document_number,?), number_label=COALESCE(number_label,?) WHERE id=?',
          [doc.is_expirable ? 1 : 0, doc.requires_document_number ? 1 : 0, doc.number_label || null, slot.id]);
      }
      await conn.query(`INSERT INTO service_order_document_requirements (slot_id,parent_order_id,service_order_id,service_id,variant_id,document_key,requirement,requirement_type)
        VALUES (?,?,?,?,?,?,?,?)`, [slot.id, parentOrderId, entry.orderId, entry.serviceId, entry.variantId || null, doc.document_key, doc.requirement === 'mandatory' ? 'mandatory' : 'optional', doc.requirement_type || null]);
    }
  }
  return byOrder;
}

async function slotMode(conn, parentOrderId) {
  if (!(await readinessSchemaReady(conn))) return false;
  const [[row]] = await conn.query('SELECT COUNT(*) AS n FROM service_order_booking_details WHERE parent_order_id=? AND applicant_ref IS NOT NULL', [parentOrderId]);
  return Number(row.n) > 0;
}

/**
 * Slots of a parent order with the order items and applicant they belong to.
 * applicant: { applicant_ref, applicant_type, name, relationship } — visible only to the
 * owning customer and authorised managers through their authenticated endpoints.
 */
async function listSlots(conn, parentOrderId, { lock = false } = {}) {
  const [slots] = await conn.query(`SELECT * FROM service_order_document_slots WHERE parent_order_id=? ORDER BY sort_order, id${lock ? ' FOR UPDATE' : ''}`, [parentOrderId]);
  const [links] = await conn.query(`SELECT r.slot_id, r.service_order_id, r.requirement, so.order_ref, so.status, s.name AS service_name, v.title AS variant_title
    FROM service_order_document_requirements r JOIN service_orders so ON so.id=r.service_order_id JOIN services s ON s.id=r.service_id
    LEFT JOIN service_variants v ON v.id=r.variant_id WHERE r.parent_order_id=? ORDER BY r.service_order_id`, [parentOrderId]);
  const [applicants] = await conn.query('SELECT applicant_ref, applicant_json FROM service_order_booking_details WHERE parent_order_id=? AND applicant_ref IS NOT NULL', [parentOrderId]);
  const people = new Map();
  for (const row of applicants) {
    if (people.has(row.applicant_ref)) continue;
    let a = null; try { a = typeof row.applicant_json === 'string' ? JSON.parse(row.applicant_json) : row.applicant_json; } catch { a = null; }
    people.set(row.applicant_ref, { applicant_ref: row.applicant_ref, applicant_type: a?.applicant_type || 'self', name: a?.name || null, relationship: a?.relationship || null });
  }
  return slots.map(slot => ({
    ...slot,
    applicant: people.get(slot.applicant_ref) || { applicant_ref: slot.applicant_ref, applicant_type: 'self', name: null, relationship: null },
    items: links.filter(link => Number(link.slot_id) === Number(slot.id)),
  }));
}

const usable = slot => Number(slot.uploaded) === 1 && slot.verification_status !== 'rejected';

/**
 * Maps a multipart field name to a slot. New clients send the slot_ref. Older clients send
 * the document_key, accepted only when exactly one slot has that key; otherwise the upload
 * is refused so one applicant's document can never overwrite another's.
 */
function slotForField(slots, field) {
  if (REF.test(field)) return slots.find(slot => slot.slot_ref === field) || null;
  const matches = slots.filter(slot => slot.document_key === field);
  if (matches.length > 1) throw fail('This order needs this document for more than one applicant. Update the app and upload each one separately.', 409, 'DOCUMENT_SLOT_AMBIGUOUS', { document_key: field });
  return matches[0] || null;
}

/**
 * Moves order items forward/back from their own slots only:
 * documents_pending -> documents_uploaded when every mandatory slot of that item is usable;
 * documents_uploaded -> documents_pending when one of its mandatory slots is rejected/missing.
 * Returns { uploaded: [ids], reopened: [ids] }.
 */
async function refreshItemStatuses(conn, parentOrderId, { final = true } = {}) {
  const slots = await listSlots(conn, parentOrderId);
  const [orders] = await conn.query("SELECT id, status FROM service_orders WHERE parent_order_id=? AND payment_status='paid' FOR UPDATE", [parentOrderId]);
  const out = { uploaded: [], reopened: [] };
  for (const order of orders) {
    const mine = slots.filter(slot => slot.items.some(item => Number(item.service_order_id) === Number(order.id) && item.requirement === 'mandatory'));
    const complete = mine.every(usable);
    if (final && order.status === 'documents_pending' && complete) {
      await conn.query("UPDATE service_orders SET status='documents_uploaded' WHERE id=? AND status='documents_pending'", [order.id]);
      out.uploaded.push(order.id);
    } else if (order.status === 'documents_uploaded' && !complete) {
      await conn.query("UPDATE service_orders SET status='documents_pending' WHERE id=? AND status='documents_uploaded'", [order.id]);
      out.reopened.push(order.id);
    }
  }
  return out;
}

/** After verified payment: items with no mandatory slot need no documents (payment_done). */
async function settleItemsWithoutDocuments(conn, parentOrderId) {
  const [result] = await conn.query(`UPDATE service_orders so SET so.status='payment_done'
    WHERE so.parent_order_id=? AND so.status='documents_pending' AND so.payment_status='paid'
      AND NOT EXISTS (SELECT 1 FROM service_order_document_requirements r WHERE r.service_order_id=so.id AND r.requirement='mandatory')`, [parentOrderId]);
  return result.affectedRows;
}

function documentStatus(row) {
  if (row.verification_status === 'rejected') return 'resubmission_required';
  if (Number(row.uploaded)) return row.verification_status === 'verified' ? 'verified' : 'submitted';
  return /^requested_[a-f0-9]{32}$/.test(row.document_key) ? 'new_document_requested' : 'pending';
}

module.exports = { documentStatus, applicantKey, createSlots, slotMode, listSlots, slotForField, refreshItemStatuses, settleItemsWithoutDocuments, usable, REF };
