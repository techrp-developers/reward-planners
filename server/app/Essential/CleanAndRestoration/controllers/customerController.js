const cat = require("../models/catalogueModel");
const svc = require("../services/enquiryService");
const v = require("../validators/enquiryValidator");
const wrap = require("./wrap");
const pricing = require("../services/pricingService");
const userId = (req) => req.user?.user_id || null;

exports.types = wrap(async (req, res) =>
  res.json({ success: true, data: await cat.types() }),
);
exports.categories = wrap(async (req, res) =>
  res.json({
    success: true,
    data: await pricing.attachCategoryPricing(await cat.categories(v.id(req.params.typeId, "typeId")), null, userId(req)),
  }),
);
// data stays the field array older clients expect; pricing is added alongside it.
exports.form = wrap(async (req, res) => {
  const data = await svc.form(req.params.categoryId);
  const providerId = req.query.providerId ? v.id(req.query.providerId, "providerId") : null;
  res.json({ success: true, data, ...(await pricing.formPricing(req.params.categoryId, providerId, userId(req))) });
});
exports.estimate = wrap(async (req, res) =>
  res.json({ success: true, data: await pricing.customerEstimate(req.body, req.user.user_id) }),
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
    data: await pricing.attachCategoryPricing(
      await cat.providerCategories(
        v.id(req.params.providerId, "providerId"),
        v.id(req.params.typeId, "typeId"),
      ),
      v.id(req.params.providerId, "providerId"),
      userId(req),
    ),
  }),
);
