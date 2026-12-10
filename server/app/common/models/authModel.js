const db = require("../../../config/database");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const { getPublicUrl } = require("../../../utils/publicUrl");

const {
  normalizeEmployeePhone,
  phoneCandidateSql,
} = require("../utils/employeePhone");

class authModel {
  /* ======================================================
     BASIC USER QUERIES
  ====================================================== */
  // async findByEmail(email) {
  //   const [rows] = await db.execute(
  //     `SELECT
  //       user_id,
  //       name,
  //       email,
  //       password,
  //       status,
  //       is_verified,
  //       // COALESCE(token_version, 0) AS token_version,
  //       device_id,
  //       device_name
  //    FROM customer
  //    WHERE email = ?`,
  //     [email],
  //   );

  //   return rows[0];
  // }

  async findByEmail(email) {
    const [rows] = await db.execute(
      `SELECT 
        user_id,
        name,
        email,
        phone,
        company_user_id,
        (SELECT company_id
           FROM company_users
          WHERE id = customer.company_user_id
          LIMIT 1) AS company_id,
        password,
        status,
        is_verified,
        device_id,
        device_name
     FROM customer
     WHERE email = ?`,
      [email],
    );

    return rows[0];
  }

  async findByEmailOrPhone({ email, phone }) {
    const columns = `user_id, name, email, phone, company_user_id, password,
        status, is_verified, deleted_at, device_id, device_name`;
    const conditions = [];
    const params = [];

    if (email) {
      conditions.push("LOWER(TRIM(email)) = ?");
      params.push(email);
    }

    if (phone) {
      conditions.push("phone = ?");
      params.push(phone);
    }

    if (!conditions.length) return null;

    const [rows] = await db.execute(
      `SELECT ${columns}
     FROM customer
     WHERE ${conditions.join(" OR ")}
     LIMIT 1`,
      params,
    );

    if (rows[0] || !phone) return rows[0];

    // Employee contacts are saved as typed by HR (e.g. "+91 98765 43210") and
    // copied to the customer on activation, while login normalises the input to
    // 10 digits. Compare normalised digits; refuse rather than guess when more
    // than one account shares the number.
    const [candidates] = await db.execute(
      `SELECT ${columns}
     FROM customer
     WHERE ${phoneCandidateSql("phone")}
     LIMIT 5`,
      [String(phone).slice(-10)],
    );
    const matches = candidates.filter(
      (row) => normalizeEmployeePhone(row.phone) === phone,
    );
    return matches.length === 1 ? matches[0] : undefined;
  }

  async findByCompanyUserId(company_user_id) {
    const [rows] = await db.execute(
      `SELECT user_id, name, email, company_user_id, status, is_verified, deleted_at, device_id, device_name
     FROM customer
     WHERE company_user_id = ?`,
      [company_user_id],
    );
    return rows[0];
  }

  async findEmployeeById(employeeId) {
    const [rows] = await db.execute(
      `SELECT 
        id,
        company_id,
        name,
        email,
        contact AS phone
     FROM company_users
     WHERE id = ? AND status = 1
     LIMIT 1`,
      [employeeId],
    );

    return rows[0];
  }

  // async findById(userId) {
  //   const [rows] = await db.execute(
  //     ` SELECT
  //       user_id,
  //       name,
  //       email,
  //       status,
  //       is_verified,
  //       COALESCE(token_version, 0) AS token_version,
  //       last_login_at
  //      FROM customer
  //      WHERE user_id = ?`,
  //     [userId],
  //   );
  //   return rows[0];
  // }

  // status = app account status (customer.status, managed by RM).
  // employment_status = company_users.status (managed by company HR); NULL
  // when the customer is not linked to an employee record.
  async findById(userId) {
    const [rows] = await db.execute(
      ` SELECT
        c.user_id,
        c.name,
        c.email,
        c.status,
        c.is_verified,
        c.last_login_at,
        cu.status AS employment_status
       FROM customer c
       LEFT JOIN company_users cu ON cu.id = c.company_user_id
       WHERE c.user_id = ?`,
      [userId],
    );
    return rows[0];
  }

