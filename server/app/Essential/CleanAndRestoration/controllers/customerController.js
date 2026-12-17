const cat = require("../models/catalogueModel");
const svc = require("../services/enquiryService");
const v = require("../validators/enquiryValidator");
const wrap = require("./wrap");

exports.types = wrap(async (req, res) =>
  res.json({ success: true, data: await cat.types() }),
);
exports.categories = wrap(async (req, res) =>
  res.json({
    success: true,
    data: await cat.categories(v.id(req.params.typeId, "typeId")),
  }),
);
exports.form = wrap(async (req, res) =>
  res.json({ success: true, data: await svc.form(req.params.categoryId) }),
);
exports.create = wrap(async (req, res) =>
  res
    .status(201)
    .json({
      success: true,
      data: await svc.create(req.body, req.user.user_id),
    }),
);
exports.uploadPhoto = wrap(async (req, res) =>
  res
    .status(201)
    .json({
      success: true,
      data: await svc.uploadPhoto(req.file, req.user.user_id),
    }),
);
exports.list = wrap(async (req, res) =>
  res.json({
    success: true,
    data: await svc.listCustomer(req.user.user_id, req.query),
  }),
);
exports.detail = wrap(async (req, res) =>
  res.json({
    success: true,
    data: await svc.detail(req.params.enquiryId, req.user.user_id),
  }),
);


// An empty catalogue, or providers that are not accepting enquiries yet, is a
// normal answer: the app shows its own empty / "not accepting" state. Submitting
// an enquiry still answers 503 EXTERNAL_SERVICES_NOT_CONFIGURED (enquiryService).
exports.providers = wrap(async (req, res) =>
  res.json({ success: true, data: await cat.providers() }),
);
exports.providerTypes = wrap(async (req, res) =>
  res.json({
    success: true,
    data: await cat.providerTypes(v.id(req.params.providerId, "providerId")),
  }),
);
exports.providerCategories = wrap(async (req, res) =>
  res.json({
    success: true,
    data: await cat.providerCategories(
      v.id(req.params.providerId, "providerId"),
      v.id(req.params.typeId, "typeId"),
    ),
  }),
);
