const express = require("express");
const auth = require("../../common/middlewares/auth");
const {
  providerReadLimiter,
  checkoutLimiter,
  generalLimiter,
} = require("../../common/middlewares/rateLimiter");
const labstackController = require("../controllers/labstackController");

function createLabstackRouter(
  controller = labstackController,
  authMiddleware = auth,
) {
  const router = express.Router();

  // All health / LabStack routes require an authenticated active Reward Planners customer.
  router.use(authMiddleware);

  // Widget session and configuration routes (LabStack Embeddable Widget V1.0.3)
  router.get("/widget-config", providerReadLimiter, controller.getWidgetConfig);
  router.post("/widget-token", providerReadLimiter, controller.createWidgetToken);

  // Server-side LabStack Console v1.3 companion routes (keeps ls-api-key off clients)
  router.get("/labs", providerReadLimiter, controller.getLabs);
  router.get("/slots", providerReadLimiter, controller.getSlots);
  router.get("/sample-report", providerReadLimiter, controller.getSampleReport);
  router.post("/patient", checkoutLimiter, controller.updatePatientDetails);
  router.post("/feedback", generalLimiter, controller.submitFeedback);

  return router;
}

module.exports = createLabstackRouter();
module.exports.createLabstackRouter = createLabstackRouter;
