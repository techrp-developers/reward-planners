const maintenanceStatus = require("../utils/maintenanceStatus");
const db = require("../config/database");

module.exports = async (req, res, next) => {
  try {
    const [rows] = await db.execute(`
      SELECT
        maintenance_mode,
        drain_mode,
        maintenance_start_at,
        maintenance_end_at
      FROM app_settings
      LIMIT 1
    `);

    const settings = maintenanceStatus(rows[0] || {
      maintenance_mode: 0,
      drain_mode: 0,
      maintenance_start_at: null,
    });

    // Make available to drainMode middleware
    req.appStatus = settings;

    // ==========================================
    // Dashboard/Admin Routes
    // ==========================================
    const path = req.originalUrl.split("?")[0].replace(/\/$/, "").toLowerCase();
    if (!/^\/(v1|mps|api\/busbooking)(?:\/|$)/.test(path)) {
      return next();
    }

    // ==========================================
    // Always Allowed Routes
    // ==========================================
    const exemptRoutes = [
      "/payment/webhook",
      "/api-docs",
      "/mps",

      // Mobile App Status
      "/v1/global/app-status",

      // Authentication
      "/v1/auth/login",
      "/v1/auth/sso/",
      "/api/crm/v1/auth/sso/",
      "/v1/auth/refresh",
      "/v1/auth/forgot-password",
      "/v1/auth/verify-forgot-password-otp",
      "/v1/auth/reset-password",
    ];


    const isExempt = (req.method === "GET" && path === "/v1/settings/app-settings") || exemptRoutes.some((route) =>
      path === route || path.startsWith(`${route}/`),
    );

    if (isExempt) {
      return next();
    }

    // ==========================================
    // Payment Completion Routes
    // ==========================================
    // Allow existing transactions to complete
    const paymentRouteKeywords = [
      "/verify-payment",
      "/payment-status",
      "/retry",
      "/check-status",
    ];

    const isPaymentRoute = paymentRouteKeywords.some((keyword) =>
      path.split("/").includes(keyword.slice(1)),
    );

    const isCompletionRoute =
      (req.method === "POST" && /^\/v1\/mf\/callbacks\/payment\/[^/]+$/.test(path)) ||
      (req.method === "POST" && /^\/api\/busbooking\/(book|booking-details|cancellation-status)$/.test(path)) ||
      (req.method === "GET" && /^\/v1\/mf\/(orders|payments|plans)\/[^/]+$/.test(path)) ||
      (req.method === "POST" && /^\/v1\/mf\/(orders|plans|mandates)\/[^/]+\/refresh$/.test(path));

    if (isPaymentRoute || isCompletionRoute) {
      return next();
    }

    // ==========================================
    // Maintenance Mode Check
    // ==========================================
    if (settings.maintenance_mode) {
      return res.status(503).json({
        success: false,
        maintenance: true,
        message: "Application is currently under maintenance.",
      });
    }

    next();
  } catch (err) {
    next(err);
  }
};