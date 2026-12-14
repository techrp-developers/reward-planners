// Notification Center tabs: offers | orders | rewards | activity.
// Derived from fields every inbox row already has (module, type,
// metadata.category), so old rows are classified too and no migration is
// needed. The JS function and the SQL expression come from the same lists and
// must stay in step (tests/notificationInboxCategory.test.js).
//
// This is a display grouping only. Delivery policy (consent, quiet hours,
// caps) is decided by notificationPolicy.notificationCategory, never here.
const { PROMOTIONAL_EVENT_CATEGORY } = require("./notificationPolicy");

const INBOX_CATEGORIES = ["offers", "orders", "rewards", "activity"];

// Offers: RM marketing/announcement campaigns and automatic marketing nudges
// (cart, checkout, upsell). Engagement nudges (fitness, birthdays) are Activity.
const OFFER_METADATA_CATEGORIES = ["marketing", "announcement"];
const OFFER_TYPES = Object.entries(PROMOTIONAL_EVENT_CATEGORY)
  .filter(([, category]) => category === "marketing")
  .map(([type]) => type);
// Rewards: coins credited and achievements.
const REWARD_MODULES = ["wallet"];
const REWARD_TYPES = ["fitness_achievement_unlocked"];
// Orders & Services: purchases, payments, bookings, refunds.
const ORDER_MODULES = ["ecommerce", "service", "bbps", "busbooking", "product"];

function inboxCategory(row = {}) {
  const type = String(row.type || "");
  const module = String(row.module || "");
  let metadata = row.metadata;
  if (typeof metadata === "string") {
    try { metadata = JSON.parse(metadata); } catch { metadata = null; }
  }
  if (OFFER_METADATA_CATEGORIES.includes(metadata?.category) || OFFER_TYPES.includes(type) || type.startsWith("campaign_")) {
    return "offers";
  }
  if (REWARD_MODULES.includes(module) || REWARD_TYPES.includes(type) || type.includes("reward")) return "rewards";
  if (ORDER_MODULES.includes(module)) return "orders";
  return "activity";
}

const list = (values) => values.map((value) => `'${value.replace(/'/g, "''")}'`).join(", ");

/** SQL expression (columns of `notifications`, optional alias) giving the same category. */
function inboxCategorySql(alias = "") {
  const c = (column) => (alias ? `${alias}.${column}` : column);
  return `CASE
    WHEN JSON_UNQUOTE(JSON_EXTRACT(${c("metadata")}, '$.category')) IN (${list(OFFER_METADATA_CATEGORIES)})
      OR ${c("type")} IN (${list(OFFER_TYPES)}) OR ${c("type")} LIKE 'campaign\\_%' THEN 'offers'
    WHEN ${c("module")} IN (${list(REWARD_MODULES)}) OR ${c("type")} IN (${list(REWARD_TYPES)})
      OR ${c("type")} LIKE '%reward%' THEN 'rewards'
    WHEN ${c("module")} IN (${list(ORDER_MODULES)}) THEN 'orders'
    ELSE 'activity' END`;
}

module.exports = { INBOX_CATEGORIES, inboxCategory, inboxCategorySql };