  // A customer can use the app only while both the app account (RM) and the
  // employment record (HR) are active.
  isCustomerActive(user) {
    if (!user || Number(user.status) !== 1) return false;
    return user.employment_status == null || Number(user.employment_status) === 1;
  }

  /* ======================================================
     ACCOUNT ACTIVATION
  ====================================================== */

  async findEmployeeByEmail(email) {
    const [rows] = await db.execute(
      `SELECT 
        id,
        company_id,
        name,
        email,
        contact AS phone
     FROM company_users
     WHERE email = ? AND status = 1
     LIMIT 1`,
      [email.toLowerCase()],
    );

    return rows[0];
  }

  // Active employees whose stored contact normalises to `phone` (already
  // normalised by the caller). Same scope as before: all active employees.
  async findActiveEmployeesByPhone(phone) {
    if (!phone) return [];
    const [rows] = await db.execute(
      `SELECT
        id,
        company_id,
        name,
        email,
        contact AS phone
     FROM company_users
     WHERE ${phoneCandidateSql("contact")} AND status = 1
     LIMIT 20`,
      [String(phone).slice(-10)],
    );

    return rows.filter((row) => normalizeEmployeePhone(row.phone) === phone);
  }

  // Exactly one active employee must own the number; a shared number never
  // resolves to an arbitrary employee.
  async findEmployeeByPhone(phone) {
    const matches = await this.findActiveEmployeesByPhone(phone);
    return matches.length === 1 ? matches[0] : undefined;
  }

  // Employee that exists but was deactivated by HR.
  async isEmployeeInactive({ id, email, phone }) {
    if (!id && !email && phone) {
      // Inactive only when no active employee shares the number; a number that
      // is duplicated across active employees is ambiguous, not inactive.
      if ((await this.findActiveEmployeesByPhone(phone)).length) return false;
      const [rows] = await db.execute(
        `SELECT id, contact FROM company_users
         WHERE ${phoneCandidateSql("contact")} AND status != 1
         LIMIT 20`,
        [String(phone).slice(-10)],
      );
      return rows.some((row) => normalizeEmployeePhone(row.contact) === phone);
    }

    let where;
    let value;
    if (id) [where, value] = ["id = ?", id];
    else if (email) [where, value] = ["email = ?", email.toLowerCase()];
    else if (phone) [where, value] = ["TRIM(contact) = ?", phone];
    else return false;

    const [rows] = await db.execute(
      `SELECT id FROM company_users WHERE ${where} AND status != 1 LIMIT 1`,
      [value],
    );

    return rows.length > 0;
  }

  async storeActivationOTP(email, otp) {
    const expiry = new Date(Date.now() + 10 * 60 * 1000);
    const hashedOtp = await bcrypt.hash(otp.toString(), 10);

    await db.execute(
      `INSERT INTO email_otps
     (email, otp, expiry)
     VALUES (?, ?, ?)`,
      [email.toLowerCase(), hashedOtp, expiry],
    );
  }

  async deleteOTPByEmail(email) {
    await db.execute(`DELETE FROM email_otps WHERE email = ?`, [
      email.toLowerCase(),
    ]);
  }

  // async verifyOTP(email, otp) {
  //   const [rows] = await db.execute(
  //     `SELECT id, otp, attempt_count
  //    FROM email_otps
  //    WHERE email = ?
  //    AND expiry > NOW()
  //    ORDER BY id DESC
  //    LIMIT 1`,
  //     [email],
  //   );

  //   const otpRecord = rows[0];
  //   if (!otpRecord) return null;

  //   const isMatch = await bcrypt.compare(otp.toString(), otpRecord.otp);
  //   if (!isMatch) return null;

  //   return {
  //     id: otpRecord.id,
  //     attempt_count: otpRecord.attempt_count,
  //   };
  // }

