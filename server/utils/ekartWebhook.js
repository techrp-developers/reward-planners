const db = require("../config/database");
const { sendOpsAlert } = require("../services/alertService");
const { updateShipmentTracking } = require("../services/courier/trackingService");
const returnService = require("../services/returns/returnService");
const { verifyEkartWebhookSignature } = require("../services/Ekart/ekart_policy");

const TOPICS = ["track_updated", "shipment_created", "shipment_recreated"];

// The body only says which parcel changed. Its status is read back from the
// tracking API, so replayed or out-of-order deliveries cannot corrupt state.
async function refreshParcel(trackingId) {
  const [[shipment]] = await db.query(
    `SELECT id, order_id, vendor_order_id, courier_id, awb_number, shipping_status, rto_processed
     FROM order_shipments WHERE awb_number = ? LIMIT 1`,
    [trackingId],
  );
  if (shipment) {
    const finished =
      ["delivered", "cancelled"].includes(shipment.shipping_status) ||
      (shipment.shipping_status === "rto" && Number(shipment.rto_processed));
    if (!finished) await updateShipmentTracking(shipment);
    return;
  }

  const [[leg]] = await db.query(
    `SELECT * FROM ecommerce_return_shipments WHERE awb_number = ? LIMIT 1`,
    [trackingId],
  );
  if (leg) await returnService.trackLeg(leg);
}

async function handleEvent(topic, body) {
  if (topic === "track_updated") {
    // id is the Ekart tracking id; wbn belongs to the partner courier.
    for (const trackingId of [body.id, body.wbn].filter(Boolean)) {
      await refreshParcel(String(trackingId));
    }
    return;
  }

  // A re-shipment replaces the tracking id. A person checks it before we switch.
  if (topic === "shipment_recreated") {
    await sendOpsAlert({
      level: "critical",
      category: "courier_webhook",
      message: `Ekart re-created the shipment for order number ${body.orderNumber}: new tracking id ${body.id}`,
      meta: { orderNumber: body.orderNumber, trackingId: body.id, wbn: body.wbn },
    });
  }
}

function handleEkartWebhook(req, res) {
  const { topic } = req.params;
  if (!TOPICS.includes(topic)) return res.sendStatus(404);

  const secret = process.env.EKART_WEBHOOK_SECRET;
  if (!secret) return res.sendStatus(503);

  if (!verifyEkartWebhookSignature(req.body, req.headers, secret)) {
    console.warn("[EKART_WEBHOOK] Signature check failed. Headers received:", Object.keys(req.headers).join(", "));
    return res.sendStatus(401);
  }

  let body;
  try {
    body = JSON.parse(req.body.toString("utf8"));
  } catch {
    return res.sendStatus(400);
  }

  // Answer first; the polling crons cover anything that fails afterwards.
  res.sendStatus(200);
  handleEvent(topic, body || {}).catch((error) =>
    console.error(`[EKART_WEBHOOK] ${topic} handling failed:`, error.message),
  );
}

module.exports = { handleEkartWebhook, handleEvent };
