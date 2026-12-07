const db = require("../../../../config/database");
const { liveServiceSql } = require("../utils/serviceMasterSchema");
const live = (alias) => liveServiceSql(db, alias);

// helper function
const CDN_BASE_URL = "https://cdn.rewardplanners.com";
function getPublicUrl(path, updatedAt) {
  if (!path) return null;
  const version = updatedAt ? `?v=${encodeURIComponent(updatedAt)}` : "";
  return `${CDN_BASE_URL}/${path}${version}`;
}

// Count once per returned service, even when it appears in several sections
// or has multiple variants tied at the minimum price.
async function attachHomeReviewCounts(rows) {
  if (!rows.length) return;
  const ids = [...new Set(rows.map(row => row.service_id))];
  const [counts] = await db.execute(`
    SELECT so.service_id, COUNT(*) AS review_count
    FROM service_orders so
    JOIN service_feedback sf ON sf.service_order_id = so.id
    WHERE so.service_id IN (${ids.map(() => "?").join(",")})
    GROUP BY so.service_id`, ids);
  const byService = new Map(counts.map(row => [String(row.service_id), row.review_count]));
  for (const row of rows) row.review_count = byService.get(String(row.service_id)) || 0;
}

let homeSchema = null;
async function homeSchemaReady() {
  if (homeSchema === true) return true;
  const [rows] = await db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='service_home_section_items' AND COLUMN_NAME IN ('is_active','start_at','end_at')) OR (TABLE_NAME='service_home_sections' AND COLUMN_NAME IN ('start_at','end_at')) OR (TABLE_NAME='service_banners' AND COLUMN_NAME IN ('publication_status','start_at','end_at')))");
  homeSchema = Number(rows[0].n) === 8;
  return homeSchema;
}

class ServiceModel {
  async create(data) {
    const sql = `
      INSERT INTO services
      (category_id, name, description, price, estimated_days, status,service_image)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `;

    const params = [
      data.category_id,
      data.name,
      data.description || null,
      data.price,
      data.estimated_days || null,
      data.status ?? 1,
      data.service_image,
    ];

    const [result] = await db.execute(sql, params);
    return result.insertId;
  }

  async findAll(filters = {}) {
    let sql = `
      SELECT 
        s.*,
        c.name AS category_name,
        (
          SELECT COUNT(*)
          FROM service_feedback sf
          JOIN service_orders so ON so.id = sf.service_order_id
          WHERE so.service_id = s.id
        ) AS review_count
      FROM services s
      JOIN service_categories c ON c.id = s.category_id
      WHERE ${await live("s")}
    `;

    const params = [];

    // category filter
    if (filters.category_id) {
      sql += ` AND s.category_id = ?`;
      params.push(filters.category_id);
    }

    //  SEARCH FILTER
    if (filters.search) {
      sql += ` AND (
      s.name LIKE ? 
      OR s.description LIKE ?
    )`;
      params.push(`%${filters.search}%`, `%${filters.search}%`);
    }

    //  Sorting
    sql += ` ORDER BY s.created_at DESC`;

    //  Pagination
    if (filters.limit) {
      sql += ` LIMIT ? OFFSET ?`;
      params.push(filters.limit, filters.offset || 0);
    }

    const [rows] = await db.execute(sql, params);

    return rows.map((service) => ({
      ...service,
      rating: Number(service.rating || 0),
      review_count: Number(service.review_count || 0),
      service_image: getPublicUrl(service.service_image, service.updated_at),
    }));
  }

  // Customer-facing lookup: null unless the service is active, published and in an
  // active category. Admin edits keep using findById.
  async findLiveById(id) {
    const [[row]] = await db.execute(`SELECT id FROM services WHERE id = ? AND ${await live("services")}`, [id]);
    return row ? this.findById(id) : null;
  }

  async findById(id) {
    const [rows] = await db.execute(
      `
      SELECT
        s.*,
        c.name AS category_name,
        (
          SELECT COUNT(*)
          FROM service_feedback sf
          JOIN service_orders so ON so.id = sf.service_order_id
          WHERE so.service_id = s.id
        ) AS review_count
      FROM services s
      JOIN service_categories c ON c.id = s.category_id
      WHERE s.id = ?
      `,
      [id],
    );
    const service = rows[0];

    if (!service) return null;

    return {
      ...service,
      rating: Number(service.rating || 0),
      review_count: Number(service.review_count || 0),
      service_image: getPublicUrl(service.service_image, service.updated_at),
    };
  }

