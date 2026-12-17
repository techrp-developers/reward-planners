const express = require("express");
const router = express.Router();
const labstackRoute = require("./labstackRoute");

// Mounted at /v1 in app.js -> /v1/labstack/*
router.use("/labstack", labstackRoute);

module.exports = router;
