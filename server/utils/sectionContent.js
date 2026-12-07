function validateBlocks(blocks) {
  const fail = () => { throw Object.assign(new Error("Invalid section content: use up to 30 uniquely identified banner, products, or new_arrivals blocks"), { status: 400 }); };
  if (!Array.isArray(blocks) || blocks.length > 30) fail();
  const ids = new Set();
  return blocks.map(block => {
    if (!block || typeof block !== "object" || typeof block.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(block.id) || ids.has(block.id)) fail();
    ids.add(block.id);
    if (!["banner", "products", "new_arrivals"].includes(block.type) || typeof block.title !== "string" || block.title.length > 100 || typeof block.visible !== "boolean") fail();
    if (!["grid", "carousel"].includes(block.layout)) fail();
    const result = { id: block.id, type: block.type, title: block.title.trim(), visible: block.visible, layout: block.layout };
    if (block.type === "banner") {
      if (typeof block.image !== "string" || block.image.length > 2048) fail();
      try { if (new URL(block.image).protocol !== "https:") fail(); } catch { fail(); }
      result.image = block.image;
    } else {
      if (!Number.isInteger(block.limit) || block.limit < 1 || block.limit > 50) fail();
      result.limit = block.limit;
    }
    return result;
  });
}

function mobileBlocks(blocks, slug) {
  return blocks.filter(block => block.visible).map(block => ({
    ...block,
    ...(block.type === "banner" ? {} : {
      products_url: `/v1/product/${block.type === "new_arrivals" ? "new-arrivals" : "all-products"}?section=${encodeURIComponent(slug)}&limit=${block.limit}`,
    }),
  }));
}
module.exports = { validateBlocks, mobileBlocks };
