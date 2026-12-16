const cron = require("node-cron");
const courierService = require("../../courier/courierService");
const db = require("../../../config/database");
const {
  processShipmentsAfterPayment,
} = require("../../../app/ecommerce/v1/utils/webhook");
const { updateShipmentTracking } = require("../../courier/trackingService");
const { cronPing } = require("../../../services/cronMonitor");

// =====================
// CRON JOB (Every 30 min)
// =====================
cron.schedule("*/30 * * * *", async () => {
  try {
    console.log("🚚 Tracking cron running...");
    const [shipments] = await db.query(
      `SELECT id, order_id, vendor_order_id, courier_id, awb_number,
              shipping_status, rto_processed
       FROM order_shipments
       WHERE awb_number IS NOT NULL
         AND (
           shipping_status NOT IN ('delivered','cancelled','rto')
           OR (shipping_status = 'rto' AND rto_processed = 0)
         )`,
    );

    const BATCH_SIZE = 20;

    for (let i = 0; i < shipments.length; i += BATCH_SIZE) {
      const batch = shipments.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map((s) => updateShipmentTracking(s)));
    }

    await cronPing("tracking_cron");
  } catch (err) {
    console.error("Tracking cron error:", err);
  }
}, { name: "xpressbees-tracking", noOverlap: true });

console.log("[COURIER_BOOKING] Cron ON", {
  xpress_enabled: process.env.XPRESS_ENABLED ?? "(not set)",
  ekart_credentials_set: Boolean(
    process.env.EKART_CLIENT_ID &&
      process.env.EKART_USERNAME &&
      process.env.EKART_PASSWORD,
  ),
  grace_minutes: process.env.ECOMMERCE_CANCELLATION_GRACE_MINUTES ?? "(not set)",
  skip_courier_booking: process.env.ECOMMERCE_SKIP_COURIER_BOOKING ?? "false",
});

// =====================
// RETRY FAILED BOOKINGS
// =====================
cron.schedule("*/10 * * * *", async () => {
  try {
    console.log("🔁 Booking retry cron running...");

    await db.query(`
      UPDATE order_shipments
      SET booking_in_progress = 0,
          shipping_status = 'booking_failed',
          last_booking_error = 'Recovered stale booking lock'
      WHERE booking_in_progress = 1
        AND booking_last_attempt_at < NOW() - INTERVAL 15 MINUTE
    `);

    const [shipments] = await db.query(`
      SELECT DISTINCT order_id
      FROM order_shipments
      WHERE shipping_status IN ('pending', 'booking_failed')
      AND booking_attempts < 5
      AND booking_in_progress = 0
    `);

    console.log(
      `[COURIER_BOOKING] Cron run: ${shipments.length} order(s) to book: ${shipments.map((row) => row.order_id).join(",") || "none"}`,
    );

    for (const row of shipments) {
      try {
        await processShipmentsAfterPayment(row.order_id);
      } catch (err) {
        console.error("Retry failed for order:", row.order_id, err);
      }
    }

    await cronPing("booking_retry_cron");
  } catch (err) {
    console.error("Booking retry cron error:", err);
  }
}, { name: "xpressbees-booking-retry", noOverlap: true });

// Retry courier cancellations that failed after the local order transaction
// committed. The local cancellation stays authoritative while this converges.
cron.schedule("*/15 * * * *", async () => {
  try {
    const [shipments] = await db.query(
      `SELECT id, awb_number
       FROM order_shipments
       WHERE cancel_sync_status IN ('pending', 'failed')
         AND cancel_sync_attempts < 8
       ORDER BY id ASC LIMIT 20`,
    );

    for (const shipment of shipments) {
      try {
        const result = await courierService.cancelAtCourier(
          shipment.awb_number,
        );
        if (!result?.status) {
          throw new Error(
            result?.error?.message || result?.error || "Cancellation rejected",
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
      } catch (error) {
        await db.query(
          `UPDATE order_shipments
           SET cancel_sync_status = 'failed',
               cancel_sync_attempts = cancel_sync_attempts + 1,
               cancel_sync_last_error = ?
           WHERE id = ?`,
          [error.message, shipment.id],
        );
      }
    }
  } catch (error) {
    console.error("Courier cancellation retry cron failed:", error);
  }
}, { name: "xpressbees-cancellation-retry", noOverlap: true });
