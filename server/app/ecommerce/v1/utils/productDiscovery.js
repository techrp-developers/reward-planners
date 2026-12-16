const { createHash } = require("node:crypto");

// Clients can reuse the returned seed on every page, or send a fresh seed on refresh.
// Legacy clients get a stable daily rotation instead of a new order per request.
function discoverySeed(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
    ? value
    : new Date().toISOString().slice(0, 10);
}

function discoveryOrder(seed) {
  // Only a server-generated hex digest is interpolated into SQL.
  const digest = createHash("sha256").update(discoverySeed(seed)).digest("hex");
  return `MD5(CONCAT('${digest}', ':', p.product_id)), p.product_id ASC`;
}

module.exports = { discoverySeed, discoveryOrder };