  async update(id, data) {
    const sql = `
      UPDATE services
      SET
        category_id = ?,
        name = ?,
        description = ?,
        price = ?,
        estimated_days = ?,
        status = ?,
        service_image = ?
      WHERE id = ?
    `;

    const params = [
      data.category_id,
      data.name,
      data.description || null,
      data.price,
      data.estimated_days || null,
      data.status ?? 1,
      data.service_image || null,
      id,
    ];

    const [result] = await db.execute(sql, params);
    return result.affectedRows;
  }

  async updateImage(id, imagePath) {
    const [result] = await db.execute(
      `UPDATE services SET service_image = ? WHERE id = ?`,
      [imagePath, id],
    );
    return result.affectedRows;
  }

  async delete(id) {
    // Soft delete
    const [result] = await db.execute(
      `UPDATE services SET status = 0 WHERE id = ?`,
      [id],
    );
    return result.affectedRows;
  }

  // By category Id search
  async findByCategoryId(categoryId) {
    const [rows] = await db.execute(
      `
    SELECT
      id,
      name,
      description,
      price,
      estimated_days,
      rating,
      (
        SELECT COUNT(*)
        FROM service_feedback sf
        JOIN service_orders so ON so.id = sf.service_order_id
        WHERE so.service_id = services.id
      ) AS review_count,
      service_image,
      updated_at
    FROM services
    WHERE category_id = ? AND ${await live("services")}
    ORDER BY sort_order ASC
    `,
      [categoryId],
    );

    return rows.map((service) => ({
      ...service,
      rating: Number(service.rating || 0),
      review_count: Number(service.review_count || 0),
      service_image: getPublicUrl(service.service_image, service.updated_at),
    }));
  }

  async findBasicById(id) {
    const [rows] = await db.execute(
      `SELECT
        id,
        name,
        description,
        rating,
        (
          SELECT COUNT(*)
          FROM service_feedback sf
          JOIN service_orders so ON so.id = sf.service_order_id
          WHERE so.service_id = services.id
        ) AS review_count,
        service_image,
        updated_at
     FROM services
     WHERE id = ? AND ${await live("services")}`,
      [id],
    );

    const service = rows[0];

    if (!service) return null;

    return {
      ...service,
      rating: Number(service.rating || 0),
      review_count: Number(service.review_count || 0),
      service_image: getPublicUrl(service.service_image, service.updated_at),
    };
  }

