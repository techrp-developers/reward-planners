// Product cart nudges (marketing category; consent, quiet hours and the daily
// promotional limit are applied by deliverNotification). Scheduled every 30
// minutes by cartRecoveryCron.js. Only active, non-deleted employees qualify.
//
//   cart_abandonment  cart unchanged for 2+ hours. One reminder per cart
//                     version; a changed cart is reminded again only 24+ hours
//                     after the previous reminder.
//   (all three)       only carts/items changed in the last 7 days.
//   cart_low_stock    a visible variant in the cart has 1-3 units left. Once per
//                     cart item.
//   cart_price_drop   the variant's sale price is now below the price recorded
//                     when it was added (cart_items.price_at_add). Once per cart
//                     item. Items without a recorded price are never alerted:
//                     a drop cannot be proven for them.
const ABANDON_AFTER_HOURS = 2;
const REMIND_AGAIN_AFTER_HOURS = 24;
const LOW_STOCK_THRESHOLD = 3;
// Carts untouched for longer are never nudged, so enabling the job (a new
// server, local QA, a restored backup) cannot work through an old backlog.
const MAX_CART_AGE_DAYS = 7;
const FRESH_ITEM = `COALESCE(ci.updated_at, ci.created_at) >= NOW() - INTERVAL ${MAX_CART_AGE_DAYS} DAY`;

const ACTIVE_CUSTOMER = "c.status = 1 AND c.deleted_at IS NULL";