  async verifyOTP(email, otp) {
    const [rows] = await db.execute(
      `SELECT id, otp, attempt_count
     FROM email_otps
     WHERE email = ?
     AND expiry > NOW()
     ORDER BY id DESC
     LIMIT 1`,
      [email],
    );

    const otpRecord = rows[0];
    if (!otpRecord) return null;

    const isMatch = await bcrypt.compare(otp.toString(), otpRecord.otp);
    if (!isMatch) return null;

    return { id: otpRecord.id, attempt_count: otpRecord.attempt_count };
  }

  async incrementOtpAttempts(email) {
    await db.execute(
      `UPDATE email_otps
     SET attempt_count = attempt_count + 1
     WHERE email = ?`,
      [email],
    );
  }

  async getOtpAttempts(email) {
    const [rows] = await db.execute(
      `SELECT attempt_count
     FROM email_otps
     WHERE email = ?
     ORDER BY id DESC
     LIMIT 1`,
      [email],
    );

    return rows[0];
  }

  async markOTPVerified(email) {
    await db.execute(
      `UPDATE email_otps
     SET is_verified = 1
     WHERE email = ?
     ORDER BY id DESC
     LIMIT 1`,
      [email],
    );
  }

  async checkOTPVerified(email) {
    const [rows] = await db.execute(
      `SELECT is_verified
     FROM email_otps
     WHERE email = ?
     ORDER BY id DESC
     LIMIT 1`,
      [email],
    );

    return rows[0]?.is_verified === 1;
  }

  async deleteOTP(email, conn) {
    await conn.execute(
      `DELETE FROM email_otps
     WHERE email = ?`,
      [email.toLowerCase()],
    );
  }

  async createCustomer(data, conn) {
    const { company_id, company_user_id, name, email, phone, password } = data;
    const normalizedPhone = phone ? phone : "";

    const [result] = await conn.execute(
      `INSERT INTO customer
     (
       company_id,
       company_user_id,
       name,
       email,
       phone,
       password,
       is_verified
     )
     VALUES (?,?, ?, ?, ?, ?, 1)`,
      [
        company_id,
        company_user_id,
        name,
        email ? email.toLowerCase() : null,
        normalizedPhone,
        password,
      ],
    );

    return result.insertId;
  }

  async findOrCreateCustomerForEmployee(employee, password, conn) {
    const [existingRows] = await conn.execute(
      `SELECT user_id, name, email, phone, company_user_id, status, is_verified
       FROM customer
       WHERE company_user_id = ?
       LIMIT 1
       FOR UPDATE`,
      [employee.id],
    );

    if (existingRows[0]) {
      await conn.execute(
        `UPDATE customer
         SET is_verified = 1
         WHERE user_id = ?`,
        [existingRows[0].user_id],
      );
      return { ...existingRows[0], is_verified: 1, created: false };
    }

    const userId = await this.createCustomer(
      {
        company_id: employee.company_id,
        company_user_id: employee.id,
        name: employee.name,
        email: employee.email,
        phone: employee.phone,
        password,
      },
      conn,
    );

    return {
      user_id: userId,
      name: employee.name,
      email: employee.email,
      phone: employee.phone,
      company_user_id: employee.id,
      status: 1,
      is_verified: 1,
      created: true,
    };
  }

  async getUserPassword(conn, userId) {
    const [rows] = await conn.execute(
      `SELECT password FROM customer WHERE user_id = ?`,
      [userId],
    );

    return rows[0];
  }

  // async updatePassword(conn, userId, hashedPassword) {
  //   await conn.execute(
  //     `UPDATE customer
  //      SET password = ?,
  //          token_version = COALESCE(token_version, 0) + 1
  //      WHERE user_id = ?`,
  //     [hashedPassword, userId],
  //   );
  // }

  async updatePassword(conn, userId, hashedPassword) {
    await conn.execute(
      `UPDATE customer
       SET password = ?
       WHERE user_id = ?`,
      [hashedPassword, userId],
    );
  }

