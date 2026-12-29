const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createWellnessModel,
  computeRefundBreakdown,
} = require("../models/wellnessModel");
const {
  createWellnessController,
  validateEnquiryBody,
  validateBookingBody,
} = require("../controllers/wellnessController");
const { createWellnessRouter } = require("../routes/wellnessRoute");

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
}

function makeFakeDb(handler) {
  const conn = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, params = []) {
      return handler(sql, params);
    },
  };
  return {
    execute: (sql, params = []) => handler(sql, params),
    getConnection: async () => conn,
  };
}

test("computeRefundBreakdown applies 12-hour full refund rule", () => {
  assert.deepEqual(computeRefundBreakdown(1100, 300, 24), {
    isFullRefund: true,
    refundAmount: 1100,
    pointsRestored: 300,
  });
  assert.deepEqual(computeRefundBreakdown(1100, 300, 6), {
    isFullRefund: false,
    refundAmount: 550,
    pointsRestored: 150,
  });
});

test("validateEnquiryBody and validateBookingBody check required fields", () => {
  const badEnq = validateEnquiryBody({ fullName: "A", phone: "123", email: "bad", topic: "" });
  assert.ok(badEnq.error);

  const okEnq = validateEnquiryBody({
    fullName: "Neha Kulkarni",
    phone: "9876543210",
    email: "neha@corp.in",
    location: "Pune",
    topic: "CareForHER Package",
  });
  assert.equal(okEnq.error, undefined);
  assert.equal(okEnq.value.topic, "CareForHER Package");

  const okBook = validateBookingBody({
    serviceCode: "care-for-her",
    counsellorCode: "dr-meera",
    mode: "online",
    sessionDate: "2026-05-18",
    timeSlot: "11:30",
    usePoints: true,
  });
  assert.equal(okBook.error, undefined);
  assert.equal(okBook.value.usePoints, true);
});

test("getServices and getAvailableSlots return DB-backed packages and open slots", async () => {
  const db = makeFakeDb((sql) => {
    if (sql.includes("FROM wellness_services")) {
      return [[{
        id: 6,
        service_code: "care-for-her",
        kind: "package",
        title: "CareForHER Package",
        short_title: "CareForHER",
        description: "Female employee support",
        suitable_for: '["Return to work"]',
        what_to_expect: "3 x 45 min",
        online_price: 3000,
        offline_price: 3000,
        duration_minutes: 45,
        sessions_count: 3,
        validity_weeks: 12,
        target_audience: "female_employees",
        mode_tags: '["Package"]',
        tags: '["careforher"]',
        counsellor_codes: '["dr-meera","neha-patwardhan"]',
        is_featured: 1,
      }]];
    }
    if (sql.includes("FROM wellness_counsellors")) {
      return [[{
        id: 1,
        counsellor_code: "dr-meera",
        name: "Dr. Meera Kulkarni",
        initials: "MK",
        qualification: "M.Phil Clinical Psychology",
        experience_years: 8,
        languages: '["English","Hindi"]',
        specialties: '["Stress"]',
        partner_name: "Pratyaya Wellbeing",
        supports_online: 1,
        supports_offline: 1,
        centre_address: "Pune",
        time_slots: '["10:00","11:30","13:00"]',
        accent_color: "#1F2937",
      }]];
    }
    if (sql.includes("FROM wellness_bookings")) {
      return [[{ session_date: "2026-05-18", time_slot: "11:30" }]];
    }
    return [[]];
  });

  const model = createWellnessModel(db);
  const packages = await model.getServices({ kind: "package", q: "careforher" });
  assert.equal(packages.length, 1);
  assert.equal(packages[0].price, 3000);
  assert.equal(packages[0].durationMinutes, 45);

  const slots = await model.getAvailableSlots({
    counsellorCode: "dr-meera",
    days: 2,
    referenceDate: new Date(2026, 4, 17, 10, 0, 0),
  });
  assert.equal(slots[0].isoDate, "2026-05-18");
  assert.deepEqual(slots[0].slots, ["10:00", "13:00"]);
});

