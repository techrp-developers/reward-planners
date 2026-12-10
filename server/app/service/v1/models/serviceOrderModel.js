const db = require("../../../../config/database");
const ServiceMoney=require("../utils/serviceMoney");
const {creditServiceCoins}=require("../../../../services/rewards/serviceLedger");
const {assertRefundReady,createServiceRefundRunner}=require("../../../../services/rewards/serviceRefundClaims");
const razorpay = require("../middlewares/razorpay");
const axios = require("axios");
const { notifyUser } = require("../../../common/utils/notification");
const { orderOfferColumns, orderOffer } = require("../../../../utils/orderOffer");

// helper function
const CDN_BASE_URL = "https://cdn.rewardplanners.com";
function getPublicUrl(path) {
  if (!path) return null;
  return `${CDN_BASE_URL}/${path}`;
}

// A parent order may contain several service rows. Keep this aggregation in
// one place so the manager list and detail screen always report the same state.
function getParentServiceOrderStatus(statuses = []) {
  const normalized = statuses.map((status) => String(status || "pending_payment").toLowerCase());
  if (!normalized.length) return "pending_payment";
  if (normalized.every((status) => status === "cancelled")) return "cancelled";
  if (
    normalized.some((status) => status === "completed") &&
    normalized.every((status) => ["completed", "cancelled"].includes(status))
  ) return "completed";
  if (normalized.some((status) => status === "in_progress")) return "in_progress";
  if (normalized.some((status) => status === "documents_uploaded")) return "documents_uploaded";
  if (normalized.some((status) => status === "documents_pending")) return "documents_pending";
  return "pending_payment";
}

function getServiceItemTimeline(status, paymentStatus) {
  if (status === "cancelled") {
    return [
      { status: "Order Confirmed", completed: paymentStatus === "paid" },
      { status: "Order Cancelled", completed: true },
    ];
  }
  return [
    { status: "Order Confirmed", completed: paymentStatus === "paid" },
    {
      status: "Documents Submitted",
      completed: ["documents_uploaded", "in_progress", "completed"].includes(status),
    },
    {
      status: "In Progress",
      completed: ["in_progress", "completed"].includes(status),
    },
    { status: "Completed", completed: status === "completed" },
  ];
}

function mapServiceCancelEvent(event) {
  const eventMap = {
    cancellation_requested: "Cancellation Requested",

    cancellation_approved: "Cancellation Approved",

    cancellation_rejected: "Cancellation Rejected",

    refund_initiated: "Refund Initiated",

    refund_completed: "Refund Completed",

    refund_failed: "Refund Failed",
  };

  return eventMap[event] || event;
}

const SNAPSHOT_COLUMNS = [
  "pricing_mode", "pricing_version", "service_code", "variant_code", "professional_fee", "effective_professional_fee",
  "promo_discount", "reward_redemption_amount", "taxable_amount", "gst_rate", "gst_amount", "cgst_amount", "sgst_amount",
  "igst_amount", "govt_fee_type", "govt_fee_amount", "follow_up_fee_type", "follow_up_fee_amount", "hsn_sac",
  "final_payable_amount", "reward_gain_amount", "has_additional_fees", "pricing_snapshot",
];

