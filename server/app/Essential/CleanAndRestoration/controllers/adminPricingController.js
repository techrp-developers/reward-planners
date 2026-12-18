const pricing = require("../services/pricingService");
const wrap = require("./wrap");

// Every write records req.user.user_id as the responsible staff member.
exports.catalogue = wrap(async (req, res) => res.json({ success: true, data: await pricing.adminCatalogue() }));
exports.list = wrap(async (req, res) => res.json({ success: true, data: await pricing.adminList(req.query, req.user.role) }));
exports.detail = wrap(async (req, res) => res.json({ success: true, data: await pricing.adminGet(req.params.pricingId, req.user.role) }));
exports.create = wrap(async (req, res) => res.status(201).json({ success: true, data: await pricing.create(req.body, req.user.user_id, req.user.role) }));
exports.update = wrap(async (req, res) => res.json({ success: true, data: await pricing.update(req.params.pricingId, req.body, req.user.user_id, req.user.role) }));
exports.status = wrap(async (req, res) => res.json({ success: true, data: await pricing.setStatus(req.params.pricingId, req.body, req.user.user_id, req.user.role) }));
exports.preview = wrap(async (req, res) => res.json({ success: true, data: await pricing.preview(req.body || {}, req.user.role) }));