test("createBooking allows free-intro-15 even after paid sessions, but blocks claiming free-intro-15 twice", async () => {
  let freeIntroUsedCount = 0;
  let walletTouched = false;
  const db = makeFakeDb((sql) => {
    if (sql.includes("FROM customer_wallet")) {
      walletTouched = true;
      return [[{ balance: 400 }]];
    }
    if (sql.includes("FROM wellness_services")) {
      return [[{
        id: 7,
        service_code: "free-intro-15",
        title: "15-min Free Intro Session",
        short_title: "15-min Intro",
        online_price: 0,
        offline_price: null,
        duration_minutes: 15,
        sessions_count: 1,
      }]];
    }
    if (sql.includes("FROM wellness_counsellors")) {
      return [[{
        id: 1,
        counsellor_code: "dr-meera",
        supports_offline: 1,
        time_slots: '["10:00","11:30","13:00"]',
      }]];
    }
    if (sql.includes("SELECT id FROM wellness_bookings")) return [[]];
    if (sql.includes("s.service_code = 'free-intro-15'")) {
      return [[{ cnt: freeIntroUsedCount }]];
    }
    if (sql.includes("INSERT INTO wellness_bookings")) return [{ insertId: 21 }];
    if (sql.includes("UPDATE wellness_bookings")) return [{ affectedRows: 1 }];
    if (sql.includes("FROM wellness_bookings b")) {
      return [[{
        id: 21,
        booking_code: "RP-480021",
        service_code: "free-intro-15",
        service_title: "15-min Free Intro Session",
        short_title: "15-min Intro",
        duration_minutes: 15,
        sessions_count: 1,
        counsellor_code: "dr-meera",
        counsellor_name: "Dr. Meera Kulkarni",
        counsellor_initials: "MK",
        mode: "online",
        session_date: "2026-05-18",
        time_slot: "11:30",
        session_fee: 0,
        points_used: 0,
        amount_paid: 0,
        payment_method_label: "Complimentary 15-min session",
        payment_status: "paid",
        status: "upcoming",
        calendar_added: 0,
      }]];
    }
    return [[]];
  });

  const model = createWellnessModel(db);
  const out = await model.createBooking({
    userId: 5,
    serviceCode: "free-intro-15",
    counsellorCode: "dr-meera",
    mode: "online",
    sessionDate: "2026-05-18",
    timeSlot: "11:30",
    usePoints: true,
  });

  assert.equal(walletTouched, false);
  assert.equal(out.booking.id, "RP-480021");
  assert.equal(out.booking.amountPaid, 0);
  assert.equal(out.freeIntroEligible, false);

  freeIntroUsedCount = 1;
  await assert.rejects(
    () =>
      model.createBooking({
        userId: 5,
        serviceCode: "free-intro-15",
        counsellorCode: "dr-meera",
        mode: "online",
        sessionDate: "2026-05-19",
        timeSlot: "13:00",
      }),
    (err) => err.statusCode === 409 && err.code === "FREE_INTRO_ALREADY_USED",
  );
});

test("wellnessController handles enquiry, booking, cancel, and auth enforcement", async () => {
  const controller = createWellnessController({
    getHomeData: async () => ({ quotes: [{ id: "q1" }], services: [] }),
    createEnquiry: async (p) => ({ enquiry_code: "WE-10008", ...p }),
    cancelBooking: async () => ({ booking: { id: "RP-480021", status: "cancelled" }, refund: { id: "RF-200001" } }),
  });

  const homeRes = makeRes();
  await controller.getHome({ user: null }, homeRes);
  assert.equal(homeRes.statusCode, 200);
  assert.equal(homeRes.body.data.quotes[0].id, "q1");

  const enqRes = makeRes();
  await controller.createEnquiry(
    {
      body: {
        fullName: "Neha",
        phone: "9876543210",
        email: "neha@corp.in",
        topic: "CareForHER",
      },
    },
    enqRes,
  );
  assert.equal(enqRes.statusCode, 201);
  assert.equal(enqRes.body.data.enquiry_code, "WE-10008");

  const unauthBook = makeRes();
  await controller.createBooking({ body: {} }, unauthBook);
  assert.equal(unauthBook.statusCode, 401);

  const cancelRes = makeRes();
  await controller.cancelBooking({ user: { user_id: 5 }, params: { bookingCode: "RP-480021" } }, cancelRes);
  assert.equal(cancelRes.statusCode, 200);
  assert.equal(cancelRes.body.data.refund.id, "RF-200001");
});

