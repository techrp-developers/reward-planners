const { addWalletAdjustment } = require("../rewards/ecommerceWalletService");
const RefundService = require("../Razorpay/ecommerceRefundService");
const { sendOpsAlert } = require("../alertService");

// Money, stock and coins for one vendor's parcel that is cancelled before it
// ships. Other vendors' parcels in the same order are not touched.

function notAllowed() {
  return new Error("Cancellation not allowed at current shipment stage");
}

// Anything another flow is already settling must not be settled twice.
async function assertShipmentSettleable(conn, shipment) {
  if (Number(shipment.booking_in_progress)) throw notAllowed();

  const [[order]] = await conn.query(
    `SELECT status, cancellation_status FROM eorders WHERE order_id = ? FOR UPDATE`,
    [shipment.order_id],
  );
  if (!order || order.status === "cancelled" || order.cancellation_status === "requested") {
    throw notAllowed();
  }

  const [[pending]] = await conn.query(
    `SELECT order_item_id FROM eorder_items
     WHERE vendor_order_id = ? AND fulfillment_status = 'cancellation_requested' LIMIT 1`,
    [shipment.vendor_order_id],
  );
  if (pending) throw notAllowed();
}

async function settleCancelledShipment(conn, shipment) {
  const [items] = await conn.query(
    `SELECT order_item_id, final_price, reward_coins_used
     FROM eorder_items
     WHERE vendor_order_id = ? AND fulfillment_status = 'active' FOR UPDATE`,
    [shipment.vendor_order_id],
  );
  if (!items.length) return { refundAmount: 0, coins: 0 };

  const total = (field) => items.reduce((sum, item) => sum + Number(item[field] || 0), 0);
  const coins = total("reward_coins_used");
  const refundAmount = Number(
    (total("final_price") + Number(shipment.shipping_charges || 0)).toFixed(2),
  );

  const [[order]] = await conn.query(
    `SELECT user_id FROM eorders WHERE order_id = ?`,
    [shipment.order_id],
  );

  await conn.query(
    `UPDATE product_variants pv
     JOIN eorder_items oi ON pv.variant_id = oi.variant_id
     SET pv.stock = pv.stock + oi.quantity
     WHERE oi.vendor_order_id = ? AND oi.fulfillment_status = 'active'`,
    [shipment.vendor_order_id],
  );
  await conn.query(
    `UPDATE campaign_items csi
     JOIN eorder_items oi
       ON csi.campaign_id = oi.flash_sale_campaign_id AND csi.variant_id = oi.variant_id
     SET csi.sold_qty = GREATEST(COALESCE(csi.sold_qty, 0) - oi.quantity, 0)
     WHERE oi.vendor_order_id = ? AND oi.fulfillment_status = 'active'`,
    [shipment.vendor_order_id],
  );
  await conn.query(
    `UPDATE eorder_items SET fulfillment_status = 'cancelled'
     WHERE vendor_order_id = ? AND fulfillment_status = 'active'`,
    [shipment.vendor_order_id],
  );
  await conn.query(
    `UPDATE vendor_orders SET shipping_status = 'cancelled' WHERE vendor_order_id = ?`,
    [shipment.vendor_order_id],
  );
  await conn.query(
    `UPDATE invoices SET invoice_status = 'cancelled' WHERE order_id = ? AND vendor_id = ?`,
    [shipment.order_id, shipment.vendor_id],
  );

  const credited = await addWalletAdjustment(conn, {
    userId: order.user_id,
    coins,
    orderId: shipment.order_id,
    referenceId: shipment.id,
    transactionType: "credit",
    reasonCode: "SHIPMENT_CANCEL_COIN_REFUND",
    title: "Coins refunded for cancelled shipment",
  });
  if (credited) {
    await conn.query(
      `INSERT INTO order_refunds
        (order_id, shipment_id, vendor_order_id, refund_amount, refund_method, status, refund_key)
       VALUES (?, ?, ?, ?, 'wallet', 'completed', ?)`,
      [shipment.order_id, shipment.id, shipment.vendor_order_id, coins, `shipment_${shipment.id}_wallet_refund`],
    );
  }

  const [[{ remaining }]] = await conn.query(
    `SELECT COUNT(*) AS remaining FROM eorder_items
     WHERE order_id = ? AND fulfillment_status <> 'cancelled'`,
    [shipment.order_id],
  );
  if (Number(remaining) === 0) {
    await conn.query(`UPDATE eorders SET status = 'cancelled' WHERE order_id = ?`, [shipment.order_id]);
  }

  return { refundAmount, coins };
}

// Runs after commit. A failure leaves the cancellation in place and tells ops.
async function refundCancelledShipment(shipment, { refundAmount }) {
  if (!(refundAmount > 0)) return;

  try {
    await RefundService.processRefund({
      orderId: shipment.order_id,
      shipmentId: shipment.id,
      vendorOrderId: shipment.vendor_order_id,
      amount: refundAmount,
      refundKey: `shipment_${shipment.id}_cancel_refund`,
    });
  } catch (error) {
    await sendOpsAlert({
      level: "critical",
      category: "refund",
      message: `Refund of Rs. ${refundAmount} failed for cancelled shipment ${shipment.id} of order ${shipment.order_id}`,
      meta: { orderId: shipment.order_id, shipmentId: shipment.id, error: error.message },
    });
  }
}

module.exports = {
  assertShipmentSettleable,
  refundCancelledShipment,
  settleCancelledShipment,
};
