const InvoiceService = require("../../../../services/Invoice/service-invoice");
const { consumeServiceCoins } = require("../../../../services/rewards/serviceWalletService");
const { sendServiceInvoiceEmail } = require("../../../../services/mailBuilder/serviceInvoice");
const db = require("../../../../config/database");
const fs = require("fs");
const path = require("path");
const { bookingSchemaReady } = require("./serviceBookingSchema");
const { requirementsForParent, statusAfterPayment } = require("./serviceOrderRequirements");
const { slotMode, settleItemsWithoutDocuments } = require("./serviceDocumentSlots");
const { latePaymentGate } = require("./paymentClosure");

async function statusForPaidParent(conn, parentOrderId) {
  if (!(await bookingSchemaReady(conn))) return "documents_pending";
  const [[counts]] = await conn.query(
    `SELECT COUNT(*) AS orders, COUNT(bd.id) AS snapshots
     FROM service_orders so LEFT JOIN service_order_booking_details bd ON bd.service_order_id = so.id
     WHERE so.parent_order_id = ?`,
    [parentOrderId],
  );
  if (!Number(counts.orders) || Number(counts.snapshots) !== Number(counts.orders)) return "documents_pending";
  const { documents } = await requirementsForParent(conn, parentOrderId);
  return statusAfterPayment(documents);
}

async function finalizePaidServiceOrder({
  conn,
  parentOrderId,
  paymentId,
  razorpayOrderId,
  rawResponse,
}) {
  // A payment for an order that was closed (expired or cancelled) is never dropped silently:
  // an expired order is reopened with its coins re-reserved, otherwise it is kept for review.
  const late = await latePaymentGate(conn, parentOrderId, { paymentId });
  if (late && !late.proceed) {
    if (razorpayOrderId) await conn.execute(
      "UPDATE razorpay_orders SET razorpay_payment_id = ?, status = 'success', raw_response = ? WHERE razorpay_order_id = ?",
      [paymentId, JSON.stringify(rawResponse), razorpayOrderId],
    );
    return 0;
  }
  await consumeServiceCoins(conn, parentOrderId);
  // Orders placed with the booking snapshot go straight to payment_done when nothing
  // mandatory is required; every other order keeps the existing documents_pending step.
  const nextStatus = await statusForPaidParent(conn, parentOrderId);
  const [orderUpdate] = await conn.execute(
    `UPDATE service_orders
     SET status = ?,
         payment_id = ?,
         payment_status = 'paid'
     WHERE parent_order_id = ?
       AND status = 'pending_payment'
       AND COALESCE(payment_status, 'pending') <> 'paid'`,
    [nextStatus, paymentId, parentOrderId],
  );
  // Multi-applicant orders: items whose own requirements have nothing mandatory need no upload.
  if (orderUpdate.affectedRows && nextStatus === "documents_pending" && await slotMode(conn, parentOrderId)) {
    await settleItemsWithoutDocuments(conn, parentOrderId);
  }
  if (orderUpdate.affectedRows && await bookingSchemaReady(conn)) {
    await conn.execute(
      "INSERT INTO service_order_events (parent_order_id,event_type,actor_type,metadata) VALUES (?,'payment_verified','system',?)",
      [parentOrderId, JSON.stringify({ status: nextStatus })],
    );
  }

  // Zero-payable settlement has no Razorpay order.
  if (razorpayOrderId) await conn.execute(
    `UPDATE razorpay_orders
     SET razorpay_payment_id = ?,
         status = 'success',
         raw_response = ?
     WHERE razorpay_order_id = ?`,
    [paymentId, JSON.stringify(rawResponse), razorpayOrderId],
  );

  // A "payment incomplete" reminder for this order no longer needs action.
  if (orderUpdate.affectedRows) {
    const { resolvePaymentReminder } = require("../../../../services/Todo/checkoutAbandonment");
    await resolvePaymentReminder(conn, "service", parentOrderId, "paid");
  }

  return orderUpdate.affectedRows;
}

async function generateInvoiceOnce(parentOrderId) {
  return InvoiceService.generateInvoice(parentOrderId);
}

async function generateAndEmailInvoice(parentOrderId) {
  await generateInvoiceOnce(parentOrderId);

  const [[invoiceRecipient]] = await db.execute(
    `SELECT
       si.invoice_number,
       si.total_amount,
       so.payment_id,
       si.invoice_url,
       c.name AS customer_name,
       c.email AS customer_email
     FROM service_invoices si
     JOIN service_orders so ON so.parent_order_id = si.parent_order_id
     JOIN customer c ON c.user_id = so.user_id
     WHERE si.parent_order_id = ?
     LIMIT 1`,
    [parentOrderId],
  );

  if (!invoiceRecipient?.customer_email) {
    console.warn(
      `[service invoice] Customer email missing for parent_order_id=${parentOrderId}`,
    );
    return { ok: false, reason: "customer_email_missing" };
  }

  const invoicePath = path.join(
    __dirname,
    "../../../../uploads/service-invoices",
    invoiceRecipient.invoice_url,
  );
  const pdf = await fs.promises.readFile(invoicePath);

  return sendServiceInvoiceEmail({
    email: invoiceRecipient.customer_email,
    customerName: invoiceRecipient.customer_name,
    parentOrderId,
    invoiceNumber: invoiceRecipient.invoice_number,
    totalAmount: invoiceRecipient.total_amount,
    paymentId: invoiceRecipient.payment_id,
    pdf,
  });
}

module.exports = {
  finalizePaidServiceOrder,
  generateInvoiceOnce,
  generateAndEmailInvoice,
};
