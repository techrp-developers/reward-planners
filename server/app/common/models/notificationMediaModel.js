const db = require("../../../config/database");
const { getPublicUrl } = require("../../../utils/publicUrl");
const ContentZoneModel = require("../../../models/contentZoneModel");
const CampaignModel = require("../../../models/campaignModel");

// CMS banners whose landing lists products (the app's CampaignProducts screen).
const PROMO_ZONES = ["offers_banner", "promotional_banner", "brand_promotional_banner"];
// Candidate offer campaigns; each is then checked with the same product query
// the app's landing uses (flash sales add their own window and stock rules).
const OFFER_CAMPAIGN_ACTIVE = `c.status = 'active'
  AND (c.start_at IS NULL OR c.start_at <= NOW()) AND (c.end_at IS NULL OR c.end_at >= NOW())
  AND EXISTS (SELECT 1 FROM campaign_items ci WHERE ci.campaign_id = c.campaign_id)`;

async function offerCampaignProductCount(campaignId) {
  return (await CampaignModel.getCampaignProducts(campaignId)).length;
}

// Same rules the shop uses before a product is shown to employees.
const PRODUCT_LISTED = "p.status = 'approved' AND p.is_visible = 1 AND p.is_deleted = 0";
const UTC = (column) => `CONVERT_TZ(${column}, @@session.time_zone, '+00:00')`;

// Non-grouped columns are wrapped in MAX() so the query is valid under
// ONLY_FULL_GROUP_BY (MariaDB does not infer functional dependencies).
const productSelect = `
  SELECT p.product_id, MAX(p.product_name) AS product_name, MAX(p.brand_name) AS brand_name,
         MAX(p.category_id) AS category_id, MAX(c.category_name) AS category_name,
         MAX(img.image_url) AS image_url,
         MIN(CASE WHEN v.is_visible = 1 THEN v.sale_price END) AS price_from,
         MIN(CASE WHEN v.is_visible = 1 THEN v.mrp END) AS mrp_from,
         SUM(CASE WHEN v.is_visible = 1 THEN GREATEST(v.stock, 0) ELSE 0 END) AS stock
  FROM eproducts p
  LEFT JOIN categories c ON c.category_id = p.category_id
  LEFT JOIN product_variants v ON v.product_id = p.product_id
  LEFT JOIN (
    SELECT pi.product_id, MIN(pi.image_url) AS image_url
    FROM product_images pi
    JOIN (SELECT product_id, MIN(sort_order) AS first_sort FROM product_images GROUP BY product_id) f
      ON f.product_id = pi.product_id AND f.first_sort = pi.sort_order
    GROUP BY pi.product_id
  ) img ON img.product_id = p.product_id
`;

function serializeProduct(row) {
  const stock = Number(row.stock || 0);
  return {
    product_id: row.product_id,
    product_name: String(row.product_name || "").trim(),
    brand_name: row.brand_name ? String(row.brand_name).trim() : null,
    category_id: row.category_id,
    category_name: row.category_name,
    image_url: getPublicUrl(row.image_url),
    price_from: row.price_from == null ? null : Number(row.price_from),
    mrp_from: row.mrp_from == null ? null : Number(row.mrp_from),
    stock,
    available: stock > 0 && row.price_from != null,
  };
}

function hydrateMedia(row) {
  return row && {
    media_id: row.media_id,
    source: row.source,
    source_ref_id: row.source_ref_id,
    label: row.label,
    language: row.language,
    public_url: row.public_url,
    mime_type: row.mime_type,
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    status: row.status,
    created_by: row.created_by,
    created_by_name: row.created_by_name || null,
    created_at: row.created_at,
  };
}

class NotificationMediaModel {
  /* ---------------- catalog (read-only, existing tables) ---------------- */

