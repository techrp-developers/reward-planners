const db = require("../../../../config/database");
const {
  finalizePaidServiceOrder,
  generateAndEmailInvoice,
} = require("./paymentFinalizer");
const { notifyUser } = require("../../../common/utils/notification");
const { notifyNewServiceOrder } = require("../../../../services/whatsapp/adminNotificationService");
const ServiceOrderModel = require("../models/serviceOrderModel");
const { closureFor } = require("./paymentClosure");

async function processEvent(req) {
  const body = req.parsedBody;
  const event = body.event;

  if (event === "refund.processed" || event === "refund.failed") {
    const refund = body?.payload?.refund?.entity;
    if (!refund) return;
    await ServiceOrderModel.reconcileRefundEntity(refund, event);
    return;
  }

  // =========================
  //  PAYMENT SUCCESS
  // =========================
  if (event === "payment.captured") {
    const payment = body.payload.payment.entity;
    const razorpayOrderId = payment.order_id;
    const paymentId = payment.id;

    const [rpOrder] = await db.execute(
      `SELECT ref_id, amount FROM razorpay_orders WHERE razorpay_order_id = ?`,
      [razorpayOrderId],
    );

    if (!rpOrder.length) return;

    if (
      payment.currency !== "INR" ||
      Number(payment.amount) !== Math.round(Number(rpOrder[0].amount) * 100)
    ) {
      console.error("[service webhook] Captured payment amount mismatch", {
        razorpayOrderId,
        expected: Math.round(Number(rpOrder[0].amount) * 100),
        received: payment.amount,
        currency: payment.currency,
      });
      return;
    }

    const parentOrderId = rpOrder[0].ref_id;

    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();

      // Lock the row — any concurrent request waits here until we commit/rollback
      const [[alreadyPaid]] = await connection.execute(
        `SELECT id FROM service_orders 
         WHERE parent_order_id = ? AND payment_status = 'paid' 
         LIMIT 1 FOR UPDATE`,
        [parentOrderId],
      );

      if (alreadyPaid) {
        console.info(`[webhook] Already processed: parent_order_id=${parentOrderId}`);
        await connection.rollback();
        return;
      }

      await finalizePaidServiceOrder({
        conn: connection,
        parentOrderId,
        paymentId,
        razorpayOrderId,
        rawResponse: body,
      });

      await connection.commit();

      // Captured after the order closed and could not be reopened: kept for review, not confirmed.
      const closure = await closureFor(db, parentOrderId);
      if (closure?.state === "review" && closure.late_payment_id === paymentId) {
        const [[reviewUser]] = await db.execute("SELECT user_id FROM service_orders WHERE parent_order_id = ? LIMIT 1", [parentOrderId]);
        notifyUser(
          {
            userId: reviewUser?.user_id,
            module: "service",
            type: "service_late_payment_review",
            title: "Payment received after order closed",
            message: "We received your payment after this order had closed. Our team will review it and contact you; if the order cannot be resumed the amount will be refunded.",
            icon: "credit-card",
            reference_type: "service_order",
            reference_id: parentOrderId,
            action_url: `/service-orders/${parentOrderId}`,
            priority: "high",
          },
          "service late payment review notification",
        );
        return;
      }

      notifyNewServiceOrder(parentOrderId).catch((err) => {
        console.error("[webhook] Admin service-order WhatsApp failed:", err.message);
      });

      const [[orderUser]] = await db.execute(
        `SELECT user_id FROM service_orders WHERE parent_order_id = ? LIMIT 1`,
        [parentOrderId],
      );

      notifyUser(
        {
          userId: orderUser?.user_id,
          module: "service",
          type: "service_order_paid",
          title: "Service order confirmed",
          message: "Your service order is confirmed. Please submit the required documents.",
          icon: "briefcase",
          reference_type: "service_order",
          reference_id: parentOrderId,
          action_url: `/service-order-documents/parent-documents/${parentOrderId}`,
        },
        "service webhook paid notification",
      );

      generateAndEmailInvoice(parentOrderId).catch((err) => {
        console.error(
          `[webhook] Invoice email failed for parent_order_id=${parentOrderId}:`,
          err.message,
        );
      });
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  }

  // =========================
  //  PAYMENT FAILED
  // =========================
  if (event === "payment.failed") {
    const payment = body.payload.payment.entity;
    const razorpayOrderId = payment.order_id;

    const [rpOrder] = await db.execute(
      `SELECT ref_id FROM razorpay_orders WHERE razorpay_order_id = ?`,
      [razorpayOrderId],
    );

    if (!rpOrder.length) return;

    const parentOrderId = rpOrder[0].ref_id;

    // A failed attempt does not close the Razorpay order: Razorpay lets the customer retry the
    // same order, whose amount already deducts the redeemed coins. Releasing the coins here let a
    // retry be paid at the discounted amount while verification then failed on the released
    // reservation (payment captured, order unpaid). Coins therefore stay reserved; they are
    // released only when the unpaid order is cancelled (manager cancellation path).
    await db.execute(
      `UPDATE service_orders
       SET payment_status = 'failed'
       WHERE parent_order_id = ?
       AND COALESCE(payment_status, 'pending') NOT IN ('paid', 'failed')`,
      [parentOrderId],
    );

    const [[orderUser]] = await db.execute(
      `SELECT user_id FROM service_orders WHERE parent_order_id = ? LIMIT 1`,
      [parentOrderId],
    );

    notifyUser(
      {
        userId: orderUser?.user_id,
        module: "service",
        type: "service_payment_failed",
        title: "Service payment failed",
        message: "Your service order payment failed. Please try again.",
        icon: "credit-card",
        reference_type: "service_order",
        reference_id: parentOrderId,
        action_url: `/service-orders/${parentOrderId}`,
        priority: "high",
        // Razorpay redelivers webhooks: one notification per failed attempt.
        ...(payment.id ? { idempotency_key: `service-payment-failed:${payment.id}` } : {}),
      },
      "service payment failed notification",
    );

    await db.execute(
      `UPDATE razorpay_orders
       SET status = 'failed',
           raw_response = ?
       WHERE razorpay_order_id = ?`,
      [JSON.stringify(body), razorpayOrderId],
    );
  }
}

module.exports = { processEvent };
