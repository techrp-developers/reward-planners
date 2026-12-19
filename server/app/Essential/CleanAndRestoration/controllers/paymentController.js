const payments = require("../services/paymentService");
const wrap = require("./wrap");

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
