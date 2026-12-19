const db = require("../../../../config/database");

// Customer queries name their columns explicitly and never select vendor_cost or
// vendor_cost_note, so commercial values cannot leak through a customer response.
const CUSTOMER_COLUMNS =
  "CAST(p.id AS CHAR) id,CAST(p.provider_id AS CHAR) provider_id,p.service_code,p.service_name,p.price_role,p.pricing_type,p.unit,p.standard_price,p.standard_min,p.standard_max,p.rp_price_mode,p.rp_price,p.rp_min,p.rp_max,p.rp_discount_percent,p.can_redeem_reward,p.redemption_type,p.redemption_value,p.max_redemption_amount,p.remarks,p.version";
const LIVE = "p.is_active=1 AND p.is_published=1 AND (p.effective_from IS NULL OR p.effective_from<=NOW()) AND (p.effective_to IS NULL OR p.effective_to>NOW())";
const ADMIN_COLUMNS =
  `${CUSTOMER_COLUMNS},p.vendor_cost,p.vendor_cost_note,p.is_active,p.is_published,p.effective_from,p.effective_to,p.published_at,p.published_by,p.created_by,p.updated_by,p.created_at,p.updated_at,ep.name provider_name`;

exports.db = db;
const placeholders = (values) => values.map(() => "?").join(",");

// ---- schema readiness (staged rollout: enquiries keep working before the migration) ----
let ready = null;
let checkedAt = 0;
exports.schemaReady = async (conn = db) => {
  if (ready === true || (ready === false && Date.now() - checkedAt < 60_000)) return ready;
  const [[row]] = await conn.query(
    "SELECT (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history')) tables_found, (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND ((table_name='essential_clean_restoration_enquiry_items' AND column_name='pricing_snapshot') OR (table_name='essential_clean_restoration_enquiries' AND column_name='pricing_summary_snapshot'))) columns_found",
  );
  ready = Number(row.tables_found) === 3 && Number(row.columns_found) === 2;
  checkedAt = Date.now();
  return ready;
};
exports.resetSchemaCache = () => { ready = null; checkedAt = 0; };

// ---- customer reads ----
/** Published, live options for categories, optionally for one provider. */
exports.liveOptions = async (categoryIds, providerId = null, conn = db) => {
  if (!categoryIds.length) return [];
  const [rows] = await conn.execute(
    `SELECT ${CUSTOMER_COLUMNS},CAST(m.category_id AS CHAR) category_id,m.treatment_code,m.is_default,m.sort_order,ep.name provider_name
     FROM essential_clean_restoration_service_pricing_categories m
     JOIN essential_clean_restoration_service_pricing p ON p.id=m.pricing_id AND p.provider_id=m.provider_id
     JOIN essential_clean_restoration_providers ep ON ep.id=p.provider_id AND ep.is_active=1
     JOIN essential_clean_restoration_provider_categories pc ON pc.provider_id=m.provider_id AND pc.category_id=m.category_id
     WHERE m.category_id IN (${placeholders(categoryIds)}) AND ${LIVE}${providerId ? " AND p.provider_id=?" : ""}
     ORDER BY m.category_id,FIELD(p.price_role,'BASE','ADD_ON'),m.sort_order,p.id`,
    providerId ? [...categoryIds, providerId] : categoryIds,
  );
  return rows;
};

/** Live order-level fee (pickup & delivery) for a provider. */
exports.liveFee = async (providerId, conn = db) => {
  const [rows] = await conn.execute(
    `SELECT ${CUSTOMER_COLUMNS} FROM essential_clean_restoration_service_pricing p WHERE p.provider_id=? AND p.service_code=? AND p.price_role='FEE' AND ${LIVE}`,
    [providerId, "PICKUP_DELIVERY"],
  );
  return rows[0] || null;
};

/** Categories (of the given set) that an active provider offers, with active type. */
exports.offeredCategories = async (providerId, categoryIds) => {
  if (!categoryIds.length) return [];
  const [rows] = await db.execute(
    `SELECT CAST(c.id AS CHAR) id,c.name,CAST(c.service_type_id AS CHAR) serviceTypeId FROM essential_clean_restoration_provider_categories pc
     JOIN essential_clean_restoration_providers p ON p.id=pc.provider_id AND p.is_active=1
     JOIN essential_clean_restoration_categories c ON c.id=pc.category_id AND c.is_active=1
     JOIN essential_clean_restoration_service_types t ON t.id=c.service_type_id AND t.is_active=1
     WHERE pc.provider_id=? AND pc.category_id IN (${placeholders(categoryIds)})`,
    [providerId, ...categoryIds],
  );
  return rows;
};

/** Read-only wallet balance. A missing wallet row means 0; nothing is created or locked. */
exports.walletBalance = async (userId, conn = db) => {
  const [rows] = await conn.execute("SELECT balance FROM customer_wallet WHERE user_id=?", [userId]);
  return rows[0]?.balance ?? 0;
};

