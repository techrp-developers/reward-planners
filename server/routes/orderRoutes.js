const express = require("express");
const router = express.Router();
const {managerScope}=require('../app/service/v1/middlewares/managerScope');
const { authenticateToken, authorizeRoles } = require("../middleware/auth");
const orderController = require("../controllers/orderController");
const ecommerceOrderController = require("../app/ecommerce/v1/controllers/orderController");

const returnRequests = require("../controllers/returnRequestController");
router.get("/return-requests", authenticateToken, authorizeRoles("vendor"), returnRequests.list);
router.get("/return-requests/:id", authenticateToken, authorizeRoles("vendor"), returnRequests.detail);
router.patch("/return-requests/:id", authenticateToken, authorizeRoles("vendor"), returnRequests.review);

router.get("/manager/return-requests", authenticateToken, authorizeRoles("vendor_manager", "admin"), returnRequests.list);
router.get("/manager/return-requests/:id", authenticateToken, authorizeRoles("vendor_manager", "admin"), returnRequests.detail);
router.patch("/manager/return-requests/:id", authenticateToken, authorizeRoles("vendor_manager", "admin"), returnRequests.review);

// Return journey after approval: vendors act on their own parcels, managers on all
const courierTools = require("../controllers/courierToolsController");
for (const [base, roles] of [
  ["/return-requests", ["vendor"]],
  ["/manager/return-requests", ["vendor_manager", "admin"]],
]) {
  const guard = [authenticateToken, authorizeRoles(...roles)];
  router.post(`${base}/:id/received`, ...guard, returnRequests.markReceived);
  router.post(`${base}/:id/inspect`, ...guard, returnRequests.inspect);
  router.post(`${base}/:id/rebook`, ...guard, returnRequests.rebook);
  router.post(`${base}/:id/refund`, ...guard, returnRequests.convertToRefund);
  router.get(`${base}/:id/label`, ...guard, courierTools.returnLabel);
}

// Get all orders
router.get(
  "/order-list",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.getOrderList,
);

// Get order details by order ID
router.get(
  "/order-details/:orderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.getAdminOrderDetails,
);

// ===================================Order details for vendor======================================================
// get order list of a vendor
router.get(
  "/order-summary",
  authenticateToken,
  authorizeRoles("vendor"),
  orderController.getOrderSummary,
);

// view orders
router.get(
  "/order-view/:vendorOrderId",
  authenticateToken,
  authorizeRoles("vendor"),
  orderController.viewVendorOrderDetails,
);

// vendor order stats (total orders excl. cancelled + total revenue)
router.get(
  "/order-stats",
  authenticateToken,
  authorizeRoles("vendor"),
  orderController.getOrderStats,
);

// ===================================Admin order cancellation========================================
// all cancellation requests
router.get(
  "/cancellation-requests",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.getCancellationRequests,
);

//  cancelled order details
router.get(
  "/cancellation-request/:orderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.getCancellationRequestDetails,
);

// approve cancellation request
router.post(
  "/approve-cancellation/:orderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.approveCancellation,
);

// reject cancellation request
router.post(
  "/reject-cancellation/:orderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.rejectCancellation,
);

// admin order cancellation requests
router.get(
  "/item-cancellation-requests",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.getItemCancellationRequests,
);

// admin item cancellation details
router.get(
  "/item-cancellation-request/:orderItemId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.getItemCancellationDetails,
);

// approve item cancellation request by admin
router.post(
  "/approve-item-cancellation/:orderItemId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.approveItemCancellation,
);

// reject item cancellation request by admin
router.post(
  "/reject-item-cancellation/:orderItemId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.rejectItemCancellation,
);

// ================================================Service======================================================
router.get(
  "/service-cancellation-requests",
  authenticateToken,
  authorizeRoles("vendor_manager", "service_manager", "admin"),
  managerScope(),
  orderController.getServiceCancellationRequests,
);

router.get(
  "/service-cancellation-request/:serviceOrderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "service_manager", "admin"),
  managerScope('order'),
  orderController.getServiceCancellationDetails,
);

// approve cancellation request
router.post(
  "/approve-service-cancellation/:serviceOrderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "service_manager", "admin"),
  managerScope('order'),
  orderController.approveServiceCancellation,
);

router.get(
  "/invoice/:orderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  ecommerceOrderController.getInvoiceForManager,
);

router.post(
  "/cancel-service/:serviceOrderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "service_manager", "admin"),
  managerScope('order'),
  orderController.cancelServiceAsManager,
);

// reject service cancellation
router.post(
  "/reject-service-cancellation/:serviceOrderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "service_manager", "admin"),
  managerScope('order'),
  orderController.rejectServiceCancellation,
);

// ====================================================MPS service=================================================
// approve cancellation request
router.post(
  "/approve-mps-service-cancellation/:serviceOrderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.approveMpsServiceCancellation,
);

// reject service cancellation
router.post(
  "/reject-mps-service-cancellation/:serviceOrderId",
  authenticateToken,
  authorizeRoles("vendor_manager", "admin"),
  orderController.rejectMpsServiceCancellation,
);

module.exports = router;
