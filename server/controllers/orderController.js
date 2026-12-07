const orderModel = require("../models/orderModel");
const db = require("../config/database");
const courierService = require("../services/courier/courierService");
const ServiceOrderModel = require("../app/service/v1/models/serviceOrderModel");
const { sendOpsAlert } = require("../services/alertService");
const EcommerceRefundService = require("../services/Razorpay/ecommerceRefundService");
const ItemCancellationModel = require("../models/itemCancellationModel");
const { notifyUser } = require("../app/common/utils/notification");
const {
  sendEcommerceOrderStatusMail,
} = require("../services/mailBuilder/ecommerceOrderStatus");
const {
  enqueueEcommerceOrderStatusWhatsApp,
} = require("../services/whatsapp/ecommerceOrderStatusWhatsApp");
const { sendServiceCancellationDecisionEmail } = require("../services/mailBuilder/serviceOrderNotification");
const Razorpay = require("razorpay");

const razorpay = new Razorpay({
  key_id: process.env.RAZOR_API_KEY,
  key_secret: process.env.RAZOR_SECRET_KEY,
});

// Courier errors arrive as strings, { message }, { error: {...} } or arrays;
// always reduce them to readable text so the client never gets an object.
function getCourierErrorMessage(result) {
  const pick = (value) => {
    if (!value) return null;
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return pick(value[0]);
    if (typeof value === "object") {
      return pick(value.message) || pick(value.error) || pick(value.data) || JSON.stringify(value);
    }
    return String(value);
  };
  return pick(result?.error) || pick(result?.message) || pick(result?.data) || "Courier rejected the cancellation";
}

function getServiceCancellationError(error) {
  if (/^(SERVICE_|INVALID_SERVICE_)/.test(error.code || '') && [400,409,503].includes(error.status)) {
    return {status:error.status,message:error.message};
  }
  const errors = {
    CANCELLATION_REQUEST_NOT_FOUND: [404, "Cancellation request not found"],
    INVALID_CANCELLATION_STATE: [409, "Cancellation request has already been decided"],
    ORDER_ALREADY_CANCELLED: [409, "Service order is already cancelled"],
    ORDER_NOT_PAID: [409, "Only paid service orders can be refunded"],
    ORDER_NOT_CANCELLABLE: [409, "Service order is no longer eligible for cancellation"],
    REFUND_ALREADY_DONE: [409, "Refund has already been completed"],
    PAYMENT_ID_MISSING: [409, "Payment reference is missing; manual review is required"],
  };
  const [status, message] = errors[error.message] || [500, "Unable to process cancellation"];
  return { status, message };
}

