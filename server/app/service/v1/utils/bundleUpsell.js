// Immediate "complete the package" push when a service added to the cart is
// part of an active bundle. Marketing category: notificationPolicy applies
// consent, quiet hours and the daily cap.
//
// Duplicate prevention: the partner service must be live and not already in
// the cart, the choice is deterministic (bundle, then sort order), and the
// idempotency key is permanent per cart + bundle + partner service, so adding,
// removing and re-adding the same service never repeats the same suggestion.
const { liveServiceSql } = require("./serviceMasterSchema");

async function findUpsell(db, { cartId, serviceId }) {
  const live = await liveServiceSql(db, "s2");
  const [rows] = await db.execute(
    `SELECT sbi.bundle_id, sb.name AS bundle_name,
            sbi2.service_id AS related_service_id, s2.name AS related_service_name
       FROM service_bundle_items sbi
       JOIN service_bundles sb ON sb.id = sbi.bundle_id AND sb.status = 1
       JOIN service_bundle_items sbi2 ON sbi2.bundle_id = sbi.bundle_id AND sbi2.service_id <> sbi.service_id
       JOIN services s2 ON s2.id = sbi2.service_id
      WHERE sbi.service_id = ?
        AND ${live}
        AND NOT EXISTS (
          SELECT 1 FROM service_cart_items ci
           WHERE ci.cart_id = ? AND ci.service_id = sbi2.service_id
        )
      ORDER BY sbi.bundle_id, sbi2.sort_order, sbi2.id
      LIMIT 1`,
    [serviceId, cartId],
  );
  return rows[0] || null;
}

function buildUpsell({ userId, cartId, upsell }) {
  return {
    userId,
    module: "service",
    type: "service_bundle_upsell",
    title: "Get the complete package! 📦",
    message: `Save by adding ${upsell.related_service_name} to complete your ${upsell.bundle_name} pack!`,
    icon: "gift",
    reference_type: "service_bundle",
    reference_id: String(upsell.bundle_id),
    action_url: "/services",
    idempotency_key: `service-upsell:${cartId}:${upsell.bundle_id}:${upsell.related_service_id}`,
  };
}

/** Returns the notification sent (or null). Never throws into the caller. */
async function sendBundleUpsell({ db, notify, userId, cartId, serviceId, logger = console }) {
  try {
    const upsell = await findUpsell(db, { cartId, serviceId });
    if (!upsell) return null;
    const data = buildUpsell({ userId, cartId, upsell });
    notify(data, "service bundle upsell notification");
    return data;
  } catch (error) {
    logger.error("Bundle upsell check failed:", error.message);
    return null;
  }
}

module.exports = { findUpsell, buildUpsell, sendBundleUpsell };
