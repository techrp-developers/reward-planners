const express = require("express");
const router = express.Router();
const claimsController = require("../controllers/claimsController");
const auth = require("../../common/middlewares/auth");

router.post("/gmc/claims/submit", auth, claimsController.submitEnquiry);
router.get("/gmc/claims/history", auth, claimsController.getEnquiries);

module.exports = router;