  /* ======================================================
     LOGIN TRACKING
  ====================================================== */

  async updateLoginMeta(userId, ipAddress) {
    await db.execute(
      `UPDATE customer
       SET last_login_at = NOW(),
           last_login_ip = ?
       WHERE user_id = ?`,
      [ipAddress, userId],
    );
  }

  // Logout without a usable session: stop pushes to this one device only.
  async deactivateFcmTokenByValue(fcmToken) {
    const [result] = await db.execute(
      "UPDATE user_push_tokens SET is_active = 0, updated_at = NOW() WHERE fcm_token = ?",
      [fcmToken],
    ).catch((error) => {
      if (error.code !== "ER_NO_SUCH_TABLE") throw error;
      return [{ affectedRows: 0 }];
    });
    await db.execute("UPDATE customer SET fcm_token = NULL WHERE fcm_token = ?", [fcmToken]);
    return result.affectedRows;
  }

  // With fcmToken, only that device is signed out of pushes; other phones of
  // the same employee keep receiving. Without it (older app builds that do not
  // send their token on logout, and all_devices logout) every device is
  // deactivated. Returns how many active device rows were deactivated.
  async clearFcmToken(userId, fcmToken = null) {
    if (fcmToken) {
      const [result] = await db.execute(
        `UPDATE user_push_tokens SET is_active = 0, updated_at = NOW()
         WHERE user_id = ? AND fcm_token = ? AND is_active = 1`,
        [userId, fcmToken],
      ).catch((error) => {
        if (error.code !== "ER_NO_SUCH_TABLE") throw error;
        return [{ affectedRows: 0 }];
      });
      await db.execute(
        `UPDATE customer SET fcm_token = NULL WHERE user_id = ? AND fcm_token = ?`,
        [userId, fcmToken],
      );
      return result.affectedRows;
    }

    const [result] = await db.execute(
      `UPDATE user_push_tokens SET is_active = 0, updated_at = NOW() WHERE user_id = ? AND is_active = 1`,
      [userId],
    ).catch((error) => {
      if (error.code !== "ER_NO_SUCH_TABLE") throw error;
      return [{ affectedRows: 0 }];
    });
    await db.execute(
      `UPDATE customer
     SET fcm_token = NULL
     WHERE user_id = ?`,
      [userId],
    );
    return result.affectedRows;
  }

  // async incrementTokenVersion(userId) {
  //   await db.execute(
  //     `UPDATE customer
  //      SET token_version = COALESCE(token_version, 0) + 1
  //      WHERE user_id = ?`,
  //     [userId],
  //   );
  // }

  /**
   * firebaseProjectId comes from the app's own Firebase config and has been
   * checked against the known project ids. Without it (older app builds) the
   * project stays unknown: never assumed to be the new project.
   */
  async updateFcmToken(userId, fcmToken, devicePlatform = null, firebaseProjectId = null) {
    const upsert = (withProject) => db.execute(
      `INSERT INTO user_push_tokens
       (user_id, fcm_token, platform, is_active, last_seen_at${withProject ? ", firebase_project_id" : ""})
       VALUES (?, ?, ?, 1, NOW()${withProject ? ", ?" : ""})
       ON DUPLICATE KEY UPDATE
         user_id = VALUES(user_id),
         platform = COALESCE(VALUES(platform), platform),
         ${withProject ? "firebase_project_id = COALESCE(VALUES(firebase_project_id), firebase_project_id)," : ""}
         is_active = 1,
         last_seen_at = NOW(),
         updated_at = NOW()`,
      withProject ? [userId, fcmToken, devicePlatform, firebaseProjectId] : [userId, fcmToken, devicePlatform],
    );
    await upsert(true).catch(async (error) => {
      if (error.code === "ER_BAD_FIELD_ERROR") return upsert(false); // column not migrated yet
      if (error.code !== "ER_NO_SUCH_TABLE") throw error;
      return null;
    }).catch((error) => {
      if (error.code !== "ER_NO_SUCH_TABLE") throw error;
    });

    // A phone that changes hands keeps its FCM token. Drop it from any other
    // employee's legacy column so their notifications stop reaching this device.
    await db.execute(
      `UPDATE customer SET fcm_token = NULL WHERE fcm_token = ? AND user_id <> ?`,
      [fcmToken, userId],
    );

    await db.execute(
      `UPDATE customer
     SET fcm_token = ?,
         device_platform = COALESCE(?, device_platform)
     WHERE user_id = ?`,
      [fcmToken, devicePlatform, userId],
    );
  }

