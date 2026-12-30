const express = require("express");
const router = express.Router();
const campaignController = require("../controllers/campaignController");
const { uploadCampaignImage } = require("../middleware/mediaUpload/flashUpload");
const { authenticateToken, authorizeRoles } = require("../middleware/auth");

// ================================= ADMIN ROUTES =================================

router.get(
  "/redirect-targets",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.getRedirectTargets,
);

// Create campaign
router.post(
  "/campaigns",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  uploadCampaignImage,
  campaignController.createCampaign,
);

// Get all campaigns
router.get(
  "/campaigns",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.getCampaigns,
);

// Campaign details
router.get(
  "/campaigns/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.getCampaignById,
);

// Update campaign
router.put(
  "/campaigns/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  uploadCampaignImage,
  campaignController.updateCampaign,
);

// Update status
router.patch(
  "/campaigns/:id/status",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.updateStatus,
);

// Delete campaign
router.delete(
  "/campaigns/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.deleteCampaign,
);

// Campaign items
router.get(
  "/campaigns/:id/items",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.getCampaignItems,
);

router.get(
  "/featured-products/search",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.searchFeaturedProductOptions,
);

router.get(
  "/campaigns/:id/featured-products",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.getFeaturedProducts,
);

router.put(
  "/campaigns/:id/featured-products",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.saveFeaturedProducts,
);

// Available variants
router.get(
  "/campaigns/:id/available-variants",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.getAvailableVariants,
);

// Add items
router.post(
  "/campaigns/:id/items",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.addCampaignItems,
);

// Add every eligible variant of the selected products, categories, or subcategories
router.post(
  "/campaigns/:id/items/bulk",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.bulkAddCampaignItems,
);

// Update item
router.put(
  "/campaigns/:id/items/:variantId",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.updateCampaignItem,
);

// Delete item
router.delete(
  "/campaigns/:id/items/:variantId",
  authenticateToken,
  authorizeRoles("vendor_manager", "marketing_manager", "admin"),
  campaignController.removeCampaignItem,
);

module.exports = router;
