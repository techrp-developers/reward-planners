const { Router } = require("express");
const { authenticateToken, authorizeRoles } = require("../../../middleware/auth");
const wrap = require("../CleanAndRestoration/controllers/wrap");
const svc = require("./services/partnerService");
const renderInvoice = require("../CleanAndRestoration/services/invoicePdf");
const upload = require("../../../middleware/mediaUpload/serviceCategoryUpload");

const noStore = (req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); };

const logoUpload = (req, res, next) =>
  upload.single("logo")(req, res, (error) => {
    if (!error) return next();
    res.status(400).json({
      success: false, code: "VALIDATION_ERROR",
      message: error.code === "LIMIT_FILE_SIZE" ? "Logo must be 5 MB or smaller" : "Only PNG, JPEG and WebP images are allowed",
      errors: { logo: error.message },
    });
  });

// Loads the partner row for the signed-in service_partner user.
const requirePartner = wrap(async (req, res) => {
  const partner = await svc.loadForUser(req.user.user_id);
  if (!partner) throw Object.assign(new Error("Partner profile not set up. Contact Reward Planners."), { status: 403, code: "PARTNER_NOT_LINKED" });
  if (partner.status !== "ACTIVE") throw Object.assign(new Error("Your partner account is suspended. Contact Reward Planners."), { status: 403, code: "PARTNER_SUSPENDED" });
  req.partner = partner;
  req.partnerLinks = await svc.links(partner.id);
  req._partnerOk = true;
});
const partnerGate = (req, res, next) => requirePartner(req, res, (e) => next(e)).then(() => { if (req._partnerOk) next(); });

async function sendInvoice(res, bill) {
  const pdf = await renderInvoice(bill);
  res.set("Cache-Control", "private, no-store");
  res.attachment(`CR-${bill.paymentId}.pdf`).send(pdf);
}

// ---------- Partner portal: /partner ----------
const partner = Router();
partner.use(authenticateToken, authorizeRoles("service_partner"), noStore, partnerGate);

partner.get("/me", wrap(async (req, res) => res.json({ success: true, data: await svc.me(req.partner) })));
// Business profile is read-only for partners; Reward Planners edits it from Service Partner Logins.
partner.get("/dashboard", wrap(async (req, res) => res.json({ success: true, data: await svc.partnerDashboard(req.partner, req.partnerLinks) })));
partner.get("/orders", wrap(async (req, res) => res.json({ success: true, data: await svc.orders(req.partnerLinks, req.query) })));
partner.get("/earnings", wrap(async (req, res) => res.json({ success: true, data: await svc.earnings(req.partner, req.partnerLinks, req.query) })));

const vertical = (code) => (req) => svc.adapterFor(req.partnerLinks, code);
const cr = vertical("CLEAN_RESTORATION");
partner.get("/orders/CLEAN_RESTORATION/:id", wrap(async (req, res) => {
  const { link, adapter } = cr(req);
  res.json({ success: true, data: await adapter.detail(link, req.params.id) });
}));
partner.patch("/orders/CLEAN_RESTORATION/:id/status", wrap(async (req, res) => {
  const { link, adapter } = cr(req);
  await adapter.status(link, req.params.id, req.user.user_id, req.body);
  res.json({ success: true, message: "Status updated" });
}));
partner.patch("/orders/CLEAN_RESTORATION/:id/work", wrap(async (req, res) => {
  const { link, adapter } = cr(req);
  res.json({ success: true, message: "Work progress updated", data: await adapter.work(link, req.params.id, req.user.user_id, req.body) });
}));
partner.post("/orders/CLEAN_RESTORATION/:id/activities", wrap(async (req, res) => {
  const { link, adapter } = cr(req);
  await adapter.activity(link, req.params.id, req.user.user_id, req.body);
  res.status(201).json({ success: true, message: "Note added" });
}));
partner.post("/orders/CLEAN_RESTORATION/:id/final-bill", wrap(async (req, res) => {
  const { link, adapter } = cr(req);
  res.json({ success: true, message: "Final bill sent to customer", data: await adapter.finalBill(link, req.params.id, req.user.user_id, req.body) });
}));
partner.get("/orders/CLEAN_RESTORATION/:id/invoice", wrap(async (req, res) => {
  const { link, adapter } = cr(req);
  const bill = await adapter.invoice(link, req.params.id, req.user.user_id);
  await sendInvoice(res, { ...bill, partner: await svc.brandingForProvider("CLEAN_RESTORATION", bill.providerId) });
}));

// ---------- Service manager: /admin/service-partners ----------
// Service partners are owned by the service manager role only; admin does not manage them.
const admin = Router();
admin.use(authenticateToken, authorizeRoles("service_manager"), noStore);
const pid = (req) => {
  if (!/^[1-9]\d*$/.test(req.params.id)) throw Object.assign(new Error("Partner not found"), { status: 404 });
  return req.params.id;
};
admin.get("/meta", wrap(async (req, res) => res.json({ success: true, data: await svc.adminMeta() })));
admin.get("/", wrap(async (req, res) => res.json({ success: true, data: await svc.adminList(req.query) })));
admin.post("/", wrap(async (req, res) => res.status(201).json({ success: true, message: "Partner created", data: await svc.adminCreate(req.body, req.user.user_id) })));
admin.get("/:id", wrap(async (req, res) => res.json({ success: true, data: await svc.adminDetail(pid(req)) })));
admin.patch("/:id", wrap(async (req, res) => res.json({ success: true, message: "Partner updated", data: await svc.adminUpdate(pid(req), req.body) })));
admin.patch("/:id/status", wrap(async (req, res) => { await svc.adminStatus(pid(req), req.body?.status); res.json({ success: true, message: "Status updated" }); }));
admin.post("/:id/logo", logoUpload, wrap(async (req, res) => res.json({ success: true, message: "Logo updated", data: await svc.saveLogo(pid(req), req.file) })));
admin.post("/:id/password", wrap(async (req, res) => res.json({ success: true, message: "Password reset", data: await svc.adminResetPassword(pid(req), req.body?.password) })));
admin.post("/:id/payouts", wrap(async (req, res) => { await svc.adminPayout(pid(req), req.body, req.user.user_id); res.status(201).json({ success: true, message: "Payout recorded" }); }));

module.exports = { partnerRouter: partner, adminRouter: admin };
