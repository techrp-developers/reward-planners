function sectionSlug(value) {
  if (typeof value !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 64) {
    const error = new Error("Section must be a lowercase slug of at most 64 characters");
    error.status = 400;
    throw error;
  }
  return value;
}

function addSectionFilter(conditions, params, section) {
  if (section === undefined) return;
  conditions.push(`EXISTS (SELECT 1 FROM product_sections ps
    JOIN store_sections ss ON ss.section_id = ps.section_id
    WHERE ps.product_id = p.product_id AND ss.slug = ? AND ss.is_active = 1)`);
  params.push(sectionSlug(section));
}

module.exports = { sectionSlug, addSectionFilter };
