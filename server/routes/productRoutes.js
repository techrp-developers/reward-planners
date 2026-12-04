const express = require("express");
const router = express.Router();
const ProductController = require("../controllers/productController");
const { productUpload } = require("../middleware/mediaUpload/productUpload");
const { bulkProductUpload } = require("../middleware/mediaUpload/bulkProductUpload");
const { authenticateToken, authorizeRoles } = require("../middleware/auth");

// Section choices include previously assigned inactive sections when editing.
router.get("/section-options", authenticateToken, authorizeRoles("vendor"), async (req, res) => {
  const db = require("../config/database");
  try {
    const rawId = req.query.product_id;
    const productId = rawId === undefined ? null : Number(rawId);
    if (rawId !== undefined && (typeof rawId !== "string" || !Number.isSafeInteger(productId) || productId < 1)) {
      return res.status(400).json({ success: false, message: "Invalid product ID" });
    }
    if (productId !== null) {
      const [[product]] = await db.execute("SELECT product_id FROM eproducts WHERE product_id=? AND vendor_id=? AND is_deleted=0", [productId, req.user.vendor_id || null]);
      if (!product) return res.status(404).json({ success: false, message: "Product not found" });
    }
    const [data] = await db.execute(`SELECT ss.section_id, ss.name, ss.is_active,
      (ps.product_id IS NOT NULL) AS selected FROM store_sections ss
      LEFT JOIN product_sections ps ON ps.section_id=ss.section_id AND ps.product_id=?
      WHERE ss.is_active=1 OR ps.product_id IS NOT NULL ORDER BY ss.sort_order, ss.section_id`, [productId]);
    res.json({ success: true, data });
  } catch (error) {
    console.error("Section options error:", error.code || error.message);
    res.status(500).json({ success: false, message: "Unable to load sections" });
  }
});

const { processCoverImage, prepareCoverImage } = require("../controllers/coverImageController");
const { coverImageUpload, coverImageLimiter, coverImageConcurrency } = require("../middleware/mediaUpload/coverImageUpload");

router.post(
  "/process-cover-image",
  authenticateToken,
  authorizeRoles("vendor"),
  coverImageLimiter,
  coverImageConcurrency,
  coverImageUpload,
  processCoverImage,
);

// Free manual preparation: no provider call, R2 upload or database write.
router.post(
  "/prepare-cover-image",
  authenticateToken,
  authorizeRoles("vendor"),
  coverImageLimiter,
  coverImageUpload,
  prepareCoverImage,
);

// CREATE PRODUCT (images + ALL category documents)
router.post(
  "/create-product",
  authenticateToken,
  authorizeRoles("vendor"),
  productUpload.any(),
  ProductController.createProduct,
);

// validate Bulk upload
router.post(
  "/validate-bulk-upload",
  authenticateToken,
  authorizeRoles("vendor"),
  bulkProductUpload.single("file"),
  ProductController.bulkValidate,
);

// upload bulk products
router.post(
  "/bulk-upload",
  authenticateToken,
  authorizeRoles("vendor"),
  productUpload.any(),
  ProductController.bulkUpload,
);

// Update product approval
// router.put(
//   "/status/:productId",
//   authenticateToken,
//   authorizeRoles("vendor_manager", "admin"),
//   ProductController.updateStatus
// );

// Update product by vendor
router.put(
  "/update-product/:id",
  authenticateToken,
  authorizeRoles("vendor"),
  productUpload.any(),
  ProductController.updateProduct,
);

// Delete product by vendor
router.delete(
  "/delete-product/:id",
  authenticateToken,
  authorizeRoles("vendor"),
  ProductController.deleteProduct,
);

// delete product admin side
router.delete(
  "/remove-product/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ProductController.removeProduct,
);

// Get all products
router.get(
  "/all-products",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ProductController.getAllProductDetails,
);

router.get(
  "/product-list",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ProductController.getAllProductList
);

// Download Report for products
router.get(
  "/download-product-report",
  authenticateToken,
  authorizeRoles("vendor", "vendor_manager", "admin"),
  ProductController.getProductReport,
);

// Get products by vendor(admin and vendor manager can check)
router.get(
  "/vendor-products/:vendorId",
  authenticateToken,
  authorizeRoles("admin", "vendor_manager"),
  ProductController.getProductsByVendor,
);

// My Listed Products
router.get(
  "/my-listed-products",
  authenticateToken,
  authorizeRoles("vendor"),
  ProductController.getMyListedProducts,
);

// approved List
router.get(
  "/approved-list",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin", "warehouse_manager"),
  ProductController.approvedProductList,
);

// get all the approved products for stock-in
router.get(
  "/approved-products/:productId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin", "warehouse_manager"),
  ProductController.approvedProducts,
);

// send for approval
router.post(
  "/submission/:productId",
  authenticateToken,
  authorizeRoles("vendor"),
  ProductController.approvalRequest,
);

// get product Documents
router.get(
  "/category/required_docs/:id",
  authenticateToken,
  authorizeRoles("vendor", "admin", "vendor_manager"),
  ProductController.getRequiredDocuments,
);

// Product Visibility
router.patch(
  "/visibility/:productId",
  authenticateToken,
  authorizeRoles("vendor"),
  ProductController.Visibility,
);

// Product Search
router.patch(
  "/searchable/:productId",
  authenticateToken,
  authorizeRoles("vendor"),
  ProductController.Searchable,
);

router.get(
  "/:productId/delivery-fee-estimate",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ProductController.getDeliveryFeeEstimate,
);

// Get product by ID
router.get(
  "/:id",
  authenticateToken,
  authorizeRoles("vendor", "vendor_manager", "admin"),
  ProductController.getProductDetailsById,
);

module.exports = router;
