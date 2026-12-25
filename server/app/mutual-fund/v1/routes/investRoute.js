/**
 * Mobile mutual fund investment routes, mounted at /v1/mf.
 * (The article / education CMS is separate and stays at /v1/mutual-fund.)
 */
const drainMode = require("../../../../middleware/drainMode");
const express = require("express");
const rateLimit = require("express-rate-limit");
const { createController, errorHandler } = require("../controllers/mfInvestController");
const { missingSettings } = require("../config");

/**
 * @param {object} deps
 * @param {object} deps.services   from createServices()
 * @param {object} deps.config     from loadConfig()
 * @param {Function} deps.auth     mobile customer authentication (sets req.user.user_id)
 * @param {Function[]} deps.adminAuth  dashboard authentication for maintenance routes
 */
function createInvestRouter({ services, config, auth, adminAuth }) {
  const router = express.Router();
  const mf = createController(services);

  const limiter = (limit, keyGenerator) => rateLimit({
    windowMs: 60 * 1000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    message: { success: false, code: "RATE_LIMITED", message: "Too many requests. Please wait a minute." },
  });
  const byUser = (req) => `u${req.user.user_id}`;
  // KYC lookup takes any PAN, so it is limited tightly to stop enumeration.
  const kycLimit = limiter(5, byUser);
  const writeLimit = limiter(30, byUser);
  // Everything that only reads is limited too: a search is a database scan, and a fund page can
  // make the server call an outside data source, so those get a tighter cap of their own.
  const readLimit = limiter(120, byUser);
  const fundPageLimit = limiter(40, byUser);

  /** Fail clearly, without naming settings to callers, until NSE is configured. */
  router.use((req, res, next) => {
    if (!missingSettings(config).length) return next();
    return res.status(503).json({ success: false, code: "MF_NOT_CONFIGURED", message: "Mutual fund investing is not available yet" });
  });

  // Query values must be single strings. "?plan=A&plan=B" or "?from[]=x" arrive as arrays or objects,
  // and code that expects text would quietly turn them into something else. Refuse them once, here.
  router.use((req, res, next) => {
    const bad = Object.entries(req.query).find(([, value]) => typeof value !== "string");
    if (!bad) return next();
    return res.status(400).json({ success: false, code: "VALIDATION_FAILED", message: "Each query parameter must be given once, as plain text", details: { field: bad[0] } });
  });

  // Called by NSE, so no user token: the secret URL token identifies the payment.
  router.post("/callbacks/payment/:token", limiter(300), mf.paymentCallback);

  // Dashboard maintenance.
  router.post("/admin/schemes/sync", ...adminAuth, mf.syncSchemes);
  router.post("/admin/nav/sync", ...adminAuth, mf.syncNav);
  router.post("/admin/funds/sync", ...adminAuth, mf.syncFunds);
  router.get("/admin/investors", ...adminAuth, mf.adminInvestors);
  router.post("/admin/payments/:id/release", ...adminAuth, mf.releasePayment);

  // Everything below needs a signed-in app user.
  router.use(auth);
  router.use((req, res, next) => (req.method === "GET" ? readLimit(req, res, next) : writeLimit(req, res, next)));

  // Journey and onboarding
  router.get("/journey", mf.journey);
  router.get("/masters", mf.masters);
  router.get("/market/status", mf.marketStatus);
  router.get("/terms", mf.terms);
  router.post("/terms/accept", mf.acceptTerms);
  router.post("/onboarding/kyc/status", kycLimit, mf.kycStatus);
  router.post("/onboarding/kyc/register", kycLimit, mf.kycRegister);
  router.post("/onboarding/ucc", mf.registerUcc);
  router.post("/onboarding/ucc/modify", mf.modifyUcc);
  router.post("/onboarding/ucc/reconcile", mf.reconcileUcc);
  router.post("/onboarding/fatca", mf.submitFatca);
  router.post("/onboarding/consent", mf.submitElog);
  router.post("/onboarding/aof", mf.uploadAof);
  router.post("/onboarding/fatca-image", mf.uploadFatcaImage);
  router.post("/onboarding/poa", mf.uploadPoa);
  router.post("/onboarding/refresh", mf.refreshStatus);
  router.post("/links", mf.link);

  // Bank accounts
  router.get("/banks", mf.listBanks);
  router.post("/banks", mf.addBank);
  router.delete("/banks/:id", mf.removeBank);
  router.post("/banks/:id/cancelled-cheque", mf.uploadCheque);
  router.post("/banks/:id/consent", mf.bankElog);

  // Explore funds (fixed paths first so "compare" is never read as a scheme code)
  router.get("/funds", mf.funds);
  router.get("/funds/categories", mf.fundCategories);
  router.get("/funds/collections", mf.fundCollections);
  router.get("/funds/compare", fundPageLimit, mf.fundCompare);
  router.get("/funds/:code", fundPageLimit, mf.fundDetail);

  // Watchlist, activity and calculators
  router.get("/watchlist", mf.watchlist);
  router.post("/watchlist", mf.watchlistAdd);
  router.delete("/watchlist/:code", mf.watchlistRemove);
  router.get("/activity", mf.activity);
  // Home sections: rule-based picks, and what needs the investor's attention.
  router.get("/recommended", mf.recommended);
  router.get("/due", mf.due);
  router.get("/statements/transactions", mf.statementTransactions);
  router.get("/statements/holdings", mf.statementHoldings);
  router.get("/statements/gains", mf.statementGains);
  router.get("/tools/sip", mf.toolSip);
  router.get("/tools/lumpsum", mf.toolLumpsum);
  router.get("/tools/goal", mf.toolGoal);

  // Schemes
  router.get("/schemes", mf.searchSchemes);
  router.get("/schemes/:code/nav", fundPageLimit, mf.schemeNav);

  // My investments (holdings, gains, charts)
  router.get("/portfolio", mf.portfolio);
  router.get("/portfolio/history", mf.portfolioHistory);

  // Mandates
  router.get("/mandates", mf.listMandates);
  router.post("/mandates", drainMode, mf.requireTerms, mf.createMandate);
  router.post("/mandates/:id/refresh", mf.refreshMandate);
  router.post("/mandates/:id/image", mf.uploadMandateImage);

  // Orders
  router.get("/orders", mf.listOrders);
  router.post("/orders/purchase", drainMode, mf.requireTerms, mf.purchase);
  router.post("/orders/redeem", drainMode, mf.redeem);
  router.post("/orders/switch", drainMode, mf.switchUnits);
  router.get("/orders/:id", mf.getOrder);
  router.post("/orders/:id/refresh", mf.refreshOrder);
  router.post("/orders/:id/cancel", mf.cancelOrder);
  router.post("/orders/:id/utr", mf.updateUtr);

  // Payments
  router.post("/payments", drainMode, mf.createPayment);
  router.get("/payments/:id", mf.getPayment);

  // Systematic plans
  router.get("/plans", mf.listPlans);
  router.post("/plans/sip", drainMode, mf.requireTerms, mf.createSip);
  router.post("/plans/xsip", drainMode, mf.requireTerms, mf.createXsip);
  router.post("/plans/stp", drainMode, mf.createStp);
  router.post("/plans/swp", drainMode, mf.createSwp);
  router.get("/plans/:id", mf.getPlan);
  router.post("/plans/:id/refresh", mf.refreshPlan);
  router.post("/plans/:id/topup", drainMode, mf.createTopup);
  router.post("/plans/:id/cancel", mf.cancelPlan);
  router.post("/plans/:id/pause", mf.pausePlan);
  router.post("/plans/:id/amc-pause", mf.amcPausePlan);
  router.post("/plans/:id/modify", drainMode, mf.modifyPlan);
  router.post("/plans/:id/umrn", mf.mapUmrn);

  // Reports
  router.get("/reports", mf.listReports);
  router.get("/reports/:name", mf.runReport);

  router.use(errorHandler);
  return router;
}

module.exports = { createInvestRouter };
