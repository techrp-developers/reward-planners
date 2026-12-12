const db = require("../../../config/database");
const { startOfDayUtc } = require("../utils/campaignSchedule");
const { unsetConsentValue } = require("../utils/notificationConsentConfig");

const CONSENT_FIELDS = ["marketing_enabled", "engagement_enabled"];

// Append consent changes; a missing audit table must not block the save.
async function writeConsentAudit(conn, userId, changes, disclosureVersion = null) {
  try {
    await conn.query(
      `INSERT INTO notification_preference_audit (user_id, field, old_value, new_value, source, disclosure_version)
       VALUES ${changes.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}`,
      changes.flatMap(([field, oldValue, newValue, source]) => [userId, field, oldValue, newValue, source, disclosureVersion]),
    );
  } catch (error) {
    if (error.code !== "ER_NO_SUCH_TABLE") throw error;
    console.warn("[Notification preferences] Consent audit skipped: apply migration 20261211_04_notification_preference_audit.sql");
  }
}

// Templates change rarely and are read on every templated send. A short cache
// keeps admin edits visible within a minute without a query per notification.
const CACHE_TTL_MS = 60 * 1000;
const cache = new Map();

class NotificationTemplateModel {
  async findByKey(templateKey) {
    const cached = cache.get(templateKey);
    if (cached && cached.expiresAt > Date.now()) return cached.row;

    const [[row]] = await db.execute(
      `
      SELECT template_id, template_key, module, notification_type, priority,
             title_en, body_en, title_mr, body_mr, title_hi, body_hi,
             deep_link_pattern, localization_status, is_enabled
      FROM notification_templates
      WHERE template_key = ?
      LIMIT 1
      `,
      [templateKey],
    );

    cache.set(templateKey, { row: row || null, expiresAt: Date.now() + CACHE_TTL_MS });
    return row || null;
  }

  clearCache() {
    cache.clear();
  }

  /**
   * Marketing/engagement eligibility. Returns null when the
   * notification_preferences table (migrations/20261026_03) is not applied.
   * A missing row is flagged `missing`: English, marketing/engagement on
   * (opt-out model).
   */
  async getPreferences(userId) {
    try {
      const [[row]] = await db.execute(
        `
        SELECT language, marketing_enabled, engagement_enabled,
               quiet_hours_start, quiet_hours_end
        FROM notification_preferences
        WHERE user_id = ?
        LIMIT 1
        `,
        [userId],
      );
      if (row) return row;
      // No stored row: ON under the opt-out model, OFF when
      // NOTIFICATION_MISSING_PREFERENCES=blocked.
      const unset = unsetConsentValue();
      return { language: null, marketing_enabled: unset, engagement_enabled: unset, missing: true };
    } catch (error) {
      if (error.code === "ER_NO_SUCH_TABLE") return null;
      throw error;
    }
  }

  /**
   * Upsert only the provided fields; an existing row keeps every field not in
   * `update`. A first save creates the row with each consent field the
   * employee did not send set to its unset value: ON under the opt-out model
   * (choosing a language is not an opt-out), OFF when
   * NOTIFICATION_MISSING_PREFERENCES=blocked (choosing a language or quiet
   * hours is not consent either).
   *
   * Every consent change is written to notification_preference_audit in the
   * same transaction: source "app" for a switch the employee sent, and
   * "first_save" for a switch stored with its unset value because the row was
   * created by another setting. `audit.disclosureVersion` is the consent
   * wording version the app displayed. Without the audit table (migration
   * 20261211_04 not applied) the save still succeeds and a warning is logged.
   */
  async savePreferences(userId, update, audit = {}) {
    const columns = Object.keys(update);
    const unset = unsetConsentValue();
    const insert = {
      language: "en",
      marketing_enabled: unset,
      engagement_enabled: unset,
      quiet_hours_start: null,
      quiet_hours_end: null,
      ...update,
    };
    const insertColumns = Object.keys(insert);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [[before]] = await conn.execute(
        "SELECT marketing_enabled, engagement_enabled FROM notification_preferences WHERE user_id = ? FOR UPDATE",
        [userId],
      );
      await conn.execute(
        `INSERT INTO notification_preferences (user_id, ${insertColumns.join(", ")})
         VALUES (?, ${insertColumns.map(() => "?").join(", ")})
         ON DUPLICATE KEY UPDATE ${columns.map((column) => `${column} = VALUES(${column})`).join(", ")}`,
        [userId, ...insertColumns.map((column) => insert[column])],
      );

      const changes = [];
      for (const field of CONSENT_FIELDS) {
        const oldValue = before ? Number(before[field]) : null;
        if (field in update) {
          if (oldValue !== update[field]) changes.push([field, oldValue, update[field], "app"]);
        } else if (!before) {
          changes.push([field, null, insert[field], "first_save"]);
        }
      }
      if (changes.length) await writeConsentAudit(conn, userId, changes, audit.disclosureVersion);
      await conn.commit();
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    } finally {
      conn.release();
    }
  }

  /**
   * Notifications of `categories` the employee received since `sinceUtc`
   * (local midnight in the employee timezone, converted to UTC). created_at
   * is in the MySQL session zone, so it is converted before comparing.
   */
  async countCategoryToday(userId, categories, { sinceUtc, excludeNotificationId = null }) {
    const since = sinceUtc instanceof Date ? sinceUtc.toISOString().slice(0, 19).replace("T", " ") : sinceUtc;
    const [[row]] = await db.query(
      `
      SELECT COUNT(*) AS total
      FROM notifications
      WHERE user_id = ?
        AND CONVERT_TZ(created_at, @@session.time_zone, '+00:00') >= ?
        AND JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.category')) IN (?)
        AND notification_id <> ?
      `,
      [userId, since, categories, excludeNotificationId || 0],
    );
    return Number(row?.total || 0);
  }

  /** Back-compatible wrapper: marketing + engagement received today. */
  async countPromotionalToday(userId, excludeNotificationId = null) {
    return this.countCategoryToday(userId, ["marketing", "engagement"], { sinceUtc: startOfDayUtc(), excludeNotificationId });
  }
}

module.exports = new NotificationTemplateModel();
