const express = require("express");
const router = express.Router();
const { authenticateToken, authorizeRoles } = require("../middleware/auth");
const LogisticsController = require("../controllers/logisticsController");


// NDR resolution
router.post(
  "/shipments/:shipmentId/resolve-ndr",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  LogisticsController.resolveNdr,
);

// logistics dashboard
router.get(
  "/summary",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  LogisticsController.getSummary,
);


// Shipments that need a person (failed delivery, courier cancellation, stuck tracking)
router.get(
  "/needs-attention",
  authenticateToken,
  authorizeRoles("admin", "vendor_manager"),
  LogisticsController.getNeedsAttention
);

// Status breakdown
router.get(
  "/status-breakdown",
  authenticateToken,
  authorizeRoles("admin", "vendor_manager"),
  LogisticsController.getStatusBreakdown
);

// NDR list
router.get(
  "/ndr",
  authenticateToken,
  authorizeRoles("admin", "vendor_manager"),
  LogisticsController.getNDRList
);

// SLA metrics
router.get(
  "/sla",
  authenticateToken,
  authorizeRoles("admin", "vendor_manager"),
  LogisticsController.getSLAMetrics
);

// Courier performance
router.get(
  "/couriers",
  authenticateToken,
  authorizeRoles("admin", "vendor_manager"),
  LogisticsController.getCourierPerformance
);

// Recent shipment events
router.get(
  "/events",
  authenticateToken,
  authorizeRoles("admin", "vendor_manager"),
  LogisticsController.getRecentEvents
);

// Ekart tools. Vendors are limited to their own shipments in the controller.
const courierTools = require("../controllers/courierToolsController");
const shipmentRoles = [authenticateToken, authorizeRoles("vendor", "vendor_manager", "admin")];
const staffOnly = [authenticateToken, authorizeRoles("vendor_manager", "admin")];

router.post("/shipments/labels", ...shipmentRoles, courierTools.labels);
router.post("/shipments/manifest", ...shipmentRoles, courierTools.manifest);
router.post("/shipments/dispatch-date", ...shipmentRoles, courierTools.dispatchDate);
router.post("/shipments/:shipmentId/ewbn", ...shipmentRoles, courierTools.ewbn);
router.get("/shipments/:shipmentId/courier-tracking", ...shipmentRoles, courierTools.detailedTracking);
router.post("/shipments/:shipmentId/replace-tracking", ...staffOnly, courierTools.replaceTracking);
router.post("/shipments/:shipmentId/mark-delivered", ...staffOnly, courierTools.markDelivered);
router.post("/ekart/estimate", ...staffOnly, courierTools.estimate);
router.get("/ekart/serviceability", ...staffOnly, courierTools.bulkServiceability);
router.get("/ekart/addresses", ...staffOnly, courierTools.addresses);
router.get("/ekart/webhooks", ...staffOnly, courierTools.webhooks);

module.exports = router;