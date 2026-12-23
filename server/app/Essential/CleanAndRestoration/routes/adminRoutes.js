const router = require("express").Router();
const controller = require("../controllers/adminController");
const pricing = require("../controllers/adminPricingController");
const payments = require("../controllers/paymentController");
const { authenticateToken, authorizeRoles } = require("../../../../middleware/auth");

router.use(authenticateToken, authorizeRoles("service_manager", "admin"));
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
