const db = require("../../../config/database");
const { INBOX_CATEGORIES, inboxCategory, inboxCategorySql } = require("../utils/notificationInboxCategory");

function toDbValue(value) {
  return value === undefined ? null : value;
}

function parseMetadata(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function normalizeLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 50;
  return Math.min(parsed, 100);
}

class NotificationModel {
  /* ================================
     CREATE NOTIFICATION
  ================================= */
  async create(data) {
    const {
      userId,
      user_id,
      module,
      type,
      title,
      message,
      icon,
      reference_type,
      reference_id,
      action_url,
      metadata,
      priority,
      idempotency_key,
      screen,
    } = data;

    const notificationUserId = userId ?? user_id;

    if (!notificationUserId || !module || !type || !title || !message) {
      console.error("[NOTIFICATION] Missing required fields:", {
        userId: notificationUserId,
        module,
        type,
        title,
        message,
      });
      return null;
    }

    const storedMetadata = screen
      ? { ...(metadata && typeof metadata === "object" ? metadata : {}), screen }
      : metadata;

    const values = [
      notificationUserId,
      module,
      type,
      title,
      message,
      toDbValue(icon) || null,
      toDbValue(reference_type) || "none",
      reference_id == null ? null : String(reference_id),
      toDbValue(action_url) || null,
      storedMetadata == null ? null : JSON.stringify(storedMetadata),
      toDbValue(priority) || "normal",
    ];

    if (idempotency_key) {
      const key = String(idempotency_key).slice(0, 191);
      try {
        // A plain INSERT: the unique key rejects a repeat with ER_DUP_ENTRY.
        // (ON DUPLICATE KEY UPDATE cannot tell an insert from a repeat here:
        // mysql2 connects with CLIENT_FOUND_ROWS, so both report
        // affectedRows = 1 and a repeat would be pushed again.)
        const [result] = await db.execute(
          `
          INSERT INTO notifications
          (user_id, module, type, title, message, icon, reference_type,
           reference_id, action_url, metadata, priority, idempotency_key)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [...values, key],
        );
        return { notificationId: result.insertId, created: true };
      } catch (error) {
        if (error.code === "ER_DUP_ENTRY" && /idempotency/i.test(String(error.message))) {
          const [[existing]] = await db.execute(
            "SELECT notification_id FROM notifications WHERE idempotency_key = ? LIMIT 1",
            [key],
          );
          return { notificationId: existing ? existing.notification_id : null, created: false };
        }
        // Keep deployments backward-compatible while the additive migration is
        // being rolled out. Idempotency becomes active as soon as it is applied.
        if (error.code !== "ER_BAD_FIELD_ERROR") throw error;
      }
    }

    const [result] = await db.execute(
      `
      INSERT INTO notifications
      (
        user_id,
        module,
        type,
        title,
        message,
        icon,
        reference_type,
        reference_id,
        action_url,
        metadata,
        priority
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values,
    );

    return { notificationId: result.insertId, created: true };
  }

  /* ================================
     RESOLVE A REMINDER
     Marks the inbox row with this idempotency key as read and records why it
     no longer needs action (metadata.resolution / resolved_at). The row, its
     text and its push history are kept. Only the first resolution is stored.
     Never throws: a reminder must not break the business transaction.
     Returns the number of rows changed (0 or 1).
  ================================= */
  async resolveByIdempotencyKey(idempotencyKey, resolution, conn = db) {
    try {
      const [result] = await conn.execute(
        `UPDATE notifications
         SET is_read = 1,
             metadata = JSON_SET(COALESCE(metadata, '{}'),
                                 '$.resolution', ?,
                                 '$.resolved_at', DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ'))
         WHERE idempotency_key = ?
           AND JSON_EXTRACT(COALESCE(metadata, '{}'), '$.resolution') IS NULL`,
        [String(resolution), String(idempotencyKey).slice(0, 191)],
      );
      return result.affectedRows ? 1 : 0;
    } catch (error) {
      console.error("[NOTIFICATION] Could not resolve reminder:", error.code || error.message);
      return 0;
    }
  }

  /* ================================
     RECORD PUSH OPEN
     null = not this user's notification; false = already recorded or the
     open-events table is not installed (migration 20261028_01).
  ================================= */
  async recordOpen(userId, notificationId, { appState = null, outcome = "opened_target", destinationType = null } = {}) {
    const [[owned]] = await db.execute(
      `SELECT notification_id, JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.campaign_id')) AS campaign_id
       FROM notifications WHERE notification_id = ? AND user_id = ?`,
      [notificationId, userId],
    );
    if (!owned) return null;
    const campaignId = /^\d+$/.test(String(owned.campaign_id || "")) ? Number(owned.campaign_id) : null;
    try {
      const [result] = await db.execute(
        `INSERT IGNORE INTO notification_open_events
         (notification_id, user_id, campaign_id, app_state, outcome, destination_type)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [notificationId, userId, campaignId, appState, outcome, destinationType],
      );
      return result.affectedRows === 1;
    } catch (error) {
      if (error.code === "ER_NO_SUCH_TABLE") return false;
      throw error;
    }
  }

  /* ================================
     FETCH USER NOTIFICATIONS
  ================================= */
  /**
   * Newest first; beforeId (a notification_id) loads the next older page.
   * category (offers | orders | rewards | activity) limits the page to one
   * Notification Center tab; the same before_id paging works per tab.
   */
  async getByUser(userId, limit = 50, beforeId = null, category = null) {
    const params = [userId];
    if (beforeId) params.push(beforeId);
    if (category) params.push(category);
    // MySQL 8 rejects a bound LIMIT in execute() (ER_WRONG_ARGUMENTS), so it is
    // inlined. normalizeLimit only ever returns an integer from 1 to 100.
    const [rows] = await db.execute(
      `
      SELECT
        notification_id,
        module,
        type,
        title,
        message,
        icon,
        reference_type,
        reference_id,
        action_url,
        metadata,
        priority,
        is_read,
        created_at
      FROM notifications
      WHERE user_id = ?${beforeId ? " AND notification_id < ?" : ""}${category ? ` AND (${inboxCategorySql()}) = ?` : ""}
      ORDER BY notification_id DESC
      LIMIT ${normalizeLimit(limit)}
      `,
      params,
    );

    return rows.map((row) => {
      const metadata = parseMetadata(row.metadata);
      return { ...row, metadata, inbox_category: inboxCategory({ ...row, metadata }) };
    });
  }

  /** One of the user's own notifications (inbox detail view), or null. */
  async getOneByUser(userId, notificationId) {
    const [[row]] = await db.execute(
      `
      SELECT notification_id, module, type, title, message, icon, reference_type,
             reference_id, action_url, metadata, priority, is_read, created_at
      FROM notifications
      WHERE notification_id = ? AND user_id = ?
      `,
      [notificationId, userId],
    );
    if (!row) return null;
    const metadata = parseMetadata(row.metadata);
    return { ...row, metadata, inbox_category: inboxCategory({ ...row, metadata }) };
  }

  /* ================================
     MARK AS READ
  ================================= */
  async markAsRead(notificationId, userId) {
    const [result] = await db.execute(
      `
      UPDATE notifications
      SET is_read = 1
      WHERE notification_id = ?
      AND user_id = ?
      `,
      [notificationId, userId],
    );

    return result.affectedRows;
  }

  /* ================================
     MARK ALL AS READ
  ================================= */
  async markAllAsRead(userId) {
    const [result] = await db.execute(
      `
      UPDATE notifications
      SET is_read = 1
      WHERE user_id = ?
      AND is_read = 0
      `,
      [userId],
    );

    return result.affectedRows;
  }

  /* ================================
     UNREAD COUNT
  ================================= */
  async getUnreadCount(userId) {
    const [[row]] = await db.execute(
      `
      SELECT COUNT(*) AS total
      FROM notifications
      WHERE user_id = ?
      AND is_read = 0
      `,
      [userId],
    );

    return row.total;
  }

  /** Unread rows per Notification Center tab: { offers, orders, rewards, activity }. */
  async getUnreadCountByCategory(userId) {
    const [rows] = await db.execute(
      `SELECT ${inboxCategorySql()} AS inbox_category, COUNT(*) AS total
       FROM notifications WHERE user_id = ? AND is_read = 0
       GROUP BY inbox_category`,
      [userId],
    );
    const counts = Object.fromEntries(INBOX_CATEGORIES.map((category) => [category, 0]));
    for (const row of rows) counts[row.inbox_category] = Number(row.total);
    return counts;
  }

  /* ================================
     DELETE NOTIFICATION
  ================================= */
  async delete(notificationId, userId) {
    const [result] = await db.execute(
      `
      DELETE FROM notifications
      WHERE notification_id = ?
      AND user_id = ?
      `,
      [notificationId, userId],
    );

    return result.affectedRows;
  }
}

module.exports = new NotificationModel();
