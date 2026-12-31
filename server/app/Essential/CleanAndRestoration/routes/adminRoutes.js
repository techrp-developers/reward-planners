const router = require("express").Router();
const controller = require("../controllers/adminController");
const pricing = require("../controllers/adminPricingController");
const payments = require("../controllers/paymentController");
const { authenticateToken, authorizeRoles } = require("../../../../middleware/auth");

router.use(authenticateToken, authorizeRoles("service_manager", "admin"));
const settings = require("../services/notificationSettings");
const whatsapp = require("../services/enquiryWhatsApp");
const wrap = require("../controllers/wrap");
const validator = require("../validators/enquiryValidator");
router.get("/notifications", authorizeRoles("admin"), wrap(async (req, res) => {
  res.json({ settings: await settings.read(), ...await settings.options() });
}));
router.put("/notifications", authorizeRoles("admin"), wrap(async (req, res) => {
  res.json({ settings: await settings.save(req.body, req.user.user_id) });
}));
router.post("/enquiries/:enquiryId/notify-provider", wrap(async (req, res) => {
  await whatsapp.manual(validator.id(req.params.enquiryId, "enquiryId"));
  res.json({ success: true, message: "Provider notification queued or already requested." });
}));
router.get("/enquiries", controller.list);
router.get("/enquiries/:enquiryId", controller.detail);
router.patch("/enquiries/:enquiryId/status", controller.status);
router.post("/enquiries/:enquiryId/activities", controller.activity);
router.post("/enquiries/:enquiryId/final-bill", payments.finalBill);
router.get("/enquiries/:enquiryId/invoice", payments.staffInvoice);

// Pricing management (service_manager / admin). Vendor cost is visible to admin only.
router.get("/pricing/catalogue", pricing.catalogue);
router.post("/pricing/preview", pricing.preview);
router.get("/pricing", pricing.list);
router.post("/pricing", pricing.create);
router.get("/pricing/:pricingId", pricing.detail);
router.patch("/pricing/:pricingId", pricing.update);
router.patch("/pricing/:pricingId/status", pricing.status);

module.exports = router;
