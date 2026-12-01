// Optional "buy only these cart lines" support.
// null means no selection was sent, so the whole cart is used.

const MAX_SELECTED_ITEMS = 100;

/**
 * Accepts an array (request body) or a "1,2,3" string (query string).
 * Returns null when absent, otherwise a list of unique positive ids.
 * A selection that is empty or malformed throws, so it can never
 * silently turn into "buy the whole cart".
 */
function parseCartItemIds(value) {
  if (value === undefined || value === null) return null;

  const list = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(list)) throw new Error("INVALID_CART_SELECTION");

  const ids = [...new Set(list.map(Number))];
  if (
    !ids.length ||
    ids.length > MAX_SELECTED_ITEMS ||
    ids.some((id) => !Number.isInteger(id) || id < 1)
  ) {
    throw new Error("INVALID_CART_SELECTION");
  }

  return ids;
}

/** SQL fragment and params that narrow a cart_items query to the selection. */
function cartSelectionFilter(ids, column = "ci.cart_item_id") {
  if (!ids) return { sql: "", params: [] };
  return {
    sql: ` AND ${column} IN (${ids.map(() => "?").join(",")})`,
    params: ids,
  };
}

/** Every selected line must still be in this user's cart. */
function assertSelectionFound(ids, rows) {
  if (ids && rows.length !== ids.length) {
    throw new Error("CART_SELECTION_CHANGED");
  }
}

module.exports = {
  parseCartItemIds,
  cartSelectionFilter,
  assertSelectionFound,
};
