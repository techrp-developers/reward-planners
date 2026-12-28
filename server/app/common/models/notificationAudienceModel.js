const db = require("../../../config/database");
const { missingPreferencesMode } = require("../utils/notificationConsentConfig");

// SQL for "consented to <column>". Opt-out model: no preference row counts as
// on; NOTIFICATION_MISSING_PREFERENCES=blocked: only a stored 1 counts.
function consentSql(column) {
  return missingPreferencesMode() === "blocked"
    ? `(np.user_id IS NOT NULL AND np.${column} = 1)`
    : `(np.user_id IS NULL OR np.${column} = 1)`;
}

// Development/test recipients for "Send Test" and test-only campaigns. An
// explicit allow-list keeps test sends from ever reaching real employees.
function getTestUserIds(env = process.env) {
  return [...new Set(String(env.NOTIFICATION_TEST_USER_IDS || "")
    .split(",").map((value) => Number(value.trim()))
    .filter((id) => Number.isSafeInteger(id) && id > 0))];
}

// notifications.send_all_companies for specific RMs. Explicit allow-list:
// tenant boundaries are never ignored implicitly.
function getGlobalRmSenderIds(env = process.env) {
  return new Set(String(env.NOTIFICATION_RM_GLOBAL_SENDER_IDS || "")
    .split(",").map((value) => Number(value.trim())).filter((id) => Number.isSafeInteger(id) && id > 0));
}

class NotificationAudienceModel {
  /**
   * Company scope for a dashboard user, from verified data only:
   * rm -> rm_company_assignments rows (none if the table has
   * not been created), or global for NOTIFICATION_RM_GLOBAL_SENDER_IDS.
   * Marketing managers use marketing_company_access. Every other role, admin included, has no scope.
   */
  async getScope(user) {
    if (user?.role === "marketing_manager") {
      const [rows] = await db.execute(
        "SELECT a.company_id FROM marketing_company_access a JOIN companies c ON c.company_id=a.company_id AND c.status=1 WHERE a.user_id=?",
        [user.user_id],
      );
      return { role: user.role, global: false, companyIds: rows.map(row => Number(row.company_id)), assignmentsAvailable: true };
    }
    if (user?.role !== "rm") {
      return { role: user?.role || null, global: false, companyIds: [], assignmentsAvailable: false };
    }
    if (getGlobalRmSenderIds().has(Number(user.user_id))) {
      return { role: "rm", global: true, companyIds: [], assignmentsAvailable: true };
    }

    try {
      // Only active companies count: deactivating a company also ends RM access.
      const [rows] = await db.execute(
        `SELECT a.company_id FROM rm_company_assignments a
         INNER JOIN companies co ON co.company_id = a.company_id AND co.status = 1
         WHERE a.rm_user_id = ?`,
        [user.user_id],
      );
      return { role: "rm", global: false, companyIds: rows.map((row) => Number(row.company_id)), assignmentsAvailable: true };
    } catch (error) {
      if (error.code !== "ER_NO_SUCH_TABLE") throw error;
      return { role: "rm", global: false, companyIds: [], assignmentsAvailable: false };
    }
  }

  /** SQL fragment + params restricting customer alias `c` to the scope. */
  scopeFilter(scope, alias = "c") {
    if (scope.global) return { sql: "1 = 1", params: [] };
    if (!scope.companyIds.length) return { sql: "1 = 0", params: [] };
    return { sql: `${alias}.company_id IN (${scope.companyIds.map(() => "?").join(",")})`, params: [...scope.companyIds] };
  }

