const { readinessSchemaReady } = require('./serviceReadinessSchema');

const parse = value => {
  if (value == null || typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return null; }
};

function appliesToVariant(doc, variantId, customIds = []) {
  const scope = parse(doc.applies_to_variant_ids);
  if (customIds.map(Number).includes(Number(variantId)) && !Array.isArray(scope)) return false;
  return !Array.isArray(scope) || !scope.length || scope.map(Number).includes(Number(variantId));
}

async function customVariantIds(conn, serviceId) {
  if (!(await readinessSchemaReady(conn))) return [];
  const [[row]] = await conn.query(`SELECT definition FROM service_document_versions
    WHERE service_id=? AND state='published' ORDER BY version_no DESC LIMIT 1`, [serviceId]);
  const ids = parse(row?.definition)?.custom_variant_ids;
  return Array.isArray(ids) ? [...new Set(ids.map(Number).filter(id => Number.isInteger(id) && id > 0))] : [];
}

module.exports = { customVariantIds, appliesToVariant };
