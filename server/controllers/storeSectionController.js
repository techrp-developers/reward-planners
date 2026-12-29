const catalog = require("../services/catalogCache");
const db = require("../config/database");
const { sectionSlug } = require("../utils/storeSections");
const { validateBlocks, mobileBlocks } = require("../utils/sectionContent");

const defaultBlocks = [{ id: "products", type: "products", title: "Shop products", visible: true, layout: "grid", limit: 20 }];
async function readBlocks(sectionId) {
  const [[row]] = await db.execute("SELECT blocks FROM store_section_content WHERE section_id=?", [sectionId]);
  return row ? JSON.parse(row.blocks) : defaultBlocks;
}

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
function id(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 2147483647) throw badRequest("Invalid ID");
  return number;
}
function handler(fn) {
  return async (req, res) => {
    try { await fn(req, res); } catch (error) {
      if (!error.status) console.error("Store section error:", error.code || error.message);
      res.status(error.status || (error.code === "ER_DUP_ENTRY" ? 409 : 500)).json({
        success: false,
        message: error.status ? error.message : error.code === "ER_DUP_ENTRY" ? "Section slug already exists" : "Internal server error",
      });
    }
  };
}

exports.list = handler(async (req, res) => {
  const data = await catalog.read("stores", ["list"], async () => {
    const [data] = await db.execute("SELECT section_id, name, slug, image, sort_order FROM store_sections WHERE is_active = 1 ORDER BY sort_order, section_id");
    return data;
  });
  res.json({ success: true, data });
});
exports.listAdmin = handler(async (req, res) => {
  const [data] = await db.execute("SELECT * FROM store_sections ORDER BY sort_order, section_id");
  res.json({ success: true, data });
});

exports.getContent = handler(async (req, res) => {
  const sectionId = id(req.params.sectionId);
  const [[section]] = await db.execute("SELECT section_id FROM store_sections WHERE section_id=?", [sectionId]);
  if (!section) throw badRequest("Section not found", 404);
  res.json({ success: true, data: { blocks: await readBlocks(sectionId) } });
});
exports.saveContent = handler(async (req, res) => {
  const sectionId = id(req.params.sectionId);
  const blocks = validateBlocks(req.body.blocks);
  const [[section]] = await db.execute("SELECT section_id FROM store_sections WHERE section_id=?", [sectionId]);
  if (!section) throw badRequest("Section not found", 404);
  await db.execute("INSERT INTO store_section_content (section_id, blocks) VALUES (?, ?) ON DUPLICATE KEY UPDATE blocks=VALUES(blocks)", [sectionId, JSON.stringify(blocks)]);
  res.json({ success: true, data: { blocks } });
});
exports.resolvedContent = handler(async (req, res) => {
  const slug = sectionSlug(req.params.slug);
  const data = await catalog.read("stores", ["content", slug], async () => {
    const [[section]] = await db.execute("SELECT section_id, name, slug, image FROM store_sections WHERE slug=? AND is_active=1", [slug]);
    if (!section) throw badRequest("Section not found", 404);
    return { ...section, blocks: mobileBlocks(await readBlocks(section.section_id), slug) };
  });
  res.json({ success: true, data });
});

// PUT replaces section metadata. Deactivate instead of deleting assignments.
exports.save = handler(async (req, res) => {
  const { name, slug, image = null, sort_order = 0, is_active = true } = req.body;
  if (typeof name !== "string" || !name.trim() || name.trim().length > 100) throw badRequest("Name must contain 1–100 characters");
  sectionSlug(slug);
  if (image !== null && (typeof image !== "string" || image.length > 2048 || !/^https:\/\//.test(image))) throw badRequest("Image must be an HTTPS URL or null");
  if (!Number.isInteger(sort_order) || Math.abs(sort_order) > 2147483647) throw badRequest("Invalid sort_order");
  if (typeof is_active !== "boolean") throw badRequest("is_active must be a boolean");
  const values = [name.trim(), slug, image, sort_order, Number(is_active)];
  let sectionId;
  if (req.params.sectionId) {
    sectionId = id(req.params.sectionId);
    const [result] = await db.execute("UPDATE store_sections SET name=?, slug=?, image=?, sort_order=?, is_active=? WHERE section_id=?", [...values, sectionId]);
    if (!result.affectedRows) throw badRequest("Section not found", 404);
  } else {
    const [result] = await db.execute("INSERT INTO store_sections (name, slug, image, sort_order, is_active) VALUES (?, ?, ?, ?, ?)", values);
    sectionId = result.insertId;
  }
  res.status(req.params.sectionId ? 200 : 201).json({ success: true, section_id: sectionId });
});

exports.getAssignments = handler(async (req, res) => {
  const productId = id(req.params.productId);
  const [[product]] = await db.execute("SELECT product_id FROM eproducts WHERE product_id=? AND is_deleted=0", [productId]);
  if (!product) throw badRequest("Product not found", 404);
  const [data] = await db.execute("SELECT ss.* FROM store_sections ss JOIN product_sections ps ON ps.section_id=ss.section_id WHERE ps.product_id=? ORDER BY ss.sort_order, ss.section_id", [productId]);
  res.json({ success: true, data });
});

exports.assign = handler(async (req, res) => {
  const productId = id(req.params.productId);
  if (!Array.isArray(req.body.section_ids) || req.body.section_ids.length > 50) throw badRequest("section_ids must be an array with at most 50 IDs");
  const sectionIds = [...new Set(req.body.section_ids.map(value => {
    if (typeof value !== "number") throw badRequest("Section IDs must be numbers");
    return id(value);
  }))].sort((a, b) => a - b);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[product]] = await connection.execute("SELECT product_id FROM eproducts WHERE product_id=? AND is_deleted=0 FOR UPDATE", [productId]);
    if (!product) throw badRequest("Product not found", 404);
    if (sectionIds.length) {
      const [sections] = await connection.execute(`SELECT section_id FROM store_sections
        WHERE section_id IN (${sectionIds.map(() => "?").join(",")})
        AND (is_active=1 OR EXISTS (SELECT 1 FROM product_sections ps
          WHERE ps.product_id=? AND ps.section_id=store_sections.section_id)) FOR UPDATE`, [...sectionIds, productId]);
      if (sections.length !== sectionIds.length) throw badRequest("One or more sections are missing or inactive");
    }
    await connection.execute("DELETE FROM product_sections WHERE product_id=?", [productId]);
    for (const sectionId of sectionIds) {
      await connection.execute("INSERT INTO product_sections (product_id, section_id) VALUES (?, ?)", [productId, sectionId]);
    }
    await connection.commit();
    res.json({ success: true, product_id: productId, section_ids: sectionIds });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
});
