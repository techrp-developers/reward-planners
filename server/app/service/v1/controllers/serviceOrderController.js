const ServiceOrderModel = require("../models/serviceOrderModel");
const ServiceMoney=require('../utils/serviceMoney');
const ServiceEnquiryModel = require("../models/serviceEnquiryModel");
const ServiceOrderDocumentModel = require("../models/serviceOrderDocumentModel");
const { UPLOAD_BASE } = require("../../../../config/path");
const fs = require("fs");
const path = require("path");
const { uploadToR2 } = require("../../../../utils/r2upload");
const razorpay = require("../middlewares/razorpay");
const db = require("../../../../config/database");
const crypto = require("crypto");
const sharp = require("sharp");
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
const { creditCompletedServiceReward } = require("../utils/serviceRewards");
const {
  releaseServiceCoins,
} = require("../../../../services/rewards/serviceWalletService");
const { runNonBlocking } = require("../../../../utils/nonBlocking");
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

// Helper function
//calculate summary utility function
function calculateSummary({ bundles = [], individual_items = [] }) {
  // 1 Individual items total
  const individual_total=Number(ServiceMoney.sum(individual_items.map(item=>ServiceMoney.line(item.price,item.quantity||1))));
  const bundle_total=Number(ServiceMoney.sum(bundles.map(bundle=>bundle.bundle_total)));
  const item_total=Number(ServiceMoney.sum([individual_total,bundle_total]));

  // 4 Other fields (same as before)
  const discount = 0;
  const reward_discount = 0;
  const delivery_fee = 0;
  const handling_fee = 0;

  const total =
    item_total - discount - reward_discount + delivery_fee + handling_fee;

  return {
    item_total,
    discount,
    reward_discount,
    delivery_fee,
    handling_fee,
    total,

    //  extra clarity (optional but useful)
    breakdown: {
      individual_total,
      bundle_total,
    },
  };
}

class ServiceOrderController {
  // create razorpay order
  async createPaymentOrder(req, res) {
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
        `SELECT id, price, reward_coins_used, status, payment_status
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

      res.json({
        success: true,
        message: "Payment successful",
        data: {
          redirect_to: `/service-order-documents/parent-documents/${parent_order_id}`,
        },
      });

      if (!alreadyPaid) {
        notifyUser(
          {
            userId,
            module: "service",
            type: "service_order_paid",
            title: "Service order confirmed",
            message:
              "Your service order is confirmed. Please submit the required documents.",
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
          `SELECT soc.*, ocr.reason_text AS reason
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
        `SELECT si.*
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

      // ===================================
      // Get Required Documents
      // ===================================

      const [requiredDocs] = await db.execute(
        `
      SELECT DISTINCT
        document_key,
        document_name,
        is_mandatory
      FROM service_documents sd

      JOIN service_orders so
        ON so.service_id = sd.service_id

      WHERE so.parent_order_id = ?
      `,
        [parentOrderId],
      );

      // ===================================
      // Existing Uploaded Documents
      // ===================================

      const [uploadedDocs] = await db.execute(
        `
      SELECT
        document_key,
        uploaded
      FROM parent_order_documents
      WHERE parent_order_id = ?
      `,
        [parentOrderId],
      );

      const uploadedMap = {};

      uploadedDocs.forEach((doc) => {
        uploadedMap[doc.document_key] = doc;
      });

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

        if (requiredDoc.is_mandatory && !file && !existingDoc) {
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
          file_path: r2Path,
        });
      }

      // ===================================
      // Final Validation
      // ===================================

      const [finalDocs] = await db.execute(
        `
      SELECT
        document_key,
        uploaded
      FROM parent_order_documents
      WHERE parent_order_id = ?
      `,
        [parentOrderId],
      );

      const finalMap = {};

      finalDocs.forEach((doc) => {
        finalMap[doc.document_key] = doc;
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

      await db.execute(
        `
      UPDATE service_orders
      SET status = 'documents_uploaded'
      WHERE parent_order_id = ?
      AND status = 'documents_pending'
      `,
        [parentOrderId],
      );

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
        },
        "service documents submitted notification",
      );

      runNonBlocking(
        () => sendServiceParentStatusEmail(parentOrderId, "documents_uploaded"),
        "service documents uploaded email",
      );

      return res.json({
        success: true,
        message: "Documents submitted successfully",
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
          notifyUser({userId:result.user_id,module:'service',type:`service_order_${req.body.status}`,title:'Service order updated',message:`Your service order status is now ${req.body.status.replace(/_/g,' ')}.`,icon:'briefcase',reference_type:'service_order',reference_id:result.parent_order_id||req.params.id,action_url:`/service-orders/${result.parent_order_id||req.params.id}`,metadata:{status:req.body.status,service_order_id:req.params.id}},'service manager order status notification');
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

      await ServiceOrderModel.updateStatus(id, status);

      if (status === "completed" && order.status !== "completed") {
        await creditCompletedServiceReward(db, id);
      }

      if (status === "cancelled" && order.status === "pending_payment") {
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
    const [rows] = await db.execute(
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
        osr.*,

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
      SELECT *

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
    const [rows] = await db.execute(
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