  async searchProducts({ search = "", categoryId = null, limit = 24 } = {}) {
    const where = [PRODUCT_LISTED];
    const params = [];
    if (search) { where.push("(p.product_name LIKE ? OR p.brand_name LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
    if (categoryId) { where.push("p.category_id = ?"); params.push(categoryId); }
    const [rows] = await db.query(
      `${productSelect} WHERE ${where.join(" AND ")} GROUP BY p.product_id ORDER BY p.product_name LIMIT ?`,
      [...params, Math.min(Number(limit) || 24, 50)],
    );
    return rows.map(serializeProduct);
  }

  /** Current state of specific products; missing/unlisted ids are omitted. */
  async productsByIds(ids) {
    if (!ids.length) return [];
    const [rows] = await db.query(
      `${productSelect} WHERE ${PRODUCT_LISTED} AND p.product_id IN (${ids.map(() => "?").join(",")}) GROUP BY p.product_id`,
      ids,
    );
    return rows.map(serializeProduct);
  }

  async listCategories() {
    const [rows] = await db.query(
      `SELECT category_id, category_name, cover_image FROM categories
       WHERE status = 1 AND is_visible_in_ui = 1 ORDER BY category_name`,
    );
    return rows.map((row) => ({ ...row, cover_image: getPublicUrl(row.cover_image) }));
  }

  async listServices({ search = "" } = {}) {
    const where = ["s.status = 1"];
    const params = [];
    if (search) { where.push("s.name LIKE ?"); params.push(`%${search}%`); }
    const [rows] = await db.query(
      `SELECT s.id AS service_id, s.name, s.price, s.service_image, sc.name AS category_name, s.category_id
       FROM services s LEFT JOIN service_categories sc ON sc.id = s.category_id
       WHERE ${where.join(" AND ")} ORDER BY s.sort_order, s.name LIMIT 50`,
      params,
    );
    return rows.map((row) => ({ ...row, price: row.price == null ? null : Number(row.price), service_image: getPublicUrl(row.service_image) }));
  }

  async listServiceCategories() {
    const [rows] = await db.query("SELECT id AS category_id, name FROM service_categories WHERE status = 1 ORDER BY name");
    return rows;
  }

  async listServiceBanners() {
    const [rows] = await db.query(
      "SELECT id AS banner_id, title, subtitle, image_url FROM service_banners WHERE is_active = 1 ORDER BY sort_order, id",
    );
    return rows.map((row) => ({ ...row, image_url: getPublicUrl(row.image_url) }));
  }

  async listOfferCampaigns({ all = false } = {}) {
    const [rows] = await db.query(
      `SELECT c.campaign_id, c.title, c.campaign_type, c.banner_image, c.end_at
       FROM campaigns c WHERE ${OFFER_CAMPAIGN_ACTIVE} ORDER BY c.display_order, c.campaign_id DESC ${all ? "" : "LIMIT 100"}`,
    );
    const counted = await Promise.all(rows.map(async (row) => ({
      ...row, banner_image: getPublicUrl(row.banner_image), product_count: await offerCampaignProductCount(row.campaign_id),
    })));
    return counted.filter((row) => row.product_count > 0);
  }

  async listPromotionalBanners() {
    const { entries } = await ContentZoneModel.getEntries({ module: "product", status: "active", pageSize: 100 });
    return entries.filter((entry) => PROMO_ZONES.includes(entry.zone)).map((entry) => ({
      content_id: entry.content_id, title: entry.title, zone: entry.zone, end_at: entry.end_at,
      image_url: entry.image_url ? getPublicUrl(entry.image_url) : null,
    }));
  }

  /**
   * Every item a campaign may open today, per destination entity, as { id, name }:
   * the bulk sheet's dropdowns and its import check. Same rules as entityStatus.
   */
  async bulkCatalog() {
    const [products] = await db.query(
      `SELECT p.product_id AS id, p.product_name AS name FROM eproducts p WHERE ${PRODUCT_LISTED}
       AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.product_id AND v.is_visible = 1 AND v.stock > 0)
       AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.product_id AND v.is_visible = 1 AND v.sale_price IS NOT NULL)
       ORDER BY p.product_name, p.product_id`,
    );
    const [services] = await db.query("SELECT id, name FROM services WHERE status = 1 ORDER BY name, id");
    const serviceCategories = (await this.listServiceCategories()).map((row) => ({ id: row.category_id, name: row.name }));
    const categories = (await this.listCategories()).map((row) => ({ id: row.category_id, name: row.category_name }));
    const offers = (await this.listOfferCampaigns({ all: true })).map((row) => ({ id: row.campaign_id, name: row.title }));
    const banners = [];
    for (let page = 1; ; page++) {
      const { entries, total } = await ContentZoneModel.getEntries({ module: "product", status: "active", pageSize: 100, page });
      for (const entry of entries) {
        if (PROMO_ZONES.includes(entry.zone)) banners.push({ id: entry.content_id, name: entry.title });
      }
      if (page * 100 >= total) break;
    }
    const clean = (rows) => rows.map((row) => ({ id: Number(row.id), name: String(row.name || "").trim() || `#${row.id}` }));
    return { service_category: clean(serviceCategories), product: clean(products), category: clean(categories), service: clean(services), offer_campaign: clean(offers), promo_content: clean(banners) };
  }

  /** Names of catalog items whatever their status (exports of old campaigns): Map id -> { name, active }. */
  async catalogNames(entity, ids) {
    const unique = [...new Set(ids.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (!unique.length) return new Map();
    const marks = unique.map(() => "?").join(",");
    const queries = {
      service_category: `SELECT id, name, status AS active FROM service_categories WHERE id IN (${marks})`,
      promo_content: `SELECT content_id AS id, title AS name FROM content_zone_entries WHERE content_id IN (${marks})`,
      product: `SELECT product_id AS id, product_name AS name, (status = 'approved' AND is_visible = 1 AND is_deleted = 0) AS active FROM eproducts WHERE product_id IN (${marks})`,
      category: `SELECT category_id AS id, category_name AS name, (status = 1 AND is_visible_in_ui = 1) AS active FROM categories WHERE category_id IN (${marks})`,
      service: `SELECT id, name, (status = 1) AS active FROM services WHERE id IN (${marks})`,
      offer_campaign: `SELECT campaign_id AS id, title AS name, (status = 'active') AS active FROM campaigns WHERE campaign_id IN (${marks})`,
    };
    if (!queries[entity]) return new Map();
    const [rows] = await db.query(queries[entity], unique);
    return new Map(rows.map((row) => [Number(row.id), { name: row.name, active: Boolean(Number(row.active)) }]));
  }

  /**
   * Does the destination entity exist and may it be promoted right now?
   * `label` names it for the CRM and the landing title; `bannerUrl` is its own
   * banner, used when the campaign has no image.
   */
  async entityStatus(entity, id, productIds = []) {
    if (entity === "product" || entity === "product_list") {
      const ids = entity === "product" ? [Number(id)] : productIds;
      const found = await this.productsByIds(ids);
      const available = found.filter((product) => product.available);
      return {
        ok: available.length > 0 && (entity === "product_list" || available.length === 1),
        label: entity === "product" ? found[0]?.product_name || null : null,
        products: found,
        missing: ids.filter((pid) => !found.some((product) => Number(product.product_id) === Number(pid))),
        unavailable: found.filter((product) => !product.available).map((product) => product.product_id),
      };
    }
    if (entity === "category") {
      const [[row]] = await db.query("SELECT category_name FROM categories WHERE category_id = ? AND status = 1 AND is_visible_in_ui = 1", [id]);
      return { ok: Boolean(row), label: row?.category_name || null };
    }
    if (entity === "service") {
      const [[row]] = await db.query("SELECT name FROM services WHERE id = ? AND status = 1", [id]);
      return { ok: Boolean(row), label: row?.name || null };
    }
    if (entity === "service_category") {
      const [[row]] = await db.query("SELECT 1 AS ok FROM service_categories WHERE id = ? AND status = 1", [id]);
      return { ok: Boolean(row) };
    }
    if (entity === "offer_campaign") {
      const [[row]] = await db.query(`SELECT c.title, c.banner_image FROM campaigns c WHERE c.campaign_id = ? AND ${OFFER_CAMPAIGN_ACTIVE}`, [id]);
      const ok = Boolean(row) && (await offerCampaignProductCount(id)) > 0;
      return { ok, label: row?.title || null, bannerUrl: ok && row.banner_image ? getPublicUrl(row.banner_image) : null };
    }
    if (entity === "promo_content") {
      const entry = await ContentZoneModel.getEntryById(id).catch((error) => {
        if (error.statusCode === 404) return null;
        throw error;
      });
      const ok = Boolean(entry) && entry.status === "active" && entry.module === "product" && PROMO_ZONES.includes(entry.zone);
      return { ok, label: entry?.title || null, bannerUrl: ok && entry.image_url ? getPublicUrl(entry.image_url) : null };
    }
    if (entity === "published_quiz") {
      const [[row]] = await db.query("SELECT COUNT(*) AS total FROM quiz_questions WHERE active = 1 AND schedule_id IS NULL");
      return { ok: Number(row?.total || 0) > 0 };
    }
    return { ok: true };
  }

  /** Raw catalog image path for importing into the notification library. */
  async sourceImage(source, id) {
    const queries = {
      product: ["SELECT image_url AS path FROM product_images WHERE product_id = ? ORDER BY sort_order, image_id LIMIT 1", "product"],
      service: ["SELECT service_image AS path FROM services WHERE id = ? AND status = 1", "service"],
      service_banner: ["SELECT image_url AS path FROM service_banners WHERE id = ? AND is_active = 1", "service banner"],
      category: ["SELECT cover_image AS path FROM categories WHERE category_id = ? AND status = 1", "category"],
    };
    const entry = queries[source];
    if (!entry) return null;
    if (source === "product") {
      const [product] = await this.productsByIds([Number(id)]);
      if (!product) return null; // never import images of unlisted products
    }
    const [[row]] = await db.query(entry[0], [id]);
    return row?.path ? getPublicUrl(row.path) : null;
  }

  /* ---------------- notification media library ---------------- */

  async insertMedia(values, actor) {
    const [result] = await db.query(
      `INSERT INTO notification_media
       (source, source_ref_id, label, language, storage_key, public_url, mime_type, width, height, bytes, created_by, created_by_role)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [values.source, values.source_ref_id || null, values.label || null, values.language || null, values.storage_key, values.public_url,
        values.mime_type, values.width, values.height, values.bytes, actor.user_id, actor.role],
    );
    return this.findById(result.insertId);
  }

  async findById(mediaId) {
    const [[row]] = await db.query(
      `SELECT m.*, ${UTC("m.created_at")} AS created_at, eu.name AS created_by_name
       FROM notification_media m LEFT JOIN eusers eu ON eu.user_id = m.created_by WHERE m.media_id = ?`,
      [mediaId],
    );
    return hydrateMedia(row);
  }

  async findActiveByIds(ids) {
    const unique = [...new Set(ids.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (!unique.length) return [];
    const [rows] = await db.query(
      `SELECT m.*, ${UTC("m.created_at")} AS created_at FROM notification_media m
       WHERE m.status = 'active' AND m.media_id IN (${unique.map(() => "?").join(",")})`,
      unique,
    );
    return rows.map(hydrateMedia);
  }

  async listMedia({ source = null, language = null, page = 1, limit = 24 } = {}) {
    const where = ["m.status = 'active'"];
    const params = [];
    if (source) { where.push("m.source = ?"); params.push(source); }
    if (language === "neutral") where.push("m.language IS NULL");
    else if (language) { where.push("m.language = ?"); params.push(language); }
    const size = Math.min(Number(limit) || 24, 60);
    const offset = (Math.max(Number(page) || 1, 1) - 1) * size;
    const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM notification_media m WHERE ${where.join(" AND ")}`, params);
    const [rows] = await db.query(
      `SELECT m.*, ${UTC("m.created_at")} AS created_at, eu.name AS created_by_name
       FROM notification_media m LEFT JOIN eusers eu ON eu.user_id = m.created_by
       WHERE ${where.join(" AND ")} ORDER BY m.media_id DESC LIMIT ? OFFSET ?`,
      [...params, size, offset],
    );
    return { total: Number(total), rows: rows.map(hydrateMedia) };
  }

  async archiveMedia(mediaId) {
    const [result] = await db.query("UPDATE notification_media SET status = 'archived' WHERE media_id = ? AND status = 'active'", [mediaId]);
    return result.affectedRows === 1;
  }
}

module.exports = new NotificationMediaModel();
