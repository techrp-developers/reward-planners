// Document requirements for a parent order.
// Orders placed after migration 20261203_01 carry a frozen list in
// service_order_booking_details.document_requirements, so later Service Master edits never
// change what an existing order needs. Older orders keep reading service_documents live,
// exactly as before.
const { bookingSchemaReady } = require('./serviceBookingSchema');
const { resolveDocuments } = require('./serviceBookingForm');
const { customVariantIds, appliesToVariant } = require('./serviceDocumentModes');

const parse = value => { if (value == null || typeof value === 'object') return value; try { return JSON.parse(value); } catch { return null; } };

/**
 * Returns [{ document_key, document_name, requirement: 'mandatory'|'optional', is_expirable,
 *   requires_document_number, number_label, instructions, condition_note, services: [names] }]
 * merged across the parent's service orders (mandatory wins when two services share a key).
 */
async function requirementsForParent(conn, parentOrderId, { userId = null } = {}) {
  const ready = await bookingSchemaReady(conn);
  const [orders] = await conn.query(`SELECT so.id, so.service_id, so.variant_id, s.name AS service_name${ready ? ', bd.document_requirements' : ''}
    FROM service_orders so JOIN services s ON s.id = so.service_id
    ${ready ? 'LEFT JOIN service_order_booking_details bd ON bd.service_order_id = so.id' : ''}
    WHERE so.parent_order_id = ?${userId ? ' AND so.user_id = ?' : ''} ORDER BY so.id`, userId ? [parentOrderId, userId] : [parentOrderId]);
  const live = new Map();
  const merged = new Map();
  for (const order of orders) {
    let docs = ready ? parse(order.document_requirements) : null;
    if (!Array.isArray(docs)) {
      if (!live.has(order.service_id)) {
        const [rows] = await conn.query('SELECT * FROM service_documents WHERE service_id = ?', [order.service_id]);
        const customizedVariants = await customVariantIds(conn, order.service_id);
        live.set(order.service_id, { rows, customizedVariants });
      }
      // Legacy behaviour: every document of the service, mandatory by is_mandatory.
      const current = live.get(order.service_id);
      docs = legacyDocs(current.rows.filter(doc => appliesToVariant(doc, order.variant_id, current.customizedVariants)));
    }
    for (const doc of docs) {

      const current = merged.get(doc.document_key);
      if (!current) merged.set(doc.document_key, { ...doc, services: [order.service_name], order_ids: [order.id] });
      else {
        if (doc.requirement === 'mandatory') current.requirement = 'mandatory';
        current.is_expirable = current.is_expirable || doc.is_expirable;
        current.requires_document_number = current.requires_document_number || doc.requires_document_number;
        if (!current.services.includes(order.service_name)) current.services.push(order.service_name);
        current.order_ids.push(order.id);
      }
    }
  }
  return { orders, documents: [...merged.values()].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.document_name.localeCompare(b.document_name)) };
}

/** The live list as older orders have always read it. Orders are frozen before any row is retired. */
function legacyDocs(rows) {
  return rows.filter(doc => doc.is_active === undefined || Number(doc.is_active) === 1).map(doc => ({
    document_key: doc.document_key, document_name: doc.document_name, requirement: Number(doc.is_mandatory) ? 'mandatory' : 'optional',
    requirement_type: doc.requirement_type || null, condition_note: doc.condition_note || null, instructions: doc.instructions || null,
    is_expirable: Boolean(Number(doc.is_expirable)), requires_document_number: Boolean(Number(doc.requires_document_number)), number_label: doc.number_label || null, sort_order: Number(doc.sort_order || 0),
  }));
}

/**
 * Before a service's document configuration changes, freeze what every older order of that
 * service (placed without a booking snapshot) currently requires, so publishing a correction
 * never changes historical requirements. Returns the number of orders frozen.
 */
async function freezeLegacyRequirements(conn, serviceId) {
  if (!(await bookingSchemaReady(conn))) return 0;
  const [orders] = await conn.query(`SELECT so.id, so.parent_order_id, so.user_id, so.variant_id FROM service_orders so
    LEFT JOIN service_order_booking_details bd ON bd.service_order_id = so.id
    WHERE so.service_id = ? AND bd.id IS NULL FOR UPDATE`, [serviceId]);
  if (!orders.length) return 0;
  const [rows] = await conn.query('SELECT * FROM service_documents WHERE service_id = ?', [serviceId]);
  const customizedVariants = await customVariantIds(conn, serviceId);
  for (const order of orders) {
    const documents = JSON.stringify(legacyDocs(rows.filter(doc => appliesToVariant(doc, order.variant_id, customizedVariants))));
    await conn.query('INSERT INTO service_order_booking_details (service_order_id,parent_order_id,user_id,document_requirements) VALUES (?,?,?,?)', [order.id, order.parent_order_id, order.user_id, documents]);
  }
  return orders.length;
}

/** Status a parent order moves to after verified payment. */
function statusAfterPayment(documents) {
  return documents.some(doc => doc.requirement === 'mandatory') ? 'documents_pending' : 'payment_done';
}

module.exports = { requirementsForParent, statusAfterPayment, resolveDocuments, freezeLegacyRequirements, legacyDocs };