// ---- admin ----
exports.adminList = async ({ providerId, search, serviceTypeId, pricingType, active, published, limit, offset }) => {
  const where = [], args = [];
  if (providerId) { where.push("p.provider_id=?"); args.push(providerId); }
  if (search) { where.push("(p.service_name LIKE ? OR p.service_code LIKE ?)"); const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`; args.push(like, like); }
  if (serviceTypeId) { where.push("EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_categories m JOIN essential_clean_restoration_categories c ON c.id=m.category_id WHERE m.pricing_id=p.id AND c.service_type_id=?)"); args.push(serviceTypeId); }
  if (pricingType) { where.push("p.pricing_type=?"); args.push(pricingType); }
  if (active !== undefined) { where.push("p.is_active=?"); args.push(active ? 1 : 0); }
  if (published !== undefined) { where.push("p.is_published=?"); args.push(published ? 1 : 0); }
  const clause = where.length ? ` WHERE ${where.join(" AND ")}` : "";
  const [[count]] = await db.execute(`SELECT COUNT(*) total FROM essential_clean_restoration_service_pricing p${clause}`, args);
  const [rows] = await db.query(
    `SELECT ${ADMIN_COLUMNS} FROM essential_clean_restoration_service_pricing p JOIN essential_clean_restoration_providers ep ON ep.id=p.provider_id${clause}
     ORDER BY ep.name,FIELD(p.price_role,'BASE','ADD_ON','FEE'),p.service_name,p.id LIMIT ? OFFSET ?`,
    [...args, limit, offset],
  );
  return { total: Number(count.total), rows };
};

exports.mappingsFor = async (pricingIds, conn = db) => {
  if (!pricingIds.length) return [];
  const [rows] = await conn.query(
    `SELECT CAST(m.pricing_id AS CHAR) pricing_id,CAST(m.category_id AS CHAR) category_id,m.treatment_code,m.is_default,m.sort_order,c.name category_name,c.code category_code,CAST(t.id AS CHAR) service_type_id,t.code service_type_code,t.name service_type_name
     FROM essential_clean_restoration_service_pricing_categories m JOIN essential_clean_restoration_categories c ON c.id=m.category_id JOIN essential_clean_restoration_service_types t ON t.id=c.service_type_id
     WHERE m.pricing_id IN (?) ORDER BY t.sort_order,c.sort_order,c.id`,
    [pricingIds],
  );
  return rows;
};

exports.adminGet = async (id, conn = db, lock = false) => {
  const [rows] = await conn.execute(
    `SELECT ${ADMIN_COLUMNS} FROM essential_clean_restoration_service_pricing p JOIN essential_clean_restoration_providers ep ON ep.id=p.provider_id WHERE p.id=?${lock ? " FOR UPDATE" : ""}`,
    [id],
  );
  return rows[0] || null;
};

exports.history = async (id) => {
  const [rows] = await db.execute(
    "SELECT CAST(h.id AS CHAR) id,h.version,h.action,h.snapshot,h.changed_at changedAt,e.name changedBy FROM essential_clean_restoration_service_pricing_history h LEFT JOIN eusers e ON e.user_id=h.changed_by WHERE h.pricing_id=? ORDER BY h.id DESC LIMIT 25",
    [id],
  );
  return rows;
};

/** Admin modal options: providers, types, the provider's categories and their treatment options. */
exports.adminCatalogue = async () => {
  const [providers] = await db.execute("SELECT CAST(id AS CHAR) id,code,name,is_active isActive FROM essential_clean_restoration_providers ORDER BY name,id");
  const [types] = await db.execute("SELECT CAST(id AS CHAR) id,code,name FROM essential_clean_restoration_service_types WHERE is_active=1 ORDER BY sort_order,id");
  const [categories] = await db.execute(
    `SELECT CAST(pc.provider_id AS CHAR) providerId,CAST(c.id AS CHAR) id,c.code,c.name,CAST(t.id AS CHAR) serviceTypeId,t.name serviceTypeName,
       (SELECT f.options_json FROM essential_clean_restoration_category_fields f WHERE f.category_id=c.id AND f.is_active=1 AND (f.field_group='TREATMENT' OR f.field_key='treatment') ORDER BY f.sort_order LIMIT 1) treatments
     FROM essential_clean_restoration_provider_categories pc JOIN essential_clean_restoration_categories c ON c.id=pc.category_id JOIN essential_clean_restoration_service_types t ON t.id=c.service_type_id
     WHERE c.is_active=1 AND t.is_active=1 ORDER BY t.sort_order,c.sort_order,c.id`,
  );
  return { providers, types, categories };
};

exports.providerExists = async (providerId, conn = db) => {
  const [rows] = await conn.execute("SELECT id FROM essential_clean_restoration_providers WHERE id=?", [providerId]);
  return rows.length > 0;
};

/** Defaults that other BASE prices already hold on these categories. */
exports.conflictingDefaults = async (conn, providerId, categoryIds, exceptPricingId) => {
  if (!categoryIds.length) return [];
  const [rows] = await conn.query(
    `SELECT CAST(m.category_id AS CHAR) category_id,p.service_name FROM essential_clean_restoration_service_pricing_categories m JOIN essential_clean_restoration_service_pricing p ON p.id=m.pricing_id
     WHERE m.provider_id=? AND m.is_default=1 AND p.price_role='BASE' AND p.is_active=1 AND m.category_id IN (?)${exceptPricingId ? " AND p.id<>?" : ""}`,
    exceptPricingId ? [providerId, categoryIds, exceptPricingId] : [providerId, categoryIds],
  );
  return rows;
};

const WRITE_COLUMNS = [
  "service_code", "service_name", "price_role", "pricing_type", "unit", "standard_price", "standard_min", "standard_max",
  "vendor_cost", "vendor_cost_note", "rp_price_mode", "rp_price", "rp_min", "rp_max", "rp_discount_percent", "can_redeem_reward",
  "redemption_type", "redemption_value", "max_redemption_amount", "remarks", "is_active", "effective_from", "effective_to",
];
exports.WRITE_COLUMNS = WRITE_COLUMNS;

exports.insert = async (conn, providerId, values, staffId) => {
  const columns = WRITE_COLUMNS.filter((column) => values[column] !== undefined);
  const [result] = await conn.execute(
    `INSERT INTO essential_clean_restoration_service_pricing (provider_id,${columns.join(",")},created_by,updated_by) VALUES (?,${placeholders(columns)},?,?)`,
    [providerId, ...columns.map((column) => values[column]), staffId, staffId],
  );
  return String(result.insertId);
};

exports.update = async (conn, id, values, staffId) => {
  const columns = WRITE_COLUMNS.filter((column) => values[column] !== undefined);
  await conn.execute(
    `UPDATE essential_clean_restoration_service_pricing SET ${columns.map((column) => `${column}=?`).join(",")}${columns.length ? "," : ""}version=version+1,updated_by=? WHERE id=?`,
    [...columns.map((column) => values[column]), staffId, id],
  );
};

exports.setFlags = async (conn, id, { is_published, is_active }, staffId) => {
  const sets = [], args = [];
  if (is_published !== undefined) {
    sets.push("is_published=?", "published_at=IF(?=1,NOW(),published_at)", "published_by=IF(?=1,?,published_by)");
    args.push(is_published, is_published, is_published, staffId);
  }
  if (is_active !== undefined) { sets.push("is_active=?"); args.push(is_active); }
  await conn.execute(`UPDATE essential_clean_restoration_service_pricing SET ${sets.join(",")},version=version+1,updated_by=? WHERE id=?`, [...args, staffId, id]);
};

exports.replaceMappings = async (conn, pricingId, providerId, mappings) => {
  // Mapping rows are configuration (not history): the history table keeps every prior set.
  await conn.execute("DELETE FROM essential_clean_restoration_service_pricing_categories WHERE pricing_id=?", [pricingId]);
  for (const [index, mapping] of mappings.entries()) {
    await conn.execute(
      "INSERT INTO essential_clean_restoration_service_pricing_categories (pricing_id,provider_id,category_id,treatment_code,is_default,sort_order) VALUES (?,?,?,?,?,?)",
      [pricingId, providerId, mapping.categoryId, mapping.treatmentCode, mapping.isDefault ? 1 : 0, index],
    );
  }
};

exports.offeringPairs = async (conn, providerId, categoryIds) => {
  if (!categoryIds.length) return [];
  const [rows] = await conn.query(
    `SELECT CAST(pc.category_id AS CHAR) id,CAST(c.service_type_id AS CHAR) serviceTypeId,(SELECT f.options_json FROM essential_clean_restoration_category_fields f WHERE f.category_id=pc.category_id AND f.is_active=1 AND (f.field_group='TREATMENT' OR f.field_key='treatment') ORDER BY f.sort_order LIMIT 1) treatments
     FROM essential_clean_restoration_provider_categories pc JOIN essential_clean_restoration_categories c ON c.id=pc.category_id AND c.is_active=1 JOIN essential_clean_restoration_service_types t ON t.id=c.service_type_id AND t.is_active=1 WHERE pc.provider_id=? AND pc.category_id IN (?) FOR UPDATE`,
    [providerId, categoryIds],
  );
  return rows;
};

exports.recordHistory = async (conn, pricingId, action, staffId) => {
  const row = await exports.adminGet(pricingId, conn);
  const mappings = await exports.mappingsFor([pricingId], conn);
  await conn.execute(
    "INSERT INTO essential_clean_restoration_service_pricing_history (pricing_id,version,action,snapshot,changed_by) VALUES (?,?,?,?,?)",
    [pricingId, row.version, action, JSON.stringify({ ...row, mappings }), staffId],
  );
  return row;
};
