// Bundle pricing reconciliation for Service Manager.
// Checkout charges the SUM of service_bundle_items.price for a full bundle (or a live
// bundle banner offer); listings show service_bundles.bundle_price. When they differ the
// manager resolves it with an approved amount — nothing is chosen automatically.
const crypto = require('node:crypto');
const P = require('../utils/managerPolicy');
const M = require('../utils/serviceMoney');
const { loadCatalogue, priceVariant } = require('../utils/serviceHomeResolver');
const homeCache = require('../utils/serviceHomeCache');

const version = row => crypto.createHash('sha1').update(JSON.stringify(row)).digest('hex');

/**
 * New item prices (paise) for a reconciliation request. Pure, so it is unit-tested.
 * listing_to_checkout keeps item prices; distribute_total splits an approved amount in
 * proportion to current item prices (rounding on the last item); item_prices sets each.
 */
function reconcile(items, body) {
  const prices = new Map(items.map(item => [Number(item.id), M.paise(String(item.price))]));
  if (body.mode === 'item_prices') {
    for (const entry of body.items || []) {
      if (!prices.has(Number(entry.id))) throw P.invalid('An item does not belong to this bundle.');
      prices.set(Number(entry.id), M.paise(P.money(entry.price)));
    }
  } else if (body.mode === 'distribute_total') {
    const total = M.paise(P.money(body.approved_total));
    if (total <= 0n) throw P.invalid('Enter the approved bundle price.');
    const split = M.split(items.map(item => M.decimal(M.paise(String(item.price)))), M.decimal(total));
    items.forEach((item, index) => prices.set(Number(item.id), M.paise(String(split[index]))));
  } else if (body.mode !== 'listing_to_checkout') throw P.invalid('Choose how to reconcile the bundle price.');
  for (const price of prices.values()) if (price <= 0n) throw P.invalid('Every service in a bundle needs a price above zero.');
  return prices;
}

function createBundlePricingModel(db) {
  async function load(conn, bundleIds, lock = false) {
    if (!bundleIds.length) return [];
    const [bundles] = await conn.query(`SELECT id,name,type,status,bundle_price,original_price,updated_at FROM service_bundles WHERE id IN (?) ORDER BY id${lock ? ' FOR UPDATE' : ''}`, [bundleIds]);
    const [items] = await conn.query(`SELECT bi.id,bi.bundle_id,bi.service_id,bi.variant_id,bi.price,bi.is_required,s.name AS service_name,v.title AS variant_title
      FROM service_bundle_items bi JOIN services s ON s.id=bi.service_id JOIN service_variants v ON v.id=bi.variant_id WHERE bi.bundle_id IN (?) ORDER BY bi.sort_order,bi.id${lock ? ' FOR UPDATE' : ''}`, [bundleIds]);
    const cat = await loadCatalogue(conn, { services: items.map(item => item.service_id) });
    return bundles.map(bundle => {
      const parts = items.filter(item => Number(item.bundle_id) === Number(bundle.id)).map(item => {
        let customer = null, mode = null;
        try { const pricing = priceVariant(cat, cat.variants.get(Number(item.variant_id))); mode = pricing.pricing_mode; customer = pricing.enquiry_only ? null : pricing.regular_payable; } catch { /* unpriced variant */ }
        return { ...item, individual_payable: customer, pricing_mode: mode };
      });
      const checkout = parts.reduce((sum, item) => sum + M.paise(item.price), 0n);
      const individual = parts.every(item => item.individual_payable !== null) ? parts.reduce((sum, item) => sum + M.paise(item.individual_payable), 0n) : null;
      const listed = bundle.bundle_price === null ? null : M.paise(bundle.bundle_price);
      return {
        ...bundle, items: parts, version: version({ bundle, items: parts.map(({ id, price }) => ({ id, price })) }),
        checkout_full_price: M.decimal(checkout), individual_total: individual === null ? null : M.decimal(individual),
        listed_matches_checkout: listed !== null && listed === checkout,
        difference: listed === null ? null : (listed >= checkout ? '' : '-') + M.decimal(listed >= checkout ? listed - checkout : checkout - listed),
      };
    });
  }

  async function list() {
    const [rows] = await db.query('SELECT id FROM service_bundles ORDER BY id');
    return load(db, rows.map(row => row.id));
  }

  /**
   * body: { mode: 'listing_to_checkout' | 'distribute_total' | 'item_prices', approved_total?, items?: [{id, price}],
   *         original_price?, reason, approval_reference, version, confirm_live_change }
   */
  async function update(bundleId, body, actor) {
    const reason = P.text(body.reason, 'Change reason', 500);
    const approval = P.text(body.approval_reference, 'Approval reference', 120);
    if (!['listing_to_checkout', 'distribute_total', 'item_prices'].includes(body.mode)) throw P.invalid('Choose how to reconcile the bundle price.');
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [before] = await load(conn, [bundleId], true);
      if (!before) throw P.invalid('Bundle not found.', 404);
      if (body.version !== before.version) throw P.invalid('This bundle changed. Reload before saving.', 409);
      if (Number(before.status) === 1 && body.confirm_live_change !== true) throw P.invalid('This bundle is live. Confirm that customers will see and pay the new price immediately.', 409);
      if (!before.items.length) throw P.invalid('This bundle has no services.');
      const prices = reconcile(before.items, body);
      const checkout = [...prices.values()].reduce((a, b) => a + b, 0n);
      const listing = M.decimal(checkout); // listing always equals what checkout will charge after reconciliation
      const original = body.original_price === undefined || body.original_price === '' ? before.original_price : P.money(body.original_price);
      if (original !== null && M.paise(original) < checkout) throw P.invalid('The comparison (original) price cannot be lower than the bundle price.');
      for (const [id, price] of prices) await conn.query('UPDATE service_bundle_items SET price=? WHERE id=? AND bundle_id=?', [M.decimal(price), id, bundleId]);
      await conn.query('UPDATE service_bundles SET bundle_price=?, original_price=? WHERE id=?', [listing, original, bundleId]);
      const [after] = await load(conn, [bundleId]);
      await conn.query(`INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json) VALUES (?,'in_house','service_bundles',?,'bundle_pricing',?,?,?)`,
        [actor, bundleId, `${reason} [approval: ${approval}]`.slice(0, 500),
          JSON.stringify({ bundle_price: before.bundle_price, original_price: before.original_price, checkout: before.checkout_full_price, items: before.items.map(({ id, price }) => ({ id, price })) }),
          JSON.stringify({ mode: body.mode, approval_reference: approval, bundle_price: after.bundle_price, original_price: after.original_price, checkout: after.checkout_full_price, items: after.items.map(({ id, price }) => ({ id, price })) })]);
      await conn.commit();
      homeCache.invalidate('bundle pricing');
      return after;
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  }

  return { list, update };
}

module.exports = { createBundlePricingModel, reconcile };