  // Get home sections
  async getHomeSections() {
    // Home Screen Management (migration 20261202_01) adds item/section activity,
    // schedules and banner publication. Until it is installed nothing changes.
    const managed = await homeSchemaReady();
    const sectionWindow = managed ? " AND (start_at IS NULL OR start_at <= NOW()) AND (end_at IS NULL OR end_at >= NOW())" : "";
    const itemWindow = managed ? " AND shsi.is_active = 1 AND (shsi.start_at IS NULL OR shsi.start_at <= NOW()) AND (shsi.end_at IS NULL OR shsi.end_at >= NOW())" : "";
    const liveS = await live("s");
    const bannerLive = managed ? " AND sb.is_active = 1 AND sb.publication_status = 'published' AND (sb.start_at IS NULL OR sb.start_at <= NOW()) AND (sb.end_at IS NULL OR sb.end_at >= NOW())" : "";

    // =========================================
    // GET ACTIVE SECTIONS
    // =========================================

    const [sections] = await db.execute(
      `
    SELECT
      id,
      title,
      section_key,
      section_type,
      layout_type,
      sort_order

    FROM service_home_sections

    WHERE is_active = 1${sectionWindow}

    ORDER BY sort_order ASC
    `,
    );

    const finalSections = [];
    const itemsBySection = new Map();
    const loadedTypes = new Set();
    const storeItems = (items) => {
      for (const item of items) {
        const key = String(item.section_id);
        if (!itemsBySection.has(key)) itemsBySection.set(key, []);
        itemsBySection.get(key).push(item);
      }
    };

    // =========================================
    // PROCESS EACH SECTION
    // =========================================

    for (const section of sections) {
      // =====================================
      // SERVICE ITEMS
      // =====================================

      if (section.section_type === "services") {
        if (!loadedTypes.has("services")) {
          const sectionIds = sections.filter(s => s.section_type === "services").map(s => s.id);
          const lowestActiveVariant = `(
            SELECT v2.id FROM service_variants v2
            WHERE v2.service_id = s.id AND v2.status = 1
            ORDER BY v2.price ASC, v2.id ASC
            LIMIT 1
          )`;
          const selectedVariant = managed
            ? `COALESCE(shsi.variant_id, ${lowestActiveVariant})`
            : lowestActiveVariant;
          const [items] = await db.execute(
            `
          SELECT

            shsi.id AS section_item_id,
            shsi.section_id,

            s.id AS service_id,
            s.name,
            s.description,
            s.rating,
            0 AS review_count,
            s.total_orders,
            s.show_enquiry,
            s.service_image,
            s.updated_at AS service_updated_at,

            sv.id AS variant_id,
            sv.price,
            sv.original_price,
            sv.title,
            sv.image_url

          FROM service_home_section_items shsi

          JOIN services s
            ON s.id = shsi.service_id

          JOIN service_variants sv
            ON sv.id = ${selectedVariant}
            AND sv.service_id = s.id
            AND sv.status = 1

          WHERE shsi.section_id IN (${sectionIds.map(() => "?").join(",")})
          AND ${liveS}${itemWindow}

          ORDER BY shsi.sort_order ASC
          `,
            sectionIds,
          );
          await attachHomeReviewCounts(items);
          storeItems(items);
          loadedTypes.add("services");
        }
        const items = itemsBySection.get(String(section.id)) || [];

        finalSections.push({
          section_id: section.id,

          title: section.title,

          section_key: section.section_key,

          layout_type: section.layout_type,

          section_type: section.section_type,

          items: items.map((item) => ({
            service_id: item.service_id,

            variant_id: item.variant_id,

            name: item.name,

            title: item.title,

            description: item.description,

            enquiry: Boolean(item.show_enquiry),

            rating: Number(item.rating || 0),

            review_count: Number(item.review_count || 0),

            total_orders: Number(item.total_orders || 0),

            price: Number(item.price),

            mrp: Number(item.original_price || 0),

            discount_percent: item.original_price
              ? Math.round(
                  ((item.original_price - item.price) / item.original_price) *
                    100,
                )
              : 0,

            coins: Math.floor(Number(item.price) * 0.1),

            service_image: item.service_image
              ? getPublicUrl(item.service_image, item.service_updated_at)
              : null,

            variant_image: item.image_url ? getPublicUrl(item.image_url) : null,
          })),
        });
      }

      // =====================================
      // BANNER SECTION
      // =====================================

      if (section.section_type === "banners") {
        if (!loadedTypes.has("banners")) {
          const sectionIds = sections.filter(s => s.section_type === "banners").map(s => s.id);
          const [items] = await db.execute(
            `
          SELECT

            shsi.id AS section_item_id,
            shsi.section_id,

            sb.id AS banner_id,
            sb.title,
            sb.image_url,
            sb.updated_at,
            sb.redirect_type,
            sb.redirect_id,
            sb.redirect_url

          FROM service_home_section_items shsi

          JOIN service_banners sb
            ON sb.id = shsi.banner_id

          WHERE shsi.section_id IN (${sectionIds.map(() => "?").join(",")})${itemWindow}${bannerLive}

          ORDER BY shsi.sort_order ASC
          `,
            sectionIds,
          );
          storeItems(items);
          loadedTypes.add("banners");
        }
        const items = itemsBySection.get(String(section.id)) || [];

        finalSections.push({
          section_id: section.id,

          title: section.title,

          section_key: section.section_key,

          layout_type: section.layout_type,

          section_type: section.section_type,

          items: items.map((item) => ({
            banner_id: item.banner_id,

            title: item.title,

            image_url: item.image_url
              ? getPublicUrl(item.image_url, item.updated_at)
              : null,

            redirect_type: item.redirect_type,

            redirect_id: item.redirect_id,

            redirect_url: item.redirect_url,
          })),
        });
      }
    }

    return finalSections;
  }

