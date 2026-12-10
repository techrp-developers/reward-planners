const express = require("express");
const router = express.Router();
const ssoController = require("../controller/ssoController");
const personalGoogleController = require("../controller/personalGoogleController");
const { authLimiter } = require("../middlewares/rateLimiter");

router.post("/discover", authLimiter, ssoController.discover);
router.get("/start", authLimiter, ssoController.start);
router.get("/:provider(google|microsoft)/callback", authLimiter, ssoController.callback);
router.post("/exchange", authLimiter, ssoController.exchange);

router.get("/personal-google/config", personalGoogleController.config);
router.post("/personal-google/link/start", authLimiter, personalGoogleController.linkStart);
router.get("/personal-google/start", authLimiter, personalGoogleController.start);
router.get("/personal-google/callback", authLimiter, personalGoogleController.callback);
router.post("/personal-google/exchange", authLimiter, personalGoogleController.exchange);

module.exports = router;
