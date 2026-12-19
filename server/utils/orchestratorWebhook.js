const crypto = require("crypto");
const ecommerceWebhook = require("../app/ecommerce/v1/utils/webhook");
const serviceWebhook = require("../app/service/v1/utils/webhook");
const mpsServiceWebhook = require("../mps-connect/common/utils/webhook");
const bbpsWebhook = require("../app/bbps/v1/utils/webhook");
const busBookingWebhook = require("../app/busboooking/utils/webhook");
const cleanRestorationPayments = require("../app/Essential/CleanAndRestoration/services/paymentService");

async function handleWebhook(req, res) {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signature = req.headers["x-razorpay-signature"];

    const rawBody = req.body;

    //  Verify signature ONCE
    const expected = crypto
      .createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    const expectedBuffer = Buffer.from(expected, "hex");
    const receivedBuffer = Buffer.from(signature || "", "hex");
    if (
      expectedBuffer.length !== receivedBuffer.length ||
      !crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
    ) {
      return res.status(400).send("Invalid signature");
    }

    //  Parse once
    const body = JSON.parse(rawBody.toString());

    //  Attach parsed body so child handlers don't re-parse
    req.parsedBody = body;

    console.info("Razorpay webhook received", {
      event: body.event,
      payment_id: body?.payload?.payment?.entity?.id,
      order_id: body?.payload?.payment?.entity?.order_id,
      refund_id: body?.payload?.refund?.entity?.id,
      module:
        body?.payload?.payment?.entity?.notes?.module ||
        body?.payload?.refund?.entity?.notes?.module,
    });

    if (body?.event === "refund.processed" || body?.event === "refund.failed") {
      const refundModule = body?.payload?.refund?.entity?.notes?.module;
      if (refundModule === "service") {
        await serviceWebhook.processEvent(req);
      } else if (refundModule === "bbps") {
        await bbpsWebhook.processEvent(req);
      } else if (refundModule === "busbooking") {
        await busBookingWebhook.processEvent(req);
      } else {
        await Promise.all([
          serviceWebhook.processEvent(req),
          bbpsWebhook.processEvent(req),
        ]);
      }
      return res.sendStatus(200);
    }

    //  FAN-OUT (parallel execution)
    // await Promise.all([
    //   ecommerceWebhook.processEvent(req),
    //   serviceWebhook.processEvent(req),
    // ]);

    if (!body?.payload?.payment?.entity) {
      console.warn("Unhandled webhook event", body.event);
      return res.sendStatus(200);
    }

    const moduleType = body?.payload?.payment?.entity?.notes?.module;

    const handler =
      moduleType === "service"
        ? serviceWebhook
        : moduleType === "mps"
          ? mpsServiceWebhook
          : moduleType === "ecommerce"
            ? ecommerceWebhook
            : moduleType === "bbps"
              ? bbpsWebhook
              : moduleType === "busbooking"
                ? busBookingWebhook
              : moduleType === "clean_restoration"
                ? { processEvent: cleanRestorationPayments.processWebhook }
              : null;

    if (!handler) {
      console.warn("Unknown module in webhook", {
        event: body.event,
        notes: body?.payload?.payment?.entity?.notes,
      });
      return res.sendStatus(200);
    }

    await handler.processEvent(req);
    res.sendStatus(200);
  } catch (err) {
    console.error("Webhook Orchestrator Error:", err);
    res.sendStatus(500);
  }
}

module.exports = { handleWebhook };