  // Related services
  async getRelatedServices(serviceId) {
    // =========================================
    // STEP 1
    // GET MANUALLY MAPPED RELATED SERVICES
    // =========================================

    let [rows] = await db.execute(
      `
    SELECT

      s.id AS service_id,
      s.name,
      s.description,
      s.rating,
      (
        SELECT COUNT(*)
        FROM service_feedback sf
        JOIN service_orders so ON so.id = sf.service_order_id
        WHERE so.service_id = s.id
      ) AS review_count,
      s.total_orders,
      s.show_enquiry,
      s.service_image,
      s.updated_at AS service_updated_at,

      sv.id AS variant_id,
      sv.title,
      sv.price,
      sv.original_price,
      sv.image_url

    FROM service_related_services srs

    JOIN services s
      ON s.id = srs.related_service_id

    JOIN (
      SELECT
        service_id,
        MIN(price) AS min_price
      FROM service_variants
      WHERE status = 1
      GROUP BY service_id
    ) mv
      ON mv.service_id = s.id

    JOIN service_variants sv
      ON sv.service_id = s.id
      AND sv.price = mv.min_price
      AND sv.status = 1

    WHERE srs.service_id = ?
    AND srs.relation_type = 'related'
    AND ${await live("s")}

    ORDER BY srs.sort_order ASC

    LIMIT 10
    `,
      [serviceId],
    );

    // =========================================
    // STEP 2
    // FALLBACK TO SAME CATEGORY SERVICES
    // =========================================

    if (!rows.length) {
      const [[service]] = await db.execute(
        `
      SELECT category_id
      FROM services
      WHERE id = ?
      `,
        [serviceId],
      );

      if (!service) {
        return [];
      }

      [rows] = await db.execute(
        `
      SELECT

        s.id AS service_id,
        s.name,
        s.description,
        s.rating,
        (
          SELECT COUNT(*)
          FROM service_feedback sf
          JOIN service_orders so ON so.id = sf.service_order_id
          WHERE so.service_id = s.id
        ) AS review_count,
        s.total_orders,
        s.show_enquiry,
        s.service_image,
        s.updated_at AS service_updated_at,

        sv.id AS variant_id,
        sv.title,
        sv.price,
        sv.original_price,
        sv.image_url

      FROM services s

      JOIN (
        SELECT
          service_id,
          MIN(price) AS min_price
        FROM service_variants
        WHERE status = 1
        GROUP BY service_id
      ) mv
        ON mv.service_id = s.id

      JOIN service_variants sv
        ON sv.service_id = s.id
        AND sv.price = mv.min_price
        AND sv.status = 1

      WHERE s.category_id = ?
      AND s.id != ?
      AND ${await live("s")}

      ORDER BY
        s.total_orders DESC,
        s.rating DESC

      LIMIT 10
      `,
        [service.category_id, serviceId],
      );
    }

    // =========================================
    // FINAL RESPONSE
    // =========================================

    return rows.map((item) => ({
      service_id: item.service_id,

      variant_id: item.variant_id,

      name: item.name,

      title: item.title,

      description: item.description,

      enquiry: Boolean(item.show_enquiry),

      rating: Number(item.rating || 0),

      review_count: Number(item.review_count || 0),

      total_orders: Number(item.total_orders || 0),

      price: Number(item.price),

      mrp: Number(item.original_price || 0),

      discount_percent: item.original_price
        ? Math.round(
            ((item.original_price - item.price) / item.original_price) * 100,
          )
        : 0,

      coins: Math.floor(Number(item.price) * 0.1),

      service_image: item.service_image
        ? getPublicUrl(item.service_image, item.service_updated_at)
        : null,

      variant_image: item.image_url ? getPublicUrl(item.image_url) : null,
    }));
  }

  // create home section
  async createHomeSection(data) {
    const [result] = await db.execute(
      `
    INSERT INTO service_home_sections
    (
      title,
      section_key,
      section_type,
      layout_type,
      sort_order
    )
    VALUES
    (
      ?, ?, ?, ?, ?
    )
    `,
      [
        data.title,
        data.section_key,
        data.section_type,
        data.layout_type,
        data.sort_order || 0,
      ],
    );

    return result.insertId;
  }

  async updateHomeSection(id, data) {
    await db.execute(
      `
    UPDATE service_home_sections
    SET
      title = ?,
      section_key = ?,
      section_type = ?,
      layout_type = ?,
      sort_order = ?,
      is_active = ?
    WHERE id = ?
    `,
      [
        data.title,
        data.section_key,
        data.section_type,
        data.layout_type,
        data.sort_order,
        data.is_active,
        id,
      ],
    );
  }

  async deleteHomeSection(id) {
    await db.execute(
      `
    DELETE FROM service_home_section_items
    WHERE section_id = ?
    `,
      [id],
    );

    await db.execute(
      `
    DELETE FROM service_home_sections
    WHERE id = ?
    `,
      [id],
    );
  }

