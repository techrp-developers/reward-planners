const express = require("express");
const router = express.Router();

const settingRoutes = require("./settingRoute");
const supportRoutes = require("./supportRoute");
const termRoutes = require("./termRoute");
const authRoutes = require("./authRoute");
const todoRoute = require("./todoRoutes");
const notificationRoutes = require("./notificationRoute");
const walletRoutes = require("./walletRoute");
const globalRoutes = require("./globalRoute");
const cmsRoutes = require("./cmsRoute");
const statusRoutes = require("./statusRoute");
const pollRoutes = require("./pollRoute");
const otaRoutes = require("./otaRoute");
const rmNotificationRoutes = require("./rmNotificationRoute");
const essential = require("../../Essential");

router.use("/auth", authRoutes);
router.use("/global", globalRoutes);
router.use("/settings", settingRoutes);
router.use("/support", supportRoutes);
router.use("/terms", termRoutes);
router.use("/todo", todoRoute);
router.use("/notification", notificationRoutes);
router.use("/wallet", walletRoutes);
router.use("/cms", cmsRoutes);
router.use("/status", statusRoutes);
router.use("/polls", pollRoutes);
router.use("/ota", otaRoutes);
router.use("/rm/notifications", rmNotificationRoutes);
router.use("/rm/assignments", require("./rmAssignmentRoute"));
router.use("/essential", essential.customerRouter);
// Preserve existing mobile clients until they migrate.
router.use("/external-services", essential.cleanAndRestoration.customerRouter);

module.exports = router;
