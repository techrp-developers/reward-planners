const { Router } = require("express");
const cleanAndRestoration = require("./CleanAndRestoration");

const customerRouter = Router();
const adminRouter = Router();

// Each Essential module owns its routes, access checks and request validation.
customerRouter.use("/clean-and-restoration", cleanAndRestoration.customerRouter);
adminRouter.use("/clean-and-restoration", cleanAndRestoration.adminRouter);

module.exports = { customerRouter, adminRouter, cleanAndRestoration };