  // create section items
  async addSectionItem(sectionId, data) {
    const [result] = await db.execute(
      `
    INSERT INTO service_home_section_items
    (
      section_id,
      service_id,
      banner_id,
      sort_order
    )
    VALUES
    (
      ?, ?, ?, ?
    )
    `,
      [
        sectionId,
        data.service_id || null,
        data.banner_id || null,
        data.sort_order || 0,
      ],
    );

    return result.insertId;
  }

  // Get section items
  async getSectionItems(sectionId) {
    const [rows] = await db.execute(
      `
    SELECT *
    FROM service_home_section_items
    WHERE section_id = ?
    ORDER BY sort_order ASC
    `,
      [sectionId],
    );

    return rows;
  }

  //Delete section item
  async deleteSectionItem(id) {
    await db.execute(
      `
    DELETE FROM service_home_section_items
    WHERE id = ?
    `,
      [id],
    );
  }

  // show home sections to admin
  async getAdminHomeSections() {
    const [rows] = await db.execute(
      `
    SELECT *
    FROM service_home_sections
    ORDER BY sort_order ASC
    `,
    );

    return rows;
  }

  // Related Apis
  async addRelatedService(data) {
    const [existing] = await db.execute(
      `
  SELECT id
  FROM service_related_services
  WHERE service_id = ?
  AND related_service_id = ?
  AND relation_type = ?
  `,
      [
        data.service_id,
        data.related_service_id,
        data.relation_type || "related",
      ],
    );

    if (existing.length) {
      throw new Error("Related service already exists");
    }

    const [result] = await db.execute(
      `
   INSERT INTO service_related_services
    (
      service_id,
      related_service_id,
      relation_type,
      sort_order
    )
    VALUES (?, ?, ?, ?)
    `,
      [
        data.service_id,
        data.related_service_id,
        data.relation_type || "related",
        data.sort_order || 0,
      ],
    );

    return result.insertId;
  }

  async getAdminRelatedServices(serviceId) {
    const [rows] = await db.execute(
      `
    SELECT

      srs.id,
      s.id AS related_service_id,
      s.name,
      s.status,
      s.rating,
      (
        SELECT COUNT(*)
        FROM service_feedback sf
        JOIN service_orders so ON so.id = sf.service_order_id
        WHERE so.service_id = s.id
      ) AS review_count,
      s.total_orders,
      s.service_image,
      srs.relation_type,
      srs.sort_order

    FROM service_related_services srs

    JOIN services s
      ON s.id = srs.related_service_id

    WHERE srs.service_id = ?

    ORDER BY srs.sort_order ASC
    `,
      [serviceId],
    );

    return rows.map((service) => ({
      ...service,
      rating: Number(service.rating || 0),
      review_count: Number(service.review_count || 0),
    }));
  }

  async updateRelatedService(id, data) {
    await db.execute(
      `
    UPDATE service_related_services
    SET
      sort_order = ?,
      relation_type = ?
    WHERE id = ?
    `,
      [data.sort_order, data.relation_type, id],
    );
  }

  async deleteRelatedService(id) {
    await db.execute(
      `
    DELETE FROM service_related_services
    WHERE id = ?
    `,
      [id],
    );
  }

  // Top picks
  async getTopPicks(limit = 10) {
    const [rows] = await db.execute(
      `
    SELECT

      s.id AS service_id,
      s.name,
      s.description,
      s.rating,
      0 AS review_count,
      s.total_orders,
      s.show_enquiry,
      s.service_image,
      s.updated_at AS service_updated_at,

      sv.id AS variant_id,
      sv.title,
      sv.price,
      sv.original_price,
      sv.image_url

    FROM services s

    JOIN service_variants sv
      ON sv.id = (
        SELECT v2.id FROM service_variants v2
        WHERE v2.service_id = s.id AND v2.status = 1
        ORDER BY v2.price ASC, v2.id ASC
        LIMIT 1
      )
      AND sv.service_id = s.id
      AND sv.status = 1

    WHERE ${await live("s")}

    ORDER BY
      s.total_orders DESC,
      s.rating DESC

    LIMIT ?
    `,
      [limit],
    );

    await attachHomeReviewCounts(rows);

    return rows.map((item) => ({
      service_id: item.service_id,

      variant_id: item.variant_id,

      name: item.name,

      title: item.title,

      description: item.description,

      enquiry: Boolean(item.show_enquiry),

      rating: Number(item.rating || 0),

      review_count: Number(item.review_count || 0),

      total_orders: Number(item.total_orders || 0),

      price: Number(item.price),

      mrp: Number(item.original_price || 0),

      discount_percent: item.original_price
        ? Math.round(
            ((item.original_price - item.price) / item.original_price) * 100,
          )
        : 0,

      coins: Math.floor(Number(item.price) * 0.1),

      service_image: item.service_image
        ? getPublicUrl(item.service_image, item.service_updated_at)
        : null,

      variant_image: item.image_url ? getPublicUrl(item.image_url) : null,
    }));
  }

