// Central delivery policy applied by deliverNotification()/notifyUser() to
// every notification: automatic module events, template sends and campaigns.
// Transactional events (orders, payments, OTP/account, support, rewards,
// reminders for the employee's own items) always pass. Promotional events
// respect the employee's marketing/engagement preference, quiet hours and the
// daily cap; announcements need no consent but respect quiet hours and their
// own daily limit.
//
// COMPLIANCE NOTE: an employee with NO notification_preferences row is
// currently treated as opted in (marketing_enabled = engagement_enabled = 1,
// see the preference lookup). That is existing behaviour, pinned by
// tests/notificationAutomation.test.js, and it is NOT recorded legal consent.
// It is pending compliance review; do not widen promotional sending on top of
// it. NOTIFICATION_MISSING_PREFERENCES=blocked holds those nudges back, and
// NOTIFICATION_DEFAULT_QUIET_HOURS gives employees without quiet hours a
// fallback window (both off by default, i.e. current behaviour).
const NotificationTemplateModel = require("../models/notificationTemplateModel");
const { checkPromotionalEligibility, minutesUntilQuietHoursEnd } = require("./notificationTemplate");
const { EMPLOYEE_TIMEZONE, minutesInZone, startOfDayUtc } = require("./campaignSchedule");

// Automatic events that are nudges rather than responses to something the
// employee did. Every other automatic type is transactional.
const PROMOTIONAL_EVENT_CATEGORY = {
  cart_abandonment: "marketing",
  cart_low_stock: "marketing",
  cart_price_drop: "marketing",
  payment_abandoned: "marketing",
  service_bundle_upsell: "marketing",
  fitness_midday_hook: "engagement",
  fitness_almost_completed: "engagement",
  coworker_birthday: "engagement",
};

const PROMOTIONAL_CATEGORIES = ["marketing", "engagement"];
const CAPS = {
  promotional: Number(process.env.NOTIFICATION_PROMO_DAILY_CAP || 2),
  announcement: Number(process.env.NOTIFICATION_ANNOUNCEMENT_DAILY_CAP || 2),
};

// NOTIFICATION_MISSING_PREFERENCES and NOTIFICATION_DEFAULT_QUIET_HOURS are
// defined in notificationConsentConfig (shared with the preference model/API
// and the RM audience counts).
const { defaultQuietHours, missingPreferencesMode } = require("./notificationConsentConfig");

/**
 * The two switches above applied to one employee's stored preferences, for
 * marketing/engagement only (announcements need no consent). Shared by
 * automatic events and the RM campaign worker. Returns { preferences } or
 * { reason: "no_stored_consent" }.
 */
function effectivePreferences(category, preferences, env = process.env) {
  if (!["marketing", "engagement"].includes(category) || !preferences) return { preferences };
  if (preferences.missing && missingPreferencesMode(env) === "blocked") return { reason: "no_stored_consent" };
  const fallback = defaultQuietHours(env);
  if (fallback && (!preferences.quiet_hours_start || !preferences.quiet_hours_end)) {
    return { preferences: { ...preferences, quiet_hours_start: fallback.start, quiet_hours_end: fallback.end } };
  }
  return { preferences };
}

/** marketing | engagement | announcement | transactional */
function notificationCategory(payload) {
  const declared = payload?.metadata?.category;
  if (["marketing", "engagement", "announcement"].includes(declared)) return declared;
  return PROMOTIONAL_EVENT_CATEGORY[payload?.type] || "transactional";
}

/**
 * Decide whether `payload` may be delivered now.
 * Returns { allowed, reason?, category, resumeAt? }. `excludeNotificationId`
 * keeps a retried campaign's own inbox row out of its daily-limit count.
 */
async function evaluateDeliveryPolicy(payload, { now = new Date(), excludeNotificationId = null, model = NotificationTemplateModel } = {}) {
  const category = notificationCategory(payload);
  if (category === "transactional") return { allowed: true, category };

  const userId = payload.userId ?? payload.user_id;
  const effective = effectivePreferences(category, await model.getPreferences(userId));
  if (effective.reason) return { allowed: false, reason: effective.reason, category };
  const { preferences } = effective;
  const counted = category === "announcement" ? ["announcement"] : PROMOTIONAL_CATEGORIES;
  // Opt-out model: an employee with no preference row is eligible, so is capped too.
  const needsCount = category === "announcement" || Boolean(preferences);
  const sentToday = needsCount
    ? await model.countCategoryToday(userId, counted, { sinceUtc: startOfDayUtc(now, EMPLOYEE_TIMEZONE), excludeNotificationId })
    : 0;
  const nowMinutes = minutesInZone(now, EMPLOYEE_TIMEZONE);

  const eligibility = checkPromotionalEligibility({
    category,
    preferences,
    sentToday,
    dailyCap: category === "announcement" ? CAPS.announcement : CAPS.promotional,
    nowMinutes,
  });
  if (eligibility.allowed) return { allowed: true, category };

  const result = { allowed: false, reason: eligibility.reason, category };
  if (eligibility.reason === "quiet_hours") {
    const minutes = minutesUntilQuietHoursEnd(preferences.quiet_hours_start, preferences.quiet_hours_end, nowMinutes);
    result.resumeAt = new Date(now.getTime() + minutes * 60 * 1000);
  }
  return result;
}

module.exports = {
  CAPS,
  PROMOTIONAL_EVENT_CATEGORY,
  defaultQuietHours,
  effectivePreferences,
  missingPreferencesMode,
  evaluateDeliveryPolicy,
  notificationCategory,
};
