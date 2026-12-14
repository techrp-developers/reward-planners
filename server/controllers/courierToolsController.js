const db = require("../config/database");
const ekartService = require("../services/Ekart/ekart_service");
const { getCourierProvider, PROVIDERS } = require("../services/courier/courierPolicy");

const MAX_IDS = 100;
const isManager = (user) => ["vendor_manager", "admin"].includes(user?.role);
const isVendor = (user) => user?.role === "vendor" && Boolean(user.vendor_id);

function badRequest(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function handle(work) {
  return async (req, res) => {
    try {
      await work(req, res);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message });
      if (error.code === "EKART_REQUEST_FAILED") {
        return res.status(409).json({ success: false, message: error.message });
      }
      console.error("[courierTools]", error.message);
      return res.status(500).json({ success: false, message: "Courier request failed" });
    }
  };
}

// Resolves our shipment ids to AWBs. A vendor only ever reaches parcels of
// their own, so one vendor cannot print or change another's shipment.
async function ownedAwbs(user, shipmentIds) {
  if (!isManager(user) && !isVendor(user)) throw badRequest("Vendor or manager account required", 403);
  const ids = [...new Set((Array.isArray(shipmentIds) ? shipmentIds : [shipmentIds]).map(Number))];
  if (!ids.length || ids.length > MAX_IDS || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw badRequest(`Send between 1 and ${MAX_IDS} shipment ids`);
  }
  const [rows] = await db.query(
    `SELECT id, vendor_id, courier_id, awb_number FROM order_shipments WHERE id IN (?)`,
    [ids],
  );
  const owned = rows.filter((row) => isManager(user) || Number(row.vendor_id) === Number(user.vendor_id));
  if (owned.length !== ids.length) throw badRequest("Shipment not found", 404);
  if (owned.some((row) => !row.awb_number || getCourierProvider(row.courier_id) !== PROVIDERS.EKART)) {
    throw badRequest("Only booked Ekart shipments are supported", 409);
  }
  return owned.map((row) => row.awb_number);
}

function sendPdf(res, buffer, name) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${name}.pdf"`);
  return res.send(buffer);
}

exports.labels = handle(async (req, res) => {
  const awbs = await ownedAwbs(req.user, req.body.shipmentIds);
  return sendPdf(res, await ekartService.downloadLabels(awbs), "labels");
});

exports.manifest = handle(async (req, res) => {
  const awbs = await ownedAwbs(req.user, req.body.shipmentIds);
  return res.json({ success: true, data: await ekartService.generateManifest(awbs) });
});

exports.dispatchDate = handle(async (req, res) => {
  const { dispatchDate } = req.body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dispatchDate || "") || Number.isNaN(Date.parse(dispatchDate))) {
    throw badRequest("dispatchDate must be YYYY-MM-DD");
  }
  const awbs = await ownedAwbs(req.user, req.body.shipmentIds);
  return res.json({ success: true, data: await ekartService.setDispatchDate(awbs, dispatchDate) });
});

exports.ewbn = handle(async (req, res) => {
  if (!/^\d{12}$/.test(req.body.ewbn || "")) throw badRequest("ewbn must be 12 digits");
  const [awb] = await ownedAwbs(req.user, req.params.shipmentId);
  return res.json({ success: true, data: await ekartService.updateEwbn(awb, req.body.ewbn) });
});

exports.detailedTracking = handle(async (req, res) => {
  const [awb] = await ownedAwbs(req.user, req.params.shipmentId);
  return res.json({ success: true, data: await ekartService.getDetailedTracking(awb) });
});

// ---------------------------------------------------------------------------
// Manual fulfilment fixes (manager only), the same two tools Shopify, Amazon and
// Flipkart give sellers: attach a different tracking number, or mark a parcel
// delivered when it reached the customer outside our tracking.
// ---------------------------------------------------------------------------
async function loadEditableShipment(user, shipmentId) {
  if (!isManager(user)) throw badRequest("Manager account required", 403);
  const id = Number(shipmentId);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid shipment id");

  const [[shipment]] = await db.query(
    `SELECT os.id, os.order_id, os.vendor_order_id, os.courier_id, os.awb_number,
            os.shipping_status, os.cancel_sync_status, os.rto_processed,
            eo.status AS order_status
     FROM order_shipments os
     JOIN eorders eo ON eo.order_id = os.order_id
     WHERE os.id = ?`,
    [id],
  );
  if (!shipment) throw badRequest("Shipment not found", 404);
  if (shipment.shipping_status === "delivered") throw badRequest("Shipment is already delivered", 409);
  if (shipment.shipping_status === "rto") throw badRequest("Returned shipments cannot be changed here", 409);
  // A cancellation we made (customer or system) must not be undone by hand.
  if (
    shipment.order_status === "cancelled" ||
    (shipment.shipping_status === "cancelled" && shipment.cancel_sync_status !== "not_needed")
  ) {
    throw badRequest("This order was cancelled, so its shipment cannot be changed", 409);
  }
  return shipment;
}

async function logShipmentEvent(shipmentId, status, description) {
  await db.query(
    `INSERT INTO shipment_events (shipment_id, status, raw_status, description) VALUES (?, ?, ?, ?)`,
    [shipmentId, status, "manual", String(description).slice(0, 255)],
  );
}

