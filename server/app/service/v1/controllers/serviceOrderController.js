const catalogCache = require("../../../../services/catalogCache");
const ServiceOrderModel = require("../models/serviceOrderModel");
const ServiceMoney=require('../utils/serviceMoney');
const ServiceOrderDocumentModel = require("../models/serviceOrderDocumentModel");
const fs = require("fs");
const path = require("path");
const { uploadToR2 } = require("../../../../utils/r2upload");
const razorpay = require("../middlewares/razorpay");
const db = require("../../../../config/database");
const crypto = require("crypto");
const InvoiceService = require("../../../../services/Invoice/service-invoice");
const {
  finalizePaidServiceOrder,
  generateAndEmailInvoice,
} = require("../utils/paymentFinalizer");
const { deriveServicePaymentStatus } = require("../utils/paymentState");

const SERVICE_CANCELLATION_EVENT_LABELS = {
  cancellation_requested: "Cancellation Requested",
  cancellation_approved: "Cancellation Approved",
  cancellation_rejected: "Cancellation Rejected",
  refund_initiated: "Refund Initiated",
  refund_completed: "Refund Completed",
  refund_failed: "Refund Failed",
};

function getServiceCancellationEventLabel(event) {
  return SERVICE_CANCELLATION_EVENT_LABELS[event] || event;
}
const { notifyUser } = require("../../../common/utils/notification");
const { requirementsForParent } = require("../utils/serviceOrderRequirements");
const { bookingSchemaReady } = require("../utils/serviceBookingSchema");
const DocumentSlots = require("../utils/serviceDocumentSlots");
const { settleZeroPayable } = require("../utils/zeroPayableSettlement");
const { creditCompletedServiceReward } = require("../utils/serviceRewards");
const {
  releaseServiceCoins,
} = require("../../../../services/rewards/serviceWalletService");
const { runNonBlocking } = require("../../../../utils/nonBlocking");
const { assertPaymentOpen, closeUnpaidParent, closureFor } = require("../utils/paymentClosure");
const { pricingPresentationReady } = require("../utils/serviceReadinessSchema");
const {
  sendServiceOrderStatusEmail,
  sendServiceParentStatusEmail,
  sendServiceCancellationRequestedEmails,
} = require("../../../../services/mailBuilder/serviceOrderNotification");
const {
  notifyWhatsAppAdmins,
  notifyNewServiceOrder,
} = require("../../../../services/whatsapp/adminNotificationService");

const CDN_BASE_URL = "https://cdn.rewardplanners.com";
function getPublicUrl(path) {
  if (!path) return null;
  return `${CDN_BASE_URL}/${path}`;
}

function positiveInt(value, fallback, max = 100) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

// Utility
const ALLOWED_STATUSES = [
  "pending_payment",
  "documents_pending",
  "documents_uploaded",
  "in_progress",
  "completed",
  "cancelled",
];