  /**
   * WHERE clause selecting the campaign audience among active employees.
   * Callers must have run checkAudiencePermission first; this still applies
   * the scope so a forged filter can never widen the audience.
   */
  audienceWhere(audienceType, filter, scope) {
    const where = ["c.status = 1", "c.deleted_at IS NULL"];
    const params = [];
    const inList = (column, ids) => {
      where.push(ids.length ? `${column} IN (${ids.map(() => "?").join(",")})` : "1 = 0");
      params.push(...ids);
    };

    if (audienceType === "test") {
      inList("c.user_id", getTestUserIds());
      return { sql: where.join(" AND "), params };
    }

    if (audienceType !== "all_companies") {
      const scoped = this.scopeFilter(scope);
      where.push(scoped.sql);
      params.push(...scoped.params);
    }

    if (audienceType === "individual" || audienceType === "selected") inList("c.user_id", filter.user_ids || []);
    if (audienceType === "company") inList("c.company_id", filter.company_ids || []);
    if (audienceType === "module_users") {
      if (filter.company_ids?.length) inList("c.company_id", filter.company_ids);
      where.push(`EXISTS (
        SELECT 1 FROM notifications mn
        WHERE mn.user_id = c.user_id AND mn.module = ? AND mn.created_at >= DATE_SUB(NOW(), INTERVAL 90 DAY)
      )`);
      params.push(filter.module);
    }
    if (audienceType === "all_companies" && !scope.global) where.push("1 = 0");

    // Optional narrowing by the employee record's department / designation
    // (company_users.department / company_users.role). Never widens the audience.
    const departments = (filter.departments || []).filter(Boolean);
    const designations = (filter.designations || []).filter(Boolean);
    if (departments.length || designations.length) {
      const parts = ["cu.id = c.company_user_id", "cu.company_id = c.company_id", "cu.status = 1"];
      if (departments.length) { parts.push(`TRIM(cu.department) IN (${departments.map(() => "?").join(",")})`); params.push(...departments); }
      if (designations.length) { parts.push(`TRIM(cu.role) IN (${designations.map(() => "?").join(",")})`); params.push(...designations); }
      where.push(`EXISTS (SELECT 1 FROM company_users cu WHERE ${parts.join(" AND ")})`);
    }

    return { sql: where.join(" AND "), params };
  }

  /** Counts only; no employee data leaves this method. */
  // Cache a distribution per audience for bulk previews, without returning employee records.
  async bulkPreferences(audienceType, filter, scope) {
    const { sql, params } = this.audienceWhere(audienceType, filter, scope);
    const [rows] = await db.query(
      `SELECT (np.user_id IS NULL) AS missing, np.marketing_enabled, np.engagement_enabled,
              np.quiet_hours_start, np.quiet_hours_end, COUNT(*) AS employees
       FROM customer c LEFT JOIN notification_preferences np ON np.user_id = c.user_id
       WHERE ${sql}
       GROUP BY (np.user_id IS NULL), np.marketing_enabled, np.engagement_enabled,
                np.quiet_hours_start, np.quiet_hours_end`, params);
    return rows;
  }

  async preview(audienceType, filter, scope) {
    const { sql, params } = this.audienceWhere(audienceType, filter, scope);
    const [[row]] = await db.query(
      `
      SELECT
        COUNT(*) AS total,
        SUM(COALESCE(np.language, 'en') = 'en') AS lang_en,
        SUM(np.language = 'hi') AS lang_hi,
        SUM(np.language = 'mr') AS lang_mr,
        SUM(${consentSql("marketing_enabled")}) AS marketing_consented,
        SUM(${consentSql("engagement_enabled")}) AS engagement_consented,
        SUM(np.user_id IS NULL) AS no_preference_record,
        SUM(EXISTS (
          SELECT 1 FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1
        ) OR (c.fcm_token IS NOT NULL AND c.fcm_token <> '')) AS with_device
      FROM customer c
      LEFT JOIN notification_preferences np ON np.user_id = c.user_id
      WHERE ${sql}
      `,
      params,
    );
    const n = (value) => Number(value || 0);
    return {
      total: n(row.total),
      withDevice: n(row.with_device),
      languages: { en: n(row.lang_en), hi: n(row.lang_hi), mr: n(row.lang_mr) },
      marketingConsented: n(row.marketing_consented),
      engagementConsented: n(row.engagement_consented),
      noPreferenceRecord: n(row.no_preference_record),
    };
  }

