const router = require("express").Router();
const c = require("../controllers/customerController");
const payments = require("../controllers/paymentController");
const auth = require("../../../common/middlewares/auth");
const optionalAuth = require("../../../common/middlewares/optionalAuth");
// Pricing can be employee-specific: never let a shared cache store it.
const personal = (req, res, next) => { res.set("Cache-Control", "private, no-store"); res.vary("Authorization"); next(); };
const { generalLimiter } = require("../../../common/middlewares/rateLimiter");
const upload = require("../../../../middleware/mediaUpload/serviceCategoryUpload");
const imageUpload = (req, res, next) =>
  upload.single("photo")(req, res, (error) => {
    if (error)
      return res
        .status(400)
        .json({
          success: false,
          code: "VALIDATION_ERROR",
          message:
            error.code === "LIMIT_FILE_SIZE"
              ? "Image must be 5 MB or smaller"
              : "Only PNG, JPEG, and WebP images are allowed",
          errors: { photo: error.message },
        });
    next();
  });
router.get("/providers", c.providers);
router.get("/providers/:providerId/types", c.providerTypes);
router.get(
  "/providers/:providerId/types/:typeId/categories",
  personal,
  optionalAuth,
  c.providerCategories,
);
router.get("/types", c.types);
router.get("/types/:typeId/categories", personal, optionalAuth, c.categories);
router.get("/categories/:categoryId/form", personal, optionalAuth, c.form);
router.post("/pricing/estimate", personal, auth, generalLimiter, c.estimate);
router.post("/photos", auth, generalLimiter, imageUpload, c.uploadPhoto);
router.post("/enquiries", personal, auth, generalLimiter, c.create);
router.get("/enquiries", auth, c.list);
router.get("/enquiries/:enquiryId", personal, auth, c.detail);
router.get("/enquiries/:enquiryId/bill", personal, auth, payments.bill);
router.get("/enquiries/:enquiryId/invoice", personal, auth, generalLimiter, payments.invoice);
router.post("/enquiries/:enquiryId/payment/order", personal, auth, generalLimiter, payments.createOrder);
router.post("/enquiries/:enquiryId/payment/verify", personal, auth, generalLimiter, payments.verify);
module.exports = router;
