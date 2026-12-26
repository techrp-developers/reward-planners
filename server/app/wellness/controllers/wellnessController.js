const defaultModel = require("../models/wellnessModel");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_REGEX = /^\d{2}:\d{2}$/;

function sendError(res, error, tag, fallback) {
  if (error?.statusCode) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      code: error.code || "WELLNESS_ERROR",
    });
  }
  console.error(`[${tag}]`, error?.message || error);
  return res.status(500).json({
    success: false,
    message: fallback,
  });
}

function validateEnquiryBody(body = {}) {
  const fullName = String(body.fullName ?? body.full_name ?? "").trim();
  const phone = String(body.phone ?? body.mobile ?? "").trim();
  const email = String(body.email ?? "").trim().toLowerCase();
  const location = String(body.location ?? "").trim();
  const topic = String(body.topic ?? "").trim();

  if (fullName.length < 2 || fullName.length > 120) {
    return { error: "Please enter a valid full name (2 to 120 characters)." };
  }
  if (phone.replace(/\D/g, "").length < 10 || phone.length > 30) {
    return { error: "Please enter a valid 10-digit phone number." };
  }
  if (!EMAIL_REGEX.test(email) || email.length > 160) {
    return { error: "Please enter a valid email address." };
  }
  if (topic.length < 2 || topic.length > 180) {
    return { error: "Please select or write an enquiry topic." };
  }

  return {
    value: {
      fullName,
      phone,
      email,
      location: location ? location.slice(0, 120) : null,
      topic,
    },
  };
}

function validateBookingBody(body = {}) {
  const serviceCode = String(body.serviceCode ?? body.serviceId ?? "").trim();
  const counsellorCode = String(body.counsellorCode ?? body.counsellorId ?? "").trim();
  const mode = String(body.mode ?? "online").trim();
  const sessionDate = String(body.sessionDate ?? body.isoDate ?? "").trim();
  const timeSlot = String(body.timeSlot ?? "").trim();
  const usePoints = Boolean(body.usePoints);

  if (!serviceCode) return { error: "serviceCode is required." };
  if (!counsellorCode) return { error: "counsellorCode is required." };
  if (!["online", "in_person"].includes(mode)) {
    return { error: "mode must be 'online' or 'in_person'." };
  }
  if (!DATE_REGEX.test(sessionDate)) return { error: "sessionDate must be YYYY-MM-DD." };
  if (!SLOT_REGEX.test(timeSlot)) return { error: "timeSlot must be HH:MM." };

  return {
    value: {
      serviceCode,
      counsellorCode,
      mode,
      sessionDate,
      timeSlot,
      usePoints,
      razorpayOrderId: body.razorpayOrderId || null,
      razorpayPaymentId: body.razorpayPaymentId || null,
    },
  };
}