  /**
   * Who could actually receive a push in this category right now, as counts
   * only. Quiet hours and the daily limit depend on the send moment and are
   * applied per recipient by the worker. `projectIds` are the Firebase
   * projects the server can send to; tokens of unknown project are reported
   * separately because they usually belong to an older app build.
   */
  async deliveryReadiness(audienceType, filter, scope, category, projectIds = [], { dailyCap = null, sinceUtc = null } = {}) {
    const { sql, params } = this.audienceWhere(audienceType, filter, scope);
    // The worker skips anyone who already received the daily limit for this
    // category today (daily_cap_reached). Counted the same way here
    // (notificationTemplateModel.countCategoryToday), so the preview does not
    // promise recipients the worker will skip. Only when the caller asks.
    const capped = dailyCap != null && sinceUtc
      ? `(SELECT COUNT(*) FROM notifications n WHERE n.user_id = c.user_id
           AND CONVERT_TZ(n.created_at, @@session.time_zone, '+00:00') >= ?
           AND JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.category')) IN (?)) >= ?`
      : null;
    const capCategories = category === "announcement" ? ["announcement"] : ["marketing", "engagement"];
    const capParams = capped ? [sinceUtc, capCategories, dailyCap] : [];
    const needsConsent = category === "marketing" || category === "engagement";
    const consentColumn = category === "engagement" ? "engagement_enabled" : "marketing_enabled";
    const consented = needsConsent ? consentSql(consentColumn) : "1 = 1";
    const projects = projectIds.length ? projectIds : [""];
    const [[row]] = await db.query(
      `
      SELECT
        COUNT(*) AS candidates,
        SUM(${consented}) AS consented,
        SUM(np.user_id IS NULL) AS no_preference_record,
        SUM(np.user_id IS NOT NULL AND np.${consentColumn} = 0) AS opted_out,
        SUM(EXISTS (
          SELECT 1 FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1
            AND upt.firebase_project_id IN (${projects.map(() => "?").join(",")})
        )) AS with_device,
        SUM(${consented} AND EXISTS (
          SELECT 1 FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1
            AND upt.firebase_project_id IN (${projects.map(() => "?").join(",")})
        )) AS reachable,
        SUM(${consented} AND EXISTS (
          SELECT 1 FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1 AND upt.firebase_project_id IS NULL
        )) AS unknown_project_devices,
        -- One FCM send per active current-project device of each eligible employee.
        SUM(CASE WHEN ${consented} THEN (
          SELECT COUNT(*) FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1
            AND upt.firebase_project_id IN (${projects.map(() => "?").join(",")})
        ) ELSE 0 END) AS expected_device_attempts,
        -- Eligible, but registered only on an older Firebase project: they
        -- need the updated app; old-project tokens are never sent through the
        -- current project.
        SUM(${consented} AND NOT EXISTS (
          SELECT 1 FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1
            AND upt.firebase_project_id IN (${projects.map(() => "?").join(",")})
        ) AND EXISTS (
          SELECT 1 FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1
            AND upt.firebase_project_id IS NOT NULL AND upt.firebase_project_id NOT IN (${projects.map(() => "?").join(",")})
        )) AS other_project_only
        ${capped ? `,
        SUM(${consented} AND ${capped}) AS capped_today,
        SUM(${consented} AND NOT ${capped} AND EXISTS (
          SELECT 1 FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1
            AND upt.firebase_project_id IN (${projects.map(() => "?").join(",")})
        )) AS reachable_after_cap` : ""}
      FROM customer c
      LEFT JOIN notification_preferences np ON np.user_id = c.user_id
      WHERE ${sql}
      `,
      [...projects, ...projects, ...projects, ...projects, ...projects, ...(capped ? [...capParams, ...capParams, ...projects] : []), ...params],
    );
    const n = (value) => Number(value || 0);
    return {
      candidates: n(row.candidates),
      withDevice: n(row.with_device),
      consented: n(row.consented),
      noPreferenceRecord: needsConsent ? n(row.no_preference_record) : 0,
      optedOut: needsConsent ? n(row.opted_out) : 0,
      reachable: n(row.reachable),
      unknownProjectDevices: n(row.unknown_project_devices),
      // Eligible employees with no current-project device (nothing can be sent).
      unreachable: n(row.consented) - n(row.reachable),
      expectedDeviceAttempts: n(row.expected_device_attempts),
      otherProjectOnly: n(row.other_project_only),
      // How employees without a saved choice are treated (opted_in | blocked).
      missingPreferences: needsConsent ? missingPreferencesMode() : null,
      // Eligible employees already at today's limit, and who is still reachable (null = not computed).
      cappedToday: capped ? n(row.capped_today) : null,
      reachableAfterCap: capped ? n(row.reachable_after_cap) : null,
    };
  }

