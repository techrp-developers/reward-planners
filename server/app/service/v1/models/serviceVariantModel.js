const db = require("../../../../config/database");

// helper function
const CDN_BASE_URL = "https://cdn.rewardplanners.com";
function getPublicUrl(path) {
  if (!path) return null;
  return `${CDN_BASE_URL}/${path}`;
}

class ServiceVariantModel {
  // create a variant
  async create(data) {
    const [result] = await db.execute(
      `INSERT INTO service_variants
      (service_id, variant_name, title, short_description, price, image_url)
      VALUES (?, ?, ?, ?, ?, ?)`,
      [
        data.service_id,
        data.variant_name,
        data.title,
        data.short_description,
        data.price,
        data.image_url,
      ],
    );

    return result.insertId;
  }

  async updateImage(id, imagePath) {
    const [result] = await db.execute(
      `UPDATE service_variants SET image_url = ? WHERE id = ?`,
      [imagePath, id],
    );
    return result.affectedRows;
  }

  //   find by service
  async findByServiceId(serviceId) {
    const [rows] = await db.execute(
      `SELECT id, variant_name,title, short_description, price, image_url
       FROM service_variants
       WHERE service_id = ? AND status = 1`,
      [serviceId],
    );

    return rows.map((variant) => ({
      ...variant,
      image_url: getPublicUrl(variant.image_url),
    }));
  }

  //   delete a service
  async delete(id) {
    await db.execute(`UPDATE service_variants SET status = 0 WHERE id = ?`, [
      id,
    ]);
  }

  // create a variant section
  async addVariantSection(data) {
    const [result] = await db.execute(
      `INSERT INTO service_variant_sections
      (variant_id, section_type, title, content, sort_order)
      VALUES (?, ?, ?, ?, ?)`,
      [
        data.variant_id,
        data.section_type,
        data.title || null,
        JSON.stringify(data.content),
        data.sort_order || 0,
      ],
    );
    return result.insertId;
  }

  // Find variant Section
  async getVariantSection(variantId) {
    const [rows] = await db.execute(
      `SELECT section_type, title, content
       FROM service_variant_sections
       WHERE variant_id = ?
       ORDER BY sort_order`,
      [variantId],
    );

    return rows.map((r) => ({
      section_type: r.section_type,
      title: r.title,
      content: JSON.parse(r.content),
    }));
  }

  // delete a variant section
  async deleteVariantSection(id) {
    await db.execute(`DELETE FROM service_variant_sections WHERE id = ?`, [id]);
  }

  // get variant with sections
  async getVariantsWithSections(serviceId) {
    const [variants] = await db.execute(
      `SELECT id, variant_name, title, short_description, price
     FROM service_variants
     WHERE service_id = ? AND status = 1`,
      [serviceId],
    );

    const sectionsByVariant = await this.getSectionsByVariants(variants.map(v => v.id));
    for (const v of variants) {
      v.sections = sectionsByVariant.get(String(v.id)) || [];
    }

    return variants;
  }

  // Get variants by service Id
  async getVariantsByService(serviceId) {
    const [rows] = await db.execute(
      `SELECT 
        id,
        variant_name,
        title,
        short_description,
        price,
        original_price,
        image_url,
        can_earn_reward,
        earn_reward_type,
        earn_reward_value,
        max_earn_reward,
        can_redeem_reward,
        redemption_type,
        redemption_value,
        max_redemption_amount
       FROM service_variants
       WHERE service_id = ? AND status = 1
       ORDER BY id`,
      [serviceId],
    );

    return rows.map((variant) => ({
      ...variant,
      image_url: getPublicUrl(variant.image_url),
    }));
  }

  // Get sections by variant Id
  async getSectionsByVariant(variantId) {
    const sections = await this.getSectionsByVariants([variantId]);
    return sections.get(String(variantId)) || [];
  }

  // Load all sections once for a service detail response.
  async getSectionsByVariants(variantIds) {
    const ids = [...new Set(variantIds)];
    const sections = new Map();
    if (!ids.length) return sections;

    const [rows] = await db.execute(
      `SELECT variant_id, section_type, title, content
     FROM service_variant_sections
     WHERE variant_id IN (${ids.map(() => "?").join(",")})
     ORDER BY variant_id, sort_order`,
      ids,
    );

    for (const { variant_id, ...row } of rows) {
      const key = String(variant_id);
      if (!sections.has(key)) sections.set(key, []);
      sections.get(key).push({ ...row, content: JSON.parse(row.content || "{}") });
    }
    return sections;
  }

  // find variant by Id
  async findById(id) {
    const [rows] = await db.execute(
      `SELECT * FROM service_variants WHERE id = ?`,
      [id],
    );

    const variant = rows[0];

    return {
      ...variant,
      image_url: getPublicUrl(variant.image_url),
    };
  }

  // update by id
  async update(id, data) {
    const [result] = await db.execute(
      `UPDATE service_variants 
     SET service_id = ?, 
         variant_name = ?, 
         title = ?, 
         short_description = ?, 
         price = ?, 
         status = ?,
         image_url = ?
     WHERE id = ?`,
      [
        data.service_id,
        data.variant_name,
        data.title,
        data.short_description,
        data.price,
        data.status,
        data.image_url,
        id,
      ],
    );

    return result.affectedRows;
  }
}

const serviceVariantModel = new ServiceVariantModel();

// Service Master: variant endpoints return customer pricing fields; `price` stays
// "what the customer pays" for fixed-price variants (backward compatible).
const { applyVariantPricing } = require("../utils/customerPricing");
for (const name of ["findByServiceId", "getVariantsWithSections", "getVariantsByService"]) {
  const original = serviceVariantModel[name].bind(serviceVariantModel);
  serviceVariantModel[name] = async (...args) => applyVariantPricing(await original(...args));
}

module.exports = serviceVariantModel;