class ServiceOrderController {
  // create razorpay order
  async createPaymentOrder(req, res) {
    let connection;

    try {
      const userId = req.user?.user_id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { parent_order_id } = req.body;

      if (!parent_order_id) {
        return res.status(400).json({
          success: false,
          message: "parent_order_id required",
        });
      }

      connection = await db.getConnection();
      await connection.beginTransaction();

      const [orders] = await connection.execute(
        `SELECT id, price, reward_coins_used, status, payment_status, created_at
         FROM service_orders
         WHERE parent_order_id = ?
           AND user_id = ?
         FOR UPDATE`,
        [parent_order_id, userId],
      );

      if (!orders.length) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: "Invalid parent_order_id",
        });
      }

      // Closed (expiring/expired/under review) or past its payment time: no new or reused attempt.
      await assertPaymentOpen(connection, parent_order_id, orders);

      const alreadyPaid = orders.some(
        (order) =>
          order.payment_status === "paid" || order.status !== "pending_payment",
      );

      if (alreadyPaid) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: "Order is not payable",
        });
      }

      const totalAmount = ServiceMoney.decimal(orders.reduce((sum,order)=>sum+ServiceMoney.paise(ServiceMoney.payable(order.price,order.reward_coins_used||0)),0n));

      if (totalAmount <= 0) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: "Invalid order amount",
        });
      }

      const [[existingPaymentOrder]] = await connection.execute(
        `SELECT razorpay_order_id, amount
         FROM razorpay_orders
         WHERE ref_id = ?
           AND module = 'service'
           AND status IN ('created', 'pending')
         ORDER BY id DESC
         LIMIT 1`,
        [parent_order_id],
      );

      if (existingPaymentOrder) {
        await connection.commit();
        return res.json({
          success: true,
          data: {
            key: process.env.RAZOR_API_KEY,
            orderId: existingPaymentOrder.razorpay_order_id,
            amount: Number(ServiceMoney.paise(existingPaymentOrder.amount)),
            currency: "INR",
            parent_order_id,
          },
        });
      }

      const razorpayOrder = await razorpay.orders.create({
        amount: Number(ServiceMoney.paise(totalAmount)),
        currency: "INR",
        receipt: parent_order_id,
        notes: {
          module: "service",
          parent_order_id,
        },
      });

      console.info(
        `[createPaymentOrder] Razorpay order created: ${razorpayOrder.id} for parent_order_id=${parent_order_id}`,
      );

      try {
        await connection.execute(
          `INSERT INTO razorpay_orders
         (razorpay_order_id, order_source, receipt, amount, status, ref_id, module)
         VALUES (?, ?, ?, ?, 'created', ?, 'service')`,
          [
            razorpayOrder.id,
            "internal",
            parent_order_id,
            totalAmount,
            parent_order_id,
          ],
        );
      } catch (dbErr) {
        // Razorpay order exists but DB record failed — log for manual reconciliation
        console.error(
          `[createPaymentOrder] DB insert failed for Razorpay order ${razorpayOrder.id}:`,
          dbErr.message,
        );
        throw dbErr;
      }

      await connection.commit();

      res.json({
        success: true,
        data: {
          key: process.env.RAZOR_API_KEY,
          orderId: razorpayOrder.id,
          amount: razorpayOrder.amount,
          currency: razorpayOrder.currency,
          parent_order_id,
        },
      });
    } catch (err) {
      if (connection) {
        await connection.rollback();
      }

      if (err.code === "RAZORPAY_LIVE_BLOCKED") return res.status(503).json({ success: false, code: err.code, message: err.message });
      if (["SERVICE_PAYMENT_CLOSED", "SERVICE_ORDER_EXPIRED"].includes(err.code)) return res.status(409).json({ success: false, code: err.code, message: err.message });
      res.status(500).json({
        success: false,
        message: err.message,
      });
    } finally {
      if (connection) {
        connection.release();
      }
    }
  }

  // verify payment
  async verifyPayment(req, res) {
    let connection;

    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
        req.body;

      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        return res.status(400).json({
          success: false,
          message: "Missing payment details",
        });
      }

      // verify signature
      const body = razorpay_order_id + "|" + razorpay_payment_id;

      const expectedSignature = crypto
        .createHmac("sha256", process.env.RAZOR_SECRET_KEY)
        .update(body.toString())
        .digest("hex");

      const expectedBuffer = Buffer.from(expectedSignature, "hex");
      const receivedBuffer = Buffer.from(razorpay_signature, "hex");
      if (
        expectedBuffer.length !== receivedBuffer.length ||
        !crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
      ) {
        return res.status(400).json({
          success: false,
          message: "Payment verification failed",
        });
      }

      // GET parent_order_id FROM DB
      const [[rpOrder]] = await db.execute(
        `SELECT ref_id FROM razorpay_orders 
       WHERE razorpay_order_id = ?`,
        [razorpay_order_id],
      );

      if (!rpOrder) {
        return res.status(400).json({
          success: false,
          message: "Invalid razorpay order",
        });
      }

      const parent_order_id = rpOrder.ref_id;

      const [[ownedOrder]] = await db.execute(
        `SELECT id
         FROM service_orders
         WHERE parent_order_id = ?
           AND user_id = ?
         LIMIT 1`,
        [parent_order_id, userId],
      );

      if (!ownedOrder) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      // GET CONNECTION
      connection = await db.getConnection();

      // START TRANSACTION
      await connection.beginTransaction();

      const [[alreadyPaid]] = await connection.execute(
        `SELECT id
         FROM service_orders
         WHERE parent_order_id = ?
           AND payment_status = 'paid'
         LIMIT 1
         FOR UPDATE`,
        [parent_order_id],
      );

      if (!alreadyPaid) {
        await finalizePaidServiceOrder({
          conn: connection,
          parentOrderId: parent_order_id,
          paymentId: razorpay_payment_id,
          razorpayOrderId: razorpay_order_id,
          rawResponse: req.body,
        });
      }

      // COMMIT
      await connection.commit();

      // Paid after the order was closed and it could not be reopened: kept for review/refund.
      const closure = alreadyPaid ? null : await closureFor(db, parent_order_id);
      if (closure?.state === "review" && closure.late_payment_id === razorpay_payment_id) {
        return res.status(409).json({
          success: false,
          code: "SERVICE_LATE_PAYMENT_REVIEW",
          message: "We received your payment after this order had closed. Our team will review it and contact you; if the order cannot be resumed the amount will be refunded.",
          data: { parent_order_id },
        });
      }

      if (!alreadyPaid) {
        runNonBlocking(
          () => generateAndEmailInvoice(parent_order_id),
          "service payment invoice email",
        );
        runNonBlocking(
          () => notifyNewServiceOrder(parent_order_id),
          "admin service order WhatsApp",
        );
      }

      const next = await paidOrderNextAction(parent_order_id, userId);
      res.json({
        success: true,
        message: "Payment successful",
        data: {
          redirect_to: `/service-order-documents/parent-documents/${parent_order_id}`,
          parent_order_id,
          ...next,
        },
      });

      if (!alreadyPaid) {
        notifyUser(
          {
            userId,
            module: "service",
            type: "service_order_paid",
            title: "Service order confirmed",
            message: next.next_action === "upload_documents"
              ? "Your service order is confirmed. Please submit the required documents."
              : "Your service order is confirmed. We will start working on it shortly.",
            icon: "briefcase",
            reference_type: "service_order",
            reference_id: parent_order_id,
            action_url: `/service-order-documents/parent-documents/${parent_order_id}`,
          },
          "service order paid notification",
        );
      }
    } catch (err) {
      // ROLLBACK
      if (connection) {
        await connection.rollback();
      }

      console.error("[verifyPayment] ERROR:", err);
      res.status(500).json({
        success: false,
        message: err.message,
      });
    } finally {
      // RELEASE CONNECTION
      if (connection) {
        connection.release();
      }
    }
  }

  /**
   * POST /service-orders/settle-zero-payable { parent_order_id }
   * Confirms an order whose server-computed payable is exactly ₹0 (covered by coins) without
   * Razorpay. Disabled unless SERVICE_ZERO_PAYABLE_ENABLED=true and wallet settlement is ready.
   * Returns the same next action as verify-payment; repeated calls are idempotent.
   */
  async settleZeroPayableOrder(req, res) {
    let connection;
    try {
      const userId = req.user?.user_id;
      if (!userId) return res.status(401).json({ success: false, message: "Unauthorized user" });
      const parentOrderId = req.body?.parent_order_id;
      connection = await db.getConnection();
      await connection.beginTransaction();
      const result = await settleZeroPayable(connection, { parentOrderId, userId });
      await connection.commit();
      if (result.settled) {
        runNonBlocking(() => generateAndEmailInvoice(parentOrderId), "service zero-payable invoice email");
        runNonBlocking(() => notifyNewServiceOrder(parentOrderId), "admin service order WhatsApp");
      }
      const next = await paidOrderNextAction(parentOrderId, userId);
      return res.json({
        success: true,
        message: result.settled ? "Order confirmed" : "Order already confirmed",
        data: { parent_order_id: parentOrderId, settlement: "zero_payable", payable: result.payable, already_settled: result.already_settled, redirect_to: `/service-order-documents/parent-documents/${parentOrderId}`, ...next },
      });
    } catch (err) {
      if (connection) await connection.rollback();
      const status = err.status && err.status < 600 ? err.status : 500;
      if (status === 500) console.error("[settleZeroPayableOrder] ERROR:", err.message);
      return res.status(status).json({ success: false, code: err.code, message: status === 500 ? "Could not confirm the order. Please try again." : err.message });
    } finally {
      if (connection) connection.release();
    }
  }

  async paymentStatus(req, res) {
    res.set("Cache-Control", "no-store");
    const userId = req.user?.user_id;
    const parentOrderId = String(req.params.parentOrderId || "").trim();

    if (!userId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized user" });
    }
    if (!parentOrderId) {
      return res
        .status(400)
        .json({ success: false, message: "parentOrderId required" });
    }

    try {
      const [orders] = await db.execute(
        `SELECT id, status, payment_status
         FROM service_orders
         WHERE parent_order_id = ? AND user_id = ?`,
        [parentOrderId, userId],
      );

      if (!orders.length) {
        return res
          .status(404)
          .json({ success: false, message: "Order not found" });
      }

      const paymentStatus = deriveServicePaymentStatus(orders);

      return res.json({
        success: true,
        payment_status: paymentStatus,
        parent_order_id: parentOrderId,
        order_id: orders[0].id,
      });
    } catch (error) {
      console.error("Service payment status error:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to fetch payment status",
      });
    }
  }

  // get all orders of a user
  async getMyOrders(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const page = positiveInt(req.query.page, 1, 10000);
      const limit = positiveInt(req.query.limit, 10, 50);

      const search = req.query.search?.trim() || null;

      const status = req.query.status || null;

      const fromDate = req.query.from_date || null;
      const toDate = req.query.to_date || null;
      const timeFilter = req.query.time_filter || null;

      const orders = await ServiceOrderModel.getUserOrders({
        userId,
        status,
        search,
        fromDate,
        toDate,
        timeFilter,
        page,
        limit,
      });

      res.json({
        success: true,

        orders: orders.orders,

        total: orders.total,

        totalPages: orders.totalPages,

        currentPage: orders.currentPage,

        summary: orders.summary,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  // order details
  async getOrderDetails(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { parentOrderId } = req.params;

      const order = await ServiceOrderModel.getOrderByParentId(
        parentOrderId,
        userId,
      );

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      // =========================================
      // PROCESS INDIVIDUAL ITEMS
      // =========================================

      const processItem = async (item) => {
        // documents
        const documents = await ServiceOrderDocumentModel.getRequiredDocs(
          item.id,
          userId,
        );

        // feedback
        const [[feedback]] = await db.execute(
          `SELECT * FROM service_feedback
         WHERE service_order_id = ?
         AND user_id = ?`,
          [item.id, userId],
        );

        const canGiveFeedback = item.status === "completed" && !feedback;

        // cancellation
        const [[cancellation]] = await db.execute(
          `SELECT soc.status, soc.refund_status, ocr.reason_text AS reason
           FROM service_order_cancellations soc
           LEFT JOIN order_cancellation_reasons ocr
             ON ocr.reason_id = soc.reason_id
           WHERE soc.service_order_id = ?`,
          [item.id],
        );

        const [cancellationTimeline] = cancellation
          ? await db.execute(
              `SELECT event, created_at
               FROM service_order_cancellation_timeline
               WHERE service_order_id = ?
               ORDER BY created_at ASC`,
              [item.id],
            )
          : [[]];

        // refund
        const [refunds] = await db.execute(
          `SELECT refund_amount, refund_method, status
           FROM service_order_refunds
           WHERE service_order_id = ?`,
          [item.id],
        );

        const refund = refunds.reduce(
          (summary, entry) => {
            const amount = Number(entry.refund_amount || 0);
            summary.total += amount;
            if (entry.refund_method === "original") {
              summary.money_refund += amount;
            } else if (entry.refund_method === "wallet") {
              summary.coin_refund += amount;
            }
            if (entry.status === "failed") summary.status = "failed";
            else if (
              entry.status === "pending" &&
              summary.status !== "failed"
            ) {
              summary.status = "pending";
            }
            return summary;
          },
          {
            total: 0,
            money_refund: 0,
            coin_refund: 0,
            status: refunds.length ? "completed" : null,
          },
        );

        // can cancel
        const canCancel = [
          "documents_pending",
          "documents_uploaded",
          "in_progress",
        ].includes(item.status);

        // timeline
        let timeline = [];

        // cancelled flow
        if (item.status === "cancelled" && cancellation) {
          timeline = [
            {
              status: "Cancellation Requested",
              completed: true,
            },
            {
              status: "Cancellation Confirmed",
              completed: cancellation?.status === "approved",
            },
            {
              status: "Refund Initiated",
              completed: ["initiated", "completed"].includes(
                cancellation?.refund_status,
              ),
            },
            {
              status: "Refund Completed",
              completed: cancellation?.refund_status === "completed",
            },
          ];
        } else if (item.status === "cancelled") {
          timeline = [
            {
              status: "Order Cancelled",
              completed: true,
            },
          ];
        } else {
          timeline = [
            {
              status: "Order Confirmed",
              completed: item.payment_status === "paid",
            },
            {
              status: "Documents Submitted",
              completed: [
                "documents_uploaded",
                "in_progress",
                "completed",
              ].includes(item.status),
            },
            {
              status: "In Progress",
              completed: ["in_progress", "completed"].includes(item.status),
            },
            {
              status: "Completed",
              completed: item.status === "completed",
            },
          ];
        }

        return {
          ...item,

          documents,

          timeline,

          feedback: {
            can_submit: canGiveFeedback,
            submitted: !!feedback,
            data: feedback || null,
          },

          cancellation: cancellation
            ? {
                can_cancel: false,
                status: cancellation.status,
                reason: cancellation.reason,
                refund_status: cancellation.refund_status,
                timeline: cancellationTimeline.map((entry) => ({
                  event: entry.event,
                  label: getServiceCancellationEventLabel(entry.event),
                  date: entry.created_at,
                })),
              }
            : {
                can_cancel: canCancel,
              },

          refund: refunds.length
            ? {
                amount: refund.total,
                method:
                  refund.money_refund > 0 && refund.coin_refund > 0
                    ? "split"
                    : refund.money_refund > 0
                      ? "original"
                      : "wallet",
                total: refund.total,
                money_refund: refund.money_refund,
                coin_refund: refund.coin_refund,
                status: refund.status,
              }
            : null,
        };
      };

      // =========================================
      // PROCESS INDIVIDUAL ITEMS
      // =========================================

      const processedItems = [];

      for (const item of order.items) {
        processedItems.push(await processItem(item));
      }

      // =========================================
      // PROCESS BUNDLES
      // =========================================

      const processedBundles = [];

      for (const bundle of order.bundles) {
        const processedBundleItems = [];

        for (const item of bundle.items) {
          processedBundleItems.push(await processItem(item));
        }

        processedBundles.push({
          ...bundle,
          items: processedBundleItems,
        });
      }

      // =========================================
      // SUMMARY
      // =========================================

      const allItems = [
        ...processedItems,
        ...processedBundles.flatMap((b) => b.items),
      ];

      const completedServices = allItems.filter(
        (i) => i.status === "completed",
      ).length;

      // =========================================
      // PARENT TIMELINE (AGGREGATE)
      // =========================================

      const parentTimeline = [
        {
          status: "Order Confirmed",
          completed:
            allItems.length > 0 &&
            allItems.every((item) => item.payment_status === "paid"),
        },
        {
          status: "Services In Progress",
          completed: allItems.some((i) =>
            ["in_progress", "completed"].includes(i.status),
          ),
        },
        {
          status: "Order Completed",
          completed: allItems.every((i) => i.status === "completed"),
        },
        {
          status: "Order Cancelled",
          completed: allItems.every((i) => i.status === "cancelled"),
        },
      ];

      res.json({
        success: true,

        data: {
          parent_order_id: order.parent_order_id,

          created_at: order.created_at,

          status: order.status,

          address: order.address,

          total_amount: order.total_amount,
          subtotal: order.subtotal,
          reward_discount: order.reward_discount,
          reward_coins_used: order.reward_coins_used,
          reward_coins_earned: order.reward_coins_earned,
          rewards: order.rewards,

          summary: {
            total_services: allItems.length,
            completed_services: completedServices,
            total_bundles: processedBundles.length,
            subtotal: order.subtotal,
            reward_discount: order.reward_discount,
            total: order.total_amount,
            reward_coins_used: order.reward_coins_used,
            reward_coins_earned: order.reward_coins_earned,
          },

          // Order-time bill (same rows as checkout's Bill Details and the invoice).
          bill: await customerOrderBill(order.parent_order_id, userId),

          timeline: parentTimeline,

          items: processedItems,

          bundles: processedBundles,
        },
      });
    } catch (err) {
      console.error("[getOrderDetails] ERROR:", err);
      res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  // invoice Details
  async getInvoiceDetails(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { parentId } = req.params;

      const [[ownedOrder]] = await db.execute(
        `SELECT so.id, so.payment_status
         FROM service_orders so
         WHERE so.parent_order_id = ?
           AND so.user_id = ?
         LIMIT 1`,
        [parentId, userId],
      );

      if (!ownedOrder) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      if (ownedOrder.payment_status !== "paid") {
        return res.status(400).json({
          success: false,
          message: "Invoice is available after payment",
        });
      }

      await InvoiceService.generateInvoice(parentId);

      const [[invoice]] = await db.execute(
        `SELECT si.invoice_url, si.invoice_number
         FROM service_invoices si
         WHERE si.parent_order_id = ?
           AND EXISTS (
             SELECT 1
             FROM service_orders so
             WHERE so.parent_order_id = si.parent_order_id
               AND so.user_id = ?
           )
         LIMIT 1`,
        [parentId, userId],
      );

      if (!invoice) {
        return res.status(404).json({
          success: false,
          message: "Invoice not found",
        });
      }

      const invoicePath = path.join(
        __dirname,
        "../../../../uploads/service-invoices",
        invoice.invoice_url,
      );

      if (!fs.existsSync(invoicePath)) {
        return res.status(404).json({
          success: false,
          message: "Invoice file not found",
        });
      }

      const pdf = fs.readFileSync(invoicePath);

      res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${invoice.invoice_number}.pdf"`,
        "Content-Length": pdf.length,
      });

      return res.end(pdf);
    } catch (error) {
      console.error(error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  // upload order document
  async submitDocuments(req, res) {
    try {
      const userId = req.user?.user_id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { parentOrderId } = req.params;

      // ===================================
      // Validate Order Ownership
      // ===================================

      const [orders] = await db.execute(
        `
      SELECT
        id,
        service_id,
        status,
        payment_status
      FROM service_orders
      WHERE parent_order_id = ?
      AND user_id = ?
      `,
        [parentOrderId, userId],
      );

      if (!orders.length) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      if (orders.some((order) => order.payment_status !== "paid")) {
        for (const file of req.files || []) {
          if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        }
        return res.status(403).json({
          success: false,
          message: "Complete payment before uploading documents",
        });
      }

      // Multi-applicant orders (migration 20261204_01) upload per applicant slot.
      if (await DocumentSlots.slotMode(db, parentOrderId)) return await submitSlotDocuments(req, res, parentOrderId, userId);

      // ===================================
      // Get Required Documents
      // ===================================

      // Frozen order-time requirements (or the live list for older orders).
      const verification = await bookingSchemaReady(db);
      const { documents: requirements } = await requirementsForParent(db, parentOrderId, { userId });
      const requiredDocs = requirements.map((doc) => ({ ...doc, is_mandatory: doc.requirement === "mandatory" }));

      // ===================================
      // Existing Uploaded Documents
      // ===================================

      const [uploadedDocs] = await db.execute(
        `
      SELECT
        document_key,
        uploaded${verification ? ", verification_status" : ""}
      FROM parent_order_documents
      WHERE parent_order_id = ?
      `,
        [parentOrderId],
      );

      const uploadedMap = {};

      uploadedDocs.forEach((doc) => {
        // A rejected document counts as missing until it is uploaded again.
        if (doc.uploaded && doc.verification_status !== "rejected") uploadedMap[doc.document_key] = doc;
      });

      // Document number / expiry date sent alongside each file:
      // document_number_<document_key>, expiry_date_<document_key> (YYYY-MM-DD).
      const detailsFor = (doc) => documentDetails(req.body, doc, doc.document_key);
      for (const requiredDoc of requiredDocs) {
        const file = req.files?.find((f) => f.fieldname === requiredDoc.document_key);
        if (!file) continue;
        const details = detailsFor(requiredDoc);
        if (details.error) {
          for (const upload of req.files || []) if (upload?.path && fs.existsSync(upload.path)) fs.unlinkSync(upload.path);
          return res.status(400).json({ success: false, message: details.error, document_key: requiredDoc.document_key });
        }
        requiredDoc.submitted = details;
      }
      const uploadedNow = [];
      // partial=true: save what was sent now and finish the rest later (order stays Documents Pending).
      const partial = ["true", "1"].includes(String(req.body?.partial ?? "").toLowerCase());

      // ===================================
      // Validate & Upload
      // ===================================

      for (const requiredDoc of requiredDocs) {
        const file = req.files?.find(
          (f) => f.fieldname === requiredDoc.document_key,
        );

        const existingDoc = uploadedMap[requiredDoc.document_key];

        // ===================================
        // Mandatory document check
        // ===================================

        if (requiredDoc.is_mandatory && !file && !existingDoc && !partial) {
          return res.status(400).json({
            success: false,
            message: `${requiredDoc.document_name} is required`,
          });
        }

        // Already uploaded earlier
        if (!file && existingDoc) {
          continue;
        }

        // Optional doc skipped
        if (!file) {
          continue;
        }

        // ===================================
        // Upload File
        // ===================================

        const fileBuffer = fs.readFileSync(file.path);

        const extension = path.extname(file.originalname);

        const r2Path =
          `private/service-order-documents/` +
          `${parentOrderId}/` +
          `${requiredDoc.document_key}_${Date.now()}${extension}`;

        await uploadToR2(fileBuffer, r2Path, file.mimetype);

        // cleanup temp file
        if (fs.existsSync(file.path)) {
          fs.unlinkSync(file.path);
        }

        // ===================================
        // Save Document
        // ===================================

        await ServiceOrderDocumentModel.uploadOrUpdateParentDocument({
          parent_order_id: parentOrderId,
          document_key: requiredDoc.document_key,
          document_name: requiredDoc.document_name,
          file_path: r2Path,
          expiry_date: requiredDoc.submitted?.expiry ?? null,
          document_number: requiredDoc.submitted?.number ?? null,
        });
        uploadedNow.push(requiredDoc.document_key);
      }

      // ===================================
      // Final Validation
      // ===================================

      const [finalDocs] = await db.execute(
        `
      SELECT
        document_key,
        uploaded${verification ? ", verification_status" : ""}
      FROM parent_order_documents
      WHERE parent_order_id = ?
      `,
        [parentOrderId],
      );

      const finalMap = {};

      finalDocs.forEach((doc) => {
        if (doc.uploaded && doc.verification_status !== "rejected") finalMap[doc.document_key] = doc;
      });

      const missingDocs = [];

      for (const requiredDoc of requiredDocs) {
        const uploaded = finalMap[requiredDoc.document_key];

        if (requiredDoc.is_mandatory && !uploaded) {
          missingDocs.push({
            document_key: requiredDoc.document_key,

            document_name: requiredDoc.document_name,
          });
        }
      }

      if (missingDocs.length && partial) {
        if (verification && uploadedNow.length) {
          await db.execute("INSERT INTO service_order_events (parent_order_id,event_type,actor_type,actor_id,metadata) VALUES (?,'documents_saved','customer',?,?)", [parentOrderId, userId, JSON.stringify({ documents: uploadedNow })]);
        }
        return res.json({
          success: true,
          message: "Documents saved. Upload the remaining required documents to start your service.",
          data: { status: "documents_pending", saved_documents: uploadedNow, missing_documents: missingDocs },
        });
      }

      if (missingDocs.length) {
        return res.status(400).json({
          success: false,
          message: "Please upload all required documents",
          missing_documents: missingDocs,
        });
      }

      // ===================================
      // Update Status
      // ===================================

      const [statusUpdate] = await db.execute(
        `
      UPDATE service_orders
      SET status = 'documents_uploaded'
      WHERE parent_order_id = ?
      AND status = 'documents_pending'
      `,
        [parentOrderId],
      );
      if (verification && (statusUpdate.affectedRows || uploadedNow.length)) {
        await db.execute("INSERT INTO service_order_events (parent_order_id,event_type,actor_type,actor_id,metadata) VALUES (?,'documents_submitted','customer',?,?)", [parentOrderId, userId, JSON.stringify({ documents: uploadedNow })]);
      }

      // One notification per real submission (a repeated request with nothing new is silent).
      if (statusUpdate.affectedRows || uploadedNow.length) {
        notifyUser(
          {
            userId,
            module: "service",
            type: "service_documents_submitted",
            title: "Documents submitted",
            message: "Your service documents were submitted successfully.",
            icon: "file-check",
            reference_type: "service_order",
            reference_id: parentOrderId,
            action_url: `/service-orders/${parentOrderId}`,
            idempotency_key: `${userId}:service:service_documents_submitted:${parentOrderId}:${[...uploadedNow].sort().join(",")}:${Date.now() - (Date.now() % 60000)}`,
          },
          "service documents submitted notification",
        );

        runNonBlocking(
          () => sendServiceParentStatusEmail(parentOrderId, "documents_uploaded"),
          "service documents uploaded email",
        );
      }

      return res.json({
        success: true,
        message: "Documents submitted successfully",
        data: { status: statusUpdate.affectedRows ? "documents_uploaded" : undefined, saved_documents: uploadedNow },
      });
    } catch (err) {
      if (req.files?.length) {
        for (const file of req.files) {
          if (file.path && fs.existsSync(file.path)) {
            fs.unlinkSync(file.path);
          }
        }
      }

      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  // order status
  async updateOrderStatus(req, res) {
    if (['service_manager','vendor_manager','admin'].includes(req.user?.role)) {
      try {
        const result = await require('../utils/managerOrderStatus').updateManagerOrderStatus(db,req.user.user_id,req.params.id,req.body.status,{inHouseOnly:req.user.role==='service_manager'});
        if(result.changed) {
          runNonBlocking(() => sendServiceOrderStatusEmail(req.params.id, req.body.status), 'service manager status email');
          notifyUser({userId:result.user_id,module:'service',type:`service_order_${req.body.status}`,title:({in_progress:'Service in progress',completed:'Service completed'})[req.body.status]||'Service order updated',message:({in_progress:'Our team has started working on your service.',completed:'Your service has been completed. Thank you for choosing Reward Planners.'})[req.body.status]||`Your service order status is now ${req.body.status.replace(/_/g,' ')}.`,idempotency_key:`${result.user_id}:service:service_order_${req.body.status}:${req.params.id}`,icon:'briefcase',reference_type:'service_order',reference_id:result.parent_order_id||req.params.id,action_url:`/service-orders/${result.parent_order_id||req.params.id}`,metadata:{status:req.body.status,service_order_id:req.params.id}},'service manager order status notification');
        }
        return res.json({success:true,message:'Service status updated'});
      } catch(error) {
        if(!error.status) console.error('[manager fulfilment]',error.code||error.message);
        return res.status(error.status||500).json({success:false,message:error.status?error.message:'Unable to update service status.'});
      }
    }
    try {
      const { id } = req.params;
      const { status } = req.body;

      // Vendor managers control fulfilment only. Payment and document states are
      // system/customer-managed and must not be writable through this action.
      const vendorManagerStatuses = ["in_progress", "completed", "cancelled"];
      if (
        req.user?.role === "vendor_manager" &&
        !vendorManagerStatuses.includes(status)
      ) {
        return res.status(403).json({
          success: false,
          message:
            "Vendor managers can only mark a service in progress, completed, or cancelled",
        });
      }

      // validate status
      if (!ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid status",
        });
      }

      // validate order exists
      const [[order]] = await db.execute(
        `
      SELECT id, user_id, parent_order_id, status
      FROM service_orders
      WHERE id = ?
      `,
        [id],
      );

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Service order not found",
        });
      }

      if (order.status === "documents_pending" && !["documents_pending", "cancelled"].includes(status)) {
        return res.status(409).json({ success: false, message: "Wait for the customer to submit the required documents." });
      }

      if (order.status === "completed" && status !== "completed") {
        return res.status(400).json({
          success: false,
          message: "Completed service cannot be changed",
        });
      }

      const [[pendingCancellation]] = await db.execute(
        `SELECT id FROM service_order_cancellations
         WHERE service_order_id = ? AND status = 'requested'
         LIMIT 1`,
        [id],
      );

      if (pendingCancellation && status !== order.status) {
        return res.status(409).json({
          success: false,
          message:
            "This service has a pending cancellation request. Approve or reject it before changing the service status.",
        });
      }

      // Cancelling an unpaid order: its Razorpay order may still be paid, so the whole unpaid parent
      // is closed through Razorpay reconciliation (coins released only when nothing is payable).
      let closedSafely = false;
      if (status === "cancelled" && order.status === "pending_payment" && order.parent_order_id && (await pricingPresentationReady(db))) {
        const closed = await closeUnpaidParent(db, order.parent_order_id, {
          reason: "manager_cancel", actor: req.user?.user_id ?? null, client: razorpay, finalize: finalizePaidServiceOrder,
        });
        if (closed.state !== "expired") {
          return res.status(409).json({
            success: false,
            code: closed.state === "paid" ? "SERVICE_ORDER_PAID" : "SERVICE_PAYMENT_UNCERTAIN",
            message: closed.state === "paid"
              ? "A payment was found for this order, so it was confirmed instead of cancelled."
              : "This order cannot be cancelled yet: a payment may still be in progress. Try again later or review it under Unpaid orders.",
            data: { closure_state: closed.state },
          });
        }
        closedSafely = true;
      }

      if (!closedSafely) await ServiceOrderModel.updateStatus(id, status);

      if (status === "completed" && order.status !== "completed") {
        await creditCompletedServiceReward(db, id);
      }

      if (!closedSafely && status === "cancelled" && order.status === "pending_payment") {
        const [[remaining]] = await db.execute(
          `SELECT COUNT(*) AS count FROM service_orders
           WHERE parent_order_id = ? AND status <> 'cancelled'`,
          [order.parent_order_id],
        );
        if (Number(remaining.count) === 0) {
          const walletConn = await db.getConnection();
          try {
            await walletConn.beginTransaction();
            const released = await releaseServiceCoins(
              walletConn,
              order.parent_order_id,
            );
            if (released) {
              await walletConn.execute(
                `UPDATE service_orders SET reward_coins_used = 0
                 WHERE parent_order_id = ?`,
                [order.parent_order_id],
              );
            }
            await walletConn.commit();
          } catch (error) {
            await walletConn.rollback();
            throw error;
          } finally {
            walletConn.release();
          }
        }
      }

      notifyUser(
        {
          userId: order.user_id,
          module: "service",
          type: `service_order_${status}`,
          title: "Service order updated",
          message: `Your service order status is now ${status.replace(/_/g, " ")}.`,
          icon: "briefcase",
          reference_type: "service_order",
          reference_id: order.parent_order_id || id,
          action_url: `/service-orders/${order.parent_order_id || id}`,
          metadata: { status, service_order_id: id },
        },
        "service order status notification",
      );

      runNonBlocking(
        () => sendServiceOrderStatusEmail(id, status),
        `service ${status} email`,
      );

      res.json({
        success: true,
        message: "Service order status updated",
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  // Issue Reasons
  async getIssueTypes(req, res) {
    const rows = await catalogCache.rows("support", db,
      `
    SELECT issue_id, issue_text
    FROM service_order_issue_type
    WHERE is_active = 1
    ORDER BY sort_order ASC
    `,
    );

    res.json({ success: true, reasons: rows });
  }

  // create support request
  async createSupportRequest(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { service_order_id, issue_id, description } = req.body;

      // =====================================
      // Validation
      // =====================================

      if (!service_order_id || !issue_id) {
        return res.status(400).json({
          success: false,
          message: "service_order_id and issue_id required",
        });
      }

      // =====================================
      // Validate service order ownership
      // =====================================

      const [[order]] = await db.execute(
        `
      SELECT
        so.id,
        so.status,
        c.name AS customer_name,
        c.company_id

      FROM service_orders so
      JOIN customer c ON c.user_id = so.user_id

      WHERE so.id = ?
      AND so.user_id = ?
      `,
        [service_order_id, userId],
      );

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Service order not found",
        });
      }

      // =====================================
      // Validate issue exists
      // =====================================

      const [[issue]] = await db.execute(
        `
      SELECT issue_id, issue_text

      FROM service_order_issue_type

      WHERE issue_id = ?
      `,
        [issue_id],
      );

      if (!issue) {
        return res.status(400).json({
          success: false,
          message: "Invalid issue",
        });
      }

      // =====================================
      // Create support request
      // =====================================

      const [result] = await db.execute(
        `
      INSERT INTO order_support_requests
      (
        service_order_id,
        user_id,
        issue_id,
        description
      )
      VALUES
      (
        ?, ?, ?, ?
      )
      `,
        [service_order_id, userId, issue_id, description || null],
      );

      const requestId = result.insertId;

      // =====================================
      // Upload attachments
      // =====================================

      if (req.files?.length) {
        for (const file of req.files) {
          try {
            const fileName = `${Date.now()}-${Math.random()
              .toString(36)
              .substring(2, 8)}-${file.originalname}`;

            const key = `public/service-support/${requestId}/${fileName}`;

            // upload to R2
            const fileBuffer = fs.readFileSync(file.path);
            const fileUrl = await uploadToR2(fileBuffer, key, file.mimetype);

            // save attachment
            await db.execute(
              `
            INSERT INTO order_support_attachments
            (
              request_id,
              file_url
            )
            VALUES
            (
              ?, ?
            )
            `,
              [requestId, fileUrl],
            );

            // cleanup temp file
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
          } catch (fileErr) {
            console.error("SUPPORT FILE UPLOAD ERROR:", fileErr);

            // cleanup temp file
            if (file.path && fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
          }
        }
      }

      res.json({
        success: true,
        message: "Support request submitted successfully",
        data: {
          request_id: requestId,
        },
      });

      notifyUser(
        {
          userId,
          module: "service",
          type: "service_support_requested",
          title: "Support request submitted",
          message: "Your service support request has been submitted.",
          icon: "life-buoy",
          reference_type: "support_request",
          reference_id: requestId,
          action_url: `/service-orders/${service_order_id}/support`,
          metadata: { service_order_id, issue_id },
        },
        "service support notification",
      );

      runNonBlocking(
        () =>
          notifyWhatsAppAdmins("admin_help_request_created", {
            company_id: order.company_id ?? null,
            customer_name: order.customer_name || "Customer",
            request_id: requestId,
            order_id: service_order_id,
            issue_type: issue.issue_text,
          }),
        "admin help request WhatsApp",
      );
    } catch (err) {
      // cleanup temp files
      if (req.files?.length) {
        for (const file of req.files) {
          if (file.path && fs.existsSync(file.path)) {
            fs.unlinkSync(file.path);
          }
        }
      }

      res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  // support request list by service order
  async getSupportRequestsByOrderId(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { serviceOrderId } = req.params;

      // =====================================
      // Validate service order ownership
      // =====================================

      const [[order]] = await db.execute(
        `
      SELECT id

      FROM service_orders

      WHERE id = ?
      AND user_id = ?
      `,
        [serviceOrderId, userId],
      );

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Service order not found",
        });
      }

      // =====================================
      // Get support requests
      // =====================================

      const [requests] = await db.execute(
        `
      SELECT
        osr.id,
        osr.service_order_id,
        osr.issue_id,
        osr.description,
        osr.status,
        osr.created_at,

        soit.issue_text

      FROM order_support_requests osr

      LEFT JOIN service_order_issue_type soit
        ON soit.issue_id = osr.issue_id

      WHERE osr.service_order_id = ?

      ORDER BY osr.created_at DESC
      `,
        [serviceOrderId],
      );

      if (!requests.length) {
        return res.json({
          success: true,
          data: [],
        });
      }

      // =====================================
      // Extract request IDs
      // =====================================

      const requestIds = requests.map((r) => r.id);

      // =====================================
      // Get attachments
      // =====================================

      const [attachments] = await db.execute(
        `
      SELECT id, request_id, file_url, created_at

      FROM order_support_attachments

      WHERE request_id IN
      (${requestIds.map(() => "?").join(",")})
      `,
        requestIds,
      );

      // =====================================
      // Group attachments
      // =====================================

      const attachmentMap = {};

      attachments.forEach((file) => {
        if (!attachmentMap[file.request_id]) {
          attachmentMap[file.request_id] = [];
        }

        attachmentMap[file.request_id].push({
          id: file.id,
          file_url: getPublicUrl(file.file_url),
          created_at: file.created_at,
        });
      });

      // =====================================
      // Final formatting
      // =====================================

      const formatted = requests.map((request) => ({
        id: request.id,

        service_order_id: request.service_order_id,

        issue_id: request.issue_id,

        issue_name: request.issue_text,

        description: request.description,

        status: request.status,

        created_at: request.created_at,

        attachments: attachmentMap[request.id] || [],
      }));

      res.json({
        success: true,
        data: formatted,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  // Cancellation Reason
  async getCancellationReasons(req, res) {
    const rows = await catalogCache.rows("support", db,
      `
    SELECT reason_id, reason_text
    FROM order_cancellation_reasons
    WHERE is_active = 1
    ORDER BY sort_order ASC
    `,
    );

    res.json({ success: true, reasons: rows });
  }

  // =================================================Cancel order=======================================================
  async cancelOrderRequest(req, res) {
    let connection;

    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { service_order_id, reason_id, comment } = req.body;

      if (!service_order_id || !reason_id) {
        return res.status(400).json({
          success: false,
          message: "service_order_id and reason_id required",
        });
      }

      connection = await db.getConnection();

      await connection.beginTransaction();

      // =====================================
      // Validate order ownership
      // =====================================

      const [[order]] = await connection.execute(
        `
      SELECT
        id,
        status,
        payment_status

      FROM service_orders

      WHERE id = ?
      AND user_id = ?
      FOR UPDATE
      `,
        [service_order_id, userId],
      );

      if (!order) {
        await connection.rollback();

        return res.status(404).json({
          success: false,
          message: "Service order not found",
        });
      }

      // =====================================
      // Allowed statuses
      // =====================================

      const allowedStatuses = [
        "documents_pending",
        "documents_uploaded",
        "in_progress",
      ];

      if (!allowedStatuses.includes(order.status)) {
        await connection.rollback();

        return res.status(400).json({
          success: false,
          message: "Cancellation not allowed at this stage",
        });
      }

      if (order.payment_status !== "paid") {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message:
            "Only paid service orders can use the cancellation request flow",
        });
      }

      const [[reason]] = await connection.execute(
        `SELECT reason_id FROM order_cancellation_reasons
         WHERE reason_id = ? AND is_active = 1`,
        [reason_id],
      );

      if (!reason) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: "Invalid cancellation reason",
        });
      }

      // =====================================
      // Prevent duplicate requests
      // =====================================

      const [[existing]] = await connection.execute(
        `
      SELECT id

      FROM service_order_cancellations

      WHERE service_order_id = ?
      `,
        [service_order_id],
      );

      if (existing) {
        await connection.rollback();

        return res.status(400).json({
          success: false,
          message: "Cancellation already requested",
        });
      }

      // =====================================
      // Create cancellation request
      // =====================================

      await connection.execute(
        `
      INSERT INTO service_order_cancellations
      (
        service_order_id,
        user_id,
        reason_id,
        comment,
        status,
        refund_status
      )
      VALUES
      (
        ?, ?, ?, ?, 'requested', 'pending'
      )
      `,
        [service_order_id, userId, reason_id, comment || null],
      );

      // =====================================
      // Timeline entry
      // =====================================

      await connection.execute(
        `
        INSERT INTO
        service_order_cancellation_timeline
        (
          service_order_id,
          event
        )
        VALUES
        (
          ?,
          'cancellation_requested'
        )
      `,
        [service_order_id],
      );

      await connection.commit();

      notifyUser(
        {
          userId,
          module: "service",
          type: "service_cancellation_requested",
          title: "Cancellation requested",
          message:
            "Your service order cancellation request has been submitted.",
          icon: "x-circle",
          reference_type: "service_order",
          reference_id: service_order_id,
          action_url: `/service-orders/${service_order_id}`,
        },
        "service cancellation notification",
      );

      runNonBlocking(
        () => sendServiceCancellationRequestedEmails(service_order_id),
        "service cancellation request emails",
      );

      res.json({
        success: true,
        message: "Cancellation request submitted successfully",
      });
    } catch (err) {
      if (connection) {
        await connection.rollback();
      }

      if (err.code === "RAZORPAY_LIVE_BLOCKED") return res.status(503).json({ success: false, code: err.code, message: err.message });
      if (["SERVICE_PAYMENT_CLOSED", "SERVICE_ORDER_EXPIRED"].includes(err.code)) return res.status(409).json({ success: false, code: err.code, message: err.message });
      res.status(500).json({
        success: false,
        message: err.message,
      });
    } finally {
      if (connection) {
        connection.release();
      }
    }
  }

  // get service cancellation details
  async cancellationDetails(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      const serviceOrderId = Number(req.params.serviceOrderId);

      const data = await ServiceOrderModel.getCancellationDetails({
        userId,
        serviceOrderId,
      });

      return res.json({
        success: true,
        data,
      });
    } catch (error) {
      console.error("Service cancellation details error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to fetch cancellation details",
      });
    }
  }

  //Admin order list
  async adminOrderList(req, res) {
    try {
      const page = positiveInt(req.query.page, 1, 10000);
      const limit = positiveInt(req.query.limit, 10, 50);

      const status = req.query.status || null;
      const search = req.query.search || null;

      const result = await ServiceOrderModel.getAllOrders({
        inHouseOnly: req.inHouseOnly === true,
        page,
        limit,
        status,
        search,
      });

      return res.json({
        success: true,
        ...result,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  // admin order details
  async adminOrderDetails(req, res) {
    try {
      const { parentOrderId } = req.params;

      const [order, documents] = await Promise.all([
        ServiceOrderModel.getOrderByParentIdAdmin(parentOrderId),
        ServiceOrderDocumentModel.getUploadedDocsByParentOrderAdmin(
          parentOrderId,
        ),
      ]);

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      return res.json({
        success: true,
        data: {
          ...order,
          documents,
          // Order-time GST breakdown (Service Master). Never recalculated from the catalogue.
          pricing_breakdown: await orderPricingBreakdown(parentOrderId),
          // Booking journey: applicant, answers, frozen documents, verification, timeline.
          booking: await managerBookingView(parentOrderId),
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }
}

/**
 * Document number / expiry date sent alongside a file: document_number_<suffix>,
 * expiry_date_<suffix> (YYYY-MM-DD). suffix is the multipart field name (document_key for
 * legacy uploads, slot_ref for applicant slots).
 */
function documentDetails(body, doc, suffix) {
  const number = String(body?.[`document_number_${suffix}`] ?? "").trim();
  const expiry = String(body?.[`expiry_date_${suffix}`] ?? "").trim();
  if (doc.requires_document_number && !number) return { error: `Enter the ${doc.number_label || `${doc.document_name} number`}.` };
  if (number && (number.length > 50 || !/^[A-Za-z0-9/ -]+$/.test(number))) return { error: `${doc.number_label || `${doc.document_name} number`} can contain letters, numbers, spaces, / and - (up to 50).` };
  if (doc.is_expirable && !expiry) return { error: `Enter the expiry date of ${doc.document_name}.` };
  if (expiry) {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(expiry) && !Number.isNaN(Date.parse(expiry)) && new Date(expiry).toISOString().slice(0, 10) === expiry;
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    if (!valid) return { error: `Enter a valid expiry date for ${doc.document_name} (YYYY-MM-DD).` };
    if (expiry < today) return { error: `${doc.document_name} has expired. Upload a valid document.` };
  }
  return { number: number || null, expiry: expiry || null };
}

/**
 * Upload for multi-applicant orders. Each file's multipart field is the slot_ref
 * (upload_field from GET parent-documents). An older app sending a document_key is accepted
 * only when exactly one slot has that key; otherwise 409 DOCUMENT_SLOT_AMBIGUOUS, so one
 * applicant's file can never replace another's. Order items move to documents_uploaded only
 * when their own mandatory slots are complete.
 */
async function submitSlotDocuments(req, res, parentOrderId, userId) {
  const cleanup = () => { for (const file of req.files || []) if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path); };
  const partial = ["true", "1"].includes(String(req.body?.partial ?? "").toLowerCase());
  const slots = await DocumentSlots.listSlots(db, parentOrderId);
  const chosen = new Map();
  for (const file of req.files || []) {
    let slot;
    try { slot = DocumentSlots.slotForField(slots, file.fieldname); } catch (error) {
      cleanup();
      return res.status(error.status || 409).json({ success: false, code: error.code, message: error.message, document_key: error.document_key });
    }
    if (!slot) continue; // unknown field: ignored, as before
    if (chosen.has(slot.id)) { cleanup(); return res.status(400).json({ success: false, message: `Upload one file for ${slot.document_name}.`, slot_ref: slot.slot_ref }); }
    if (!slot.items.some((item) => !["completed", "cancelled"].includes(item.status))) {
      cleanup();
      return res.status(409).json({ success: false, code: "DOCUMENT_SLOT_CLOSED", message: `${slot.document_name} is no longer needed for this order.`, slot_ref: slot.slot_ref });
    }
    const details = documentDetails(req.body, slot, file.fieldname);
    if (details.error) { cleanup(); return res.status(400).json({ success: false, message: details.error, document_key: slot.document_key, slot_ref: slot.slot_ref }); }
    chosen.set(slot.id, { slot, file, details });
  }
  const describe = (slot) => ({ slot_ref: slot.slot_ref, document_key: slot.document_key, document_name: slot.document_name, applicant: slot.applicant });
  const missing = slots.filter((slot) => slot.requirement === "mandatory" && !chosen.has(slot.id) && !DocumentSlots.usable(slot)
    && slot.items.some((item) => !["completed", "cancelled"].includes(item.status)));
  if (partial && !missing.length) {
    cleanup();
    return res.status(400).json({ success: false, message: "All required documents are ready. Use Final Submission." });
  }
  if (missing.length && !partial) { cleanup(); return res.status(400).json({ success: false, message: "Please upload all required documents", missing_documents: missing.map(describe) }); }

  const saved = [];
  for (const { slot, file } of chosen.values()) {
    const r2Path = `private/service-order-documents/${parentOrderId}/${slot.slot_ref}_${Date.now()}${path.extname(file.originalname)}`;
    await uploadToR2(fs.readFileSync(file.path), r2Path, file.mimetype);
    if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
    saved.push({ slot, r2Path });
  }
  cleanup();

  const conn = await db.getConnection();
  let moved;
  try {
    await conn.beginTransaction();
    for (const { slot, r2Path } of saved) {
      const { details } = chosen.get(slot.id);
      await conn.execute(`UPDATE service_order_document_slots SET file_path=?, uploaded=1, uploaded_at=NOW(), document_number=?, expiry_date=?,
        verification_status='pending', verified_by=NULL, verified_at=NULL, rejection_reason=NULL WHERE id=?`, [r2Path, details.number, details.expiry, slot.id]);
    }
    moved = await DocumentSlots.refreshItemStatuses(conn, parentOrderId, { final: !partial });
    if (saved.length || moved.uploaded.length) {
      await conn.execute("INSERT INTO service_order_events (parent_order_id,event_type,actor_type,actor_id,metadata) VALUES (?,?,'customer',?,?)",
        [parentOrderId, missing.length ? "documents_saved" : "documents_submitted", userId, JSON.stringify({ slots: saved.map(({ slot }) => slot.slot_ref), service_orders: moved.uploaded })]);
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  const [orders] = await db.execute("SELECT status FROM service_orders WHERE parent_order_id = ? AND user_id = ?", [parentOrderId, userId]);
  const allUploaded = orders.every((order) => order.status !== "documents_pending");
  if (saved.length || moved.uploaded.length) {
    notifyUser({
      userId, module: "service", type: "service_documents_submitted",
      title: missing.length ? "Documents saved" : "Documents submitted",
      message: missing.length ? "Your documents were saved. Upload the remaining required documents to start your service." : "Your service documents were submitted successfully.",
      icon: "file-check", reference_type: "service_order", reference_id: parentOrderId, action_url: `/service-orders/${parentOrderId}`,
      idempotency_key: `${userId}:service:service_documents_submitted:${parentOrderId}:${saved.map(({ slot }) => slot.slot_ref).sort().join(",")}:${Date.now() - (Date.now() % 60000)}`,
    }, "service documents submitted notification");
    if (moved.uploaded.length) runNonBlocking(() => sendServiceParentStatusEmail(parentOrderId, "documents_uploaded"), "service documents uploaded email");
  }
  return res.json({
    success: true,
    message: missing.length ? "Documents saved. Upload the remaining required documents to start your service." : "Documents submitted successfully",
    data: {
      status: allUploaded ? "documents_uploaded" : "documents_pending",
      saved_documents: [...new Set(saved.map(({ slot }) => slot.document_key))],
      saved_slots: saved.map(({ slot }) => slot.slot_ref),
      missing_documents: missing.map(describe),
    },
  });
}

// After verified payment: booking references, order status and what the customer does next.
async function paidOrderNextAction(parentOrderId, userId) {
  const [orders] = await db.execute(
    "SELECT order_ref, status, payment_status, reward_coins_used, reward_coins_earned FROM service_orders WHERE parent_order_id = ? AND user_id = ? ORDER BY id",
    [parentOrderId, userId],
  );
  // Multi-applicant orders count upload slots (one per applicant and document).
  const documents = (await DocumentSlots.slotMode(db, parentOrderId))
    ? await DocumentSlots.listSlots(db, parentOrderId)
    : (await requirementsForParent(db, parentOrderId, { userId })).documents;
  const mandatory = documents.filter((doc) => doc.requirement === "mandatory");
  // Items can differ (one needs documents, another not): any pending item means upload.
  const status = orders.find((order) => order.status === "documents_pending")?.status || orders[0]?.status || null;
  return {
    booking_references: orders.map((order) => order.order_ref).filter(Boolean),
    status,
    // upload_documents: mandatory documents outstanding (status documents_pending)
    // upload_optional_documents_or_track: only optional documents exist
    // track_service: nothing to upload
    next_action: status === "documents_pending" ? "upload_documents" : documents.length ? "upload_optional_documents_or_track" : "track_service",
    documents_required: mandatory.length,
    documents_optional: documents.length - mandatory.length,
    // Booking Successful: stored order-time values (no recalculation). Earned coins are credited
    // once, when the service is completed (earn_event), never at payment.
    rewards: {
      coins_used: orders.reduce((sum, order) => sum + Number(order.reward_coins_used || 0), 0),
      coins_to_earn: orders.reduce((sum, order) => sum + Number(order.reward_coins_earned || 0), 0),
      earn_event: "service_completion",
    },
  };
}

/**
 * Booking journey details for the manager order view: applicant, answers (with field
 * labels from the frozen form), document requirements with verification, timeline and
 * assignee. Shown only through the authenticated, scoped admin order endpoint.
 */
async function managerBookingView(parentOrderId) {
  if (!(await bookingSchemaReady(db))) return { available: false };
  const parse = (value) => { if (value == null || typeof value === "object") return value; try { return JSON.parse(value); } catch { return null; } };
  const [rows] = await db.execute(
    `SELECT so.id AS service_order_id, so.order_ref, so.status, so.assigned_to, u.name AS assigned_to_name, s.name AS service_name, v.title AS variant_title,
            bd.booking_ref, bd.form_version_no, bd.form_snapshot, bd.applicant_type, bd.applicant_json, bd.answers_json, bd.document_requirements, bd.created_at AS booked_at
     FROM service_orders so JOIN services s ON s.id = so.service_id LEFT JOIN service_variants v ON v.id = so.variant_id
     LEFT JOIN service_order_booking_details bd ON bd.service_order_id = so.id LEFT JOIN eusers u ON u.user_id = so.assigned_to
     WHERE so.parent_order_id = ? ORDER BY so.id`,
    [parentOrderId],
  );
  const items = rows.map((row) => {
    const fields = parse(row.form_snapshot) || [];
    const answers = parse(row.answers_json) || {};
    const label = (field, value) => {
      if (Array.isArray(value)) return value.map((item) => field.options?.find((option) => option.value === item)?.label || item).join(", ");
      if (typeof value === "boolean") return value ? "Yes" : "No";
      return field.options?.find((option) => option.value === String(value))?.label || String(value);
    };
    return {
      service_order_id: row.service_order_id, order_ref: row.order_ref, status: row.status, service_name: row.service_name, variant_title: row.variant_title,
      assigned_to: row.assigned_to ? { user_id: row.assigned_to, name: row.assigned_to_name } : null,
      has_booking_details: Boolean(row.booking_ref), booking_ref: row.booking_ref, form_version: row.form_version_no, booked_at: row.booked_at,
      applicant: parse(row.applicant_json),
      answers: fields.filter((field) => answers[field.key] !== undefined).map((field) => ({ key: field.key, label: field.label, value: answers[field.key], display: label(field, answers[field.key]) })),
      document_requirements: parse(row.document_requirements),
    };
  });
  const [events] = await db.execute(
    `SELECT e.id, e.service_order_id, e.event_type, e.actor_type, e.note, e.metadata, e.created_at, u.name AS actor_name
     FROM service_order_events e LEFT JOIN eusers u ON u.user_id = e.actor_id AND e.actor_type = 'manager'
     WHERE e.parent_order_id = ? ORDER BY e.created_at, e.id`,
    [parentOrderId],
  );
  const timeline = events.map((row) => ({ ...row, metadata: parse(row.metadata) }));
  if (await DocumentSlots.slotMode(db, parentOrderId)) {
    // One row per applicant slot; verify/reject with document_ref = slot_ref.
    const slots = await DocumentSlots.listSlots(db, parentOrderId);
    const [verifiers] = await db.execute(
      "SELECT s.id, u.name FROM service_order_document_slots s JOIN eusers u ON u.user_id = s.verified_by WHERE s.parent_order_id = ?", [parentOrderId]);
    const verifiedBy = new Map(verifiers.map((row) => [Number(row.id), row.name]));
    const [refs] = await db.execute("SELECT service_order_id, applicant_ref FROM service_order_booking_details WHERE parent_order_id = ?", [parentOrderId]);
    const refByOrder = new Map(refs.map((row) => [Number(row.service_order_id), row.applicant_ref]));
    return {
      available: true,
      document_mode: "applicant_slots",
      items: items.map((item) => ({ ...item, applicant_ref: refByOrder.get(Number(item.service_order_id)) || null })),
      documents: slots.map((slot) => ({
        document_ref: slot.slot_ref, slot_ref: slot.slot_ref, document_key: slot.document_key, document_name: slot.document_name,
        requirement: slot.requirement, subject: slot.subject, applicant: slot.applicant,
        for_services: [...new Set(slot.items.map((link) => link.service_name))],
        service_orders: slot.items.map((link) => ({ service_order_id: link.service_order_id, order_ref: link.order_ref, status: link.status, requirement: link.requirement })),
        uploaded: Boolean(slot.uploaded), uploaded_at: slot.uploaded_at || null,
        document_status: DocumentSlots.documentStatus(slot),
        verification_status: slot.uploaded ? slot.verification_status : null, rejection_reason: slot.rejection_reason || null,
        verified_at: slot.verified_at || null, verified_by: verifiedBy.get(Number(slot.id)) || null,
      })),
      timeline,
    };
  }
  const { documents } = await requirementsForParent(db, parentOrderId);
  const [uploads] = await db.execute(
    `SELECT pod.document_key, pod.uploaded, pod.uploaded_at, pod.verification_status, pod.rejection_reason, pod.verified_at, u.name AS verified_by_name
     FROM parent_order_documents pod LEFT JOIN eusers u ON u.user_id = pod.verified_by WHERE pod.parent_order_id = ?`,
    [parentOrderId],
  );
  const byKey = new Map(uploads.map((row) => [row.document_key, row]));
  return {
    available: true,
    document_mode: "legacy",
    items,
    documents: documents.map((doc) => {
      const upload = byKey.get(doc.document_key) || {};
      return {
        document_ref: doc.document_key, document_key: doc.document_key, document_name: doc.document_name, requirement: doc.requirement, for_services: doc.services,
        uploaded: Boolean(upload.uploaded), uploaded_at: upload.uploaded_at || null,
        verification_status: upload.uploaded ? upload.verification_status : null, rejection_reason: upload.rejection_reason || null,
        verified_at: upload.verified_at || null, verified_by: upload.verified_by_name || null,
      };
    }),
    timeline,
  };
}

async function customerOrderBill(parentOrderId, userId) {
  try {
    const { masterSchemaReady } = require("../utils/serviceMasterSchema");
    if (!(await masterSchemaReady(db))) return null;
    const { orderBill } = require("../../../../services/Invoice/service-invoice");
    const [rows] = await db.execute(
      `SELECT so.id, so.status, s.name AS service_name, so.pricing_mode, so.gst_rate, so.gst_amount, so.cgst_amount, so.sgst_amount,
         so.igst_amount, so.govt_fee_amount, so.follow_up_fee_amount, so.reward_redemption_amount, so.reward_coins_used,
         so.final_payable_amount
       FROM service_orders so JOIN services s ON s.id = so.service_id
       WHERE so.parent_order_id = ? AND so.user_id = ? ORDER BY so.id`,
      [parentOrderId, userId],
    );
    return orderBill(rows);
  } catch (error) {
    console.error("[customerOrderBill]", error.message);
    return null;
  }
}

async function orderPricingBreakdown(parentOrderId) {
  const { masterSchemaReady } = require("../utils/serviceMasterSchema");
  if (!(await masterSchemaReady(db))) return [];
  const [rows] = await db.execute(
    `SELECT so.id, so.order_ref, s.name AS service_name, so.pricing_mode, so.pricing_version, so.variant_code, so.hsn_sac,
       so.professional_fee, so.effective_professional_fee, so.promo_discount, so.reward_redemption_amount, so.reward_coins_used,
       so.taxable_amount, so.gst_rate, so.gst_amount, so.cgst_amount, so.sgst_amount, so.igst_amount,
       so.govt_fee_type, so.govt_fee_amount, so.follow_up_fee_type, so.follow_up_fee_amount,
       so.final_payable_amount, so.reward_gain_amount, so.has_additional_fees, so.price
     FROM service_orders so JOIN services s ON s.id = so.service_id
     WHERE so.parent_order_id = ? AND so.pricing_mode = 'fixed_price' ORDER BY so.id`,
    [parentOrderId],
  );
  return rows;
}

module.exports = new ServiceOrderController();