function rupees(value) {
  return Number(value).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

async function checkCartRecovery({ db, notify }) {
  const [carts] = await db.query(
    `
    SELECT cart.user_id, cart.cart_version
    FROM (
      SELECT ci.user_id,
             MAX(COALESCE(ci.updated_at, ci.created_at)) AS last_change,
             DATE_FORMAT(MAX(COALESCE(ci.updated_at, ci.created_at)), '%Y%m%d%H%i%s') AS cart_version
      FROM cart_items ci
      INNER JOIN customer c ON ci.user_id = c.user_id AND ${ACTIVE_CUSTOMER}
      GROUP BY ci.user_id
    ) cart
    LEFT JOIN (
      SELECT user_id, MAX(created_at) AS last_sent
      FROM notifications
      WHERE type = 'cart_abandonment'
      GROUP BY user_id
    ) sent ON sent.user_id = cart.user_id
    WHERE cart.last_change <= DATE_SUB(NOW(), INTERVAL ${ABANDON_AFTER_HOURS} HOUR)
      AND cart.last_change >= DATE_SUB(NOW(), INTERVAL ${MAX_CART_AGE_DAYS} DAY)
      AND (sent.last_sent IS NULL
           OR (cart.last_change > sent.last_sent
               AND sent.last_sent <= DATE_SUB(NOW(), INTERVAL ${REMIND_AGAIN_AFTER_HOURS} HOUR)))
    `,
  );

  for (const cart of carts) {
    await notify({
      userId: cart.user_id,
      module: "ecommerce",
      type: "cart_abandonment",
      title: "Did you forget something? 🛒",
      message: "Your cart is waiting! Complete your checkout now and secure your rewards.",
      icon: "shopping-cart",
      reference_type: "cart",
      reference_id: "cart_abandon",
      idempotency_key: `cart:abandonment:${cart.user_id}:${cart.cart_version}`,
      action_url: "/cart",
    }, "cart abandonment notification");
  }
  return carts.length;
}

async function checkLowStockCarts({ db, notify }) {
  const [items] = await db.query(
    `
    SELECT DISTINCT ci.user_id, ci.cart_item_id, p.product_name, v.stock, v.variant_id
    FROM cart_items ci
    JOIN eproducts p ON ci.product_id = p.product_id
    JOIN product_variants v ON ci.variant_id = v.variant_id
    INNER JOIN customer c ON ci.user_id = c.user_id AND ${ACTIVE_CUSTOMER}
    LEFT JOIN notifications n ON n.user_id = ci.user_id
                             AND n.type = 'cart_low_stock'
                             -- reference_id is text while variant_id is numeric.
                             -- Compare their binary string forms so databases
                             -- with mixed legacy utf8mb4 collations behave
                             -- consistently without changing stored data.
                             AND CAST(n.reference_id AS BINARY) = CAST(v.variant_id AS BINARY)
                             -- Once per cart item, not once per day.
                             AND n.created_at >= ci.created_at
    WHERE v.stock <= ${LOW_STOCK_THRESHOLD} AND v.stock > 0
      AND ${FRESH_ITEM}
      AND COALESCE(v.is_visible, 1) = 1
      AND n.notification_id IS NULL
    `,
  );

  for (const item of items) {
    await notify({
      userId: item.user_id,
      module: "ecommerce",
      type: "cart_low_stock",
      title: "Almost gone! ⏳",
      message: `Hurry! The ${item.product_name} in your cart is selling fast. Only ${item.stock} left!`,
      icon: "alert-triangle",
      reference_type: "product_variant",
      reference_id: String(item.variant_id),
      idempotency_key: `cart:low-stock:${item.user_id}:${item.cart_item_id}`,
      action_url: "/cart",
    }, "cart low stock notification");
  }
  return items.length;
}

let priceSnapshotWarned = false;

async function checkPriceDrops({ db, notify, logger = console }) {
  let items;
  try {
    [items] = await db.query(
      `
      SELECT DISTINCT ci.user_id, ci.cart_item_id, p.product_name, v.sale_price, ci.price_at_add, v.variant_id
      FROM cart_items ci
      JOIN eproducts p ON ci.product_id = p.product_id
      JOIN product_variants v ON ci.variant_id = v.variant_id
      INNER JOIN customer c ON ci.user_id = c.user_id AND ${ACTIVE_CUSTOMER}
      LEFT JOIN notifications n ON n.user_id = ci.user_id
                               AND n.type = 'cart_price_drop'
                               AND CAST(n.reference_id AS BINARY) = CAST(v.variant_id AS BINARY)
                               AND n.created_at >= ci.created_at
      -- A real drop: below the price the customer saw when adding the item.
      -- (product_variants.updated_at changes on every stock movement, so it
      -- can never prove a price change.)
      WHERE ci.price_at_add IS NOT NULL
        AND v.sale_price > 0
        AND v.sale_price < ci.price_at_add
        AND ${FRESH_ITEM}
        AND COALESCE(v.is_visible, 1) = 1
        AND n.notification_id IS NULL
      `,
    );
  } catch (error) {
    if (error.code !== "ER_BAD_FIELD_ERROR") throw error;
    if (!priceSnapshotWarned) {
      priceSnapshotWarned = true;
      logger.warn("[Cron] Price drop alerts are off until cart_items.price_at_add exists (npm run migrate:cart-price-snapshot).");
    }
    return 0;
  }

  for (const item of items) {
    await notify({
      userId: item.user_id,
      module: "ecommerce",
      type: "cart_price_drop",
      title: "Price Drop! 💸",
      message: `${item.product_name} in your cart is now Rs. ${rupees(item.sale_price)} (was Rs. ${rupees(item.price_at_add)}). Tap to order now.`,
      icon: "trending-down",
      reference_type: "product_variant",
      reference_id: String(item.variant_id),
      idempotency_key: `cart:price-drop:${item.user_id}:${item.cart_item_id}`,
      action_url: "/cart",
    }, "cart price drop notification");
  }
  return items.length;
}

module.exports = {
  ABANDON_AFTER_HOURS,
  LOW_STOCK_THRESHOLD,
  MAX_CART_AGE_DAYS,
  REMIND_AGAIN_AFTER_HOURS,
  checkCartRecovery,
  checkLowStockCarts,
  checkPriceDrops,
};
