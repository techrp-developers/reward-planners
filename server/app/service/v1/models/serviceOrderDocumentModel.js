const db = require("../../../../config/database");
const { getPrivateFileUrl } = require("../../../../utils/r2SignedUrl");

// helper function
const CDN_BASE_URL = "https://cdn.rewardplanners.com";
function getPublicUrl(path) {
  if (!path) return null;
  return `${CDN_BASE_URL}/${path}`;
}

class ServiceOrderDocumentModel {
  // upload or update parent order document
  async uploadOrUpdateParentDocument(data) {
    const [existing] = await db.execute(
      `
    SELECT id
    FROM parent_order_documents
    WHERE parent_order_id = ?
    AND document_key = ?
    `,
      [data.parent_order_id, data.document_key],
    );

    // A new upload replaces the file, records its number/expiry when given and, after
    // migration 20261203_01, puts it back into verification.
    const verification = await require("../utils/serviceBookingSchema").bookingSchemaReady(db);
    const reset = verification ? ", verification_status = 'pending', verified_by = NULL, verified_at = NULL, rejection_reason = NULL" : "";
    if (existing.length) {
      await db.execute(
        `
      UPDATE parent_order_documents
      SET
        file_path = ?,
        uploaded = 1,
        uploaded_at = NOW(),
        document_name = COALESCE(?, document_name),
        expiry_date = ?,
        document_number = ?${reset}
      WHERE id = ?
      `,
        [data.file_path, data.document_name ?? null, data.expiry_date ?? null, data.document_number ?? null, existing[0].id],
      );

      return existing[0].id;
    }

    const [result] = await db.execute(
      `
    INSERT INTO parent_order_documents
    (
      parent_order_id,
      document_key,
      document_name,
      file_path,
      uploaded,
      expiry_date,
      document_number
    )
    VALUES
    (
      ?, ?, ?, ?, 1, ?, ?
    )
    `,
      [data.parent_order_id, data.document_key, data.document_name ?? null, data.file_path, data.expiry_date ?? null, data.document_number ?? null],
    );

    return result.insertId;
  }

  async getRequiredDocs(orderId, userId) {
    const [[owned]] = await db.execute("SELECT parent_order_id, order_ref FROM service_orders WHERE id = ? AND user_id = ?", [orderId, userId]);
    const Slots = require("../utils/serviceDocumentSlots");
    if (owned && await Slots.slotMode(db, owned.parent_order_id)) {
      // Multi-applicant order: only this item's slots (its applicant's documents).
      const { documents } = await this.slotDocuments(owned.parent_order_id);
      return documents.filter((doc) => doc.service_orders.some((item) => item.order_ref === owned.order_ref));
    }
    const [rows] = await db.execute(
      `
    SELECT
      sd.id AS service_document_id,
      sd.document_name,
      sd.document_key,
      sd.is_mandatory,
      sd.is_expirable,

      pod.id AS parent_document_id,
      pod.file_path,
      pod.uploaded,
      pod.expiry_date,
      pod.document_number

    FROM service_orders so

    LEFT JOIN service_documents sd
      ON sd.service_id = so.service_id

    LEFT JOIN parent_order_documents pod
      ON pod.parent_order_id = so.parent_order_id
      AND pod.document_key = sd.document_key

    WHERE so.id = ?
    AND so.user_id = ?

    ORDER BY sd.id
    `,
      [orderId, userId],
    );

    return await Promise.all(
      rows
        .filter((r) => r.service_document_id)
        .map(async (r) => ({
          service_document_id: r.service_document_id,

          uploaded_document_id: r.parent_document_id,

          document_name: r.document_name,

          document_key: r.document_key,

          is_mandatory: Boolean(r.is_mandatory),

          is_expirable: Boolean(r.is_expirable),

          uploaded: Boolean(r.uploaded),

          expiry_date: r.expiry_date,

          document_number: r.document_number,

          file_url: r.file_path ? await getPrivateFileUrl(r.file_path) : null,
        })),
    );
  }

