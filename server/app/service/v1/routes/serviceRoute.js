const express = require("express");
const router = express.Router();
const {managedCatalogueOnly}=require('../middlewares/managerScope');
const ServiceController = require("../controllers/serviceController");
const upload = require("../../../../middleware/mediaUpload/serviceCategoryUpload");
const {
  authenticateToken,
  authorizeRoles,
} = require("../../../../middleware/auth");
const auth = require("../../../common/middlewares/auth");

// Fetch Active Services
router.get("/all-services", ServiceController.getServices);

// Service search suggestions
router.get("/search/suggestions", ServiceController.getSearchSuggestions);

// save search history
router.post("/search/history", auth, ServiceController.saveSearchHistory);

// Get search history
router.get("/search/history", auth, ServiceController.getSearchHistory);

// Clear search history
router.delete("/search/history", auth, ServiceController.clearSearchHistory);

// Get By Id
router.get("/find/:id", ServiceController.getServiceById);

// Get by category Id
router.get("/by-category/:categoryId", ServiceController.getServicesByCategory);

// Aggregated api call for service details
router.get("/details/:id", ServiceController.getServiceDetails);

// ======================Admin Routes===================================
// Admin create services
router.post(
  "/create-service",
  authenticateToken,
  authorizeRoles("vendor_manager", "service_manager", "admin"),
  managedCatalogueOnly,
  upload.single("service_image"),
  ServiceController.createService,
);

// Admin update service
router.put(
  "/update/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "service_manager", "admin"),
  managedCatalogueOnly,
  upload.single("service_image"),
  ServiceController.updateService,
);

// Admin delete service
router.delete(
  "/remove/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "service_manager", "admin"),
  managedCatalogueOnly,
  ServiceController.deleteService,
);

// ======================================Feedback from user====================================================
router.post("/feedback", auth, ServiceController.submitFeedback);

// ============================================Home sections=======================================================

// Api for advertisement
router.get("/home", ServiceController.getHomeSections);
router.get("/home/sections/:sectionKey", ServiceController.getHomeSectionItems);

// Related
router.get("/related/:serviceId", ServiceController.getRelatedServices);

// Support contact, trust statistics and wallet capabilities (replaces the app's static supportConfig)
router.get("/support-config", ServiceController.getSupportConfig);

// Home sections are managed through Service Manager → Home Screen Management
// (draft → validate → publish). Direct writes here would bypass validation and be
// overwritten on the next publish, so they are refused. Audit 2026-12-02: no caller
// in the dashboard, the mobile app or other local projects. Reads remain available.
function homeLayoutManaged(req, res) {
  console.warn(`[service home] blocked legacy write ${req.method} ${req.originalUrl} by user ${req.user?.user_id}`);
  res.status(409).json({ success: false, code: "HOME_LAYOUT_MANAGED", message: "Home sections are managed in Service Manager → Home Screen Management. Edit the draft there and publish it." });
}

// Admin create home section(banners,quick services etc)
router.post(
  "/home-sections",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  homeLayoutManaged,
);

// Admin home section details
router.get(
  "/home-sections",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ServiceController.getAdminHomeSections,
);

// Admin home section update
router.put(
  "/home-sections/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  homeLayoutManaged,
);

// Admin home section delete
router.delete(
  "/home-sections/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  homeLayoutManaged,
);

// ===========================Add items to sections======================================================
// Admin add items to home section
router.post(
  "/home-sections/:sectionId/items",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  homeLayoutManaged,
);

// Admin Get section items
router.get(
  "/home-sections/:sectionId/items",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ServiceController.getSectionItems,
);

// Admin remove item from section
router.delete(
  "/home-section-items/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  homeLayoutManaged,
);

// ===============================Admin related api's====================================================================
// admin create related services
router.post(
  "/related-services",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ServiceController.addRelatedService,
);

// admin show related services
router.get(
  "/related-services/:serviceId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ServiceController.getAdminRelatedServices,
);

// admin update related service
router.put(
  "/related-services/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ServiceController.updateRelatedService,
);

// admin delete related service
router.delete(
  "/related-services/:id",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ServiceController.deleteRelatedService,
);

// ===============================================Top picks=====================================
// Top picks
router.get("/top-picks", ServiceController.getTopPicks);

// value added services
router.get("/value-added/:serviceId", ServiceController.getValueAddedServices);

module.exports = router;