function createWellnessController(model = defaultModel) {
  return {
    async getHome(req, res) {
      try {
        const data = await model.getHomeData(req.user?.user_id || null);
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return sendError(res, error, "Wellness:Home", "Unable to load wellness data.");
      }
    },

    async getServices(req, res) {
      try {
        const kind = String(req.query?.kind || "").trim() || null;
        const q = String(req.query?.q || "").trim();
        const data = await model.getServices({ kind, q });
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return sendError(res, error, "Wellness:Services", "Unable to load wellness packages.");
      }
    },

    async getCounsellors(req, res) {
      try {
        const serviceCode = String(req.query?.serviceCode || req.query?.serviceId || "").trim() || null;
        const data = await model.getCounsellors(serviceCode);
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return sendError(res, error, "Wellness:Counsellors", "Unable to load counsellors.");
      }
    },

    async getSlots(req, res) {
      try {
        const counsellorCode = String(req.query?.counsellorCode || req.query?.counsellorId || "").trim();
        if (!counsellorCode) {
          return res.status(400).json({ success: false, message: "counsellorCode is required." });
        }
        const days = Number(req.query?.days || 5);
        const dates = await model.getAvailableSlots({ counsellorCode, days });
        if (!dates) {
          return res.status(404).json({ success: false, message: "Counsellor not found." });
        }
        return res.status(200).json({ success: true, data: dates });
      } catch (error) {
        return sendError(res, error, "Wellness:Slots", "Unable to load available time slots.");
      }
    },

    async createEnquiry(req, res) {
      try {
        const checked = validateEnquiryBody(req.body);
        if (checked.error) {
          return res.status(400).json({ success: false, message: checked.error });
        }

        const saved = await model.createEnquiry({
          userId: req.user?.user_id ?? null,
          companyId: req.user?.company_id ?? null,
          ...checked.value,
        });

        return res.status(201).json({
          success: true,
          message: "Enquiry submitted successfully",
          data: saved,
        });
      } catch (error) {
        return sendError(res, error, "Wellness:CreateEnquiry", "Unable to save wellness enquiry right now.");
      }
    },

    async getMyEnquiries(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({ success: false, message: "Access token required" });
        }
        const data = await model.listEnquiries(userId);
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return sendError(res, error, "Wellness:MyEnquiries", "Unable to load enquiries.");
      }
    },

    async createBooking(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({ success: false, message: "Access token required" });
        }
        const checked = validateBookingBody(req.body);
        if (checked.error) {
          return res.status(400).json({ success: false, message: checked.error });
        }

        const result = await model.createBooking({
          userId,
          companyId: req.user?.company_id ?? null,
          ...checked.value,
        });

        return res.status(201).json({
          success: true,
          message: "Session confirmed.",
          data: result,
        });
      } catch (error) {
        return sendError(res, error, "Wellness:CreateBooking", "Unable to complete wellness booking.");
      }
    },

    async getMyBookings(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({ success: false, message: "Access token required" });
        }
        const data = await model.listUserBookings(userId);
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return sendError(res, error, "Wellness:MyBookings", "Unable to load your bookings.");
      }
    },

    async rescheduleBooking(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({ success: false, message: "Access token required" });
        }
        const bookingCode = String(req.params?.bookingCode || "").trim();
        const sessionDate = String(req.body?.sessionDate || req.body?.isoDate || "").trim();
        const timeSlot = String(req.body?.timeSlot || "").trim();
        const mode = req.body?.mode ? String(req.body.mode).trim() : null;
        const counsellorCode = req.body?.counsellorCode ? String(req.body.counsellorCode).trim() : null;

        if (!DATE_REGEX.test(sessionDate) || !SLOT_REGEX.test(timeSlot)) {
          return res.status(400).json({
            success: false,
            message: "Valid sessionDate (YYYY-MM-DD) and timeSlot (HH:MM) are required.",
          });
        }

        const updated = await model.rescheduleBooking({
          userId,
          bookingCode,
          sessionDate,
          timeSlot,
          mode,
          counsellorCode,
        });
        return res.status(200).json({
          success: true,
          message: "Session rescheduled successfully.",
          data: updated,
        });
      } catch (error) {
        return sendError(res, error, "Wellness:Reschedule", "Unable to reschedule session.");
      }
    },

    async cancelBooking(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({ success: false, message: "Access token required" });
        }
        const bookingCode = String(req.params?.bookingCode || "").trim();
        const data = await model.cancelBooking(userId, bookingCode);
        return res.status(200).json({
          success: true,
          message: "Session cancelled.",
          data,
        });
      } catch (error) {
        return sendError(res, error, "Wellness:Cancel", "Unable to cancel session.");
      }
    },

    async markCalendarAdded(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({ success: false, message: "Access token required" });
        }
        const bookingCode = String(req.params?.bookingCode || "").trim();
        const updated = await model.markCalendarAdded(userId, bookingCode);
        if (!updated) {
          return res.status(404).json({ success: false, message: "Booking not found." });
        }
        return res.status(200).json({
          success: true,
          data: { bookingCode, calendarAdded: true },
        });
      } catch (error) {
        return sendError(res, error, "Wellness:Calendar", "Unable to update calendar status.");
      }
    },

    async createComplaint(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({ success: false, message: "Access token required" });
        }
        const category = String(req.body?.category || "").trim();
        const details = String(req.body?.details || "").trim();
        const bookingCode = String(req.body?.bookingCode || req.body?.bookingId || "").trim() || null;

        if (category.length < 2 || details.length < 8) {
          return res.status(400).json({
            success: false,
            message: "Category and details (min 8 characters) are required.",
          });
        }

        const data = await model.createComplaint({ userId, bookingCode, category, details });
        return res.status(201).json({
          success: true,
          message: "Complaint recorded confidentially.",
          data,
        });
      } catch (error) {
        return sendError(res, error, "Wellness:CreateComplaint", "Unable to submit complaint.");
      }
    },

    async getMyComplaints(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({ success: false, message: "Access token required" });
        }
        const data = await model.listComplaints(userId);
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return sendError(res, error, "Wellness:MyComplaints", "Unable to load complaints.");
      }
    },
  };
}

module.exports = createWellnessController();
module.exports.createWellnessController = createWellnessController;
module.exports.validateEnquiryBody = validateEnquiryBody;
module.exports.validateBookingBody = validateBookingBody;
