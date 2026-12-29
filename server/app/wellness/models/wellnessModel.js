const catalogCache = require("../../../services/catalogCache");
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const CANCELLATION_WINDOW_HOURS = 12;

let cachedDb = null;
function getDefaultDb() {
  if (!cachedDb) {
    cachedDb = require("../../../config/database");
  }
  return cachedDb;
}

function parseJson(raw, fallback = []) {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function toIsoDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDateLabel(isoDate) {
  const [y, m, d] = String(isoDate || "").split("-").map(Number);
  if (!y || !m || !d) return String(isoDate || "");
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  return `${DAY_NAMES[dt.getDay()]}, ${dt.getDate()} ${MONTH_NAMES[dt.getMonth()]}`;
}

function computeHoursUntil(isoDate, timeSlot, now = new Date()) {
  const [y, m, d] = String(isoDate || "").split("-").map(Number);
  const [hh, mm] = String(timeSlot || "13:00").split(":").map(Number);
  if (!y || !m || !d) return 0;
  const target = new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0);
  return Math.max(0, Math.round((target.getTime() - now.getTime()) / 3600000));
}

function computeRefundBreakdown(amountPaid, pointsUsed, hoursUntil) {
  const isFullRefund = Number(hoursUntil) >= CANCELLATION_WINDOW_HOURS;
  const paid = Math.max(0, Math.round(Number(amountPaid) || 0));
  const points = Math.max(0, Math.round(Number(pointsUsed) || 0));
  return {
    isFullRefund,
    refundAmount: isFullRefund ? paid : Math.round(paid * 0.5),
    pointsRestored: isFullRefund ? points : Math.round(points * 0.5),
  };
}