class OrderController {
  async getOrderList(req, res) {
    try {
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 10;

      const filters = {
        orderId: req.query.order_id ? Number(req.query.order_id) : null,
        orderRef: req.query.order_ref || null,
        status: req.query.status || null,
        userId: req.query.user_id ? Number(req.query.user_id) : null,
        companyId: req.query.company_id ? Number(req.query.company_id) : null,
        fromDate: req.query.from_date || null,
        toDate: req.query.to_date || null,
        page,
        limit,
      };

      const { orders, total } = await orderModel.getAdminOrderHistory(filters);

      return res.json({
        success: true,
        orders,
        total,
        totalPages: Math.ceil(total / limit),
        currentPage: page,
      });
    } catch (error) {
      console.error("Admin order history error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch admin order history",
      });
    }
  }

  // order Details
  async getAdminOrderDetails(req, res) {
    try {
      const orderId = Number(req.params.orderId);

      if (!orderId) {
        return res.status(400).json({
          success: false,
          message: "Invalid order id",
        });
      }

      const data = await orderModel.getAdminOrderDetails(orderId);

      return res.json({
        success: true,
        ...data,
      });
    } catch (error) {
      console.error("Admin order details error:", error);

      if (error.message === "ORDER_NOT_FOUND") {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to fetch order details",
      });
    }
  }

  // GetVendor order summary
  async getOrderSummary(req, res) {
    try {
      const vendorId = req.user?.vendor_id;

      if (!vendorId) {
        return res.status(404).json({
          success: false,
          message: "Vendor ID is required",
        });
      }

      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 10;
      const offset = (page - 1) * limit;

      const data = await orderModel.getOrderSummary({
        vendorId,
        limit,
        offset,
      });

      return res.json({
        success: true,
        ...data,
      });
    } catch (error) {
      console.error("Vendor order list error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to fetch orders",
      });
    }
  }

  // Get vendor order stats (total orders excl. cancelled + total revenue)
  async getOrderStats(req, res) {
    try {
      const vendorId = req.user?.vendor_id;

      if (!vendorId) {
        return res.status(404).json({
          success: false,
          message: "Vendor ID is required",
        });
      }

      const stats = await orderModel.getVendorOrderStats(vendorId);

      return res.json({
        success: true,
        stats,
      });
    } catch (error) {
      console.error("Vendor order stats error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to fetch order stats",
      });
    }
  }

  // view vendor Order Details
  async viewVendorOrderDetails(req, res) {
    try {
      const vendorId = req.user.vendor_id;
      if (!vendorId) {
        return res.status(404).json({
          success: false,
          message: "Vendor ID is required",
        });
      }

      const vendorOrderId = Number(req.params.vendorOrderId);

      if (!vendorOrderId) {
        return res.status(400).json({
          success: false,
          message: "Invalid order",
        });
      }

      const data = await orderModel.viewVendorOrderDetails(
        vendorOrderId,
        vendorId,
      );

      return res.json({
        success: true,
        ...data,
      });
    } catch (error) {
      console.error("Vendor order details error:", error);

      if (error.message === "ORDER_NOT_FOUND") {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to fetch order details",
      });
    }
  }

  // ==================================== cancellation====================================================
  //  List cancellation requests
  async getCancellationRequests(req, res) {
    try {
      const data = await orderModel.getCancellationRequests();

      return res.json({
        success: true,
        requests: data,
      });
    } catch (error) {
      console.error("Cancellation requests error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to fetch cancellation requests",
      });
    }
  }

  // Get cancellation request details
  async getCancellationRequestDetails(req, res) {
    try {
      const orderId = Number(req.params.orderId);

      const data = await orderModel.getCancellationRequestDetails(orderId);

      return res.json({
        success: true,
        data,
      });
    } catch (error) {
      console.error("Cancellation request details error:", error);

      if (error.message === "ORDER_NOT_FOUND") {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to fetch cancellation request",
      });
    }
  }

  // Approve order cancellation
  async approveCancellation(req, res) {
    const conn = await db.getConnection();

    try {
      await conn.beginTransaction();

      const orderId = Number(req.params.orderId);

      const refundData = await orderModel.approveCancellation(orderId, conn);

      await conn.commit();

      // ==========================
      // COURIER CANCELS — after commit, outside transaction
      // ==========================
      if (refundData?.cancellableShipments?.length) {
        for (const shipment of refundData.cancellableShipments) {
          try {
            const cancelResult =
              await courierService.cancelAtCourier(
                shipment.awb_number,
              );
            if (!cancelResult?.status) {
              throw new Error(
                cancelResult?.error?.message ||
                  cancelResult?.error ||
                  "Courier cancellation rejected",
              );
            }
            await db.query(
              `UPDATE order_shipments
               SET cancel_sync_status = 'completed',
                   cancel_sync_attempts = cancel_sync_attempts + 1,
                   cancel_sync_last_error = NULL
               WHERE id = ?`,
              [shipment.id],
            );
          } catch (e) {
            // Non-fatal — DB already cancelled, courier may already have it
            console.warn(
              `[approveCancellation] Courier cancel failed for AWB ${shipment.awb_number}:`,
              e.message,
            );
            await db.query(
              `UPDATE order_shipments
               SET cancel_sync_status = 'failed',
                   cancel_sync_attempts = cancel_sync_attempts + 1,
                   cancel_sync_last_error = ?
               WHERE id = ?`,
              [e.message, shipment.id],
            );
          }
        }
      }

      // ==========================
      // REFUND — after commit
      // ==========================
      if (refundData?.razorpay_payment_id && Number(refundData.amount) > 0) {
        try {
          await EcommerceRefundService.processRefund({
            orderId,
            paymentId: refundData.payment_id,
            amount: refundData.amount,
            refundKey: `order_${orderId}_cancel_refund`,
          });
        } catch (err) {
          // Refund failed — DB is in clean cancelled state
          // but money not returned — ops must intervene
          sendOpsAlert({
            level: "critical",
            category: "refund",
            message: `Refund FAILED for cancelled order ${orderId} — MANUAL REFUND REQUIRED`,
            meta: {
              orderId,
              razorpay_payment_id: refundData.razorpay_payment_id,
              amount: refundData.amount,
              error: err.message,
            },
          }).catch(() => {});
        }
      }

      sendEcommerceOrderStatusMail({
        orderId,
        status: "cancelled",
      }).catch((mailError) =>
        console.error("Order cancellation mail failed:", mailError),
      );
      enqueueEcommerceOrderStatusWhatsApp({
        orderId,
        status: "cancelled",
      }).catch((whatsAppError) =>
        console.error("Order cancellation WhatsApp failed:", whatsAppError),
      );

      return res.json({
        success: true,
        message: "Cancellation approved successfully",
      });
    } catch (error) {
      await conn.rollback();

      console.error("Approve cancellation error:", error);

      if (error.message === "ORDER_NOT_FOUND") {
        return res
          .status(404)
          .json({ success: false, message: "Order not found" });
      }

      if (error.message === "INVALID_CANCELLATION_STATE") {
        return res
          .status(400)
          .json({ success: false, message: "No pending cancellation request" });
      }

      if (error.message === "ORDER_ALREADY_CANCELLED") {
        return res
          .status(400)
          .json({ success: false, message: "Order already cancelled" });
      }

      if (error.message === "CANCELLATION_NOT_ALLOWED") {
        return res.status(400).json({
          success: false,
          message: "Order has already entered shipment and cannot be cancelled",
        });
      }

      if (error.message === "REFUND_ALREADY_DONE") {
        return res
          .status(400)
          .json({ success: false, message: "Refund already processed" });
      }

      return res
        .status(500)
        .json({ success: false, message: "Unable to approve cancellation" });
    } finally {
      conn.release();
    }
  }

  // Rejection order cancellation
  async rejectCancellation(req, res) {
    const conn = await db.getConnection();

    try {
      await conn.beginTransaction();

      const orderId = Number(req.params.orderId);

      await orderModel.rejectCancellation(orderId, conn);

      await conn.commit();

      return res.json({ success: true, message: "Cancellation rejected" });
    } catch (error) {
      await conn.rollback();

      console.error("Reject cancellation error:", error);

      if (error.message === "ORDER_NOT_FOUND") {
        return res
          .status(404)
          .json({ success: false, message: "Order not found" });
      }

      if (error.message === "INVALID_CANCELLATION_STATE") {
        return res
          .status(400)
          .json({ success: false, message: "No pending cancellation request" });
      }

      return res
        .status(500)
        .json({ success: false, message: "Unable to reject cancellation" });
    } finally {
      conn.release();
    }
  }

  async getItemCancellationRequests(req, res) {
    try {
      const data = await ItemCancellationModel.list({
        status: req.query.status || "requested",
        page: Math.max(1, Number.parseInt(req.query.page, 10) || 1),
        limit: Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20)),
      });
      return res.json({ success: true, ...data });
    } catch (error) {
      console.error("Item cancellation requests error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch item cancellation requests",
      });
    }
  }

  async getItemCancellationDetails(req, res) {
    try {
      const data = await ItemCancellationModel.details(
        Number(req.params.orderItemId),
      );
      return res.json({ success: true, data });
    } catch (error) {
      if (error.message === "CANCELLATION_REQUEST_NOT_FOUND") {
        return res.status(404).json({
          success: false,
          message: "Item cancellation request not found",
        });
      }
      console.error("Item cancellation details error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch item cancellation details",
      });
    }
  }

  async approveItemCancellation(req, res) {
    const conn = await db.getConnection();
    try {
      const orderItemId = Number(req.params.orderItemId);
      const candidate =
        await ItemCancellationModel.getCourierCancellationCandidate(
          orderItemId,
        );
      let courierCancellationConfirmed = false;
      // Ops sometimes cancel the AWB directly in the courier panel; the
      // courier API then answers "Unable to cancel". The manager confirms the
      // manual cancellation so the refund can proceed, and it is audited.
      const courierCancelledManually =
        req.body?.courierCancelledManually === true;
      let approvalMeta = null;

      if (candidate.requiresCourierCancellation && courierCancelledManually) {
        courierCancellationConfirmed = true;
        approvalMeta = {
          courier_cancelled_manually: true,
          awb_number: candidate.awb_number,
          confirmed_by: req.user?.user_id || null,
        };
      } else if (candidate.requiresCourierCancellation) {
        const courierResult =
          await courierService.cancelAtCourier(
            candidate.awb_number,
          );
        const reason = getCourierErrorMessage(courierResult);
        // A shipment already cancelled at the courier is the outcome we need,
        // so it must not block the refund forever.
        if (!courierResult?.status && !/already\s+cancel/i.test(reason)) {
          const error = new Error("COURIER_CANCELLATION_FAILED");
          error.cause = `Courier: ${reason}`;
          throw error;
        }
        courierCancellationConfirmed = true;
      }

      await conn.beginTransaction();
      const refund = await ItemCancellationModel.approve(
        orderItemId,
        conn,
        { courierCancellationConfirmed, approvalMeta },
      );
      await conn.commit();

      if (refund.original > 0) {
        try {
          await EcommerceRefundService.processRefund({
            orderId: refund.order_id,
            orderItemId,
            shipmentId: refund.shipment_id,
            vendorOrderId: refund.vendor_order_id,
            paymentId: refund.payment_id,
            amount: refund.original,
            refundKey: `item_${orderItemId}_cancel_refund`,
          });
        } catch (error) {
          await db.execute(
            `UPDATE ecommerce_item_cancellations
             SET refund_status = 'failed' WHERE order_item_id = ?`,
            [orderItemId],
          );
          await db.execute(
            `INSERT INTO ecommerce_item_cancellation_timeline
              (order_item_id, event, meta)
             VALUES (?, 'refund_failed', ?)`,
            [orderItemId, JSON.stringify({ error: error.message })],
          );
          sendOpsAlert({
            level: "critical",
            category: "refund",
            message: `Item cancellation refund failed for item ${orderItemId}`,
            meta: {
              orderId: refund.order_id,
              orderItemId,
              amount: refund.original,
              error: error.message,
            },
          }).catch(() => {});
        }
      }

      notifyUser(
        {
          userId: refund.user_id,
          module: "ecommerce",
          type: "item_cancellation_approved",
          title: "Item cancellation approved",
          message: "Your item was cancelled and its refund is being processed.",
          icon: "x-circle",
          reference_type: "order_item",
          reference_id: orderItemId,
          action_url: `/orders/order-details/${refund.order_id}`,
        },
        "item cancellation approved",
      );

      return res.json({
        success: true,
        message: "Item cancellation approved",
        data: {
          order_item_id: orderItemId,
          refund_amount: refund.total,
          refund_status: refund.original > 0 ? "initiated" : "completed",
        },
      });
    } catch (error) {
      await conn.rollback().catch(() => {});
      const errors = {
        CANCELLATION_REQUEST_NOT_FOUND: [404, "Item cancellation request not found"],
        INVALID_CANCELLATION_STATE: [409, "Cancellation request was already decided"],
        SHIPMENT_ALREADY_BOOKED: [
          409,
          "The shipment has already moved beyond pickup cancellation",
        ],
        BOOKED_SHARED_SHIPMENT: [
          409,
          "A booked shipment containing multiple active items cannot cancel only one item",
        ],
        ORDER_ALREADY_CANCELLED: [
          409,
          "The whole order was already cancelled and refunded",
        ],
        COURIER_CANCELLATION_REQUIRED: [
          409,
          "Courier cancellation must complete before approving the refund",
        ],
        // Not 502: Cloudflare replaces origin 502s with its own error page,
        // which hides this message from the manager.
        COURIER_CANCELLATION_FAILED: [
          409,
          `${error.cause || "Courier could not cancel this shipment"}. No refund was started.`,
        ],
      };
      const [status, message] = errors[error.message] || [
        500,
        "Unable to approve item cancellation",
      ];
      if (status >= 500) console.error("Approve item cancellation error:", error);
      return res.status(status).json({ success: false, code: error.message, message });
    } finally {
      conn.release();
    }
  }

  async rejectItemCancellation(req, res) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const orderItemId = Number(req.params.orderItemId);
      const result = await ItemCancellationModel.reject(orderItemId, conn);
      await conn.commit();

      notifyUser(
        {
          userId: result.user_id,
          module: "ecommerce",
          type: "item_cancellation_rejected",
          title: "Item cancellation rejected",
          message: "Your item cancellation request was rejected.",
          icon: "x-circle",
          reference_type: "order_item",
          reference_id: orderItemId,
          action_url: `/orders/order-details/${result.order_id}`,
        },
        "item cancellation rejected",
      );
      return res.json({ success: true, message: "Item cancellation rejected" });
    } catch (error) {
      await conn.rollback().catch(() => {});
      const errors = {
        CANCELLATION_REQUEST_NOT_FOUND: [404, "Item cancellation request not found"],
        INVALID_CANCELLATION_STATE: [409, "Cancellation request was already decided"],
      };
      const [status, message] = errors[error.message] || [
        500,
        "Unable to reject item cancellation",
      ];
      if (status === 500) console.error("Reject item cancellation error:", error);
      return res.status(status).json({ success: false, message });
    } finally {
      conn.release();
    }
  }

  // ===========================================Service============================================================
  async getServiceCancellationRequests(req, res) {
    try {
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
      const data = await ServiceOrderModel.getServiceCancellationRequests({
        inHouseOnly: req.inHouseOnly === true,
        status: req.query.status || null,
        page,
        limit,
      });
      return res.json({ success: true, ...data });
    } catch (error) {
      console.error("Service cancellation requests error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch service cancellation requests",
      });
    }
  }

  async getServiceCancellationDetails(req, res) {
    try {
      const serviceOrderId = Number(req.params.serviceOrderId);

      if (!Number.isInteger(serviceOrderId) || serviceOrderId <= 0) {
        return res.status(400).json({ success: false, message: "Invalid service order id" });
      }
      const data = await ServiceOrderModel.getAdminCancellationDetails(serviceOrderId);
      return res.json({ success: true, data });
    } catch (error) {
      if (error.message === "SERVICE_ORDER_NOT_FOUND") {
        return res.status(404).json({ success: false, message: "Service order not found" });
      }
      console.error("Service cancellation details error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch service cancellation details",
      });
    }
  }

  // approve service cancellation
  async approveServiceCancellation(req, res) {
    const conn = await db.getConnection();

    try {
      await conn.beginTransaction();

      const serviceOrderId = Number(req.params.serviceOrderId);

      if (!Number.isInteger(serviceOrderId) || serviceOrderId <= 0) {
        await conn.rollback();
        return res.status(400).json({ success: false, message: "Invalid service order id" });
      }

      const refundData = await ServiceOrderModel.approveCancellation(
        serviceOrderId,
        conn,
        req.inHouseOnly ? req.user.user_id : null,
      );

      await conn.commit();

      res.json({
        success: true,
        message: "Cancellation approved successfully",
        data: {
          status: "approved",
          refund_status: refundData.refund_status,
          service_order_id: refundData.service_order_id,
        },
      });

      notifyUser(
        {
          userId: refundData.user_id,
          module: "service",
          type: "service_cancellation_approved",
          title: "Cancellation approved",
          message:
            refundData.refund_status === "completed"
              ? "Your service was cancelled and your refund is complete."
              : "Your service was cancelled and your refund has been initiated.",
          icon: "x-circle",
          reference_type: "service_order",
          reference_id: refundData.service_order_id,
          action_url: `/service-orders/${refundData.service_order_id}`,
        },
        "service cancellation approved notification",
      );

      sendServiceCancellationDecisionEmail(
        refundData.service_order_id,
        "approved",
      ).catch((error) => console.error("Service cancellation approval email failed:", error));

      if (refundData?.payment_id && refundData.amount > 0) {
        ServiceOrderModel.processRefund(refundData).catch((err) => {
          console.error(
            `[approveServiceCancellation] Refund failed for service_order_id=${refundData.service_order_id}:`,
            err.message,
          );
        });
      }
    } catch (error) {
      await conn.rollback();

      console.error("Approve cancellation error:", error);

      const mapped = getServiceCancellationError(error);
      return res.status(mapped.status).json({
        success: false,
        message: mapped.message,
      });
    } finally {
      conn.release();
    }
  }

  // Vendor-manager initiated cancellation. This creates the same cancellation
  // request/timeline records as the customer flow, then approves it through the
  // shared refund and wallet-reversal implementation in one transaction.
  async cancelServiceAsManager(req, res) {
    const conn = await db.getConnection();
    let refundData;
    try {
      const serviceOrderId = Number(req.params.serviceOrderId);
      const comment = String(req.body.comment || "").trim() || null;
      if (!Number.isInteger(serviceOrderId) || serviceOrderId <= 0 || !comment) {
        return res.status(400).json({ success: false, message: "Service order and admin note are required" });
      }

      await conn.beginTransaction();
      const [[order]] = await conn.execute(
        `SELECT id, user_id, status, payment_status
         FROM service_orders WHERE id = ? FOR UPDATE`,
        [serviceOrderId],
      );
      if (!order) throw new Error("SERVICE_ORDER_NOT_FOUND");
      if (!["documents_pending", "documents_uploaded", "in_progress"].includes(order.status)) throw new Error("ORDER_NOT_CANCELLABLE");
      if (order.payment_status !== "paid") throw new Error("ORDER_NOT_PAID");

      // Manager cancellations use the generic active reason internally; the
      // manager's note remains the meaningful audit explanation.
      const [[reason]] = await conn.execute(
        `SELECT reason_id FROM order_cancellation_reasons
         WHERE is_active = 1
         ORDER BY CASE WHEN reason_text LIKE 'My reason%' THEN 0 ELSE 1 END,
                  sort_order DESC, reason_id DESC
         LIMIT 1`,
      );
      if (!reason) throw new Error("INVALID_CANCELLATION_REASON");

      const [[existing]] = await conn.execute(
        `SELECT status FROM service_order_cancellations WHERE service_order_id = ? FOR UPDATE`,
        [serviceOrderId],
      );
      if (!existing) {
        await conn.execute(
          `INSERT INTO service_order_cancellations
           (service_order_id, user_id, reason_id, comment, status, refund_status)
           VALUES (?, ?, ?, ?, 'requested', 'pending')`,
          [serviceOrderId, order.user_id, reason.reason_id, comment],
        );
        await conn.execute(
          `INSERT INTO service_order_cancellation_timeline (service_order_id, event)
           VALUES (?, 'cancellation_requested')`,
          [serviceOrderId],
        );
      } else if (existing.status !== "requested") {
        throw new Error("INVALID_CANCELLATION_STATE");
      }

      refundData = await ServiceOrderModel.approveCancellation(serviceOrderId, conn, req.inHouseOnly ? req.user.user_id : null);
      await conn.commit();

      notifyUser({
        userId: refundData.user_id,
        module: "service",
        type: "service_cancellation_approved",
        title: "Service cancelled",
        message: refundData.refund_status === "completed"
          ? "Your service was cancelled and your refund is complete."
          : "Your service was cancelled and your refund has been initiated.",
        icon: "x-circle",
        reference_type: "service_order",
        reference_id: serviceOrderId,
        action_url: `/service-orders/${serviceOrderId}`,
      }, "manager service cancellation notification");

      if (refundData.payment_id && refundData.amount > 0) {
        ServiceOrderModel.processRefund(refundData).catch((error) => {
          console.error(`[cancelServiceAsManager] Refund failed for service_order_id=${serviceOrderId}:`, error.message);
        });
      }
      return res.json({ success: true, message: "Service cancelled and refund processing started", data: { status: "cancelled", refund_status: refundData.refund_status } });
    } catch (error) {
      await conn.rollback();
      const mapped = getServiceCancellationError(error);
      const status = error.message === "SERVICE_ORDER_NOT_FOUND" ? 404 : error.message === "INVALID_CANCELLATION_REASON" ? 400 : mapped.status;
      return res.status(status).json({ success: false, message: error.message === "INVALID_CANCELLATION_REASON" ? "Invalid cancellation reason" : mapped.message });
    } finally {
      conn.release();
    }
  }

  // reject service cancellation
  async rejectServiceCancellation(req, res) {
    const conn = await db.getConnection();

    try {
      await conn.beginTransaction();

      const serviceOrderId = Number(req.params.serviceOrderId);

      if (!Number.isInteger(serviceOrderId) || serviceOrderId <= 0) {
        await conn.rollback();
        return res.status(400).json({ success: false, message: "Invalid service order id" });
      }

      const rejection = await ServiceOrderModel.rejectCancellation(serviceOrderId, conn, req.inHouseOnly ? req.user.user_id : null);

      await conn.commit();

      notifyUser(
        {
          userId: rejection.user_id,
          module: "service",
          type: "service_cancellation_rejected",
          title: "Cancellation rejected",
          message: "Your service cancellation request was rejected.",
          icon: "x-circle",
          reference_type: "service_order",
          reference_id: serviceOrderId,
          action_url: `/service-orders/${serviceOrderId}`,
        },
        "service cancellation rejected notification",
      );

      sendServiceCancellationDecisionEmail(
        serviceOrderId,
        "rejected",
        req.body?.reason || req.body?.rejectionReason || null,
      ).catch((error) => console.error("Service cancellation rejection email failed:", error));

      return res.json({
        success: true,
        message: "Cancellation rejected",
        data: {
          status: "rejected",
          service_order_id: serviceOrderId,
        },
      });
    } catch (error) {
      await conn.rollback();

      console.error("Reject cancellation error:", error);

      const mapped = getServiceCancellationError(error);
      return res.status(mapped.status).json({
        success: false,
        message: mapped.message,
      });
    } finally {
      conn.release();
    }
  }

  // ===========================================MPS Service============================================================
  // approve service cancellation
  async approveMpsServiceCancellation(req, res) {
    const conn = await db.getConnection();

    try {
      await conn.beginTransaction();

      const serviceOrderId = Number(req.params.serviceOrderId);

      const refundData = await ServiceOrderModel.approveMpsCancellation(
        serviceOrderId,
        conn,
      );

      await conn.commit();

      res.json({
        success: true,
        message: "Cancellation approved successfully",
      });

      if (refundData?.payment_id) {
        ServiceOrderModel.processMpsRefund(refundData).catch((err) => {
          console.error(
            `[approveMpsServiceCancellation] Refund failed for service_order_id=${refundData.service_order_id}:`,
            err.message,
          );
        });
      }
    } catch (error) {
      await conn.rollback();

      console.error("Approve cancellation error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to approve cancellation",
      });
    } finally {
      conn.release();
    }
  }

  // reject service cancellation
  async rejectMpsServiceCancellation(req, res) {
    const conn = await db.getConnection();

    try {
      await conn.beginTransaction();

      const serviceOrderId = Number(req.params.serviceOrderId);

      await ServiceOrderModel.rejectMpsCancellation(serviceOrderId, conn);

      await conn.commit();

      return res.json({
        success: true,
        message: "Cancellation rejected",
      });
    } catch (error) {
      await conn.rollback();

      console.error("Reject cancellation error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to reject cancellation",
      });
    } finally {
      conn.release();
    }
  }
}

module.exports = new OrderController();
