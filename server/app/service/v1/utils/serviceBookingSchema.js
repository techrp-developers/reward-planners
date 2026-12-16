// Detects migration 20261203_01 (service booking). Until it is installed every caller keeps
// today's behaviour, so the code can be deployed ahead of the reviewed schema change.
const REQUIRED = [
  'service_booking_form_versions.id', 'service_booking_drafts.id', 'service_order_booking_details.id', 'service_order_events.id',
  'service_documents.condition_rule', 'parent_order_documents.verification_status', 'service_orders.assigned_to',
];
let cached = null, cachedAt = 0;
async function bookingSchemaReady(conn) {
  if (cached === true) return true;
  if (cached === false && Date.now() - cachedAt < 60000) return false;
  const [rows] = await conn.query(`SELECT CONCAT(TABLE_NAME,'.',COLUMN_NAME) AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND CONCAT(TABLE_NAME,'.',COLUMN_NAME) IN (?)`, [REQUIRED]);
  cached = rows.length === REQUIRED.length; cachedAt = Date.now();
  return cached;
}
function resetBookingSchemaCache() { cached = null; cachedAt = 0; }
/** Paid checkout requires validated booking details for every item only when this is on. */
const bookingEnforced = () => /^(true|1|on|yes)$/i.test(String(process.env.SERVICE_BOOKING_REQUIRED || '').trim());
const draftHours = () => Math.min(168, Math.max(1, Number(process.env.SERVICE_BOOKING_DRAFT_HOURS || 24) || 24));
module.exports = { bookingSchemaReady, resetBookingSchemaCache, bookingEnforced, draftHours };