test("createWellnessRouter mounts all wellness routes on Express Router", () => {
  const noop = (_req, _res, next) => next && next();
  const router = createWellnessRouter(
    {
      getHome: noop,
      getServices: noop,
      getCounsellors: noop,
      getSlots: noop,
      createEnquiry: noop,
      getMyEnquiries: noop,
      createBooking: noop,
      getMyBookings: noop,
      rescheduleBooking: noop,
      cancelBooking: noop,
      markCalendarAdded: noop,
      createComplaint: noop,
      getMyComplaints: noop,
    },
    {
      authMiddleware: noop,
      optionalAuthMiddleware: noop,
      readLimiter: noop,
      writeLimiter: noop,
      bookingLimiter: noop,
    },
  );

  const paths = router.stack.map((layer) => ({
    path: layer.route.path,
    methods: Object.keys(layer.route.methods),
  }));

  for (const expected of [
    "/home",
    "/services",
    "/counsellors",
    "/slots",
    "/enquiries",
    "/bookings",
    "/bookings/:bookingCode/reschedule",
    "/bookings/:bookingCode/cancel",
    "/bookings/:bookingCode/calendar",
    "/complaints",
  ]) {
  assert.ok(paths.some((p) => p.path === expected), `Missing route ${expected}`);
  }
});

test("createEnquiry and createBooking resolve company_id from customer table when omitted", async () => {
  let enquiryParams = null;
  let bookingParams = null;

  const db = makeFakeDb((sql, params) => {
    if (sql.includes("FROM customer c")) {
      return [[{ company_id: 7 }]];
    }
    if (sql.includes("INSERT INTO wellness_enquiries")) {
      enquiryParams = params;
      return [{ insertId: 10 }];
    }
    if (sql.includes("FROM wellness_enquiries WHERE id")) {
      return [[{ id: 10, enquiry_code: "WE-10010", user_id: 37, company_id: 7, topic: "CareForHER" }]];
    }
    if (sql.includes("FROM wellness_services")) {
      return [[{
        id: 1,
        service_code: "one-on-one",
        title: "Single Session Counselling",
        short_title: "Single Session",
        online_price: 1100,
        offline_price: 1400,
        duration_minutes: 50,
        sessions_count: 1,
      }]];
    }
    if (sql.includes("FROM wellness_counsellors")) {
      return [[{
        id: 1,
        counsellor_code: "dr-meera",
        supports_offline: 1,
        time_slots: '["11:30"]',
      }]];
    }
    if (sql.includes("SELECT id FROM wellness_bookings")) return [[]];
    if (sql.includes("INSERT INTO customer_wallet")) return [{ affectedRows: 1 }];
    if (sql.includes("SELECT balance FROM customer_wallet")) return [[{ balance: 0 }]];
    if (sql.includes("INSERT INTO wellness_bookings")) {
      bookingParams = params;
      return [{ insertId: 15 }];
    }
    if (sql.includes("FROM wellness_bookings b")) {
      return [[{
        id: 15,
        booking_code: "RP-480015",
        user_id: 37,
        company_id: 7,
        service_code: "one-on-one",
        service_title: "Single Session Counselling",
        short_title: "Single Session",
        duration_minutes: 50,
        sessions_count: 1,
        counsellor_code: "dr-meera",
        counsellor_name: "Dr. Meera Kulkarni",
        counsellor_initials: "MK",
        mode: "online",
        session_date: "2026-05-18",
        time_slot: "11:30",
        session_fee: 1100,
        points_used: 0,
        amount_paid: 1100,
        payment_method_label: "UPI / card / net banking",
        payment_status: "paid",
        status: "upcoming",
      }]];
    }
    return [{ affectedRows: 1 }];
  });

  const model = createWellnessModel(db);
  const enq = await model.createEnquiry({
    userId: 37,
    companyId: null,
    fullName: "Sakshi",
    phone: "9370499816",
    email: "sakshi@corp.in",
    topic: "CareForHER",
  });
  assert.equal(enquiryParams[1], 7);
  assert.equal(enq.company_id, 7);

  const booked = await model.createBooking({
    userId: 37,
    companyId: null,
    serviceCode: "one-on-one",
    counsellorCode: "dr-meera",
    mode: "online",
    sessionDate: "2026-05-18",
    timeSlot: "11:30",
    usePoints: false,
  });
  assert.equal(bookingParams[1], 7);
  assert.equal(booked.booking.companyId, 7);
});

test.after(async () => {
  const database = require.cache[require.resolve("../../../config/database")];
  if (database) await database.exports.end();
});
