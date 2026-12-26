const express = require("express");
const wellnessRoute = require("./wellnessRoute");

const router = express.Router();

// Mounted at /v1 in app.js -> /v1/wellness/*
router.use("/wellness", wellnessRoute);

module.exports = router;
