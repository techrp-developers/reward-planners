const express = require("express");
const router = express.Router();
const VariantController = require("../controllers/variantController");
const { authenticateToken, authorizeRoles } = require("../middleware/auth");
const { productUpload } = require("../middleware/mediaUpload/productUpload");
const {
  ownsProduct,
  ownsVariant,
  ownsVariantImage,
} = require("../middleware/variantOwnership");

// Get variants by product
router.get(
  "/product/:productId",
  authenticateToken,
  authorizeRoles("vendor", "vendor_manager", "admin"),
  ownsProduct,
  VariantController.getVariantsByProduct,
);

// Get single variant
router.get(
  "/:variantId",
  authenticateToken,
  authorizeRoles("vendor", "vendor_manager", "admin"),
  ownsVariant,
  VariantController.getVariantById,
);

// Update variant
router.put(
  "/:variantId",
  authenticateToken,
  authorizeRoles("vendor"),
  ownsVariant,
  VariantController.updateVariant,
);

//  GET variant images
router.get(
  "/:variantId/images",
  authenticateToken,
  authorizeRoles("vendor", "vendor_manager", "admin"),
  ownsVariant,
  VariantController.getVariantImages,
);

// Upload variant images
router.post(
  "/:variantId/images",
  authenticateToken,
  authorizeRoles("vendor"),
  ownsVariant,
  productUpload.array("images", 7),
  VariantController.uploadVariantImages,
);

// reorder variant images
router.put(
  "/:variantId/images/reorder",
  authenticateToken,
  authorizeRoles("vendor"),
  ownsVariant,
  VariantController.reorderVariantImages,
);

//  Delete variant image
router.delete(
  "/images/:imageId",
  authenticateToken,
  authorizeRoles("vendor"),
  ownsVariantImage,
  VariantController.deleteVariantImage,
);

// Visibility
router.patch(
  "/visibility/:variantId",
  authenticateToken,
  authorizeRoles("vendor"),
  ownsVariant,
  VariantController.Visibility,
);

module.exports = router;
