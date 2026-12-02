// Detects whether migration 20261201_01 is installed. Until it is, every caller
// keeps legacy behaviour (no new columns are read or written), so code can be
// deployed ahead of the reviewed schema change without breaking checkout.
const REQUIRED = [
  'services.pricing_mode', 'services.publication_status', 'services.gst_rate', 'services.hsn_sac', 'services.service_code',
  'service_variants.variant_code', 'service_variants.govt_fee_type', 'service_variants.follow_up_fee_type', 'service_variants.pricing_version',
  'service_orders.pricing_snapshot', 'service_orders.final_payable_amount', 'service_invoices.tax_breakdown',
  'service_pricing_history.id', 'service_import_batches.id', 'service_master_staging.id',
];
let cached = null, cachedAt = 0;
async function masterSchemaReady(conn) {
  if (cached === true) return true; // once installed it does not disappear
  if (cached === false && Date.now() - cachedAt < 60000) return false;
  const [rows] = await conn.query(`SELECT CONCAT(TABLE_NAME,'.',COLUMN_NAME) AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND CONCAT(TABLE_NAME,'.',COLUMN_NAME) IN (?)`, [REQUIRED]);
  cached = rows.length === REQUIRED.length; cachedAt = Date.now();
  return cached;
}
function resetMasterSchemaCache() { cached = null; cachedAt = 0; }
module.exports = { masterSchemaReady, resetMasterSchemaCache };