  // Customer Info
  async getUserInfo(userId) {
    const [[user]] = await db.execute(
      `
    SELECT 
      cu.user_id,
      cu.name,
      cu.email,
      cu.phone,
      cu.user_image,
      cu.created_at,
      cu.updated_at,

      cw.balance AS reward_points,

      comp.company_name,
      comp.company_logo,
      comp.updated_at AS company_updated_at,

      cu_emp.date_of_joining,
      cu_emp.company_id,
      cu_emp.role,
      cu_emp.dob,
      cu_emp.department,

      ca.address_id,
      ca.address_type,
      ca.address1,
      ca.address2,
      ca.city,
      ca.zipcode,
      ca.landmark,

      s.state_name,
      c.country_name

    FROM customer cu

    LEFT JOIN customer_wallet cw
    ON cu.user_id = cw.user_id

    LEFT JOIN company_users cu_emp
    ON cu.company_user_id = cu_emp.id

    LEFT JOIN companies comp
    ON cu_emp.company_id = comp.company_id

    LEFT JOIN customer_addresses ca
      ON cu.user_id = ca.user_id
      AND ca.is_default = 1
      AND ca.status = 1

    LEFT JOIN states s
      ON ca.state_id = s.state_id

    LEFT JOIN countries c
      ON ca.country_id = c.country_id

    WHERE cu.user_id = ?
      AND cu.status = 1

    LIMIT 1
    `,
      [userId],
    );

    if (!user) return null;

    return {
      userId: user.user_id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      userImage: getPublicUrl(user.user_image, user.updated_at),
      created_at: user.created_at,
      rewardPoints: user.reward_points ?? 0,

      company: user.company_id
        ? {
            name: user.company_name,
            logo: getPublicUrl(user.company_logo, user.company_updated_at),
          }
        : null,

      employeeInfo: user.company_id
        ? {
            dateOfJoining: user.date_of_joining,
            role: user.role,
            date_of_birth: user.dob,
            department: user.department,
          }
        : null,

      defaultAddress: user.address_id
        ? {
            addressId: user.address_id,
            type: user.address_type,
            line1: user.address1,
            line2: user.address2,
            city: user.city,
            state: user.state_name,
            country: user.country_name,
            zipcode: user.zipcode,
            landmark: user.landmark,
          }
        : null,
    };
  }

