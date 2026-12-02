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

/**
 * SQL condition for a service a customer may see or buy: active, published (once the
 * Service Master columns exist) and in an active category. Existing services were
 * migrated as 'published', so legacy catalogue behaviour is unchanged; only drafts
 * and archived services drop out. `alias` is a trusted table alias, never input.
 */
async function liveServiceSql(conn, alias) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('invalid alias');
  const published = await masterSchemaReady(conn) ? ` AND ${alias}.publication_status = 'published'` : '';
  return `${alias}.status = 1${published} AND ${alias}.category_id IN (SELECT live_c.id FROM service_categories live_c WHERE live_c.status = 1)`;
}
module.exports = { masterSchemaReady, resetMasterSchemaCache, liveServiceSql };
