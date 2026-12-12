const NotificationModel = require("../models/notificationModel");
const NotificationTemplateModel = require("../models/notificationTemplateModel");
const { normalizePreferenceUpdate } = require("../utils/notificationTemplate");
const { defaultQuietHours, missingPreferencesMode } = require("../utils/notificationConsentConfig");
const { INBOX_CATEGORIES } = require("../utils/notificationInboxCategory");
const { normalizeNotificationDestination } = require("../utils/notificationDestinations");

function requireUserId(req, res) {
  const userId = req.user?.user_id;
  if (!userId) {
    res.status(401).json({ success: false, message: "Authentication required" });
    return null;
  }
  return userId;
}

function consentState(prefs, field) {
  if (prefs.missing) return "not_configured";
  return Number(prefs[field]) === 1 ? "on" : "off";
}

class NotificationController {
  /* ================================
     PUSH PREFERENCES (language, consent, quiet hours)
     The app calls PUT whenever the employee changes language so pushes are
     rendered in it. The user is always the authenticated customer.
  ================================= */
  async getPreferences(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;

      const prefs = await NotificationTemplateModel.getPreferences(userId);
      if (!prefs) {
        return res.status(503).json({ success: false, message: "Notification preferences are unavailable" });
      }
      // The values that actually apply: an unset consent switch is reported as
      // its unset value (OFF when NOTIFICATION_MISSING_PREFERENCES=blocked), and
      // without stored quiet hours the server default window, if configured,
      // is shown, flagged quiet_hours_default.
      const ownQuietHours = Boolean(prefs.quiet_hours_start && prefs.quiet_hours_end);
      const fallback = ownQuietHours ? null : defaultQuietHours();
      const quietStart = ownQuietHours ? prefs.quiet_hours_start : fallback?.start;
      const quietEnd = ownQuietHours ? prefs.quiet_hours_end : fallback?.end;
      return res.json({
        success: true,
        data: {
          language: prefs.language || "en",
          marketing_enabled: Number(prefs.marketing_enabled) === 1,
          engagement_enabled: Number(prefs.engagement_enabled) === 1,
          quiet_hours_start: quietStart ? String(quietStart).slice(0, 5) : null,
          quiet_hours_end: quietEnd ? String(quietEnd).slice(0, 5) : null,
          quiet_hours_default: Boolean(fallback),
          stored: !prefs.missing,
          // on | off | not_configured. not_configured = no saved choice; the
          // boolean above is what currently applies to it (missing_preferences).
          marketing_state: consentState(prefs, "marketing_enabled"),
          engagement_state: consentState(prefs, "engagement_enabled"),
          missing_preferences: missingPreferencesMode(),
        },
      });
    } catch (error) {
      console.error("Get Notification Preferences Error:", error);
      return res.status(500).json({ success: false, message: "Failed to load preferences" });
    }
  }

  async updatePreferences(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;

      const { update, errors } = normalizePreferenceUpdate(req.body || {});
      if (errors.length) return res.status(400).json({ success: false, message: errors[0], errors });

      // Version of the consent wording the app showed next to the switch
      // (stored in the consent audit). Optional; older builds do not send it.
      const disclosure = req.body?.consent_disclosure_version;
      if (disclosure !== undefined && disclosure !== null && !/^[A-Za-z0-9._-]{1,30}$/.test(String(disclosure))) {
        return res.status(400).json({ success: false, message: "consent_disclosure_version is invalid" });
      }

      await NotificationTemplateModel.savePreferences(userId, update, { disclosureVersion: disclosure ?? null });
      return this.getPreferences(req, res);
    } catch (error) {
      if (error.code === "ER_NO_SUCH_TABLE") {
        return res.status(503).json({ success: false, message: "Notification preferences are unavailable" });
      }
      console.error("Update Notification Preferences Error:", error);
      return res.status(500).json({ success: false, message: "Failed to save preferences" });
    }
  }

  /* ================================
     NOTIFICATION OPENED (push tap)
     Reported by the app's notification dispatcher. Only the owner's own
     notification is accepted; repeated taps are recorded once.
  ================================= */
  async recordOpened(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;
      const notificationId = Number(req.params.notification_id);
      if (!Number.isSafeInteger(notificationId) || notificationId <= 0) {
        return res.status(400).json({ success: false, message: "Invalid notification" });
      }
      const body = req.body || {};
      const appState = ["foreground", "background", "terminated", "inbox"].includes(body.app_state) ? body.app_state : null;
      const outcome = ["opened_target", "fallback", "login_required"].includes(body.outcome) ? body.outcome : "opened_target";
      const destinationType = typeof body.destination_type === "string" && /^[a-z_]{1,40}$/.test(body.destination_type) ? body.destination_type : null;

      const recorded = await NotificationModel.recordOpen(userId, notificationId, { appState, outcome, destinationType });
      if (recorded === null) return res.status(404).json({ success: false, message: "Notification not found" });
      return res.json({ success: true, recorded });
    } catch (error) {
      console.error("Record Notification Open Error:", error.message);
      return res.status(500).json({ success: false, message: "Failed to record notification open" });
    }
  }

  /* ================================
     GET MY NOTIFICATIONS
  ================================= */
  async getMyNotifications(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;

      // Optional paging: ?before_id=<oldest notification_id already shown>.
      let beforeId = null;
      if (req.query.before_id !== undefined) {
        beforeId = Number(req.query.before_id);
        if (!Number.isSafeInteger(beforeId) || beforeId <= 0) {
          return res.status(400).json({ success: false, message: "before_id must be a positive notification id" });
        }
      }

      if (req.query.limit !== undefined && !/^[1-9]\d*$/.test(String(req.query.limit))) {
        return res.status(400).json({ success: false, message: "limit must be a positive whole number" });
      }

      // Optional Notification Center tab: ?category=offers|orders|rewards|activity.
      const category = req.query.category === undefined || req.query.category === "all" ? null : String(req.query.category);
      if (category && !INBOX_CATEGORIES.includes(category)) {
        return res.status(400).json({ success: false, message: `category must be one of all, ${INBOX_CATEGORIES.join(", ")}` });
      }

      const notifications =
        await NotificationModel.getByUser(userId, req.query.limit, beforeId, category);

      // destination: what tapping the row opens, in the same shape for new
      // and legacy rows, so the app never guesses from action_url itself.
      return res.json({
        success: true,
        data: notifications.map((row) => ({ ...row, destination: normalizeNotificationDestination(row) })),
      });
    } catch (error) {
      console.error("Fetch Notifications Error:", { code: error.code, errno: error.errno, message: error.message, stack: error.stack });

      return res.status(500).json({
        success: false,
        message: "Failed to fetch notifications",
      });
    }
  }

  /* ================================
     GET ONE (detail view / push tap for a row not yet loaded)
     Same row shape as my-notification, including destination.
  ================================= */
  async getNotification(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;
      const notificationId = Number(req.params.notification_id);
      if (!Number.isSafeInteger(notificationId) || notificationId <= 0) {
        return res.status(400).json({ success: false, message: "Invalid notification" });
      }

      const row = await NotificationModel.getOneByUser(userId, notificationId);
      if (!row) return res.status(404).json({ success: false, message: "Notification not found" });
      return res.json({ success: true, data: { ...row, destination: normalizeNotificationDestination(row) } });
    } catch (error) {
      console.error("Fetch Notification Error:", error.message);
      return res.status(500).json({ success: false, message: "Failed to fetch notification" });
    }
  }

  /* ================================
     MARK SINGLE READ
  ================================= */
  async markAsRead(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;
      const { notification_id } = req.params;

      const updated =
        await NotificationModel.markAsRead(
          notification_id,
          userId
        );

      if (!updated) {
        return res.status(404).json({
          success: false,
          message: "Notification not found",
        });
      }

      return res.json({
        success: true,
        message: "Notification marked as read",
      });
    } catch (error) {
      console.error("Mark Read Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to mark as read",
      });
    }
  }

  /* ================================
     MARK ALL READ
  ================================= */
  async markAllAsRead(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;

      await NotificationModel.markAllAsRead(userId);

      return res.json({
        success: true,
        message: "All notifications marked as read",
      });
    } catch (error) {
      console.error("Mark All Read Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to mark all notifications",
      });
    }
  }

  /* ================================
     BADGE COUNT
  ================================= */
  async getUnreadBadge(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;

      const count =
        await NotificationModel.getUnreadCount(userId);
      // Per-tab unread counts only when asked (Notification Center), so the
      // dashboard bell stays a single COUNT.
      const byCategory = req.query.by_category === "1"
        ? await NotificationModel.getUnreadCountByCategory(userId)
        : undefined;

      return res.json({
        success: true,
        count,
        ...(byCategory ? { by_category: byCategory } : {}),
      });
    } catch (error) {
      console.error("Notification Badge Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to fetch badge count",
      });
    }
  }

  /* ================================
     DELETE NOTIFICATION
  ================================= */
  async deleteNotification(req, res) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return;
      const { notification_id } = req.params;

      const deleted =
        await NotificationModel.delete(
          notification_id,
          userId
        );

      if (!deleted) {
        return res.status(404).json({
          success: false,
          message: "Notification not found",
        });
      }

      return res.json({
        success: true,
        message: "Notification deleted",
      });
    } catch (error) {
      console.error("Delete Notification Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to delete notification",
      });
    }
  }
}

module.exports = new NotificationController();
