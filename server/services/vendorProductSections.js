function invalid(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function parseSectionIds(value) {
  if (value === undefined) return undefined;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { throw invalid("section_ids must be a JSON array"); }
  }
  if (!Array.isArray(value) || value.length > 50 || value.some(id =>
    !Number.isSafeInteger(id) || id < 1 || id > 2147483647)) {
    throw invalid("section_ids must contain at most 50 positive integer IDs");
  }
  return [...new Set(value)].sort((a, b) => a - b);
}

async function requireOwnedProduct(connection, productId, vendorId) {
  if (!vendorId) throw invalid("Vendor ID is required", 403);
  const [[product]] = await connection.execute(
    "SELECT product_id FROM eproducts WHERE product_id=? AND vendor_id=? AND is_deleted=0 FOR UPDATE",
    [productId, vendorId],
  );
  if (!product) throw invalid("Product not found", 404);
}

// Caller owns the transaction. Omission preserves existing assignments.
async function saveSections(connection, productId, sectionIds) {
  if (sectionIds === undefined) return;
  if (sectionIds.length) {
    const [sections] = await connection.execute(
      `SELECT ss.section_id FROM store_sections ss
       WHERE ss.section_id IN (${sectionIds.map(() => "?").join(",")})
       AND (ss.is_active=1 OR EXISTS (SELECT 1 FROM product_sections ps
         WHERE ps.product_id=? AND ps.section_id=ss.section_id)) FOR UPDATE`,
      [...sectionIds, productId],
    );
    if (sections.length !== sectionIds.length) throw invalid("One or more sections are missing or inactive");
  }
  await connection.execute("DELETE FROM product_sections WHERE product_id=?", [productId]);
  for (const sectionId of sectionIds) {
    await connection.execute("INSERT INTO product_sections (product_id, section_id) VALUES (?, ?)", [productId, sectionId]);
  }
}

module.exports = { parseSectionIds, requireOwnedProduct, saveSections };
