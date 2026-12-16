const express = require("express");
const router = express.Router();
const auth = require("../../../common/middlewares/auth");
const logisticsController = require("../controllers/logisticsController");
const {
  validateServiceability,
  validateCancelShipment,
  validateResolveNDR,
  validateGetTracking,
} = require("../middlewares/validators");
const {
  paymentLimiter,
  checkoutLimiter,
  generalLimiter,
} = require("../../../common/middlewares/rateLimiter");

// check service Availability
router.post(
  "/check-serviceability",
  auth,
  generalLimiter,
  validateServiceability,
  logisticsController.checkServiceAbility,
);

// Order Tracking
router.get(
  "/track-status/:orderId",
  auth,
  generalLimiter,
  validateGetTracking,
  logisticsController.getTracking,
);

// Shipment cancellation
router.post(
  "/shipment-cancel/:shipmentId",
  auth,
  checkoutLimiter,
  validateCancelShipment,
  logisticsController.cancelShipmentHandler,
);

// Failed delivery: the customer chooses retry, new address or cancel
router.post(
  "/ndr/:shipmentId",
  auth,
  checkoutLimiter,
  validateResolveNDR,
  logisticsController.resolveNdrHandler,
);

router.get(
  "/pincode/:pincode",
  auth,
  generalLimiter,
  require("../../../../controllers/courierToolsController").pincode,
);

module.exports = router;