  // Get required Docs by parent order id. Requirements come from the order-time snapshot
  // (orders placed after migration 20261203_01) or, for older orders, the live service list.
  async getRequiredDocsByParentOrder(parentOrderId, userId) {
    const { requirementsForParent } = require("../utils/serviceOrderRequirements");
    const { bookingSchemaReady } = require("../utils/serviceBookingSchema");
    const verification = await bookingSchemaReady(db);
    const { orders, documents: required } = await requirementsForParent(db, parentOrderId, { userId });
    if (!orders.length) return { parent_order_id: parentOrderId, can_submit: false, documents: [] };
    const Slots = require("../utils/serviceDocumentSlots");
    if (await Slots.slotMode(db, parentOrderId)) return this.slotDocuments(parentOrderId);
    const [uploads] = await db.execute(
      `SELECT id, document_key, file_path, uploaded, expiry_date, document_number${verification ? ", verification_status, rejection_reason" : ""}
       FROM parent_order_documents WHERE parent_order_id = ?`,
      [parentOrderId],
    );
    const byKey = new Map(uploads.map((row) => [row.document_key, row]));

    const documents = await Promise.all(
      required.map(async (doc) => {
        const row = byKey.get(doc.document_key) || {};
        return {
          document_key: doc.document_key,
          document_name: doc.document_name,
          is_mandatory: doc.requirement === "mandatory",
          is_expirable: Boolean(doc.is_expirable),
          uploaded: Boolean(row.uploaded),
          expiry_date: row.expiry_date || null,
          document_number: row.document_number || null,
          file_url: row.file_path ? await getPrivateFileUrl(row.file_path) : null,
          // Booking journey additions (absent fields mean "not configured").
          requirement: doc.requirement,
          instructions: doc.instructions || null,
          condition_note: doc.condition_note || null,
          requires_document_number: Boolean(doc.requires_document_number),
          number_label: doc.number_label || null,
          for_services: doc.services,
          verification_status: row.uploaded ? row.verification_status || "pending" : null,
          rejection_reason: row.verification_status === "rejected" ? row.rejection_reason || null : null,
        };
      }),
    );

    const mandatoryDocs = documents.filter((d) => d.is_mandatory);
    const outstanding = mandatoryDocs.filter((d) => !d.uploaded || d.verification_status === "rejected");

    return {
      parent_order_id: parentOrderId,
      can_submit: outstanding.length === 0,
      outstanding_mandatory: outstanding.map((d) => d.document_key),
      documents,
    };
  }

  /**
   * Multi-applicant orders (migration 20261204_01): one entry per upload slot. A slot belongs
   * to one applicant (or one order item for order-specific documents) and lists the order
   * items that rely on it. Upload with the multipart field name = upload_field (the slot_ref).
   * Legacy fields are kept so older app versions still render the list.
   */
  async slotDocuments(parentOrderId) {
    const Slots = require("../utils/serviceDocumentSlots");
    const slots = await Slots.listSlots(db, parentOrderId);
    const keyCount = new Map();
    for (const slot of slots) keyCount.set(slot.document_key, (keyCount.get(slot.document_key) || 0) + 1);
    const documents = await Promise.all(slots.map(async (slot) => ({
      slot_ref: slot.slot_ref,
      upload_field: slot.slot_ref,
      document_key: slot.document_key,
      // True when another applicant needs the same document: older apps cannot upload it.
      shared_key: keyCount.get(slot.document_key) > 1,
      document_name: slot.document_name,
      subject: slot.subject,
      applicant: slot.applicant,
      is_mandatory: slot.requirement === "mandatory",
      is_expirable: Boolean(slot.is_expirable),
      uploaded: Boolean(slot.uploaded),
      uploaded_at: slot.uploaded_at || null,
      expiry_date: slot.expiry_date || null,
      document_number: slot.document_number || null,
      file_url: slot.file_path ? await getPrivateFileUrl(slot.file_path) : null,
      requirement: slot.requirement,
      instructions: slot.instructions || null,
      condition_note: slot.condition_note || null,
      requires_document_number: Boolean(slot.requires_document_number),
      number_label: slot.number_label || null,
      for_services: [...new Set(slot.items.map((item) => item.service_name))],
      service_orders: slot.items.map((item) => ({ order_ref: item.order_ref, service_name: item.service_name, variant_title: item.variant_title, status: item.status, requirement: item.requirement })),
      verification_status: slot.uploaded ? slot.verification_status || "pending" : null,
      rejection_reason: slot.verification_status === "rejected" ? slot.rejection_reason || null : null,
    })));
    const outstanding = documents.filter((d) => d.is_mandatory && !Slots.usable({ uploaded: d.uploaded ? 1 : 0, verification_status: d.verification_status }));
    return {
      parent_order_id: parentOrderId,
      document_mode: "applicant_slots",
      can_submit: outstanding.length === 0,
      outstanding_mandatory: [...new Set(outstanding.map((d) => d.document_key))],
      outstanding_slots: outstanding.map((d) => d.slot_ref),
      documents,
    };
  }

