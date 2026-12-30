const db = require("../config/database");

const sections = ["discover_services", "discover_products", "essentials", "discover_health", "travel_play"];
const defaultOrder = [
  "promotional_banner", "discover_services", "offers_banner", "discover_products",
  "brand_promotional_banner", "essentials", "discover_health", "travel_play",
];

function validOrder(order) {
  return Array.isArray(order) && order.length === defaultOrder.length &&
    defaultOrder.every(key => order.includes(key)) &&
    order.filter(key => sections.includes(key)).every((key, index) => key === sections[index]);
}

async function readExploreOrder() {
  const [rows] = await db.query(
    "SELECT config_json FROM cms_dashboard_layouts WHERE layout_key = 'explore' AND status = 'published'"
  );
  const raw = rows[0]?.config_json;
  const config = typeof raw === "string" ? JSON.parse(raw) : raw;
  return validOrder(config?.order) ? config.order : defaultOrder;
}

async function getLayout(req, res, next) {
  try {
    res.json({ success: true, order: await readExploreOrder() });
  } catch (error) { next(error); }
}

async function publishLayout(req, res, next) {
  const order = req.body?.order;
  if (!validOrder(order)) return res.status(400).json({ success: false, message: "Invalid Explore order" });
  try {
    await db.execute(
      `INSERT INTO cms_dashboard_layouts (layout_key, version, status, config_json, updated_by)
       VALUES ('explore', 1, 'published', ?, ?)
       ON DUPLICATE KEY UPDATE version = version + 1, status = 'published',
         config_json = VALUES(config_json), updated_by = VALUES(updated_by), updated_at = CURRENT_TIMESTAMP`,
      [JSON.stringify({ order }), req.user?.user_id ?? null]
    );
    res.json({ success: true, order });
  } catch (error) { next(error); }
}

module.exports = { readExploreOrder, defaultOrder, getLayout, publishLayout };
