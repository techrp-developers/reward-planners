const catalogCache = require("../../../services/catalogCache");
const db = require("../../../config/database");
const fs = require("fs");
const path = require("path");
const { sendNewTicketMail } = require("../../../services/mailBuilder/ticketNotification");
const { notifyUser } = require("../utils/notification");
const { uploadToR2 } = require("../../../utils/r2upload");
const { getPublicUrl } = require("../../../utils/publicUrl");

const cleanupUploadedAttachment = (file) => {
  if (!file?.path) return;
  fs.promises.unlink(file.path).catch(() => {});
};

// The table layout only changes with a migration, so it is reread every few
// minutes instead of on every request.
const COLUMN_CACHE_MS = 5 * 60 * 1000;
let supportTicketColumns = null;

async function getSupportTicketColumnSet() {
  if (supportTicketColumns && supportTicketColumns.expiresAt > Date.now()) {
    return supportTicketColumns.names;
  }
  const [columns] = await db.execute("SHOW COLUMNS FROM support_tickets");
  const names = new Set(columns.map((column) => column.Field));
  supportTicketColumns = { names, expiresAt: Date.now() + COLUMN_CACHE_MS };
  return names;
}

class SupportController {
  async getCategories(req, res) {
    try {
      const categories = await catalogCache.rows("support", db,
        `SELECT category_id, name 
       FROM support_categories 
       WHERE is_active = 1`,
      );

      return res.status(200).json({
        success: true,
        data: categories,
      });
    } catch (error) {
      console.error("Get categories error:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }

  // create ticket
  async createTicket(req, res) {
    try {
      const userId = req.user?.user_id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const {
        subject,
        description,
        category_id,
        support_module = "general",
        reference_type = null,
        reference_id = null,
        reference_label = null,
        // attachment_url,
      } = req.body;

      const attachmentUrls = (req.files || []).map(
        (file) => `/uploads/support/${file.filename}`,
      );
      let attachmentUrl =
        attachmentUrls.length > 1
          ? JSON.stringify(attachmentUrls)
          : attachmentUrls[0] || null;

      // validation
      if (!description || !category_id) {
        cleanupUploadedAttachment(req.file);
        return res.status(400).json({
          success: false,
          message: "description and category_id are required",
        });
      }

      const allowedModules = new Set([
        "general",
        "ecommerce",
        "services",
        "bbps",
        "step_counter",
      ]);
      const normalizedModule = String(support_module || "general").trim().toLowerCase();
      if (!allowedModules.has(normalizedModule)) {
        cleanupUploadedAttachment(req.file);
        return res.status(400).json({
          success: false,
          message: "Invalid support module",
        });
      }

      const [[category]] = await db.execute(
        `SELECT name FROM support_categories
         WHERE category_id = ? AND is_active = 1
         LIMIT 1`,
        [category_id],
      );
      if (!category) {
        cleanupUploadedAttachment(req.file);
        return res.status(400).json({
          success: false,
          message: "Invalid support category",
        });
      }

      let verifiedReferenceType = null;
      let verifiedReferenceId = null;
      let verifiedReferenceLabel = null;

      if (reference_id) {
        if (!['ecommerce', 'services'].includes(normalizedModule) || reference_type !== 'order') {
          cleanupUploadedAttachment(req.file);
          return res.status(400).json({
            success: false,
            message: "This support area does not accept an order reference",
          });
        }

        if (normalizedModule === 'ecommerce') {
          const [[order]] = await db.execute(
            `SELECT order_id, order_ref
             FROM eorders
             WHERE user_id = ? AND order_id = ?
             LIMIT 1`,
            [userId, reference_id],
          );
          if (!order) {
            cleanupUploadedAttachment(req.file);
            return res.status(400).json({ success: false, message: 'Order not found' });
          }
          verifiedReferenceType = 'order';
          verifiedReferenceId = String(order.order_id);
          verifiedReferenceLabel = String(order.order_ref || reference_label || order.order_id);
        } else {
          const [[order]] = await db.execute(
            `SELECT parent_order_id, MIN(order_ref) AS order_ref
             FROM service_orders
             WHERE user_id = ? AND parent_order_id = ?
             GROUP BY parent_order_id
             LIMIT 1`,
            [userId, reference_id],
          );
          if (!order) {
            cleanupUploadedAttachment(req.file);
            return res.status(400).json({ success: false, message: 'Service order not found' });
          }
          verifiedReferenceType = 'order';
          verifiedReferenceId = String(order.parent_order_id);
          verifiedReferenceLabel = String(reference_label || order.order_ref || order.parent_order_id);
        }
      }

      const moduleLabels = {
        general: "General support",
        ecommerce: "Shopping support",
        services: "Service support",
        bbps: "Bills and recharge support",
        step_counter: "Step counter support",
      };
      const generatedSubject = `${moduleLabels[normalizedModule]} - ${category.name}${
        verifiedReferenceLabel ? ` (#${verifiedReferenceLabel})` : ""
      }`;
      const ticketSubject = String(subject || generatedSubject).trim().slice(0, 255);

      // Store the attachment in R2 (the ticket table keeps the R2 key, not a
      // local path) and drop the multer temp file once it's uploaded.
      attachmentUrl = null;
      if (req.file) {
        const fileBuffer = fs.readFileSync(req.file.path);
        const extension = path.extname(req.file.originalname);
        const fileName = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}${extension}`;
        const key = `public/support/${userId}/${fileName}`;

        attachmentUrl = await uploadToR2(fileBuffer, key, req.file.mimetype);
        fs.unlinkSync(req.file.path);
      }

      // check for existing open ticket in the same category
      const [existing] = await db.execute(
        `SELECT ticket_id 
       FROM support_tickets 
       WHERE user_id = ?
         AND category_id = ?
         AND support_module = ?
         AND reference_type <=> ?
         AND reference_id <=> ?
         AND status IN ('open', 'in_progress')
       LIMIT 1`,
        [userId, category_id, normalizedModule, verifiedReferenceType, verifiedReferenceId],
      );

      if (existing.length > 0) {
        cleanupUploadedAttachment(req.file);
        return res.status(200).json({
          success: false,
          message: "You already have an active request for this issue",
          existing_ticket_id: existing[0].ticket_id,
        });
      }

      const [result] = await db.execute(
        `INSERT INTO support_tickets 
       (user_id, subject, description, category_id, support_module,
        reference_type, reference_id, reference_label, attachment_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          ticketSubject,
          description,
          category_id,
          normalizedModule,
          verifiedReferenceType,
          verifiedReferenceId,
          verifiedReferenceLabel,
          attachmentUrl
        ],
      );

      const ticketId = result.insertId;

      const [[meta]] = await db.execute(
        `SELECT 
          c.name AS user_name,
          sc.name AS category_name
       FROM customer c
       JOIN support_categories sc ON sc.category_id = ?
       WHERE c.user_id = ?`,
        [category_id, userId],
      );

      sendNewTicketMail({
        ticketId,
        subject: ticketSubject,
        description,
        category: meta?.category_name,
        user: meta?.user_name,
      }).catch(console.error);

      notifyUser(
        {
          userId,
          module: "common",
          type: "support_ticket_created",
          title: "Support ticket created",
          message: `Your support ticket #${ticketId} has been submitted.`,
          icon: "support",
          reference_type: "support_ticket",
          reference_id: ticketId,
          action_url: `/support/tickets/${ticketId}`,
          metadata: {
            category_id,
            category: meta?.category_name,
            support_module: normalizedModule,
            reference_type: verifiedReferenceType,
            reference_id: verifiedReferenceId,
            reference_label: verifiedReferenceLabel,
          },
        },
        "support ticket notification",
      );

      return res.status(201).json({
        success: true,
        message: "Ticket created successfully",
        ticket_id: result.insertId,
      });
    } catch (error) {
      cleanupUploadedAttachment(req.file);
      console.error("Create ticket error:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }
    // fetch tickets data
  async getMyTickets(req, res) {
    try {
      const userId = req.user?.user_id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const supportTicketColumns = await getSupportTicketColumnSet();
      const optionalFields = [];

      if (supportTicketColumns.has("product_id")) {
        optionalFields.push("st.product_id");
      }

      if (supportTicketColumns.has("product_name")) {
        optionalFields.push("st.product_name");
      }

      const [tickets] = await db.execute(
        `SELECT
          st.ticket_id,
          st.user_id,
          st.subject,
          st.description,
          st.category_id,
          sc.name AS category_name,
          st.support_module,
          st.reference_type,
          st.reference_id,
          st.reference_label,
          st.attachment_url,
          st.status,
          st.created_at,
          st.updated_at
          ${optionalFields.length ? `, ${optionalFields.join(", ")}` : ""}
        FROM support_tickets st
        LEFT JOIN support_categories sc
          ON sc.category_id = st.category_id
        WHERE st.user_id = ?
        ORDER BY st.ticket_id DESC`,
        [userId],
      );

      const formatted = tickets.map((ticket) => ({
        ...ticket,
        attachment_url: getPublicUrl(ticket.attachment_url, ticket.updated_at),
      }));

      return res.status(200).json({
        success: true,
        data: formatted,
      });
    } catch (error) {
      console.error("Get my tickets error:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }
  async getRecentOrders(req, res) {
    try {
      const loggedInUserId = Number(req.user?.user_id);
      const requestedUserId = req.query.user_id
        ? Number(req.query.user_id)
        : loggedInUserId;

      if (!loggedInUserId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      if (!requestedUserId) {
        return res.status(400).json({
          success: false,
          message: "user_id is required",
        });
      }

      if (requestedUserId !== loggedInUserId) {
        return res.status(403).json({
          success: false,
          message: "You can only access your own orders",
        });
      }

      const [ecommerceOrders] = await db.execute(
        `SELECT
          o.order_id,
          o.order_ref,
          o.total_amount,
          o.product_total,
          o.reward_discount,
          o.reward_coins_used,
          o.reward_earned,
          o.reward_coins_earned,
          o.shipping_total,
          o.status,
          o.cancellation_status,
          o.expires_at,
          o.created_at,
          o.paid_at
        FROM eorders o
        WHERE o.user_id = ?
        ORDER BY o.created_at DESC, o.order_id DESC
        LIMIT 5`,
        [requestedUserId],
      );

      const ecommerceOrderIds = ecommerceOrders.map((order) => order.order_id);
      let ecommerceItems = [];

      if (ecommerceOrderIds.length > 0) {
        const placeholders = ecommerceOrderIds.map(() => "?").join(", ");
        const [rows] = await db.execute(
          `SELECT
            oi.order_item_id,
            oi.order_id,
            oi.vendor_order_id,
            oi.product_id,
            oi.variant_id,
            oi.quantity,
            oi.price,
            oi.reward_discount,
            oi.reward_coins_used,
            oi.reward_earned,
            oi.reward_coins_earned,
            oi.final_price,
            oi.created_at,
            p.product_name,
            p.brand_name
          FROM eorder_items oi
          LEFT JOIN eproducts p ON p.product_id = oi.product_id
          WHERE oi.order_id IN (${placeholders})
          ORDER BY oi.created_at DESC, oi.order_item_id DESC`,
          ecommerceOrderIds,
        );
        ecommerceItems = rows;
      }

      const ecommerceItemsByOrderId = ecommerceItems.reduce((acc, item) => {
        if (!acc[item.order_id]) {
          acc[item.order_id] = [];
        }
        acc[item.order_id].push(item);
        return acc;
      }, {});

      const latestEcommerceOrders = ecommerceOrders.map((order) => ({
        ...order,
        items: ecommerceItemsByOrderId[order.order_id] || [],
      }));

      const [serviceOrders] = await db.execute(
        `SELECT
          so.id,
          so.order_ref,
          so.parent_order_id,
          so.service_id,
          so.variant_id,
          so.bundle_id,
          so.address_id,
          so.enquiry_id,
          so.price,
          so.payment_id,
          so.payment_method,
          so.reward_coins_used,
          so.payment_status,
          so.status,
          so.cancelled_at,
          so.refund_amount,
          so.completed_at,
          so.reward_coins_earned,
          so.created_at,
          s.name AS service_name,
          sv.variant_name,
          sv.image_url
        FROM service_orders so
        LEFT JOIN services s ON s.id = so.service_id
        LEFT JOIN service_variants sv ON sv.id = so.variant_id
        WHERE so.user_id = ?
        ORDER BY so.created_at DESC, so.id DESC
        LIMIT 5`,
        [requestedUserId],
      );

      return res.status(200).json({
        success: true,
        data: {
          user_id: requestedUserId,
          ecommerce_orders: latestEcommerceOrders,
          service_orders: serviceOrders,
        },
      });
    } catch (error) {
      console.error("Get recent orders error:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }


  /* ======================================================
    STAFF (RM/ADMIN) — SUPPORT ENQUIRIES
  ====================================================== */

  // list every ticket, across all customers
  async getAllTickets(req, res) {
    try {
      const { status, search } = req.query;

      const conditions = [];
      const params = [];

      if (status && status !== "all") {
        conditions.push("st.status = ?");
        params.push(status);
      }

      if (search && String(search).trim()) {
        const like = `%${String(search).trim()}%`;
        conditions.push("(st.subject LIKE ? OR st.description LIKE ?)");
        params.push(like, like);
      }

      const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

      const [tickets] = await db.execute(
        `SELECT st.*
        FROM support_tickets st
        ${whereClause}
        ORDER BY st.ticket_id DESC`,
        params,
      );

      const users = new Map();
      const categories = new Map();
      const userIds = [...new Set(tickets.map((ticket) => Number(ticket.user_id)).filter(Number.isInteger))];
      const categoryIds = [...new Set(tickets.map((ticket) => Number(ticket.category_id)).filter(Number.isInteger))];

      if (userIds.length) {
        try {
          const placeholders = userIds.map(() => "?").join(",");
          const [rows] = await db.execute(
            `SELECT cu.user_id, cu.name, cu.email, cu.phone, co.company_name
             FROM customer cu
             LEFT JOIN companies co ON co.company_id = cu.company_id
             WHERE cu.user_id IN (${placeholders})`,
            userIds,
          );
          rows.forEach((row) => users.set(Number(row.user_id), row));
        } catch (enrichmentError) {
          console.error("Support ticket customer enrichment skipped:", enrichmentError.code);
        }
      }

      if (categoryIds.length) {
        try {
          const placeholders = categoryIds.map(() => "?").join(",");
          const [rows] = await db.execute(
            `SELECT category_id, name FROM support_categories WHERE category_id IN (${placeholders})`,
            categoryIds,
          );
          rows.forEach((row) => categories.set(Number(row.category_id), row.name));
        } catch (enrichmentError) {
          console.error("Support ticket category enrichment skipped:", enrichmentError.code);
        }
      }

      const formatted = tickets.map((ticket) => ({
        ...ticket,
        user_name: users.get(Number(ticket.user_id))?.name || null,
        user_email: users.get(Number(ticket.user_id))?.email || null,
        user_phone: users.get(Number(ticket.user_id))?.phone || null,
        company_name: users.get(Number(ticket.user_id))?.company_name || null,
        category_name: categories.get(Number(ticket.category_id)) || null,
        support_module: ticket.support_module || "general",
        reference_type: ticket.reference_type || null,
        reference_id: ticket.reference_id || null,
        reference_label: ticket.reference_label || null,
        attachment_url: ticket.attachment_url
          ? getPublicUrl(ticket.attachment_url, ticket.updated_at)
          : null,
      }));

      return res.status(200).json({
        success: true,
        data: formatted,
      });
    } catch (error) {
      console.error("Get all tickets error:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
        code: error.code || "SUPPORT_TICKET_LIST_FAILED",
      });
    }
  }

  // change a ticket's status
  async updateTicketStatus(req, res) {
    try {
      const { ticketId } = req.params;
      const { status } = req.body;

      const allowedStatuses = ["open", "in_progress", "resolved", "closed"];
      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: `Status must be one of: ${allowedStatuses.join(", ")}`,
        });
      }

      const [[ticket]] = await db.execute(
        `SELECT ticket_id, user_id, subject
         FROM support_tickets
         WHERE ticket_id = ?
         LIMIT 1`,
        [ticketId],
      );

      if (!ticket) {
        return res.status(404).json({
          success: false,
          message: "Ticket not found",
        });
      }

      await db.execute(
        `UPDATE support_tickets SET status = ? WHERE ticket_id = ?`,
        [status, ticketId],
      );

      const statusLabels = {
        open: "reopened",
        in_progress: "marked in progress",
        resolved: "resolved",
        closed: "closed",
      };

      notifyUser(
        {
          userId: ticket.user_id,
          module: "common",
          type: "support_ticket_updated",
          title: "Support ticket updated",
          message: `Your support ticket #${ticket.ticket_id} (${ticket.subject}) was ${statusLabels[status] || status}.`,
          icon: "support",
          reference_type: "support_ticket",
          reference_id: ticket.ticket_id,
          action_url: `/support/tickets/${ticket.ticket_id}`,
          metadata: { status },
        },
        "support ticket status update notification",
      );

      return res.status(200).json({
        success: true,
        message: "Ticket status updated",
      });
    } catch (error) {
      console.error("Update ticket status error:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }
}

module.exports = new SupportController();