  // Get the documents submitted by a customer for an admin order view.
  async getUploadedDocsByParentOrderAdmin(parentOrderId) {
    const Slots = require("../utils/serviceDocumentSlots");
    if (await Slots.slotMode(db, parentOrderId)) {
      const slots = await Slots.listSlots(db, parentOrderId);
      return Promise.all(slots.filter((slot) => Number(slot.uploaded) === 1).map(async (slot) => ({
        id: slot.id, slot_ref: slot.slot_ref, document_key: slot.document_key, document_name: slot.document_name,
        applicant: slot.applicant, for_services: [...new Set(slot.items.map((item) => item.service_name))],
        is_mandatory: slot.requirement === "mandatory", is_expirable: Boolean(slot.is_expirable), uploaded: true,
        uploaded_at: slot.uploaded_at, expiry_date: slot.expiry_date, document_number: slot.document_number,
        verification_status: slot.verification_status || "pending", rejection_reason: slot.rejection_reason || null,
        file_url: slot.file_path ? await getPrivateFileUrl(slot.file_path) : null,
      })));
    }
    const [rows] = await db.execute(
      `
      SELECT
        pod.id,
        pod.document_key,
        pod.file_path,
        pod.uploaded,
        pod.uploaded_at,
        pod.expiry_date,
        pod.document_number,
        MAX(sd.document_name) AS document_name,
        MAX(sd.is_mandatory) AS is_mandatory,
        MAX(sd.is_expirable) AS is_expirable
      FROM parent_order_documents pod
      LEFT JOIN service_orders so
        ON so.parent_order_id = pod.parent_order_id
      LEFT JOIN service_documents sd
        ON sd.service_id = so.service_id
        AND sd.document_key = pod.document_key
      WHERE pod.parent_order_id = ?
        AND pod.uploaded = 1
      GROUP BY
        pod.id,
        pod.document_key,
        pod.file_path,
        pod.uploaded,
        pod.uploaded_at,
        pod.expiry_date,
        pod.document_number
      ORDER BY document_name, pod.document_key
      `,
      [parentOrderId],
    );

    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        document_key: row.document_key,
        document_name: row.document_name || row.document_key,
        is_mandatory: Boolean(row.is_mandatory),
        is_expirable: Boolean(row.is_expirable),
        uploaded: Boolean(row.uploaded),
        uploaded_at: row.uploaded_at,
        expiry_date: row.expiry_date,
        document_number: row.document_number,
        file_url: row.file_path ? await getPrivateFileUrl(row.file_path) : null,
      })),
    );
  }
}

module.exports = new ServiceOrderDocumentModel();
