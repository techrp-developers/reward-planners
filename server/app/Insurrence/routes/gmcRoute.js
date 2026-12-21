const express = require("express");
const router = express.Router();
const gmcController = require("../controllers/gmcController");
const auth = require("../../common/middlewares/auth");

router.get("/gmc/details", auth, gmcController.getGmcDetails);
router.get("/gmc/download-pdf", auth, gmcController.downloadGmcPdf);
router.get("/gmc/share-pdf", auth, gmcController.shareGmcPdfBase64);

module.exports = router;
