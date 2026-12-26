const express = require("express");
const auth = require("../../common/middlewares/auth");
const optionalAuth = require("../../common/middlewares/optionalAuth");
const {
  checkoutLimiter,
  generalLimiter,
  providerReadLimiter,
} = require("../../common/middlewares/rateLimiter");
const wellnessController = require("../controllers/wellnessController");

function createWellnessRouter(
  controller = wellnessController,
  {
    authMiddleware = auth,
    optionalAuthMiddleware = optionalAuth,
    readLimiter = providerReadLimiter,
    writeLimiter = generalLimiter,
    bookingLimiter = checkoutLimiter,
  } = {},
) {
  const router = express.Router();

  // Public / optional-auth wellness catalog & home bootstrap
  router.get("/home", optionalAuthMiddleware, readLimiter, controller.getHome);
  router.get("/services", readLimiter, controller.getServices);
  router.get("/counsellors", readLimiter, controller.getCounsellors);
  router.get("/slots", readLimiter, controller.getSlots);

  // Enquiries (guest or signed-in)
  router.post("/enquiries", optionalAuthMiddleware, writeLimiter, controller.createEnquiry);
  router.get("/enquiries", authMiddleware, readLimiter, controller.getMyEnquiries);

  // Booking flow (signed-in employees)
  router.post("/bookings", authMiddleware, bookingLimiter, controller.createBooking);
  router.get("/bookings", authMiddleware, readLimiter, controller.getMyBookings);
  router.patch(
    "/bookings/:bookingCode/reschedule",
    authMiddleware,
    writeLimiter,
    controller.rescheduleBooking,
  );
  router.post(
    "/bookings/:bookingCode/cancel",
    authMiddleware,
    writeLimiter,
    controller.cancelBooking,
  );
  router.patch(
    "/bookings/:bookingCode/calendar",
    authMiddleware,
    writeLimiter,
    controller.markCalendarAdded,
  );

  // Confidential complaints (Help screen)
  router.post("/complaints", authMiddleware, writeLimiter, controller.createComplaint);
  router.get("/complaints", authMiddleware, readLimiter, controller.getMyComplaints);

  return router;
}

module.exports = createWellnessRouter();
module.exports.createWellnessRouter = createWellnessRouter;