class ServiceOrderModel {
  // create order
  async create(data, conn = db) {
    const [result] = await conn.execute(
      `INSERT INTO service_orders
    (user_id, service_id, variant_id, address_id, enquiry_id, price, parent_order_id, bundle_id, promotional_content_id, flash_sale_campaign_id, status, payment_status, reward_coins_earned, reward_coins_used, original_price)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.user_id,
        data.service_id,
        data.variant_id,
        data.addressId,
        data.enquiry_id,
        data.price,
        data.parent_order_id,
        data.bundle_id || null,
        data.promotional_content_id || null,
        data.flash_sale_campaign_id || null,
        data.status,
        data.payment_status || "pending",
        Number(data.reward_coins_earned || 0),
        Number(data.reward_coins_used || 0),
        data.original_price ?? null,
      ],
    );

    const insertId = result.insertId;
    const ref = `SP-ORD-${1000 + insertId}`;

    await conn.execute(`UPDATE service_orders SET order_ref = ? WHERE id = ?`, [
      ref,
      insertId,
    ]);

    // Immutable order-time pricing snapshot (Service Master). Only whitelisted
    // columns from checkoutPricing.orderSnapshot() are written.
    const snapshot = data.pricing_snapshot_columns;
    if (snapshot) {
      const keys = Object.keys(snapshot).filter((key) => SNAPSHOT_COLUMNS.includes(key));
      if (keys.length) {
        await conn.execute(
          `UPDATE service_orders SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id = ?`,
          [...keys.map((key) => snapshot[key] ?? null), insertId],
        );
      }
    }

    return {
      id: insertId,
      order_ref: ref,
      reward_coins_earned: Number(data.reward_coins_earned || 0),
      reward_coins_used: Number(data.reward_coins_used || 0),
      ...(snapshot ? { pricing: { final_payable_amount: snapshot.final_payable_amount ?? null, gst_amount: snapshot.gst_amount ?? null, pricing_mode: snapshot.pricing_mode } } : {}),
    };
  }

  // get my orders
  async getUserOrders({
    userId,
    status = null,
    search = null,
    fromDate = null,
    toDate = null,
    timeFilter = null,
    page = 1,
    limit = 10,
  }) {
    let sql = `
    SELECT 
      so.id,
      so.service_id,
      so.order_ref,
      so.price,
      so.reward_coins_used,
      so.reward_coins_earned,
      so.status,
      so.payment_status,
      so.created_at,
      so.parent_order_id,
      so.bundle_id,

      s.name AS service_name,
      sv.variant_name,
      sv.image_url

    FROM service_orders so
    JOIN services s ON s.id = so.service_id
    LEFT JOIN service_variants sv ON sv.id = so.variant_id

    WHERE so.user_id = ?
  `;

    const params = [userId];

    if (search) {
      sql += `
    AND (
      so.order_ref LIKE ?
      OR s.name LIKE ?
      OR sv.variant_name LIKE ?
    )
  `;

      const searchValue = `%${search}%`;

      params.push(searchValue, searchValue, searchValue);
    }

    if (fromDate) {
      sql += ` AND so.created_at >= ?`;
      params.push(fromDate);
    }

    if (toDate) {
      sql += ` AND so.created_at < DATE_ADD(?, INTERVAL 1 DAY)`;
      params.push(toDate);
    }

    if (!fromDate && !toDate && timeFilter) {
      if (timeFilter === "30days") {
        sql += `
      AND so.created_at >=
      DATE_SUB(NOW(), INTERVAL 30 DAY)
    `;
      } else if (timeFilter === "3months") {
        sql += `
      AND so.created_at >=
      DATE_SUB(NOW(), INTERVAL 3 MONTH)
    `;
      } else if (timeFilter === "6months") {
        sql += `
      AND so.created_at >=
      DATE_SUB(NOW(), INTERVAL 6 MONTH)
    `;
      } else if (/^\d{4}$/.test(timeFilter)) {
        sql += `
      AND so.created_at >= MAKEDATE(?, 1)
      AND so.created_at < DATE_ADD(MAKEDATE(?, 1), INTERVAL 1 YEAR)
    `;

        params.push(Number(timeFilter), Number(timeFilter));
      }
    }

    sql += ` ORDER BY so.created_at DESC`;

    const [rows] = await db.execute(sql, params);

    const ordersMap = {};

    rows.forEach((row) => {
      const parentId = row.parent_order_id;

      if (!ordersMap[parentId]) {
        ordersMap[parentId] = {
          parent_order_id: parentId,
          created_at: row.created_at,
          total_amount: 0,
          subtotal: 0,
          reward_discount: 0,
          reward_coins_earned: 0,

          //  FIX: store all statuses
          statuses: [],

          // final structure
          status: null,
          items: [],
          bundles: {},
          summary: {
            total_items: 0,
            total_bundles: 0,
          },
          preview: [],
        };
      }

      const order = ordersMap[parentId];

      // collect statuses
      order.statuses.push(row.status);

      const item = {
        id: row.id,
        service_id: row.service_id,
        order_ref: row.order_ref,
        service_name: row.service_name,
        variant_name: row.variant_name,
        image_url: row.image_url ? getPublicUrl(row.image_url) : null,
        price: Number(row.price),
        offer: orderOffer(row, row.price),
        reward_coins_used: Number(row.reward_coins_used || 0),
        reward_coins_earned: Number(row.reward_coins_earned || 0),
        total_amount: Math.max(
          0,
          Number(row.price) - Number(row.reward_coins_used || 0),
        ),
        bundle_id: row.bundle_id,
      };

      //  bundle grouping
      if (row.bundle_id) {
        if (!order.bundles[row.bundle_id]) {
          order.bundles[row.bundle_id] = {
            bundle_id: row.bundle_id,
            items: [],
            bundle_total: 0,
          };

          // summary
          order.summary.total_bundles += 1;

          // preview (bundle)
          order.preview.push({
            type: "bundle",
            name: `Bundle #${row.bundle_id}`,
          });
        }

        order.bundles[row.bundle_id].items.push(item);
        order.bundles[row.bundle_id].bundle_total += item.total_amount;
      } else {
        order.items.push(item);

        // preview (service)
        order.preview.push({
          type: "service",
          name: row.service_name,
        });
      }

      order.summary.total_items += 1;
      order.subtotal += Number(row.price);
      order.reward_discount += Number(row.reward_coins_used || 0);
      order.reward_coins_earned += Number(row.reward_coins_earned || 0);
      order.total_amount += item.total_amount;
    });

    //  FINAL TRANSFORM
    const result = Object.values(ordersMap).map((order) => {
      //  aggregate status
      let finalStatus = "pending_payment";

      if (
        order.statuses.some(
          (s) =>
            s === "in_progress" ||
            s === "documents_pending" ||
            s === "documents_uploaded",
        )
      ) {
        finalStatus = "in_progress";
      } else if (order.statuses.every((s) => s === "completed")) {
        finalStatus = "completed";
      } else if (order.statuses.every((s) => s === "cancelled")) {
        finalStatus = "cancelled";
      } else if (order.statuses.some((s) => s === "completed")) {
        finalStatus = "completed";
      }

      return {
        parent_order_id: order.parent_order_id,
        created_at: order.created_at,
        status: finalStatus,
        total_amount: order.total_amount,
        subtotal: order.subtotal,
        reward_discount: order.reward_discount,
        reward_coins_used: order.reward_discount,
        reward_coins_earned: order.reward_coins_earned,
        rewards: {
          used: order.reward_discount,
          earned: order.reward_coins_earned,
        },

        items: order.items,
        bundles: Object.values(order.bundles),

        summary: order.summary,
        preview: order.preview.slice(0, 3),
      };
    });

    let filteredResult = result;

    if (status && status !== "all") {
      if (status === "in_progress") {
        filteredResult = result.filter(
          (order) => order.status === "in_progress",
        );
      } else {
        filteredResult = result.filter((order) => order.status === status);
      }
    }

    // summary
    const summary = {
      all: result.length,

      in_progress: result.filter(
        (x) =>
          x.status === "in_progress" ||
          x.status === "documents_pending" ||
          x.status === "documents_uploaded",
      ).length,

      completed: result.filter((x) => x.status === "completed").length,

      cancelled: result.filter((x) => x.status === "cancelled").length,

      pending_payment: result.filter((x) => x.status === "pending_payment")
        .length,
    };

    // Pagination

    filteredResult.sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at),
    );

    const total = filteredResult.length;

    const offset = (page - 1) * limit;

    const paginatedOrders = filteredResult.slice(offset, offset + limit);

    return {
      orders: paginatedOrders,

      total,

      totalPages: Math.ceil(total / limit),

      currentPage: page,

      summary,
    };
  }

  // order detail by Id
  async getOrderByParentId(orderId, userId) {
    const parentId = orderId;

    // fetch all items of this order
    const [rows] = await db.execute(
      `
    SELECT 
      so.id,
      so.service_id,
      so.order_ref,
      so.price,
      so.reward_coins_used,
      so.reward_coins_earned,
      so.status,
      so.payment_status,
      so.bundle_id,
      so.created_at,
      ${orderOfferColumns("so")},

      ca.address_type,
      ca.address1,
      ca.address2,
      ca.city,
      ca.zipcode,
      ca.landmark,
      ca.contact_name,
      ca.contact_phone,

      st.state_name,
      c.country_name,

      s.name AS service_name,
      sv.variant_name,
      sv.title,
      sv.image_url

    FROM service_orders so
    JOIN services s ON s.id = so.service_id
    LEFT JOIN service_variants sv ON sv.id = so.variant_id
    
    LEFT JOIN customer_addresses ca
      ON so.address_id = ca.address_id

    LEFT JOIN states st
      ON ca.state_id = st.state_id

    LEFT JOIN countries c
      ON ca.country_id = c.country_id

    WHERE so.parent_order_id = ? AND so.user_id = ?
    `,
      [parentId, userId],
    );

    if (!rows.length) return null;

    // Aggregate status
    const statuses = rows.map((r) => r.status);

    let finalStatus = "pending_payment";

    if (statuses.every((s) => s === "completed")) {
      finalStatus = "completed";
    } else if (statuses.some((s) => s === "in_progress")) {
      finalStatus = "in_progress";
    } else if (statuses.some((s) => s === "documents_pending")) {
      finalStatus = "documents_pending";
    }

    const response = {
      parent_order_id: parentId,
      status: finalStatus,
      created_at: rows[0].created_at,
      address: rows[0].address1
        ? {
            address_type: rows[0].address_type,
            address1: rows[0].address1,
            address2: rows[0].address2,
            city: rows[0].city,
            zipcode: rows[0].zipcode,
            landmark: rows[0].landmark,
            contact_name: rows[0].contact_name,
            contact_phone: rows[0].contact_phone,
            state: rows[0].state_name,
            country: rows[0].country_name,
          }
        : null,
      items: [],
      bundles: {},
      total_amount: 0,
      subtotal: 0,
      reward_discount: 0,
      reward_coins_earned: 0,
    };

    rows.forEach((row) => {
      const item = {
        id: row.id,
        order_ref: row.order_ref,
        service_name: row.service_name,
        variant_name: row.variant_name,
        title: row.title,
        image_url: row.image_url ? getPublicUrl(row.image_url) : null,
        price: Number(row.price),
        reward_coins_used: Number(row.reward_coins_used || 0),
        reward_coins_earned: Number(row.reward_coins_earned || 0),
        total_amount: Math.max(
          0,
          Number(row.price) - Number(row.reward_coins_used || 0),
        ),
        status: row.status,
        payment_status: row.payment_status || "pending",
      };

      if (row.bundle_id) {
        if (!response.bundles[row.bundle_id]) {
          response.bundles[row.bundle_id] = {
            bundle_id: row.bundle_id,
            items: [],
            bundle_total: 0,
          };
        }

        response.bundles[row.bundle_id].items.push(item);
        response.bundles[row.bundle_id].bundle_total += item.total_amount;
      } else {
        response.items.push(item);
      }

      response.subtotal += Number(row.price);
      response.reward_discount += Number(row.reward_coins_used || 0);
      response.reward_coins_earned += Number(row.reward_coins_earned || 0);
      response.total_amount += item.total_amount;
    });

    response.bundles = Object.values(response.bundles);
    response.reward_coins_used = response.reward_discount;
    response.rewards = {
      used: response.reward_discount,
      earned: response.reward_coins_earned,
    };

    return response;
  }

  // update status
  async updateStatus(orderId, status) {
    let sql = `
    UPDATE service_orders
    SET status = ?
  `;

    const params = [status];

    // completed
    if (status === "completed") {
      sql += `, completed_at = NOW()`;
    }

    // cancelled
    if (status === "cancelled") {
      sql += `, cancelled_at = NOW()`;
    }

    sql += ` WHERE id = ?`;

    params.push(orderId);

    const [result] = await db.execute(sql, params);

    return result.affectedRows;
  }

  // Approve cancellation
  async approveCancellation(serviceOrderId, conn, actorId = null) {
    // =====================================
    // 1 Get cancellation request
    // =====================================

    const [[cancellation]] = await conn.execute(
      `
      SELECT
        soc.id,
        soc.status,

        so.id AS service_order_id,
        so.user_id,
        so.price,
        so.payment_id,
        so.payment_status,
        so.reward_coins_used,
        so.status AS order_status

      FROM service_order_cancellations soc

      JOIN service_orders so
        ON so.id = soc.service_order_id

      WHERE soc.service_order_id = ?

      LIMIT 1
      FOR UPDATE
      `,
      [serviceOrderId],
    );

    if (!cancellation) {
      throw new Error("CANCELLATION_REQUEST_NOT_FOUND");
    }

    if (cancellation.status !== "requested") {
      throw new Error("INVALID_CANCELLATION_STATE");
    }

    if (cancellation.order_status === "cancelled") {
      throw new Error("ORDER_ALREADY_CANCELLED");
    }

    if (cancellation.payment_status !== "paid") {
      throw new Error("ORDER_NOT_PAID");
    }

    if (
      !["documents_pending", "documents_uploaded", "in_progress"].includes(
        cancellation.order_status,
      )
    ) {
      throw new Error("ORDER_NOT_CANCELLABLE");
    }

    // =====================================
    // 2 Prevent duplicate refund
    // =====================================

    const [[existingRefund]] = await conn.execute(
      `
      SELECT id

      FROM service_order_refunds

      WHERE service_order_id = ?
      AND status = 'completed'

      LIMIT 1
      `,
      [serviceOrderId],
    );

    // check wallet transactions for duplicate
    const [[existingWalletRefund]] = await conn.execute(
      `SELECT 1 AS refund_exists FROM wallet_transactions
       WHERE user_id=? AND reference_id=? AND transaction_type='credit' AND category='order' AND (reason_code='SERVICE_REFUND' OR (reason_code='ADMIN_ADJUSTMENT' AND title='Service Cancellation Refund')) LIMIT 1`,
      [cancellation.user_id, serviceOrderId],
    );

    if (existingRefund || existingWalletRefund) {
      throw new Error("REFUND_ALREADY_DONE");
    }

    // =====================================
    // 3 Refund calculations
    // =====================================

    const refundAmount = ServiceMoney.decimal(cancellation.price);
    const refundToWallet = ServiceMoney.coins(cancellation.reward_coins_used||0);
    const refundToCard = ServiceMoney.payable(cancellation.price,refundToWallet);
    if(ServiceMoney.paise(refundToCard)>0n)await assertRefundReady(conn);

    if (refundToCard > 0 && !cancellation.payment_id) {
      throw new Error("PAYMENT_ID_MISSING");
    }

    // =====================================
    // 4 Reverse wallet coins
    // =====================================

    if (refundToWallet > 0) {
      await creditServiceCoins(conn,{userId:cancellation.user_id,referenceId:serviceOrderId,
        amount:refundToWallet,reasonCode:'SERVICE_REFUND',title:'Service Cancellation Refund'});
    }

    // =====================================
    // 5 Create refund record
    // =====================================

    if (refundToCard > 0) {
      await conn.execute(
        `
      INSERT INTO service_order_refunds
      (
        service_order_id,
        user_id,
        refund_amount,
        refund_method,
        status,
        submission_state
      )
      VALUES
      (
        ?, ?, ?, 'original', 'pending', 'ready'
      )
      `,
        [serviceOrderId, cancellation.user_id, refundToCard],
      );
    }

    if (refundToWallet > 0) {
      await conn.execute(
        `INSERT INTO service_order_refunds
          (service_order_id, user_id, refund_amount, refund_method, status)
         VALUES (?, ?, ?, 'wallet', 'completed')`,
        [serviceOrderId, cancellation.user_id, refundToWallet],
      );
    }

    // =====================================
    // 6 Update cancellation request
    // =====================================

    await conn.execute(
      `
    UPDATE service_order_cancellations

    SET
      status = 'approved',
      refund_amount = ?,
      refund_status = ?

    WHERE service_order_id = ?
    `,
      [refundAmount, refundToCard > 0 ? "initiated" : "completed", serviceOrderId],
    );

    // =====================================
    // 7.Timeline: cancellation approved
    // =====================================

    await conn.execute(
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
      'cancellation_approved'
    )
  `,
      [serviceOrderId],
    );

    // =====================================
    // 8 Timeline: refund initiated
    // ONLY if Razorpay refund exists
    // =====================================
    if (refundToCard > 0) {
      await conn.execute(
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
          'refund_initiated'
        )
      `,
        [serviceOrderId],
      );
    } else {
      await conn.execute(
        `INSERT INTO service_order_cancellation_timeline
          (service_order_id, event)
         VALUES (?, 'refund_completed')`,
        [serviceOrderId],
      );
    }

    // =====================================
    // 8. Cancel service order
    // =====================================
    await conn.execute(
      `
    UPDATE service_orders

    SET
      status = 'cancelled',
      cancelled_at = NOW(),
      refund_amount = ?

    WHERE id = ?
    `,
      [refundAmount, serviceOrderId],
    );

    if(actorId) await conn.execute(`INSERT INTO service_manager_audit_logs
      (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json)
      VALUES (?,'in_house','cancellations',?,'approved','Manager approved cancellation',?,?)`,
      [actorId,serviceOrderId,JSON.stringify({status:'requested'}),JSON.stringify({status:'approved',refund_amount:refundAmount})]);
    return {
      payment_id: cancellation.payment_id,
      amount: refundToCard,
      service_order_id: serviceOrderId,
      user_id: cancellation.user_id,
      refund_status: refundToCard > 0 ? "initiated" : "completed",
    };
  }

  async completeRefund(serviceOrderId, gatewayRefund) {
    const conn = await db.getConnection();
    let shouldNotify = false;
    let userId;
    try {
      await conn.beginTransaction();
      const [[row]] = await conn.execute(
        `SELECT r.id, r.status, r.razorpay_refund_id, r.refund_amount, so.user_id, so.payment_id
         FROM service_order_refunds r
         JOIN service_orders so ON so.id = r.service_order_id
         WHERE r.service_order_id = ? AND r.refund_method = 'original'
         LIMIT 1 FOR UPDATE`,
        [serviceOrderId],
      );
      if (!row) {
        await conn.rollback();
        return false;
      }

      if ((row.razorpay_refund_id && row.razorpay_refund_id !== gatewayRefund.id) || gatewayRefund.payment_id !== row.payment_id || !Number.isSafeInteger(gatewayRefund.amount) || BigInt(gatewayRefund.amount) !== ServiceMoney.paise(row.refund_amount)) {
        throw ServiceMoney.failure('Provider refund conflicts with the saved refund reference or amount.','SERVICE_REFUND_MISMATCH');
      }
      if (row.status === "completed") {
        await conn.rollback();
        return true;
      }

      userId = row.user_id;
      shouldNotify = row.status !== "completed";
      await conn.execute(
        `UPDATE service_order_refunds
         SET status = 'completed', razorpay_refund_id = ?
         WHERE id = ?`,
        [gatewayRefund.id, row.id],
      );
      await conn.execute(
        `UPDATE service_order_cancellations
         SET refund_status = 'completed'
         WHERE service_order_id = ?`,
        [serviceOrderId],
      );
      await conn.execute(
        `INSERT INTO service_order_cancellation_timeline (service_order_id, event)
         SELECT ?, 'refund_completed'
         WHERE NOT EXISTS (
           SELECT 1 FROM service_order_cancellation_timeline
           WHERE service_order_id = ? AND event = 'refund_completed'
         )`,
        [serviceOrderId, serviceOrderId],
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }

    if (shouldNotify) {
      notifyUser(
        {
          userId,
          module: "service",
          type: "service_refund_completed",
          title: "Refund completed",
          message: "Your service cancellation refund has been processed.",
          icon: "wallet",
          reference_type: "service_order",
          reference_id: serviceOrderId,
          action_url: `/service-orders/${serviceOrderId}`,
        },
        "service refund completed notification",
      );
    }
    return true;
  }

  async failRefund(serviceOrderId, gatewayRefundId, message) {
    const conn = await db.getConnection();
    let shouldNotify = false;
    let userId;
    try {
      await conn.beginTransaction();
      const [[row]] = await conn.execute(
        `SELECT r.id, r.status, r.razorpay_refund_id, so.user_id
         FROM service_order_refunds r
         JOIN service_orders so ON so.id = r.service_order_id
         WHERE r.service_order_id = ? AND r.refund_method = 'original'
         LIMIT 1 FOR UPDATE`,
        [serviceOrderId],
      );
      if (!row) {
        await conn.rollback();
        return false;
      }

      if (row.razorpay_refund_id && row.razorpay_refund_id !== gatewayRefundId) throw ServiceMoney.failure('Provider refund reference conflicts with the saved refund.','SERVICE_REFUND_MISMATCH');
      if (row.status === "completed") {
        await conn.rollback();
        return true;
      }

      userId = row.user_id;
      shouldNotify = row.status !== "failed";
      await conn.execute(
        `UPDATE service_order_refunds
         SET status = 'failed', razorpay_refund_id = COALESCE(?, razorpay_refund_id)
         WHERE id = ?`,
        [gatewayRefundId || null, row.id],
      );
      await conn.execute(
        `UPDATE service_order_cancellations
         SET refund_status = 'initiated'
         WHERE service_order_id = ?`,
        [serviceOrderId],
      );
      await conn.execute(
        `INSERT INTO service_order_cancellation_timeline (service_order_id, event)
         SELECT ?, 'refund_failed'
         WHERE NOT EXISTS (
           SELECT 1 FROM service_order_cancellation_timeline
           WHERE service_order_id = ? AND event = 'refund_failed'
         )`,
        [serviceOrderId, serviceOrderId],
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }

    if (shouldNotify) {
      notifyUser(
        {
          userId,
          module: "service",
          type: "service_refund_failed",
          title: "Refund needs attention",
          message: message || "Your refund could not be processed. Our team will review it.",
          icon: "alert-circle",
          reference_type: "service_order",
          reference_id: serviceOrderId,
          action_url: `/service-orders/${serviceOrderId}`,
          priority: "high",
        },
        "service refund failed notification",
      );
    }
    return true;
  }

  async reconcileRefundEntity(gatewayRefund, eventName = null) {
    if (!gatewayRefund?.id) return false;
    const serviceOrderIdFromNotes = Number(gatewayRefund.notes?.service_order_id);
    const [[row]] = await db.execute(
      `SELECT r.service_order_id,r.refund_amount,r.razorpay_refund_id,o.payment_id FROM service_order_refunds r
       JOIN service_orders o ON o.id=r.service_order_id
       WHERE r.refund_method='original' AND (r.razorpay_refund_id = ?
          OR (? > 0 AND r.service_order_id = ?))
       LIMIT 1`,
      [gatewayRefund.id, serviceOrderIdFromNotes, serviceOrderIdFromNotes],
    );
    if (!row) return false;
    if(row.razorpay_refund_id && row.razorpay_refund_id!==gatewayRefund.id)throw ServiceMoney.failure('Provider refund reference conflicts with the saved refund.','SERVICE_REFUND_MISMATCH');
    if(gatewayRefund.payment_id!==row.payment_id||!Number.isSafeInteger(gatewayRefund.amount)||BigInt(gatewayRefund.amount)!==ServiceMoney.paise(row.refund_amount))throw ServiceMoney.failure('Provider refund does not match the saved payment and refund amount.','SERVICE_REFUND_MISMATCH');

    const status = String(gatewayRefund.status || "").toLowerCase();
    if (eventName === "refund.processed" || status === "processed") {
      return this.completeRefund(row.service_order_id, gatewayRefund);
    }
    if (eventName === "refund.failed" || status === "failed") {
      return this.failRefund(
        row.service_order_id,
        gatewayRefund.id,
        "Razorpay reported that the refund could not be processed.",
      );
    }

    await db.execute(
      `UPDATE service_order_refunds
       SET status = 'pending', razorpay_refund_id = ?
       WHERE service_order_id = ? AND refund_method = 'original'
         AND status <> 'completed' AND (razorpay_refund_id IS NULL OR razorpay_refund_id=?)`,
      [gatewayRefund.id, row.service_order_id,gatewayRefund.id],
    );
    return true;
  }

  async processRefund(data) {
    const run=createServiceRefundRunner({db,
      gateway:{fetch:id=>razorpay.refunds.fetch(id),create:async(paymentId,payload)=>{
        require('../../../../utils/razorpayModeGuard').assertRazorpayMoneyMovementAllowed('payments.refund');
        const response=await axios.post('https://api.razorpay.com/v1/payments/'+paymentId+'/refund',payload,
          {auth:{username:process.env.RAZOR_API_KEY,password:process.env.RAZOR_SECRET_KEY},timeout:15000});
        return response.data;
      }},reconcile:refund=>this.reconcileRefundEntity(refund)});
    return run(data.service_order_id);
  }

  // Reject cancellation
  async rejectCancellation(serviceOrderId, conn, actorId = null) {
    // =====================================
    // Validate cancellation exists
    // =====================================

    const [[cancellation]] = await conn.execute(
      `
      SELECT
        id,
        status,
        user_id

      FROM service_order_cancellations

      WHERE service_order_id = ?

      LIMIT 1
      FOR UPDATE
      `,
      [serviceOrderId],
    );

    if (!cancellation) {
      throw new Error("CANCELLATION_REQUEST_NOT_FOUND");
    }

    if (cancellation.status !== "requested") {
      throw new Error("INVALID_CANCELLATION_STATE");
    }

    // =====================================
    // Reject cancellation
    // =====================================

    await conn.execute(
      `
    UPDATE service_order_cancellations

    SET status = 'rejected'

    WHERE service_order_id = ?
    `,
      [serviceOrderId],
    );

    // =====================================
    // Add timeline event
    // =====================================

    await conn.execute(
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
      'cancellation_rejected'
    )
    `,
      [serviceOrderId],
    );

    if(actorId) await conn.execute(`INSERT INTO service_manager_audit_logs
      (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json)
      VALUES (?,'in_house','cancellations',?,'rejected','Manager rejected cancellation',?,?)`,
      [actorId,serviceOrderId,JSON.stringify({status:'requested'}),JSON.stringify({status:'rejected'})]);
    return { user_id: cancellation.user_id };
  }

  async getServiceCancellationRequests({ status = null, page = 1, limit = 20, inHouseOnly = false }) {
    const offset = (page - 1) * limit;
    const params = [];
    let where = "";
    if (status && status !== "all") {
      where = "WHERE soc.status = ?";
      params.push(status);
    }

    if (inHouseOnly) where += `${where ? ' AND' : 'WHERE'} EXISTS (SELECT 1 FROM service_orders sm_o JOIN services sm_s ON sm_s.id=sm_o.service_id WHERE sm_o.id=soc.service_order_id AND sm_s.service_scope='in_house')`;
    const [[countRow]] = await db.execute(
      `SELECT COUNT(*) AS total FROM service_order_cancellations soc ${where}`,
      params,
    );
    const [requests] = await db.execute(
      `SELECT soc.id, soc.service_order_id, soc.status, soc.refund_status,
              soc.comment, ocr.reason_text AS reason, soc.created_at,
              so.order_ref, so.parent_order_id,
              so.status AS order_status, so.payment_status, so.price,
              c.name AS customer_name, c.email, c.phone,
              s.name AS service_name
       FROM service_order_cancellations soc
       JOIN service_orders so ON so.id = soc.service_order_id
       JOIN customer c ON c.user_id = soc.user_id
       JOIN services s ON s.id = so.service_id
       LEFT JOIN order_cancellation_reasons ocr ON ocr.reason_id = soc.reason_id
       ${where}
       ORDER BY soc.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    const total = Number(countRow.total || 0);
    return { requests, total, page, totalPages: Math.ceil(total / limit) };
  }

  async getAdminCancellationDetails(serviceOrderId) {
    const [[order]] = await db.execute(
      `SELECT user_id FROM service_orders WHERE id = ?`,
      [serviceOrderId],
    );
    if (!order) throw new Error("SERVICE_ORDER_NOT_FOUND");
    return this.getCancellationDetails({
      userId: order.user_id,
      serviceOrderId,
    });
  }

  // get service cancellation details
  async getCancellationDetails({ userId, serviceOrderId }) {
    // =====================================
    // Order details
    // =====================================

    const [[order]] = await db.execute(
      `
    SELECT

      so.id,
      so.service_id,
      so.order_ref,
      so.status,
      so.price,
      so.reward_coins_used,
      so.refund_amount,

      so.address_id,

      s.name AS service_name,

      sv.variant_name,
      sv.title,
      sv.image_url,

      ca.address_type,
      ca.address1,
      ca.address2,
      ca.city,
      ca.zipcode,
      ca.landmark,
      ca.contact_name,
      ca.contact_phone,

      st.state_name,
      c.country_name

    FROM service_orders so

    JOIN services s
      ON s.id = so.service_id

    LEFT JOIN service_variants sv
      ON sv.id = so.variant_id

    LEFT JOIN customer_addresses ca
      ON ca.address_id = so.address_id

    LEFT JOIN states st
      ON st.state_id = ca.state_id

    LEFT JOIN countries c
      ON c.country_id = ca.country_id

    WHERE so.id = ?
    AND so.user_id = ?
    `,
      [serviceOrderId, userId],
    );

    if (!order) {
      throw new Error("SERVICE_ORDER_NOT_FOUND");
    }

    // =====================================
    // Cancellation details
    // =====================================

    const [[cancellation]] = await db.execute(
      `
      SELECT
        soc.status,
        soc.comment,
        ocr.reason_text AS reason,
        soc.refund_amount,
        soc.refund_status,
        soc.refund_method,
        soc.created_at

      FROM service_order_cancellations soc
      LEFT JOIN order_cancellation_reasons ocr
        ON ocr.reason_id = soc.reason_id

      WHERE soc.service_order_id = ?
      `,
      [serviceOrderId],
    );

    // =====================================
    // Timeline
    // =====================================

    const [timeline] = await db.execute(
      `
    SELECT
      event,
      created_at

    FROM service_order_cancellation_timeline

    WHERE service_order_id = ?

    ORDER BY created_at ASC
    `,
      [serviceOrderId],
    );

    // =====================================
    // Refunds
    // =====================================

    const [refunds] = await db.execute(
      `
    SELECT
      refund_amount,
      refund_method,
      status

    FROM service_order_refunds

    WHERE service_order_id = ?
    `,
      [serviceOrderId],
    );

    let moneyRefund = 0;
    let coinRefund = 0;
    let refundStatus = refunds.length ? "completed" : null;

    refunds.forEach((r) => {
      if (r.refund_method === "original") {
        moneyRefund += Number(r.refund_amount);
      }

      if (r.refund_method === "wallet") {
        coinRefund += Number(r.refund_amount);
      }

      if (r.status === "failed") refundStatus = "failed";
      else if (r.status === "pending" && refundStatus !== "failed") {
        refundStatus = "pending";
      }
    });

    // =====================================
    // Final response
    // =====================================

    return {
      service_order_id: order.id,

      order_ref: order.order_ref,

      status: order.status,

      service: {
        service_id: order.service_id,

        service_name: order.service_name,

        variant_name: order.variant_name,

        title: order.title,

        image_url: order.image_url ? getPublicUrl(order.image_url) : null,
      },

      address: order.address_id
        ? {
            address_type: order.address_type,

            address1: order.address1,

            address2: order.address2,

            city: order.city,

            state: order.state_name,

            country: order.country_name,

            zipcode: order.zipcode,

            landmark: order.landmark,

            contact_name: order.contact_name,

            contact_phone: order.contact_phone,
          }
        : null,

      cancellation: cancellation
        ? {
            status: cancellation.status,

            reason: cancellation.reason,

            comment: cancellation.comment,

            refund_status: cancellation.refund_status,

            refund_method: cancellation.refund_method,

            refund_amount: Number(cancellation.refund_amount),

            created_at: cancellation.created_at,
          }
        : null,

      timeline: timeline.map((t) => ({
        label: mapServiceCancelEvent(t.event),

        event: t.event,

        date: t.created_at,
      })),

      refund: {
        total: moneyRefund + coinRefund,

        money_refund: moneyRefund,

        coin_refund: coinRefund,

        status: refundStatus,
      },

      rewards: {
        used: Number(order.reward_coins_used || 0),

        reversed: coinRefund,
      },

      summary: {
        service_total: Number(order.price),

        order_total: Number(order.price),
      },
    };
  }

  // ===================================================================MPS==========================================================
  // Approve cancellation
  async approveMpsCancellation(serviceOrderId, conn) {
    // =====================================
    // 1 Get cancellation request
    // =====================================

    const [[cancellation]] = await conn.execute(
      `
      SELECT
        soc.id,
        soc.status,

        so.id AS service_order_id,
        so.user_id,
        so.client_id,
        so.price,
        so.payment_id,
        so.reward_coins_used,
        so.status AS order_status

      FROM external_service_order_cancellations soc

      JOIN external_service_orders so
        ON so.id = soc.service_order_id

      WHERE soc.service_order_id = ?

      LIMIT 1
      FOR UPDATE
      `,
      [serviceOrderId],
    );

    if (!cancellation) {
      throw new Error("CANCELLATION_REQUEST_NOT_FOUND");
    }

    if (cancellation.status !== "requested") {
      throw new Error("INVALID_CANCELLATION_STATE");
    }

    if (cancellation.order_status === "cancelled") {
      throw new Error("ORDER_ALREADY_CANCELLED");
    }

    // =====================================
    // 2 Prevent duplicate refund
    // =====================================

    const [[existingRefund]] = await conn.execute(
      `
      SELECT id

      FROM external_service_order_refunds

      WHERE service_order_id = ?
      AND status = 'completed'

      LIMIT 1
      `,
      [serviceOrderId],
    );

    // =====================================
    // 3 Refund calculations
    // =====================================

    const refundAmount = Number(cancellation.price);

    const coinsUsed = 0; // MPS orders do not use reward coins

    const refundToCard = Math.max(0, refundAmount - coinsUsed);

    // =====================================
    // 5 Create refund record
    // =====================================
    if (refundToCard > 0) {
      await conn.execute(
        `
      INSERT INTO external_service_order_refunds
      (
        service_order_id,
        user_id,
        client_id,
        refund_amount,
        refund_method,
        status
      )
      VALUES
      (
        ?, ?, ?, ?, 'original', 'pending'
      )
      `,
        [
          serviceOrderId,
          cancellation.user_id,
          cancellation.client_id,
          refundToCard,
        ],
      );
    }

    // =====================================
    // 6 Update cancellation request
    // =====================================

    await conn.execute(
      `
    UPDATE external_service_order_cancellations
    SET
      status = 'approved',
      refund_amount = ?,
      refund_status = 'initiated'

    WHERE service_order_id = ?
    `,
      [refundAmount, serviceOrderId],
    );

    // =====================================
    // 7.Timeline: cancellation approved
    // =====================================

    await conn.execute(
      `
    INSERT INTO
    external_service_order_cancellation_timeline
    (
      service_order_id,
      event
    )
    VALUES
    (
      ?,
      'cancellation_approved'
    )
  `,
      [serviceOrderId],
    );

    // =====================================
    // 8 Timeline: refund initiated
    // ONLY if Razorpay refund exists
    // =====================================
    if (refundToCard > 0) {
      await conn.execute(
        `
        INSERT INTO
        external_service_order_cancellation_timeline
        (
          service_order_id,
          event
        )
        VALUES
        (
          ?,
          'refund_initiated'
        )
      `,
        [serviceOrderId],
      );
    }

    // =====================================
    // 8. Cancel service order
    // =====================================
    await conn.execute(
      `
    UPDATE external_service_orders

    SET
      status = 'cancelled',
      cancelled_at = NOW(),
      refund_amount = ?

    WHERE id = ?
    `,
      [refundAmount, serviceOrderId],
    );

    return refundToCard > 0
      ? {
          payment_id: cancellation.payment_id,

          amount: refundToCard,

          service_order_id: serviceOrderId,
        }
      : null;
  }

  async processMpsRefund(data) {
    try {
      const { payment_id, amount, service_order_id } = data;

      // refund
      const refund = await razorpay.payments.refund(payment_id, {
        amount: Math.round(Number(amount) * 100),
      });

      // update refund
      await db.execute(
        `
      UPDATE external_service_order_refunds
      SET
        status = 'completed',
        razorpay_refund_id = ?

      WHERE service_order_id = ?
      AND status IN ('pending', 'failed')`,
        [refund.id, service_order_id],
      );

      // update cancellation
      await db.execute(
        `
      UPDATE external_service_order_cancellations
      SET refund_status = 'completed'
      WHERE service_order_id = ?
      `,
        [service_order_id],
      );

      // =====================================
      // Timeline: refund completed
      // =====================================
      await db.execute(
        `
        INSERT INTO
        external_service_order_cancellation_timeline
        (
          service_order_id,
          event
        )
        VALUES
        (
          ?,
          'refund_completed'
        )
        `,
        [service_order_id],
      );
    } catch (error) {
      console.error("Service refund failed:", error);

      await db.execute(
        `
      UPDATE external_service_order_refunds
      SET status = 'failed'
      WHERE service_order_id = ?
      AND status IN ('pending', 'failed')
      `,
        [data.service_order_id],
      );

      await db.execute(
        `
        INSERT INTO
        external_service_order_cancellation_timeline
        (
          service_order_id,
          event
        )
        VALUES
        (
          ?,
          'refund_failed'
        )
        `,
        [data.service_order_id],
      );
    }
  }

  // Reject cancellation
  async rejectMpsCancellation(serviceOrderId, conn) {
    // =====================================
    // Validate cancellation exists
    // =====================================

    const [[cancellation]] = await conn.execute(
      `
      SELECT
        id,
        status

      FROM external_service_order_cancellations

      WHERE service_order_id = ?

      LIMIT 1
      `,
      [serviceOrderId],
    );

    if (!cancellation) {
      throw new Error("CANCELLATION_REQUEST_NOT_FOUND");
    }

    if (cancellation.status !== "requested") {
      throw new Error("INVALID_CANCELLATION_STATE");
    }

    // =====================================
    // Reject cancellation
    // =====================================

    await conn.execute(
      `
    UPDATE external_service_order_cancellations

    SET status = 'rejected'

    WHERE service_order_id = ?
    `,
      [serviceOrderId],
    );

    // =====================================
    // Add timeline event
    // =====================================

    await conn.execute(
      `
    INSERT INTO
    external_service_order_cancellation_timeline
    (
      service_order_id,
      event
    )
    VALUES
    (
      ?,
      'cancellation_rejected'
    )
    `,
      [serviceOrderId],
    );
  }

  // Admin order list
  async getAllOrders({ page = 1, limit = 10, status = null, search = null, inHouseOnly = false }) {
    let sql = `
    SELECT
      so.id,
      so.parent_order_id,
      so.order_ref,
      so.price,
      so.status,
      so.created_at,
      so.payment_status,
      so.flash_sale_campaign_id,
      so.promotional_content_id,

      cu.name,
      cu.email,
      cu.phone,

      s.name AS service_name

    FROM service_orders so

    JOIN customer cu
      ON cu.user_id = so.user_id

    JOIN services s
      ON s.id = so.service_id

    WHERE 1=1
  `;

    const params = [];
    if (inHouseOnly) sql += ` AND s.service_scope='in_house' AND NOT EXISTS (SELECT 1 FROM service_orders sm_o LEFT JOIN services sm_s ON sm_s.id=sm_o.service_id WHERE sm_o.parent_order_id=so.parent_order_id AND (sm_s.service_scope IS NULL OR sm_s.service_scope<>'in_house'))`;

    if (search) {
      sql += `
      AND (
        so.parent_order_id LIKE ?
        OR so.order_ref LIKE ?
        OR cu.name LIKE ?
        OR cu.email LIKE ?
        OR cu.phone LIKE ?
        OR s.name LIKE ?
      )
    `;

      const q = `%${search}%`;

      params.push(q, q, q, q, q, q);
    }

    sql += ` ORDER BY so.created_at DESC`;

    const [rows] = await db.execute(sql, params);

    const grouped = {};

    rows.forEach((row) => {
      if (!grouped[row.parent_order_id]) {
        grouped[row.parent_order_id] = {
          parent_order_id: row.parent_order_id,

          customer_name: row.name?.trim() || "",

          email: row.email,

          mobile: row.phone,

          created_at: row.created_at,

          total_amount: 0,

          offer_item_count: 0,

          items: [],

          statuses: [],
        };
      }

      if (row.flash_sale_campaign_id || row.promotional_content_id) {
        grouped[row.parent_order_id].offer_item_count += 1;
      }

      grouped[row.parent_order_id].items.push({
        id: row.id,
        order_ref: row.order_ref,
        service_name: row.service_name,
        price: Number(row.price),
        status: row.status,
      });

      grouped[row.parent_order_id].statuses.push(row.status);

      grouped[row.parent_order_id].total_amount += Number(row.price);
    });

    const orders = Object.values(grouped).map((order) => {
      const finalStatus = getParentServiceOrderStatus(order.statuses);

      return {
        parent_order_id: order.parent_order_id,

        customer_name: order.customer_name,

        email: order.email,

        mobile: order.mobile,

        created_at: order.created_at,

        total_amount: order.total_amount,

        offer_item_count: order.offer_item_count,

        status: finalStatus,

        total_services: order.items.length,

        items: order.items,
      };
    });

    const filteredOrders =
      status && status !== "all"
        ? orders.filter((order) => order.status === status)
        : orders;

    const total = filteredOrders.length;

    const offset = (page - 1) * limit;

    return {
      orders: filteredOrders.slice(offset, offset + limit),

      total,

      currentPage: page,

      totalPages: Math.ceil(total / limit),
    };
  }

  // order detail by Id
  async getOrderByParentIdAdmin(orderId) {
    const parentId = orderId;

    const [rows] = await db.execute(
      `
    SELECT 
      so.id,
      so.order_ref,
      so.price,
      so.status,
      so.payment_status,
      so.bundle_id,
      so.created_at,
      ${orderOfferColumns("so")},

      ca.address_type,
      ca.address1,
      ca.address2,
      ca.city,
      ca.zipcode,
      ca.landmark,
      ca.contact_name,
      ca.contact_phone,

      cu.name,
      cu.email,
      cu.phone,

      st.state_name,
      c.country_name,

      s.name AS service_name,
      sv.variant_name,
      sv.title,
      sv.image_url

    FROM service_orders so

    JOIN services s
      ON s.id = so.service_id

    LEFT JOIN service_variants sv
      ON sv.id = so.variant_id

    JOIN customer cu
      ON cu.user_id = so.user_id

    LEFT JOIN customer_addresses ca
      ON so.address_id = ca.address_id

    LEFT JOIN states st
      ON ca.state_id = st.state_id

    LEFT JOIN countries c
      ON ca.country_id = c.country_id

    WHERE so.parent_order_id = ?
    `,
      [parentId],
    );

    if (!rows.length) return null;

    const statuses = rows.map((r) => r.status);

    const finalStatus = getParentServiceOrderStatus(statuses);

    const response = {
      parent_order_id: parentId,

      status: finalStatus,

      created_at: rows[0].created_at,

      customer: {
        name: rows[0].name || "",
        email: rows[0].email || "",
        mobile: rows[0].phone || "",
      },

      address: rows[0].address1
        ? {
            address_type: rows[0].address_type,
            address1: rows[0].address1,
            address2: rows[0].address2,
            city: rows[0].city,
            zipcode: rows[0].zipcode,
            landmark: rows[0].landmark,
            contact_name: rows[0].contact_name,
            contact_phone: rows[0].contact_phone,
            state: rows[0].state_name,
            country: rows[0].country_name,
          }
        : null,

      items: [],

      bundles: {},

      total_amount: 0,
    };

    rows.forEach((row) => {
      const item = {
        id: row.id,

        order_ref: row.order_ref,

        service_name: row.service_name,

        variant_name: row.variant_name,

        title: row.title,

        image_url: row.image_url ? getPublicUrl(row.image_url) : null,

        price: Number(row.price),

        offer: orderOffer(row, row.price),

        status: row.status,
        timeline: getServiceItemTimeline(row.status, row.payment_status),
      };

      if (row.bundle_id) {
        if (!response.bundles[row.bundle_id]) {
          response.bundles[row.bundle_id] = {
            bundle_id: row.bundle_id,
            items: [],
            bundle_total: 0,
          };
        }

        response.bundles[row.bundle_id].items.push(item);

        response.bundles[row.bundle_id].bundle_total += Number(row.price);
      } else {
        response.items.push(item);
      }

      response.total_amount += Number(row.price);
    });

    response.bundles = Object.values(response.bundles);

    return response;
  }
}

module.exports = new ServiceOrderModel();
