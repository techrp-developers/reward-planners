// Employee SSO: company SSO (Google Workspace / Microsoft Entra ID) and
// personal Gmail. Mounted by routes/mountSsoRoutes.js at /api/crm/v1/auth/sso
// (the public prefix provider callbacks are registered under) and /v1/auth/sso.
const express = require("express");
const ssoController = require("../controller/ssoController");
const personalGoogleController = require("../controller/personalGoogleController");
const { authLimiter } = require("../middlewares/rateLimiter");

const router = express.Router();

/* --------------------------- Company SSO --------------------------- */
router.post("/discover", authLimiter, ssoController.discover);
router.get("/start", authLimiter, ssoController.start);
router.get("/:provider(google|microsoft)/callback", authLimiter, ssoController.callback);
router.post("/exchange", authLimiter, ssoController.exchange);

/* -------------------------- Personal Gmail ------------------------- */
// Reports enabled:false instead of 404 so the app can hide the button.
router.get("/personal-google/config", personalGoogleController.config);

const personal = [authLimiter, personalGoogleController.requireEnabled];
// Form POST (application/x-www-form-urlencoded) from the employee web app.
router.post("/personal-google/link/start", ...personal, personalGoogleController.linkStart);
router.get("/personal-google/start", ...personal, personalGoogleController.start);
router.get("/personal-google/callback", ...personal, personalGoogleController.callback);
router.post("/personal-google/exchange", ...personal, personalGoogleController.exchange);

module.exports = router;
