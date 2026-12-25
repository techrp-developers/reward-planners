const payments = require("../services/paymentService");
const wrap = require("./wrap");
const renderInvoice = require("../services/invoicePdf");

async function download(res, data) {
  // A linked service partner's logo, GSTIN and address appear next to ours.
  const partner = await require("../../Partners/services/partnerService").brandingForProvider("CLEAN_RESTORATION", data.providerId);
  const pdf = await renderInvoice({ ...data, partner });
  res.set("Cache-Control", "private, no-store");
  res.attachment(`CR-${data.paymentId}.pdf`).send(pdf);
}

exports.invoice = wrap(async (req, res) =>
  download(res, await payments.invoice(req.params.enquiryId, req.user.user_id)));
exports.staffInvoice = wrap(async (req, res) =>
  download(res, await payments.invoice(req.params.enquiryId, req.user.user_id, { staff: true })));

// Staff (service_manager / admin)
exports.finalBill = wrap(async (req, res) =>
  res.json({ success: true, message: "Final bill saved", data: await payments.saveFinalBill(req.params.enquiryId, req.user.user_id, req.body) }),
);

// Customer
exports.bill = wrap(async (req, res) =>
  res.json({ success: true, data: await payments.bill(req.params.enquiryId, req.user.user_id) }),
);
exports.createOrder = wrap(async (req, res) =>
  res.json({ success: true, data: await payments.createOrder(req.params.enquiryId, req.user.user_id, req.body) }),
);
exports.verify = wrap(async (req, res) =>
  res.json({ success: true, message: "Payment successful", data: await payments.verify(req.params.enquiryId, req.user.user_id, req.body) }),
);