  /** Recipients with their stored language, for queue materialisation. */
  async listRecipients(audienceType, filter, scope) {
    const { sql, params } = this.audienceWhere(audienceType, filter, scope);
    const [rows] = await db.query(
      `
      SELECT c.user_id, COALESCE(np.language, 'en') AS language
      FROM customer c
      LEFT JOIN notification_preferences np ON np.user_id = c.user_id
      WHERE ${sql}
      ORDER BY c.user_id
      `,
      params,
    );
    return rows;
  }

  async listCompanies(scope) {
    const scoped = this.scopeFilter(scope, "co");
    const [rows] = await db.query(
      `
      SELECT co.company_id, co.company_name,
             COUNT(c.user_id) AS active_employees
      FROM companies co
      LEFT JOIN customer c ON c.company_id = co.company_id AND c.status = 1 AND c.deleted_at IS NULL
      WHERE co.status = 1 AND ${scoped.sql}
      GROUP BY co.company_id, co.company_name
      ORDER BY co.company_name
      `,
      scoped.params,
    );
    return rows.map((row) => ({ ...row, active_employees: Number(row.active_employees || 0) }));
  }

  /**
   * Company / department / designation combinations among active employees in
   * the scope, with counts: the Excel dropdowns and the import check use them.
   */
  async audienceOptions(scope) {
    const scoped = this.scopeFilter(scope);
    const [rows] = await db.query(
      `
      SELECT c.company_id, co.company_name,
             NULLIF(TRIM(cu.department), '') AS department, NULLIF(TRIM(cu.role), '') AS designation,
             COUNT(*) AS employees
      FROM customer c
      INNER JOIN companies co ON co.company_id = c.company_id AND co.status = 1
      INNER JOIN company_users cu ON cu.id = c.company_user_id AND cu.company_id = c.company_id AND cu.status = 1
      WHERE c.status = 1 AND c.deleted_at IS NULL AND ${scoped.sql}
      GROUP BY c.company_id, co.company_name, NULLIF(TRIM(cu.department), ''), NULLIF(TRIM(cu.role), '')
      ORDER BY co.company_name, department, designation
      `,
      scoped.params,
    );
    return rows.map((row) => ({ ...row, company_id: Number(row.company_id), employees: Number(row.employees || 0) }));
  }

  async searchEmployees(scope, { search = "", companyId = null, limit = 25 } = {}) {
    const scoped = this.scopeFilter(scope);
    const where = ["c.status = 1", "c.deleted_at IS NULL", scoped.sql];
    const params = [...scoped.params];
    if (companyId) { where.push("c.company_id = ?"); params.push(companyId); }
    if (search) {
      where.push("(c.name LIKE ? OR c.email LIKE ?)");
      params.push(`%${search}%`, `%${search}%`);
    }
    const [rows] = await db.query(
      `
      SELECT c.user_id, c.name, c.email, c.company_id, co.company_name
      FROM customer c
      LEFT JOIN companies co ON co.company_id = c.company_id
      WHERE ${where.join(" AND ")}
      ORDER BY c.name
      LIMIT ?
      `,
      [...params, Math.min(Number(limit) || 25, 50)],
    );
    return rows;
  }

  async getTestUsers() {
    const ids = getTestUserIds();
    if (!ids.length) return [];
    const [rows] = await db.query(
      `
      SELECT c.user_id, c.name, c.company_id, COALESCE(np.language, 'en') AS language,
             EXISTS (SELECT 1 FROM user_push_tokens upt WHERE upt.user_id = c.user_id AND upt.is_active = 1) AS has_device
      FROM customer c
      LEFT JOIN notification_preferences np ON np.user_id = c.user_id
      WHERE c.user_id IN (${ids.map(() => "?").join(",")}) AND c.status = 1 AND c.deleted_at IS NULL
      `,
      ids,
    );
    return rows.map((row) => ({ ...row, has_device: Boolean(row.has_device) }));
  }
}

module.exports = new NotificationAudienceModel();
module.exports.getTestUserIds = getTestUserIds;
