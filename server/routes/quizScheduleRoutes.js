const express = require("express");
const controller = require("../controllers/quizScheduleController");
const { authenticateToken, authorizeRoles } = require("../middleware/auth");

const router = express.Router();
const managers = [authenticateToken, authorizeRoles("vendor_manager", "marketing_manager", "admin")];

router.get("/", ...managers, controller.list);
router.post("/:date/move", ...managers, controller.move);
router.put("/:date", ...managers, controller.save);
router.delete("/:date", ...managers, controller.remove);

module.exports = router;