  // ==================================value added services===============================
  // Value Added Services
  async getValueAddedServices(serviceId) {
    const [rows] = await db.execute(
      `
    SELECT
      s.id AS service_id,
      s.name,
      s.description,
      s.rating,
      (
        SELECT COUNT(*)
        FROM service_feedback sf
        JOIN service_orders so ON so.id = sf.service_order_id
        WHERE so.service_id = s.id
      ) AS review_count,
      s.total_orders,
      s.show_enquiry,
      s.service_image,
      s.updated_at AS service_updated_at,

      sv.id AS variant_id,
      sv.title,
      sv.price,
      sv.original_price,
      sv.image_url,

      srs.sort_order

    FROM service_related_services srs

    JOIN services s
      ON s.id = srs.related_service_id

    JOIN (
      SELECT
        service_id,
        MIN(price) AS min_price
      FROM service_variants
      WHERE status = 1
      GROUP BY service_id
    ) mv
      ON mv.service_id = s.id

    JOIN service_variants sv
      ON sv.service_id = s.id
      AND sv.price = mv.min_price
      AND sv.status = 1

    WHERE srs.service_id = ?
    AND srs.relation_type = 'value_added'
    AND ${await live("s")}

    ORDER BY srs.sort_order ASC

    LIMIT 10
    `,
      [serviceId],
    );

    return rows.map((item) => ({
      service_id: item.service_id,

      variant_id: item.variant_id,

      name: item.name,

      title: item.title,

      description: item.description,

      enquiry: Boolean(item.show_enquiry),

      rating: Number(item.rating || 0),

      review_count: Number(item.review_count || 0),

      total_orders: Number(item.total_orders || 0),

      price: Number(item.price),

      mrp: Number(item.original_price || 0),

      discount_percent: item.original_price
        ? Math.round(
            ((item.original_price - item.price) / item.original_price) * 100,
          )
        : 0,

      coins: Math.floor(Number(item.price) * 0.1),

      service_image: item.service_image
        ? getPublicUrl(item.service_image, item.service_updated_at)
        : null,

      variant_image: item.image_url ? getPublicUrl(item.image_url) : null,
    }));
  }

  // Get search suggestions
  async getSearchSuggestions({ search, limit = 10 }) {
    if (!search || search.length < 2) {
      return [];
    }

    const keyword = `%${search}%`;

    const [rows] = await db.execute(
      `
    SELECT
      id,
      name AS title,
      rating,
      (
        SELECT COUNT(*)
        FROM service_feedback sf
        JOIN service_orders so ON so.id = sf.service_order_id
        WHERE so.service_id = services.id
      ) AS review_count,
      service_image AS image,
      updated_at,
      'service' AS type
    FROM services
    WHERE ${await live("services")}
      AND name LIKE ?
    ORDER BY name ASC
    LIMIT ?
    `,
      [keyword, limit],
    );

    return rows.map(({ updated_at, ...service }) => ({
      ...service,
      rating: Number(service.rating || 0),
      review_count: Number(service.review_count || 0),
      image: getPublicUrl(service.image, updated_at),
      navigation: {
        destination: "service_details",
        service_id: service.id,
      },
    }));
  }
}

const serviceModel = new ServiceModel();

// Service Master: customer listings show the GST-inclusive payable for fixed-price
// variants and flag enquiry-only ones. Legacy variants are returned unchanged.
const { applyCustomerPricing } = require("../utils/customerPricing");
for (const name of ["getRelatedServices", "getTopPicks", "getValueAddedServices"]) {
  const original = serviceModel[name].bind(serviceModel);
  serviceModel[name] = async (...args) => applyCustomerPricing(await original(...args));
}
{
  const original = serviceModel.getHomeSections.bind(serviceModel);
  serviceModel.getHomeSections = async (...args) => {
    const sections = await original(...args);
    for (const section of sections || []) {
      if (section.items?.some((item) => item && item.variant_id !== undefined)) await applyCustomerPricing(section.items);
    }
    return sections;
  };
}

module.exports = serviceModel;