  // Get all company birthdays (both today and upcoming) - Strictly scoped to user's company only
  async getCompanyBirthdays(userId) {
    // 1. Identify logged-in customer's exact company_id
    const [[loggedUser]] = await db.execute(
      `

      SELECT 
        c.user_id,
        c.company_user_id,
        COALESCE(cu.company_id, (
          SELECT cu2.company_id 
          FROM company_users cu2 
          WHERE LOWER(TRIM(cu2.email)) = LOWER(TRIM(c.email)) 
          LIMIT 1
        )) AS company_id,
        comp.company_name
      FROM customer c
      LEFT JOIN company_users cu ON cu.id = c.company_user_id
      LEFT JOIN companies comp ON comp.company_id = cu.company_id
      WHERE c.user_id = ?
      LIMIT 1
      `,
      [userId],
    );

    const companyId = loggedUser?.company_id;
    if (!companyId) {
      return {
        companyId: null,
        companyName: null,
        today: [],
        upcoming: [],
        all: [],
        todayCount: 0,
        upcomingCount: 0,
      };
    }

    // 2. Fetch ALL active employees strictly belonging to this user's company ONLY
    const [rows] = await db.execute(
      `
      SELECT
        cu.id AS employee_id,
        cu.company_id,
        comp.company_name,
        cu.name,
        cu.email,
        cu.contact AS phone,
        cu.department,
        cu.role,
        cu.dob,
        c.user_id AS recipient_user_id,
        c.user_image,
        c.updated_at AS user_image_updated_at
      FROM company_users cu
      INNER JOIN companies comp 
        ON comp.company_id = cu.company_id 
       AND comp.status = 1
      LEFT JOIN customer c 
        ON c.company_user_id = cu.id
      WHERE cu.company_id = ?
        AND cu.status = 1
      ORDER BY cu.name ASC
      `,
      [companyId],
    );

    const now = new Date();
    const currentMonth = now.getMonth() + 1; // 1-12
    const currentDay = now.getDate(); // 1-31
    const currentYear = now.getFullYear();

    const monthNames = [
      "Jan", "Feb", "Mar", "Apr", "May", "Jun",
      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
    ];

    const parsedList = [];
    const seen = new Set();

    for (const emp of rows) {
      if (seen.has(emp.employee_id)) continue;
      seen.add(emp.employee_id);

      let isToday = false;
      let daysUntil = 999;
      let dateStr = "Upcoming";

      if (emp.dob) {
        const str = String(emp.dob).trim();
        const match = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
        let m = 0;
        let d = 0;
        if (match) {
          m = parseInt(match[2], 10);
          d = parseInt(match[3], 10);
        } else {
          const parsed = new Date(str);
          if (!isNaN(parsed.getTime())) {
            m = parsed.getMonth() + 1;
            d = parsed.getDate();
          }
        }

        if (m && d) {
          isToday = (m === currentMonth && d === currentDay);
          if (isToday) {
            daysUntil = 0;
            dateStr = "Birthday today";
          } else {
            let nextBday = new Date(currentYear, m - 1, d);
            if (nextBday < now && (nextBday.toDateString() !== now.toDateString())) {
              nextBday = new Date(currentYear + 1, m - 1, d);
            }
            daysUntil = Math.max(1, Math.ceil((nextBday.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
            dateStr = `${monthNames[m - 1]} ${d}`;
          }
        }
      }

      parsedList.push({
        id: String(emp.employee_id),
        employeeId: emp.employee_id,
        userId: emp.recipient_user_id || null,
        companyId: emp.company_id,
        companyName: emp.company_name,
        name: emp.name,
        email: emp.email,
        phone: emp.phone,
        department: emp.department || "Team Member",
        role: emp.role || emp.department || "Colleague",
        dob: emp.dob,
        isToday,
        daysUntil,
        dateStr,
        avatar: emp.user_image ? getPublicUrl(emp.user_image, emp.user_image_updated_at) : null,
        image: emp.user_image ? getPublicUrl(emp.user_image, emp.user_image_updated_at) : null,
      });
    }

    parsedList.sort((a, b) => {
      if (a.isToday && !b.isToday) return -1;
      if (!a.isToday && b.isToday) return 1;
      return a.daysUntil - b.daysUntil;
    });

    const today = parsedList.filter((x) => x.isToday);
    const upcoming = parsedList.filter((x) => !x.isToday);

    return {
      companyId,
      companyName: loggedUser?.company_name || null,
      today,
      upcoming,
      all: parsedList,
      todayCount: today.length,
      upcomingCount: upcoming.length,
    };
  }

  // Get employee birthday (today only - backward compatible)
  async getTodayBirthdayEmployees(userId) {
    try {
      const bdays = await this.getCompanyBirthdays(userId);
      return bdays.today;
    } catch {
      return [];
    }

  }

  // Delete Customer — soft delete only. The account and its cart/wishlist/
  // addresses/notifications are kept for a 30-day grace period so the user
  // can get everything back by simply logging in again (see
  // reactivateIfWithinGracePeriod below). If they don't return in time,
  // accountPurgeCron.js removes the account and its data for good.
  async deleteCustomerAccount(userId) {
    await db.execute(
      `UPDATE customer
       SET status = 0, deleted_at = NOW()
       WHERE user_id = ?`,
      [userId],
    );
  }

  // Undo a soft delete if the account is still inside its 30-day grace
  // period. Returns true when the account was reactivated. Callers must
  // only invoke this after verifying the caller's credentials — reactivation
  // reverses an account deletion and must never be reachable by someone who
  // only knows the account's email/phone.
  async reactivateIfWithinGracePeriod(userId, deletedAt) {
    if (!deletedAt) return false;

    const graceMs = 30 * 24 * 60 * 60 * 1000; // keep in sync with accountPurgeCron.js
    if (Date.now() - new Date(deletedAt).getTime() > graceMs) return false;

    await db.execute(
      `UPDATE customer
       SET status = 1, deleted_at = NULL
       WHERE user_id = ?`,
      [userId],
    );
    return true;
  }

  // Get profile for update
  async getProfile(conn, userId) {
    const [rows] = await conn.execute(
      `SELECT user_id, phone, user_image
     FROM customer
     WHERE user_id = ?`,
      [userId],
    );

    return rows[0];
  }

  // update profile
  async updateProfile(conn, userId, data) {
    await conn.execute(
      `UPDATE customer
     SET phone = ?, user_image = ?
     WHERE user_id = ?`,
      [data.phone, data.user_image, userId],
    );
  }

  /* ======================================================
     DEVICE CHANGE VERIFICATION
  ====================================================== */

  // First time we ever see a device_id for this account: trust it silently,
  // nothing to compare against yet.
  async bootstrapDevice(userId, deviceId, deviceName) {
    await db.execute(
      `UPDATE customer SET device_id = ?, device_name = ? WHERE user_id = ?`,
      [deviceId, deviceName || null, userId],
    );
  }

  // Called once the user approves a device-change request.
  async approveDevice(userId, deviceId, deviceName) {
    await db.execute(
      `UPDATE customer SET device_id = ?, device_name = ? WHERE user_id = ?`,
      [deviceId, deviceName || null, userId],
    );
  }

  async createDeviceChangeRequest({
    userId,
    tokenHash,
    deviceId,
    deviceName,
    ipAddress,
    userAgent,
    expiresAt,
  }) {
    const [result] = await db.execute(
      `INSERT INTO device_change_requests
       (user_id, token_hash, new_device_id, new_device_name, ip_address, user_agent, status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [userId, tokenHash, deviceId, deviceName || null, ipAddress || null, userAgent || null, expiresAt],
    );
    return result.insertId;
  }

  async findPendingDeviceChangeRequest(userId, deviceId) {
    const [rows] = await db.execute(
      `SELECT id, token_hash, expires_at
       FROM device_change_requests
       WHERE user_id = ? AND new_device_id = ? AND status = 'pending' AND expires_at > NOW()
       ORDER BY id DESC
       LIMIT 1`,
      [userId, deviceId],
    );
    return rows[0];
  }

  async findDeviceChangeRequestByTokenHash(tokenHash) {
    const [rows] = await db.execute(
      `SELECT dcr.id, dcr.user_id, dcr.status, dcr.expires_at, dcr.new_device_id, dcr.new_device_name,
              c.email, c.name
       FROM device_change_requests dcr
       JOIN customer c ON c.user_id = dcr.user_id
       WHERE dcr.token_hash = ?
       LIMIT 1`,
      [tokenHash],
    );
    return rows[0];
  }

  async decideDeviceChangeRequest(id, status) {
    await db.execute(
      `UPDATE device_change_requests SET status = ?, decided_at = NOW() WHERE id = ?`,
      [status, id],
    );
  }
}

module.exports = new authModel();