exports.replaceTracking = handle(async (req, res) => {
  const shipment = await loadEditableShipment(req.user, req.params.shipmentId);
  const awb = String(req.body.awb || "").trim();
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(awb)) throw badRequest("Enter a valid tracking number");
  if (awb === shipment.awb_number) throw badRequest("This is already the tracking number", 409);
  if (getCourierProvider(shipment.courier_id) !== PROVIDERS.EKART) {
    throw badRequest("Only Ekart shipments are supported", 409);
  }

  const [[taken]] = await db.query(
    `SELECT id FROM order_shipments WHERE awb_number = ? AND id <> ? LIMIT 1`,
    [awb, shipment.id],
  );
  if (taken) throw badRequest("That tracking number belongs to another shipment", 409);

  // Ekart must know the parcel before we start trusting it.
  const track = await ekartService.trackShipment(awb);
  if (!track?.status) throw badRequest("Ekart does not recognise that tracking number", 422);

  await db.query(
    `UPDATE order_shipments
     SET awb_number = ?, shipment_id = ?, shipping_status = 'booked', cancelled_at = NULL,
         cancel_sync_status = 'not_needed', is_ndr_active = 0, manifest_url = NULL,
         last_tracking_payload = NULL, booked_at = COALESCE(booked_at, NOW())
     WHERE id = ?`,
    [awb, awb, shipment.id],
  );
  await logShipmentEvent(
    shipment.id,
    "awb_replaced",
    `Tracking changed from ${shipment.awb_number} to ${awb} by ${req.user.role} ${req.user.id ?? req.user.user_id ?? ""}`.trim(),
  );

  // Load on use, like courierService: tracking pulls in payments and notifications.
  const tracking = require("../services/courier/trackingService");
  await tracking.syncVendorOrderStatus(shipment.vendor_order_id, "booked");
  await tracking.updateShipmentTracking({
    ...shipment,
    awb_number: awb,
    shipping_status: "booked",
  });

  const [[after]] = await db.query(
    `SELECT shipping_status FROM order_shipments WHERE id = ?`,
    [shipment.id],
  );
  const [[order]] = await db.query(`SELECT status FROM eorders WHERE order_id = ?`, [shipment.order_id]);
  return res.json({
    success: true,
    data: { shipping_status: after.shipping_status, order_status: order.status },
  });
});

exports.markDelivered = handle(async (req, res) => {
  const shipment = await loadEditableShipment(req.user, req.params.shipmentId);
  const note = String(req.body.note || "").trim();
  if (note.length < 3) throw badRequest("Add a short note on how it was delivered");

  const deliveredAt = req.body.deliveredAt ? new Date(req.body.deliveredAt) : new Date();
  if (Number.isNaN(deliveredAt.getTime()) || deliveredAt.getTime() > Date.now() + 60_000) {
    throw badRequest("Delivery time cannot be in the future");
  }

  await db.query(
    `UPDATE order_shipments
     SET shipping_status = 'delivered', delivered_at = ?, actual_delivery_date = ?,
         cancelled_at = NULL, is_ndr_active = 0
     WHERE id = ?`,
    [deliveredAt, deliveredAt, shipment.id],
  );
  await logShipmentEvent(
    shipment.id,
    "delivered",
    `Marked delivered manually by ${req.user.role}: ${note}`,
  );

  // Moves the vendor order and parent order on, and sends the delivered
  // notifications and reward credit once the whole order is delivered.
  const tracking = require("../services/courier/trackingService");
  await tracking.syncVendorOrderStatus(shipment.vendor_order_id, "delivered");
  await tracking.syncOrderStatus(shipment.order_id);

  const [[order]] = await db.query(`SELECT status FROM eorders WHERE order_id = ?`, [shipment.order_id]);
  return res.json({ success: true, data: { shipping_status: "delivered", order_status: order.status } });
});

// Label for the pickup or replacement parcel of a return request.
exports.returnLabel = handle(async (req, res) => {
  if (!isManager(req.user) && !isVendor(req.user)) throw badRequest("Vendor or manager account required", 403);
  const vendor = !isManager(req.user);
  const [[leg]] = await db.query(
    `SELECT awb_number FROM ecommerce_return_shipments
     WHERE request_id = ? AND awb_number IS NOT NULL AND status <> 'cancelled'
       ${vendor ? "AND vendor_id = ?" : ""}
     ORDER BY id DESC LIMIT 1`,
    vendor ? [req.params.id, req.user.vendor_id] : [req.params.id],
  );
  if (!leg) throw badRequest("No booked parcel for this request", 404);
  return sendPdf(res, await ekartService.downloadLabels([leg.awb_number]), `return-${Number(req.params.id)}`);
});

exports.estimate = handle(async (req, res) => {
  const required = ["pickupPincode", "dropPincode", "weight", "length", "width", "height"];
  if (required.some((field) => !(Number(req.body[field]) > 0))) {
    throw badRequest(`${required.join(", ")} are required`);
  }
  return res.json({ success: true, data: await ekartService.getEstimate(req.body) });
});

exports.bulkServiceability = handle(async (req, res) => {
  const type = req.query.type || "NON_LARGE";
  if (!["NON_LARGE", "LARGE"].includes(type)) throw badRequest("type must be NON_LARGE or LARGE");
  return res.json({ success: true, data: await ekartService.getBulkServiceability(type) });
});

exports.addresses = handle(async (req, res) =>
  res.json({ success: true, data: await ekartService.listAddresses() }),
);

// Secrets stay on the server.
exports.webhooks = handle(async (req, res) => {
  const rows = await ekartService.listWebhooks();
  return res.json({ success: true, data: (Array.isArray(rows) ? rows : []).map(({ secret, ...row }) => row) });
});

exports.pincode = handle(async (req, res) => {
  if (!/^\d{6}$/.test(req.params.pincode)) throw badRequest("Valid 6-digit pincode required");
  const result = await ekartService.checkPincode(req.params.pincode);
  return res.json({ success: true, serviceable: Boolean(result?.status), data: result?.details || null });
});