function AppError(message, statusCode = 400, code = "WELLNESS_ERROR") {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

// Both wellness schemas expose the same public fields under different table names.
function referenceRows(db, query, alternate) {
  return catalogCache.read("wellness_info", [query], async () => {
    try { return (await db.execute(query))[0]; }
    catch (error) {
      if (error.code !== "ER_NO_SUCH_TABLE") throw error;
      return (await db.execute(alternate))[0];
    }
  });
}

function mapService(row) {
  const onlinePrice = Number(row.online_price || 0);
  const offlinePrice =
    row.offline_price === null || row.offline_price === undefined
      ? null
      : Number(row.offline_price);
  const modes = offlinePrice !== null ? ["online", "in_person"] : ["online"];

  return {
    id: row.service_code,
    kind: row.kind,
    title: row.title,
    shortTitle: row.short_title,
    description: row.description,
    suitableFor: parseJson(row.suitable_for ?? row.suitable_for_json, []),
    whatToExpect: row.what_to_expect || null,
    price: onlinePrice,
    onlinePrice,
    offlinePrice,
    durationMinutes: Number(row.duration_minutes || 50),
    sessionsCount: Number(row.sessions_count || 1),
    validityWeeks:
      row.validity_weeks === null || row.validity_weeks === undefined
        ? undefined
        : Number(row.validity_weeks),
    targetAudience: row.target_audience || null,
    modes,
    modeTags: parseJson(row.mode_tags ?? row.mode_tags_json, []),
    tags: parseJson(row.tags ?? row.tags_json, []),
    counsellorIds: parseJson(row.counsellor_codes, []),
    isFeatured: Boolean(row.is_featured),
  };
}

function mapCounsellor(row) {
  const modes = [];
  if (row.supports_online) modes.push("online");
  if (row.supports_offline) modes.push("in_person");

  return {
    id: row.counsellor_code,
    name: row.name,
    initials: row.initials,
    qualification: row.qualification,
    experienceYears: Number(row.experience_years || 1),
    languages: parseJson(row.languages ?? row.languages_json, []),
    specialties: parseJson(row.specialties ?? row.specialties_json, []),
    partnerName: row.partner_name || "Pratyaya Wellbeing",
    modes,
    centreCity: row.centre_city || null,
    centreAddress: row.centre_address || null,
    timeSlots: parseJson(row.time_slots, []),
    accentColor: row.accent_color || "#1F2937",
  };
}

function mapBooking(row) {
  const [y, m, d] = String(row.session_date || "").split("-").map(Number);
  const dt = y && m && d ? new Date(y, m - 1, d, 12, 0, 0, 0) : null;
  const dayShort = dt ? DAY_NAMES[dt.getDay()] : "";
  const nowNoon = new Date();
  nowNoon.setHours(12, 0, 0, 0);
  const daysFromNow = dt ? Math.round((dt.getTime() - nowNoon.getTime()) / 86400000) : 0;

  return {
    id: row.booking_code,
    userId: row.user_id ? Number(row.user_id) : undefined,
    companyId:
      row.company_id !== null && row.company_id !== undefined
        ? Number(row.company_id)
        : null,
    serviceId: row.service_code,
    serviceTitle: row.service_title,
    shortTitle: row.short_title,
    durationMinutes: Number(row.duration_minutes || 50),
    sessionsCount: Number(row.sessions_count || 1),
    counsellorId: row.counsellor_code,
    counsellorName: row.counsellor_name,
    counsellorInitials: row.counsellor_initials,
    partnerName: row.partner_name || "Pratyaya Wellbeing",
    centreAddress: row.centre_address || null,
    mode: row.mode,
    dateLabel: formatDateLabel(row.session_date),
    dayShort,
    isoDate: row.session_date,
    timeSlot: row.time_slot,
    daysFromNow,
    hoursUntilSession: computeHoursUntil(row.session_date, row.time_slot),
    sessionFee: Number(row.session_fee || 0),
    pointsUsed: Number(row.points_used || 0),
    amountPaid: Number(row.amount_paid || 0),
    paymentMethodLabel: row.payment_method_label,
    paymentStatus: row.payment_status,
    meetingUrl: row.meeting_url || null,
    calendarAdded: Boolean(row.calendar_added),
    status: row.status,
    createdAt: row.created_at,
  };
}

function createWellnessModel(database) {
  const db = () => database || getDefaultDb();

  async function withTransaction(work) {
    const conn = await db().getConnection();
    await conn.beginTransaction();
    try {
      const result = await work(conn);
      await conn.commit();
      return result;
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }

  async function fetchBookingById(runner, id) {
    const [[row]] = await runner.execute(
      `SELECT b.*,
              DATE_FORMAT(b.session_date, '%Y-%m-%d') AS session_date,
              s.service_code, s.title AS service_title, s.short_title,
              c.counsellor_code, c.name AS counsellor_name, c.initials AS counsellor_initials,
              c.partner_name, c.centre_address
         FROM wellness_bookings b
         JOIN wellness_services s ON s.id = b.service_id
         JOIN wellness_counsellors c ON c.id = b.counsellor_id
        WHERE b.id = ? LIMIT 1`,
      [id],
    );
    return row || null;
  }

  async function resolveCompanyId(
    runner,
    { userId = null, companyId = null, email = null, phone = null } = {},
  ) {
    if (companyId !== null && companyId !== undefined && Number(companyId) > 0) {
      return Number(companyId);
    }

    try {
      if (userId) {
        const [rows] = await runner.execute(
          `SELECT COALESCE(c.company_id, cu.company_id) AS company_id
             FROM customer c
             LEFT JOIN company_users cu ON cu.id = c.company_user_id
            WHERE c.user_id = ?
            LIMIT 1`,
          [userId],
        );
        const found = rows?.[0]?.company_id;
        if (found) return Number(found);
      }

      const cleanEmail = email ? String(email).trim().toLowerCase() : null;
      const cleanPhone = phone ? String(phone).trim() : null;
      if (cleanEmail || cleanPhone) {
        const [custRows] = await runner.execute(
          `SELECT COALESCE(c.company_id, cu.company_id) AS company_id
             FROM customer c
             LEFT JOIN company_users cu ON cu.id = c.company_user_id
            WHERE (? IS NOT NULL AND LOWER(TRIM(c.email)) = ?)
               OR (? IS NOT NULL AND TRIM(c.phone) = ?)
            LIMIT 1`,
          [cleanEmail, cleanEmail, cleanPhone, cleanPhone],
        );
        const fromCustomer = custRows?.[0]?.company_id;
        if (fromCustomer) return Number(fromCustomer);

        const [empRows] = await runner.execute(
          `SELECT company_id
             FROM company_users
            WHERE ((? IS NOT NULL AND LOWER(TRIM(email)) = ?)
               OR (? IS NOT NULL AND TRIM(contact) = ?))
              AND status = 1
            LIMIT 1`,
          [cleanEmail, cleanEmail, cleanPhone, cleanPhone],
        );
        const fromEmp = empRows?.[0]?.company_id;
        if (fromEmp) return Number(fromEmp);
      }
    } catch {
      // Fallback safely when running with lightweight mock DBs
    }

    return null;
  }

  function validateWeekday(isoDate) {
    const [y, m, d] = String(isoDate || "").split("-").map(Number);
    if (!y || !m || !d) return false;
    const dow = new Date(y, m - 1, d, 12, 0, 0, 0).getDay();
    return dow >= 1 && dow <= 5;
  }

  async function hasUsedFreeIntro(runner, userId, lock = false) {
    if (!userId) return false;
    const [rows] = await runner.execute(
      `SELECT COUNT(*) AS cnt
         FROM wellness_bookings b
         JOIN wellness_services s ON s.id = b.service_id
        WHERE b.user_id = ?
          AND s.service_code = 'free-intro-15'
          AND b.status IN ('upcoming', 'completed')${lock ? " FOR UPDATE" : ""}`,
      [userId],
    );
    return Number(rows?.[0]?.cnt || 0) > 0;
  }

  return {
    async getHomeData(userId = null) {
      const [
        quotes,
        topics,
        moods,
        services,
        counsellors,
        helplines,
      ] = await Promise.all([
        catalogCache.rows("wellness_info", db(),
          `SELECT quote_key, eyebrow, quote_text, reflection_tip
             FROM wellness_quotes WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`,
        ),
        referenceRows(db(),
          `SELECT topic_key, label, subtitle, concern_query, default_service_code
             FROM wellness_topics WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`,
          `SELECT topic_key, label, subtitle, concern_query, default_service_code
             FROM wellness_mind_topics WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`,
        ),
        referenceRows(db(),
          `SELECT mood_key, label, nudge_text, suggested_service_code
             FROM wellness_moods WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`,
          `SELECT mood_key, label, nudge_text, suggested_service_code
             FROM wellness_mood_options WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`,
        ),
        catalogCache.rows("wellness", db(),
          `SELECT * FROM wellness_services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`,
        ),
        catalogCache.rows("wellness", db(),
          `SELECT * FROM wellness_counsellors WHERE is_active = 1 ORDER BY id ASC`,
        ),
        catalogCache.rows("wellness_info", db(),
          `SELECT helpline_key, label, subtitle, phone_display, phone_dial, kind
             FROM wellness_helplines WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`,
        ),
      ]);

      const freeIntroEligible = !(await hasUsedFreeIntro(db(), userId, false));

      return {
        quotes: quotes.map((q) => ({
          id: q.quote_key,
          eyebrow: q.eyebrow,
          text: q.quote_text,
          reflectionTip: q.reflection_tip,
        })),
        topics: topics.map((t) => ({
          id: t.topic_key,
          label: t.label,
          subtitle: t.subtitle,
          concernQuery: t.concern_query,
          serviceId: t.default_service_code,
        })),
        moods: moods.map((m) => ({
          id: m.mood_key,
          label: m.label,
          nudge: m.nudge_text,
          suggestedServiceId: m.suggested_service_code || undefined,
        })),
        services: services.map(mapService),
        counsellors: counsellors.map(mapCounsellor),
        helplines: helplines.map((h) => ({
          id: h.helpline_key,
          label: h.label,
          subtitle: h.subtitle || "",
          phone: h.phone_display,
          phoneDial: h.phone_dial,
          kind: h.kind,
        })),
        freeIntroEligible,
        isFirstTimeUser: freeIntroEligible,
      };
    },

    async getServices({ kind = null, q = "" } = {}) {
      const rows = await catalogCache.rows("wellness", db(),
        `SELECT * FROM wellness_services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`,
      );
      let list = rows.map(mapService);
      if (kind === "single" || kind === "package") {
        list = list.filter((s) => s.kind === kind);
      }
      const query = String(q || "").trim().toLowerCase();
      if (query) {
        list = list.filter(
          (s) =>
            s.title.toLowerCase().includes(query) ||
            s.description.toLowerCase().includes(query) ||
            s.tags.some((t) => String(t).toLowerCase().includes(query)),
        );
      }
      return list;
    },

    async getCounsellors(serviceCode = null) {
      const rows = await catalogCache.rows("wellness", db(),
        `SELECT * FROM wellness_counsellors WHERE is_active = 1 ORDER BY id ASC`,
      );
      const list = rows.map(mapCounsellor);
      if (!serviceCode) return list;

      const codes = await catalogCache.read("wellness", ["counsellor-codes", serviceCode], async () => {
        try {
          const [[svc]] = await db().execute(
            "SELECT counsellor_codes FROM wellness_services WHERE service_code = ? AND is_active = 1 LIMIT 1",
            [serviceCode],
          );
          return svc ? parseJson(svc.counsellor_codes, []) : null;
        } catch (error) {
          if (error.code !== "ER_BAD_FIELD_ERROR") throw error;
          const [links] = await db().execute(
            `SELECT c.counsellor_code FROM wellness_services s
             LEFT JOIN wellness_service_counsellors sc ON sc.service_id=s.id
             LEFT JOIN wellness_counsellors c ON c.id=sc.counsellor_id AND c.is_active=1
             WHERE s.service_code=? AND s.is_active=1`, [serviceCode],
          );
          return links.length ? links.map(row => row.counsellor_code).filter(Boolean) : null;
        }
      });
      if (!codes) return list;
      const allowed = new Set(codes);
      return list.filter((c) => allowed.has(c.id));
    },

    async getAvailableSlots({ counsellorCode, days = 5, referenceDate = new Date() }) {
      const [[counsellorRow]] = await db().execute(
        `SELECT * FROM wellness_counsellors WHERE counsellor_code = ? AND is_active = 1 LIMIT 1`,
        [counsellorCode],
      );
      if (!counsellorRow) return null;

      const counsellor = mapCounsellor(counsellorRow);
      const safeDays = Math.min(15, Math.max(1, Number(days) || 5));
      const dates = [];
      let offset = 1;
      while (dates.length < safeDays && offset < 30) {
        const dt = new Date(
          referenceDate.getFullYear(),
          referenceDate.getMonth(),
          referenceDate.getDate() + offset,
          12,
          0,
          0,
          0,
        );
        const dow = dt.getDay();
        if (dow >= 1 && dow <= 5) {
          const isoDate = toIsoDate(dt);
          dates.push({
            id: isoDate,
            isoDate,
            dayShort: DAY_NAMES[dow],
            dayNum: String(dt.getDate()),
            monthYear: `${MONTH_NAMES[dt.getMonth()]} ${dt.getFullYear()}`,
            fullDateLabel: `${DAY_NAMES[dow]}, ${dt.getDate()} ${MONTH_NAMES[dt.getMonth()]}`,
            daysFromNow: offset,
            hoursFromNow: offset * 24,
          });
        }
        offset += 1;
      }

      if (!dates.length) return [];

      const [bookedRows] = await db().execute(
        `SELECT DATE_FORMAT(session_date, '%Y-%m-%d') AS session_date, time_slot
           FROM wellness_bookings
          WHERE counsellor_id = ? AND active_slot_key IS NOT NULL
            AND session_date BETWEEN ? AND ?`,
        [counsellorRow.id, dates[0].isoDate, dates[dates.length - 1].isoDate],
      );

      const taken = new Set(bookedRows.map((r) => `${r.session_date}|${r.time_slot}`));
      return dates.map((d) => ({
        ...d,
        slots: counsellor.timeSlots.filter((slot) => !taken.has(`${d.isoDate}|${slot}`)),
      }));
    },

    async createEnquiry({ userId = null, companyId = null, fullName, phone, email, location = null, topic }) {
      const resolvedCompanyId = await resolveCompanyId(db(), {
        userId,
        companyId,
        email,
        phone,
      });

      const [res] = await db().execute(
        `INSERT INTO wellness_enquiries
          (user_id, company_id, full_name, phone, email, location, topic, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'new')`,
        [userId, resolvedCompanyId, fullName, phone, email, location || null, topic],
      );
      const id = Number(res.insertId);
      const code = `WE-${10000 + id}`;
      await db().execute(`UPDATE wellness_enquiries SET enquiry_code = ? WHERE id = ?`, [code, id]);

      const [[saved]] = await db().execute(
        `SELECT id, enquiry_code, user_id, company_id, full_name, phone, email, location, topic, status, created_at
           FROM wellness_enquiries WHERE id = ? LIMIT 1`,
        [id],
      );
      return saved || {
        id,
        enquiry_code: code,
        user_id: userId,
        company_id: resolvedCompanyId,
        full_name: fullName,
        phone,
        email,
        location: location || null,
        topic,
        status: "new",
        created_at: new Date().toISOString(),
      };
    },

    async listEnquiries(userId) {
      const [rows] = await db().execute(
        `SELECT id, enquiry_code, user_id, company_id, full_name, phone, email, location, topic, status, created_at
           FROM wellness_enquiries
          WHERE user_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT 50`,
        [userId],
      );
      return rows;
    },

    async createBooking({
      userId,
      companyId = null,
      serviceCode,
      counsellorCode,
      mode = "online",
      sessionDate,
      timeSlot,
      usePoints = false,
      razorpayOrderId = null,
      razorpayPaymentId = null,
    }) {
      if (!validateWeekday(sessionDate)) {
        throw AppError("Counsellors operate Monday through Friday.", 400, "WEEKEND_UNAVAILABLE");
      }

      return withTransaction(async (conn) => {
        const resolvedCompanyId = await resolveCompanyId(conn, { userId, companyId });

        const [[service]] = await conn.execute(
          `SELECT * FROM wellness_services WHERE service_code = ? AND is_active = 1 LIMIT 1`,
          [serviceCode],
        );
        if (!service) throw AppError("Selected wellness service not found.", 404, "SERVICE_NOT_FOUND");

        const [[counsellor]] = await conn.execute(
          `SELECT * FROM wellness_counsellors WHERE counsellor_code = ? AND is_active = 1 LIMIT 1`,
          [counsellorCode],
        );
        if (!counsellor) throw AppError("Selected counsellor not found.", 404, "COUNSELLOR_NOT_FOUND");

        if (mode === "in_person" && (service.offline_price === null || !counsellor.supports_offline)) {
          throw AppError("In-person sessions are unavailable for this selection.", 400, "MODE_UNSUPPORTED");
        }

        const allowedSlots = parseJson(counsellor.time_slots, []);
        if (allowedSlots.length && !allowedSlots.includes(timeSlot)) {
          throw AppError("Selected time slot is invalid for this counsellor.", 400, "INVALID_SLOT");
        }

        const slotKey = `${sessionDate}|${timeSlot}`;
        const [[conflict]] = await conn.execute(
          `SELECT id FROM wellness_bookings
            WHERE counsellor_id = ? AND active_slot_key = ? LIMIT 1 FOR UPDATE`,
          [counsellor.id, slotKey],
        );
        if (conflict) {
          throw AppError("This time slot is already booked. Please choose another time.", 409, "SLOT_TAKEN");
        }

        if (service.service_code === "free-intro-15") {
          const alreadyUsedIntro = await hasUsedFreeIntro(conn, userId, true);
          if (alreadyUsedIntro) {
            throw AppError(
              "You have already used your complimentary 15-minute session.",
              409,
              "FREE_INTRO_ALREADY_USED",
            );
          }
        }

        const sessionFee =
          mode === "in_person" ? Number(service.offline_price) : Number(service.online_price);

        const pointsUsed = 0;
        const amountPaid = Math.max(0, sessionFee);
        const paymentMethodLabel =
          amountPaid === 0
            ? "Complimentary 15-min demo"
            : "UPI / card / net banking";

        let insertRes;
        try {
          [insertRes] = await conn.execute(
            `INSERT INTO wellness_bookings
              (user_id, company_id, service_id, counsellor_id, mode, session_date, time_slot,
               active_slot_key, duration_minutes, sessions_count, session_fee, points_used,
               amount_paid, payment_method_label, payment_status, razorpay_order_id,
               razorpay_payment_id, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, 'upcoming')`,
              [
              userId,
              resolvedCompanyId,
              service.id,
              counsellor.id,
              mode,
              sessionDate,
              timeSlot,
              slotKey,
              Number(service.duration_minutes || 50),
              Number(service.sessions_count || 1),
              sessionFee,
              pointsUsed,
              amountPaid,
              paymentMethodLabel,
              razorpayOrderId,
              razorpayPaymentId,
            ],
          );
        } catch (err) {
          if (err?.code === "ER_DUP_ENTRY") {
            throw AppError("This time slot was just booked. Please choose another time.", 409, "SLOT_TAKEN");
          }
          throw err;
        }

        const id = Number(insertRes.insertId);
        const bookingCode = `RP-${480000 + id}`;
        const meetingUrl =
          mode === "online"
            ? `https://meet.pratyayawellbeing.in/session/${bookingCode.toLowerCase()}`
            : null;

        await conn.execute(
          `UPDATE wellness_bookings SET booking_code = ?, meeting_url = ? WHERE id = ?`,
          [bookingCode, meetingUrl, id],
        );

        const raw = await fetchBookingById(conn, id);
        const freeIntroEligible =
          service.service_code === "free-intro-15"
            ? false
            : !(await hasUsedFreeIntro(conn, userId, false));

        return {
          booking: mapBooking(raw),
          freeIntroEligible,
          isFirstTimeUser: freeIntroEligible,
        };
      });
    },

    async listUserBookings(userId) {
      const [rows] = await db().execute(
        `SELECT b.*,
                DATE_FORMAT(b.session_date, '%Y-%m-%d') AS session_date,
                s.service_code, s.title AS service_title, s.short_title,
                c.counsellor_code, c.name AS counsellor_name, c.initials AS counsellor_initials,
                c.partner_name, c.centre_address
           FROM wellness_bookings b
           JOIN wellness_services s ON s.id = b.service_id
           JOIN wellness_counsellors c ON c.id = b.counsellor_id
          WHERE b.user_id = ? AND b.payment_status <> 'failed'
          ORDER BY b.session_date ASC, b.time_slot ASC`,
        [userId],
      );

      const all = rows.map(mapBooking);
      const upcoming = all.filter((b) => b.status === "upcoming");
      const past = all
        .filter((b) => b.status !== "upcoming")
        .sort((a, b) => String(b.isoDate).localeCompare(String(a.isoDate)));

      const [refundRows] = await db().execute(
        `SELECT r.*, b.booking_code, s.title AS service_title, c.name AS counsellor_name
           FROM wellness_refunds r
           JOIN wellness_bookings b ON b.id = r.booking_id
           JOIN wellness_services s ON s.id = b.service_id
           JOIN wellness_counsellors c ON c.id = b.counsellor_id
          WHERE r.user_id = ?
          ORDER BY r.created_at DESC, r.id DESC`,
        [userId],
      );

      const freeIntroEligible = !all.some(
        (b) =>
          b.serviceId === "free-intro-15" &&
          (b.status === "upcoming" || b.status === "completed"),
      );

      return {
        upcoming,
        past,
        refunds: refundRows.map((r) => ({
          id: r.refund_code,
          bookingId: r.booking_code,
          serviceTitle: r.service_title,
          counsellorName: r.counsellor_name,
          refundAmount: Number(r.refund_amount || 0),
          pointsRestored: Number(r.points_restored || 0),
          requestedDateLabel: r.created_at ? String(r.created_at).slice(0, 10) : "Recent",
          expectedTimeline: r.expected_timeline,
          status: r.status,
          reason: r.reason,
        })),
        freeIntroEligible,
        isFirstTimeUser: freeIntroEligible,
      };
    },

    async rescheduleBooking({ userId, bookingCode, sessionDate, timeSlot, mode, counsellorCode }) {
      if (!validateWeekday(sessionDate)) {
        throw AppError("Counsellors operate Monday through Friday.", 400, "WEEKEND_UNAVAILABLE");
      }

      return withTransaction(async (conn) => {
        const [[existing]] = await conn.execute(
          `SELECT *, DATE_FORMAT(session_date, '%Y-%m-%d') AS session_date
             FROM wellness_bookings WHERE booking_code = ? AND user_id = ? LIMIT 1 FOR UPDATE`,
          [bookingCode, userId],
        );
        if (!existing) throw AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        if (existing.status !== "upcoming") {
          throw AppError("Only upcoming bookings can be rescheduled.", 400, "INVALID_STATUS");
        }

        let targetCounsellorId = existing.counsellor_id;
        if (counsellorCode) {
          const [[cRow]] = await conn.execute(
            `SELECT id FROM wellness_counsellors WHERE counsellor_code = ? AND is_active = 1 LIMIT 1`,
            [counsellorCode],
          );
          if (!cRow) throw AppError("Counsellor not found.", 404, "COUNSELLOR_NOT_FOUND");
          targetCounsellorId = cRow.id;
        }

        const nextSlotKey = `${sessionDate}|${timeSlot}`;
        const [[conflict]] = await conn.execute(
          `SELECT id FROM wellness_bookings
            WHERE counsellor_id = ? AND active_slot_key = ? AND id <> ? LIMIT 1 FOR UPDATE`,
          [targetCounsellorId, nextSlotKey, existing.id],
        );
        if (conflict) {
          throw AppError("Selected time slot is already booked.", 409, "SLOT_TAKEN");
        }

        await conn.execute(
          `UPDATE wellness_bookings
              SET counsellor_id = ?, mode = ?, session_date = ?, time_slot = ?, active_slot_key = ?
            WHERE id = ?`,
          [targetCounsellorId, mode || existing.mode, sessionDate, timeSlot, nextSlotKey, existing.id],
        );

        const raw = await fetchBookingById(conn, existing.id);
        return mapBooking(raw);
      });
    },

    async cancelBooking(userId, bookingCode) {
      return withTransaction(async (conn) => {
        const [[existing]] = await conn.execute(
          `SELECT *, DATE_FORMAT(session_date, '%Y-%m-%d') AS session_date
             FROM wellness_bookings WHERE booking_code = ? AND user_id = ? LIMIT 1 FOR UPDATE`,
          [bookingCode, userId],
        );
        if (!existing) throw AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        if (existing.status !== "upcoming") {
          throw AppError("Booking is already completed or cancelled.", 400, "INVALID_STATUS");
        }

        const hoursUntil = computeHoursUntil(existing.session_date, existing.time_slot);
        const breakdown = computeRefundBreakdown(
          existing.amount_paid,
          0,
          hoursUntil,
        );

        await conn.execute(
          `UPDATE wellness_bookings
              SET status = 'cancelled', active_slot_key = NULL, cancelled_at = NOW(),
                  payment_status = ?
            WHERE id = ?`,
          [
            existing.amount_paid > 0
              ? breakdown.isFullRefund
                ? "refunded"
                : "partially_refunded"
              : existing.payment_status,
            existing.id,
          ],
        );

        let refundJoined = null;
        if (breakdown.refundAmount > 0) {
          const reason = `Cancelled ${hoursUntil} hours before session`;
          const [refInsert] = await conn.execute(
            `INSERT INTO wellness_refunds
              (booking_id, user_id, refund_amount, points_restored, expected_timeline, reason, status)
             VALUES (?, ?, ?, 0, '5–7 working days to original payment method', ?, 'In progress')`,
            [existing.id, userId, breakdown.refundAmount, reason],
          );
          const refId = Number(refInsert.insertId);
          const refundCode = `RF-${200000 + refId}`;
          await conn.execute(`UPDATE wellness_refunds SET refund_code = ? WHERE id = ?`, [refundCode, refId]);

          const [[joined]] = await conn.execute(
            `SELECT r.*, b.booking_code, s.title AS service_title, c.name AS counsellor_name
               FROM wellness_refunds r
               JOIN wellness_bookings b ON b.id = r.booking_id
               JOIN wellness_services s ON s.id = b.service_id
               JOIN wellness_counsellors c ON c.id = b.counsellor_id
              WHERE r.id = ? LIMIT 1`,
            [refId],
          );
          refundJoined = joined || null;
        }

        const rawBooking = await fetchBookingById(conn, existing.id);
        const freeIntroEligible = !(await hasUsedFreeIntro(conn, userId, false));
        return {
          booking: mapBooking(rawBooking),
          refund: refundJoined
            ? {
                id: refundJoined.refund_code,
                bookingId: refundJoined.booking_code,
                serviceTitle: refundJoined.service_title,
                counsellorName: refundJoined.counsellor_name,
                refundAmount: Number(refundJoined.refund_amount || 0),
                pointsRestored: 0,
                requestedDateLabel: refundJoined.created_at
                  ? String(refundJoined.created_at).slice(0, 10)
                  : "Today",
                expectedTimeline: refundJoined.expected_timeline,
                status: refundJoined.status,
                reason: refundJoined.reason,
              }
            : null,
          freeIntroEligible,
          isFirstTimeUser: freeIntroEligible,
        };
      });
    },

    async markCalendarAdded(userId, bookingCode) {
      const [res] = await db().execute(
        `UPDATE wellness_bookings SET calendar_added = 1 WHERE booking_code = ? AND user_id = ?`,
        [bookingCode, userId],
      );
      return res.affectedRows > 0;
    },

    async createComplaint({ userId, bookingCode = null, category, details }) {
      const [res] = await db().execute(
        `INSERT INTO wellness_complaints (user_id, booking_code, category, details, status)
         VALUES (?, ?, ?, ?, 'open')`,
        [userId, bookingCode || null, category, details],
      );
      const id = Number(res.insertId);
      const code = `WC-${10000 + id}`;
      await db().execute(`UPDATE wellness_complaints SET complaint_code = ? WHERE id = ?`, [code, id]);

      return {
        id: code,
        bookingId: bookingCode || undefined,
        category,
        details,
        status: "open",
        createdAtLabel: "Just now",
      };
    },

    async listComplaints(userId) {
      const [rows] = await db().execute(
        `SELECT complaint_code, booking_code, category, details, status, created_at
           FROM wellness_complaints WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`,
        [userId],
      );
      return rows.map((r) => ({
        id: r.complaint_code,
        bookingId: r.booking_code || undefined,
        category: r.category,
        details: r.details,
        status: r.status,
        createdAtLabel: r.created_at ? String(r.created_at).slice(0, 10) : "Recent",
      }));
    },
  };
}

module.exports = createWellnessModel();
module.exports.createWellnessModel = createWellnessModel;
module.exports.computeRefundBreakdown = computeRefundBreakdown;
module.exports.AppError = AppError;
