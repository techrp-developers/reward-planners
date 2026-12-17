const router = require("express").Router();
const controller = require("../controllers/adminController");
const { authenticateToken, authorizeRoles } = require("../../../../middleware/auth");

router.use(authenticateToken, authorizeRoles("service_manager", "admin"));
router.get("/enquiries", controller.list);
router.get("/enquiries/:enquiryId", controller.detail);
router.patch("/enquiries/:enquiryId/status", controller.status);
router.post("/enquiries/:enquiryId/activities", controller.activity);

module.exports = router;
