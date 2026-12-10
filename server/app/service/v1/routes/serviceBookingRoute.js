// /v1/service-booking — customer booking details before payment (authenticated).
// Booking details never create an order; Place Order (service-checkout) validates and
// freezes them. Responses go only to the owning customer.
const express = require('express');
const db = require('../../../../config/database');
const auth = require('../../../common/middlewares/auth');
const CartModel = require('../models/serviceCartModel');
const { createServiceBookingModel } = require('../models/serviceBookingModel');

const router = express.Router();
const booking = createServiceBookingModel(db);
const handle = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('[service booking]', error.code || error.message); // never logs request bodies
    res.status(status).json({ success: false, code: error.code, message: status >= 500 ? 'Unable to process booking details. Please retry.' : error.message, ...(error.items ? { data: { items: error.items } } : {}) });
  }
};
const ok = (res, data) => { res.set('Cache-Control', 'no-store'); res.json({ success: true, data }); };

// Effective form for a service variant, with the signed-in customer's prefill values.
router.get('/form', auth, handle(async (req, res) => ok(res, await booking.effectiveForm(req.query.service_id, req.query.variant_id, req.user.user_id))));

// Create or update booking details (incomplete details are saved so the customer can return).
router.post('/details', auth, handle(async (req, res) => ok(res, await booking.saveDraft(req.user.user_id, req.body || {}))));
router.put('/details/:ref', auth, handle(async (req, res) => ok(res, await booking.saveDraft(req.user.user_id, { ...(req.body || {}), booking_ref: req.params.ref }))));
router.get('/details/:ref', auth, handle(async (req, res) => ok(res, await booking.getDraft(req.user.user_id, req.params.ref))));
router.delete('/details/:ref', auth, handle(async (req, res) => ok(res, await booking.deleteDraft(req.user.user_id, req.params.ref))));

// Re-check against the current form, variant and availability.
router.post('/details/:ref/validate', auth, handle(async (req, res) => ok(res, await booking.validateDraft(req.user.user_id, req.params.ref))));

// Booking summary: ?source=cart (every cart item) or ?booking_refs=a,b (buy-now / bundle).
router.get('/summary', auth, handle(async (req, res) => {
  await booking.ready();
  let lines;
  if (req.query.source === 'cart') {
    const cart = await CartModel.getOrCreateCart(req.user.user_id);
    const data = await CartModel.getCart(cart.id);
    lines = [...(data.individual_items || []), ...(data.bundles || []).flatMap(b => b.items)].map(item => ({ service_id: item.service_id, variant_id: item.variant_id, cart_item_id: item.id, service_name: item.service_name }));
  } else {
    const refs = String(req.query.booking_refs || req.query.booking_ref || '').split(',').filter(Boolean);
    const rows = [];
    for (const ref of refs.slice(0, 50)) { try { rows.push(await booking.getDraft(req.user.user_id, ref)); } catch { /* expired or foreign refs are reported as missing below */ } }
    lines = rows.map(row => ({ service_id: row.service_id, variant_id: row.variant_id, bundle_item_id: row.bundle_item_id, cart_item_id: row.cart_item_id }));
  }
  const state = await booking.forCheckout(db, req.user.user_id, lines, { refs: req.query.booking_refs || req.query.booking_ref });
  ok(res, { enforced: state.enforced, ready: state.ready, required_address_type: state.address_requirement, items: state.items });
}));

module.exports = router;
