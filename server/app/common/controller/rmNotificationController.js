const db = require("../../../config/database");
const crypto = require("node:crypto");
const { effectivePreferences } = require("../utils/notificationPolicy");
const { checkPromotionalEligibility } = require("../utils/notificationTemplate");
const { minutesInZone, zonedParts } = require("../utils/campaignSchedule");
const Bulk = require("../utils/campaignBulk");
const CampaignModel = require("../models/notificationCampaignModel");
const AudienceModel = require("../models/notificationAudienceModel");
const NotificationTemplateModel = require("../models/notificationTemplateModel");
// Older deployments may not export both status objects. Keep metadata readable
// and sending disabled when a status is unavailable.
const unavailableFirebaseStatus = () => ({
  enabled: false, projectId: null, expectedProjectId: null,
  reason: "Firebase status unavailable. Deploy the matching Firebase config and restart the server.",
  credentialMode: null, serviceAccountEmail: null, adcSource: null,
  credentialCheck: null, checkedAt: null,
});
const firebaseConfig = require("../../../config/firebase");
const firebaseStatus = firebaseConfig.firebaseStatus ?? unavailableFirebaseStatus();
const legacyFirebaseStatus = firebaseConfig.legacyFirebaseStatus ?? unavailableFirebaseStatus();
const {
  AUDIENCE_TYPES,
  CATEGORIES,
  MODULE_OPTIONS,
  TARGET_SCREENS,
  campaignCategoryForTemplate,
  campaignPlaceholders,
  carryApprovedLanguages,
  checkAudiencePermission,
  moduleOptionForTemplate,
  parseApprovedLanguages,
  renderCampaignForRecipient,
  validateCampaignInput,
  validateForSubmission,
} = require("../utils/campaignRules");
const {
  TemplateRenderError,
  approvedLanguagesFor,
  listPlaceholders,
  resolveModule,
} = require("../utils/notificationTemplate");
const { DEFAULT_TIMEZONE, EMPLOYEE_TIMEZONE, dayRangeUtc, sessionToUtcSql, startOfDayUtc, toSqlUtc, utcOffsetString } = require("../utils/campaignSchedule");
const { buildCampaignPayload, buildDeliveryContext, getWorkerHeartbeat, runCampaignWorkerExclusive } = require("../../../services/Notifications/campaignWorker");
const MediaModel = require("../models/notificationMediaModel");
const { INVALID_TOKEN_CODES } = require("../utils/pushDelivery");

// FCM errors that prove a device registration is dead (analytics only).
const { ANNOUNCEMENT_TYPES, CONTENT_TYPES, canSendNotifications, canManagePushNotifications, canManageRmCompanyAssignments, mediaIdForLanguage, mediaLanguageWarnings, notificationPermissionsFor } = require("../utils/campaignRules");
const { DESTINATIONS, getDestination } = require("../utils/notificationDestinations");
const {
  ImageValidationError,
  checkImageAvailable,
  fetchAllowedImage,
  normalizeNotificationImage,
  notificationStorageKey,
} = require("../utils/notificationImage");
const { IMAGE_HOSTS } = require("../utils/notificationPayload");
const { BLOCKER_MESSAGES, campaignExpired, describeWorkerState, diagnoseCampaign, sendBlockers } = require("../utils/campaignDiagnostics");
const { TestPushError, listTestDevices, sendToSingleDevice } = require("../utils/singleDeviceTestPush");
const { campaignWorkerEnabled, campaignWorkerRuntime } = require("../../../config/scheduledJobs");
const { uploadToR2 } = require("../../../utils/r2upload");
const { getPublicUrl } = require("../../../utils/publicUrl");

// Direct sending: an RM (or admin) with notifications.send sends or schedules
// their own campaigns without a second approver. pending_approval / approved /
// rejected remain valid statuses so historical campaigns stay readable and can
// be sent directly.
const EDITABLE_STATUSES = ["draft", "rejected", "pending_approval", "approved", "scheduled"];
const SENDABLE_STATUSES = ["draft", "rejected", "pending_approval", "approved", "scheduled"];
const CANCELLABLE_STATUSES = ["draft", "pending_approval", "approved", "scheduled", "sending"];
const RETRYABLE_ERROR_CODES = [
  "messaging/internal-error", "messaging/server-unavailable", "messaging/unknown-error",
  "app/network-error", "app/network-timeout", "messaging/third-party-auth-error",
  "messaging/mismatched-credential", "firebase_disabled", "internal_error",
];
// Sends to more employees than this need the RM to confirm the exact count.
const LARGE_SEND_THRESHOLD = Number(process.env.NOTIFICATION_LARGE_SEND_THRESHOLD || 200);

// Whether THIS process is really running the campaign worker (not just
// whether the environment asks for it).
const campaignWorkerState = () => describeWorkerState({
  runtime: campaignWorkerRuntime(),
  heartbeat: getWorkerHeartbeat(),
  configured: campaignWorkerEnabled(process.env),
  firebase: firebaseStatus,
});
// Firebase projects this server can deliver to right now.
const sendableProjectIds = () => [
  firebaseStatus.projectId,
  legacyFirebaseStatus.enabled ? legacyFirebaseStatus.projectId : null,
].filter(Boolean);
const positiveInt = (value) => (Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);

/** Dashboard from/to are calendar days in the employee timezone -> UTC bounds. */
function parseDateRange(query) {
  return dayRangeUtc(query.from, query.to, EMPLOYEE_TIMEZONE);
}

function handleError(res, error, context) {
  if (error instanceof ImageValidationError) {
    return res.status(422).json({ success: false, message: error.message });
  }
  if (error.code === "ER_NO_SUCH_TABLE" || error.code === "ER_BAD_FIELD_ERROR") {
    return res.status(503).json({
      success: false,
      code: "MIGRATION_REQUIRED",
      message: "Notification campaign tables are not fully installed. Apply migrations 20261026_02, 20261027_01 and 20261028_01.",
    });
  }
  console.error(`[RM Notifications] ${context}:`, error.message);
  return res.status(500).json({ success: false, message: "Something went wrong. Please try again." });
}

async function deny(req, res, { action, reason, campaignId = null, status = 403 }) {
  await CampaignModel.audit({ campaignId, actor: req.user, action, decision: "denied", details: { reason }, ip: req.ip });
  return res.status(status).json({ success: false, message: reason });
}

// Each sender manages the campaigns it created (no role sees every campaign).
function canManage(user, campaign) {
  return canManagePushNotifications(user) && Number(campaign.created_by) === Number(user.user_id);
}

// An expired campaign stays closed: clearing or moving its expiry must not
// bring an old message back, so it is refused before any edit or send.
function refuseExpired(res) {
  return res.status(409).json({ success: false, code: "CAMPAIGN_EXPIRED", message: "This campaign has expired and can no longer be edited, tested or sent. Create a new campaign instead." });
}

function humanize(key) {
  return String(key).replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/**
 * Template authority: RMs fully manage every marketing/engagement template
 * (catalog or RM-made): content, translations approval, priority, deep link,
 * enable/disable. No admin approval is involved. Transactional templates
 * belong to backend system events (orders, payments, chat...) and stay
 * read-only in the CRM so a campaign tool can never alter or impersonate
 * them. Enabling a template never bypasses consent or delivery rules.
 */
function templatePermissions(user, template) {
  const owned = template.created_by != null && Number(template.created_by) === Number(user?.user_id);
  const promotional = ["marketing", "engagement"].includes(template.notification_type);
  const allowed = promotional && canSendNotifications(user);
  return { edit: allowed, publish: allowed, approveTranslations: allowed, owned, systemEvent: !promotional };
}

function serializeTemplate(template, user = null) {
  const approved = approvedLanguagesFor(template);
  const placeholders = [...new Set([
    ...listPlaceholders(template.title_en), ...listPlaceholders(template.body_en),
    ...listPlaceholders(template.title_hi), ...listPlaceholders(template.body_hi),
    ...listPlaceholders(template.title_mr), ...listPlaceholders(template.body_mr),
  ])];
  return {
    template_id: template.template_id,
    template_key: template.template_key,
    name: humanize(template.template_key),
    catalog_module: template.module,
    module: resolveModule(template),
    module_option: moduleOptionForTemplate(template),
    notification_type: template.notification_type,
    campaign_category: campaignCategoryForTemplate(template),
    priority: template.priority,
    title_en: template.title_en,
    body_en: template.body_en,
    title_hi: template.title_hi,
    body_hi: template.body_hi,
    title_mr: template.title_mr,
    body_mr: template.body_mr,
    has_hi: Boolean(template.title_hi && template.body_hi),
    has_mr: Boolean(template.title_mr && template.body_mr),
    approved_languages: [...approved],
    localization_status: template.localization_status,
    deep_link_pattern: template.deep_link_pattern,
    trigger_description: template.trigger_description,
    target_audience: template.target_audience,
    source_status: template.source_status,
    notes: template.notes,
    is_enabled: Number(template.is_enabled) === 1,
    created_by: template.created_by ?? null,
    permissions: user ? templatePermissions(user, template) : null,
    placeholders,
    updated_at: template.updated_at,
  };
}

function serializeCampaign(campaign, user) {
  if (!campaign) return null;
  return {
    ...campaign,
    approved_languages: parseApprovedLanguages(campaign.approved_languages),
    placeholders: campaignPlaceholders(campaign),
    can_manage: canManage(user, campaign),
    can_send: canManage(user, campaign) && canSendNotifications(user),
  };
}

/**
 * DB-backed checks for rich content: images must be active library assets
 * and the destination entity must exist and be promotable right now.
 * `checkReachable` also fetches each image the way a phone would (used
 * before submission/approval). Returns { errors, warnings, media }.
 */
async function validateRichContent(campaign, { checkReachable = false } = {}) {
  const errors = [];
  const ids = Object.values(campaign.media || {});
  const media = ids.length ? await MediaModel.findActiveByIds(ids) : [];
  const byId = new Map(media.map((row) => [Number(row.media_id), row]));
  for (const [slot, id] of Object.entries(campaign.media || {})) {
    if (!byId.has(Number(id))) errors.push(`The ${slot === "default" ? "default" : slot.toUpperCase()} image is no longer in the library.`);
  }

  const destination = campaign.destination_type ? getDestination(campaign.destination_type) : null;
  if (destination?.entity) {
    const status = await MediaModel.entityStatus(destination.entity, campaign.destination_id, (campaign.catalog_product_ids || []).map(Number));
    if (destination.entity === "product_list") {
      if (status.missing?.length) errors.push(`Products not listed in the shop: ${status.missing.join(", ")}.`);
      if (status.unavailable?.length) errors.push(`Products out of stock or without a visible price: ${status.unavailable.join(", ")}.`);
    } else if (!status.ok) {
      errors.push(`The selected ${destination.label.toLowerCase()} is unavailable or not published.`);
    }
  }

  if (checkReachable && campaign.content_type !== "standard") {
    const checked = new Set();
    for (const row of media) {
      if (checked.has(row.public_url)) continue;
      checked.add(row.public_url);
      const result = await checkImageAvailable(row.public_url);
      if (!result.ok) errors.push(`Image #${row.media_id} cannot be delivered (${result.reason}). Replace it before approval.`);
    }
  }

  return { errors, warnings: mediaLanguageWarnings(campaign, byId), media };
}

async function loadTemplates() {
  const [rows] = await db.query("SELECT * FROM notification_templates ORDER BY template_id");
  return rows;
}

async function loadTemplate(templateId) {
  const [[row]] = await db.query("SELECT * FROM notification_templates WHERE template_id = ?", [templateId]);
  return row || null;
}

class RmNotificationController {
  /* ================= META / SETTINGS ================= */
  async meta(req, res) {
    try {
      const scope = await AudienceModel.getScope(req.user);
      const testUsers = await AudienceModel.getTestUsers();
      let attemptsTable = true;
      try { await db.query("SELECT 1 FROM notification_push_attempts LIMIT 1"); } catch (error) { if (error.code === "ER_NO_SUCH_TABLE") attemptsTable = false; else throw error; }
      let campaignTables = true;
      try { await db.query("SELECT 1 FROM notification_campaigns LIMIT 1"); } catch (error) { if (error.code === "ER_NO_SUCH_TABLE") campaignTables = false; else throw error; }
      let mediaTables = true;
      try { await db.query("SELECT 1 FROM notification_media LIMIT 1"); } catch (error) { if (error.code === "ER_NO_SUCH_TABLE") mediaTables = false; else throw error; }

      return res.json({
        success: true,
        data: {
          role: req.user.role,
          userId: req.user.user_id,
          modules: MODULE_OPTIONS.map(({ value, label, module, screen }) => ({ value, label, module, screen: screen || null })),
          categories: CATEGORIES,
          audienceTypes: AUDIENCE_TYPES,
          targetScreens: TARGET_SCREENS,
          contentTypes: CONTENT_TYPES,
          announcementTypes: Object.entries(ANNOUNCEMENT_TYPES).map(([value, label]) => ({ value, label })),
          destinations: DESTINATIONS.map(({ key, module, label, screen, entity, mobileRoute, campaignAllowed }) => ({
            key, module, label, screen, entity: entity || null, mobileRoute, campaignAllowed,
          })),
          imageHosts: IMAGE_HOSTS,
          defaultTimezone: DEFAULT_TIMEZONE,
          scope: { global: scope.global, companyCount: scope.companyIds.length, assignmentsAvailable: scope.assignmentsAvailable },
          testUsers: testUsers.map(({ user_id, name, language, has_device }) => ({ user_id, name, language, has_device })),
          firebase: {
            enabled: firebaseStatus.enabled,
            projectId: firebaseStatus.projectId,
            expectedProjectId: firebaseStatus.expectedProjectId,
            reason: firebaseStatus.reason,
            credentialMode: firebaseStatus.credentialMode,
            serviceAccountEmail: firebaseStatus.serviceAccountEmail,
            adcSource: firebaseStatus.adcSource,
            credentialCheck: firebaseStatus.credentialCheck,
            checkedAt: firebaseStatus.checkedAt,
            legacyEnabled: legacyFirebaseStatus.enabled,
            legacyProjectId: legacyFirebaseStatus.projectId,
            // Recognised at token registration even without legacy credentials.
            legacyTrackedProjectId: process.env.FIREBASE_LEGACY_PROJECT_ID || null,
            legacyReason: legacyFirebaseStatus.reason,
            legacyCredentialMode: legacyFirebaseStatus.credentialMode,
            legacyCredentialCheck: legacyFirebaseStatus.credentialCheck,
            legacyCheckedAt: legacyFirebaseStatus.checkedAt,
          },
          // Whether this server process runs the campaign scheduler.
          scheduler: (() => { const worker = campaignWorkerState(); return { running: worker.campaignWorkerEnabled, ...worker }; })(),
          permissions: {
            // Render dashboard actions from the authenticated role permissions.
            ...notificationPermissionsFor(req.user),
            send: canSendNotifications(req.user),
            sendAllCompanies: scope.global,
            approveTranslations: canSendNotifications(req.user),
            manageCompanyAssignments: canManageRmCompanyAssignments(req.user),
          },
          limits: {
            promotionalDailyCap: Number(process.env.NOTIFICATION_PROMO_DAILY_CAP || 2),
            largeSendThreshold: LARGE_SEND_THRESHOLD,
            employeeTimezone: EMPLOYEE_TIMEZONE,
          },
          infrastructure: { campaignTables, attemptsTable, mediaTables },
        },
      });
    } catch (error) {
      return handleError(res, error, "meta");
    }
  }

  /* ================= OVERVIEW ================= */
  async overview(req, res) {
    try {
      const scope = await AudienceModel.getScope(req.user);
      const scoped = AudienceModel.scopeFilter(scope);
      const { fromUtc, toUtc } = parseDateRange(req.query);
      const moduleOption = MODULE_OPTIONS.find((option) => option.value === req.query.module);

      const nWhere = [scoped.sql];
      const nParams = [...scoped.params];
      if (moduleOption) { nWhere.push("n.module = ?"); nParams.push(moduleOption.module); }
      if (fromUtc) { nWhere.push(`${sessionToUtcSql("n.created_at")} >= ?`); nParams.push(fromUtc); }
      if (toUtc) { nWhere.push(`${sessionToUtcSql("n.created_at")} < ?`); nParams.push(toUtc); }

      const [[notificationStats]] = await db.query(
        `SELECT COUNT(*) AS total, SUM(n.is_read = 1) AS read_count,
                SUM(JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.source')) = 'campaign') AS campaign_rows
         FROM notifications n JOIN customer c ON c.user_id = n.user_id
         WHERE ${nWhere.join(" AND ")}`,
        nParams,
      );
      const [[templateStats]] = await db.query("SELECT COUNT(*) AS total, SUM(is_enabled = 1) AS enabled FROM notification_templates");
      const [[devices]] = await db.query(
        `SELECT SUM(upt.platform = 'android') AS android, SUM(upt.platform = 'ios') AS ios, SUM(upt.platform IS NULL) AS unknown_platform
         FROM user_push_tokens upt JOIN customer c ON c.user_id = upt.user_id
         WHERE upt.is_active = 1 AND ${scoped.sql}`,
        scoped.params,
      );

      let campaigns = null;
      try {
        const counts = await CampaignModel.statusCounts(req.user);
        campaigns = {
          scheduled: (counts.scheduled || 0) + (counts.sending || 0),
          pendingApproval: counts.pending_approval || 0,
          approved: counts.approved || 0,
          drafts: counts.draft || 0,
          completed: (counts.completed || 0) + (counts.partially_failed || 0),
          failed: counts.failed || 0,
        };
      } catch (error) {
        if (error.code !== "ER_NO_SUCH_TABLE") throw error;
      }

      let attempts = null;
      try {
        const aWhere = [scoped.sql];
        const aParams = [...scoped.params];
        if (fromUtc) { aWhere.push(`${sessionToUtcSql("a.created_at")} >= ?`); aParams.push(fromUtc); }
        if (toUtc) { aWhere.push(`${sessionToUtcSql("a.created_at")} < ?`); aParams.push(toUtc); }
        const [[row]] = await db.query(
          `SELECT SUM(a.status = 'accepted') AS accepted, SUM(a.status = 'failed') AS failed
           FROM notification_push_attempts a JOIN customer c ON c.user_id = a.user_id
           WHERE ${aWhere.join(" AND ")}`,
          aParams,
        );
        attempts = { firebaseAccepted: Number(row.accepted || 0), failed: Number(row.failed || 0) };
      } catch (error) {
        if (error.code !== "ER_NO_SUCH_TABLE") throw error;
      }

      return res.json({
        success: true,
        data: {
          operational: {
            notificationRecords: Number(notificationStats.total || 0),
            readInInbox: Number(notificationStats.read_count || 0),
            campaignNotificationRecords: Number(notificationStats.campaign_rows || 0),
            templates: Number(templateStats.total || 0),
            enabledTemplates: Number(templateStats.enabled || 0),
            androidRegistrations: Number(devices.android || 0),
            iosRegistrations: Number(devices.ios || 0),
            unknownPlatformRegistrations: Number(devices.unknown_platform || 0),
          },
          campaigns,
          attempts,
          // Opens are not instrumented: the app does not report notification
          // taps, and is_read only means the inbox item was read.
          opensTracked: false,
        },
      });
    } catch (error) {
      return handleError(res, error, "overview");
    }
  }

  /* ================= HISTORY ================= */
  async history(req, res) {
    try {
      const scope = await AudienceModel.getScope(req.user);
      const scoped = AudienceModel.scopeFilter(scope);
      const { fromUtc, toUtc } = parseDateRange(req.query);
      const where = [scoped.sql];
      const params = [...scoped.params];
      const moduleOption = MODULE_OPTIONS.find((option) => option.value === req.query.module);
      const companyId = positiveInt(req.query.company_id);

      if (companyId) { where.push("c.company_id = ?"); params.push(companyId); }
      if (moduleOption) { where.push("n.module = ?"); params.push(moduleOption.module); }
      if (req.query.type && /^[a-z0-9_]{1,60}$/.test(req.query.type)) { where.push("n.type = ?"); params.push(req.query.type); }
      if (["low", "normal", "high"].includes(req.query.priority)) { where.push("n.priority = ?"); params.push(req.query.priority); }
      if (req.query.is_read === "1" || req.query.is_read === "0") { where.push("n.is_read = ?"); params.push(Number(req.query.is_read)); }
      if (fromUtc) { where.push(`${sessionToUtcSql("n.created_at")} >= ?`); params.push(fromUtc); }
      if (toUtc) { where.push(`${sessionToUtcSql("n.created_at")} < ?`); params.push(toUtc); }
      if (req.query.source === "campaign") where.push("JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.source')) = 'campaign'");
      if (req.query.source === "system") where.push("COALESCE(JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.source')), '') <> 'campaign'");

      let campaignJoin = "";
      if (req.query.campaign_status && /^[a-z_]{1,20}$/.test(req.query.campaign_status)) {
        campaignJoin = "JOIN notification_campaigns nc ON nc.campaign_id = JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.campaign_id'))";
        where.push("nc.status = ?");
        params.push(req.query.campaign_status);
      }

      const limit = Math.min(positiveInt(req.query.limit) || 25, 100);
      const page = positiveInt(req.query.page) || 1;
      const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total FROM notifications n JOIN customer c ON c.user_id = n.user_id ${campaignJoin} WHERE ${where.join(" AND ")}`,
        params,
      );
      const [rows] = await db.query(
        `SELECT n.notification_id, n.user_id, c.name AS employee_name, co.company_name, n.module, n.type,
                n.title, n.message, n.priority, n.is_read,
                CONVERT_TZ(n.created_at, @@session.time_zone, '+00:00') AS created_at,
                JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.source')) AS source,
                JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.campaign_id')) AS campaign_id,
                JSON_UNQUOTE(JSON_EXTRACT(n.metadata, '$.language')) AS language
         FROM notifications n
         JOIN customer c ON c.user_id = n.user_id
         LEFT JOIN companies co ON co.company_id = c.company_id
         ${campaignJoin}
         WHERE ${where.join(" AND ")}
         ORDER BY n.notification_id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, (page - 1) * limit],
      );

      return res.json({
        success: true,
        data: {
          total: Number(total),
          page,
          limit,
          rows: rows.map((row) => ({
            ...row,
            source: row.source === "campaign" ? "campaign" : "system",
            // Chat notifications carry private message text.
            message: row.module === "chat" ? "Private message content hidden" : row.message,
          })),
        },
      });
    } catch (error) {
      return handleError(res, error, "history");
    }
  }

  /* ================= TEMPLATES ================= */
  async listTemplates(req, res) {
    try {
      const search = String(req.query.search || "").trim().toLowerCase();
      const moduleOption = MODULE_OPTIONS.find((option) => option.value === req.query.module);
      let templates = (await loadTemplates()).map((template) => serializeTemplate(template, req.user));

      if (moduleOption) templates = templates.filter((template) => template.module === moduleOption.module);
      if (["transactional", "marketing", "engagement"].includes(req.query.type)) {
        templates = templates.filter((template) => template.notification_type === req.query.type);
      }
      const enabled = String(req.query.enabled ?? "");
      if (enabled === "1" || enabled === "0") {
        templates = templates.filter((template) => template.is_enabled === (enabled === "1"));
      }
      if (String(req.query.usable ?? "") === "1") templates = templates.filter((template) => template.campaign_category);
      if (search) {
        templates = templates.filter((template) => [template.template_key, template.name, template.title_en, template.body_en]
          .some((value) => String(value || "").toLowerCase().includes(search)));
      }

      const limit = Math.min(positiveInt(req.query.limit) || 20, 100);
      const page = positiveInt(req.query.page) || 1;
      return res.json({
        success: true,
        data: { total: templates.length, page, limit, rows: templates.slice((page - 1) * limit, page * limit) },
      });
    } catch (error) {
      return handleError(res, error, "list templates");
    }
  }

  async getTemplate(req, res) {
    try {
      const template = await loadTemplate(positiveInt(req.params.id));
      if (!template) return res.status(404).json({ success: false, message: "Template not found" });
      return res.json({ success: true, data: serializeTemplate(template, req.user) });
    } catch (error) {
      return handleError(res, error, "get template");
    }
  }

  async createTemplate(req, res) {
    try {
      const body = req.body || {};
      const canSend = canSendNotifications(req.user);
      const key = String(body.template_key || "").trim();
      if (!/^[a-z0-9_]{3,100}$/.test(key)) {
        return res.status(400).json({ success: false, message: "Template key must be 3-100 lowercase letters, digits or underscores." });
      }
      const moduleOption = MODULE_OPTIONS.find((option) => option.value === body.module);
      if (!moduleOption) return res.status(400).json({ success: false, message: "Select a valid module." });

      // Only promotional templates are created here; transactional (system
      // event) templates belong to the backend so campaigns cannot impersonate them.
      const type = ["marketing", "engagement"].includes(body.notification_type) ? body.notification_type : null;
      if (!type) return res.status(400).json({ success: false, message: "Select marketing or engagement as the notification type." });

      const { value, errors } = validateCampaignInput({ ...body, name: key, category: "marketing", module: moduleOption.value });
      const contentErrors = errors.filter((error) => /title|message|Hindi|Marathi/i.test(error));
      if (contentErrors.length) return res.status(400).json({ success: false, message: contentErrors.join(" "), errors: contentErrors });

      // The author approves their own translations explicitly (checkbox per
      // language) and may publish their own promotional template at once.
      const approved = canSend
        ? parseApprovedLanguages(body.approved_languages).filter((lang) => value[`title_${lang}`] && value[`body_${lang}`])
        : [];
      const publish = canSend && Boolean(body.is_enabled);

      const columns = ["template_key", "module", "trigger_description", "target_audience", "notification_type", "priority",
        "title_en", "body_en", "title_mr", "body_mr", "title_hi", "body_hi", "deep_link_pattern",
        "source_status", "localization_status", "notes", "is_enabled", "created_by"];
      const values = [
        key, moduleOption.module,
        String(body.trigger_description || "Created in the RM Notification Manager for campaigns.").slice(0, 2000),
        String(body.target_audience || "Campaign audience").slice(0, 255),
        type, value.priority,
        value.title_en, value.body_en, value.title_mr, value.body_mr, value.title_hi, value.body_hi, null,
        "dashboard_created", `approved:${approved.join(",")}`,
        body.notes ? String(body.notes).slice(0, 2000) : null,
        publish ? 1 : 0, req.user.user_id,
      ];
      let result;
      let warning = null;
      try {
        [result] = await db.query(`INSERT INTO notification_templates (${columns.join(", ")}) VALUES (?)`, [values]);
      } catch (error) {
        if (error.code !== "ER_BAD_FIELD_ERROR") throw error;
        // notification_templates.created_by not added yet (migration 20261028_01):
        // the template is saved unpublished; the RM can enable it afterwards.
        const draftValues = values.slice(0, -1);
        draftValues[columns.indexOf("localization_status")] = "approved:";
        draftValues[columns.indexOf("is_enabled")] = 0;
        [result] = await db.query(
          `INSERT INTO notification_templates (${columns.slice(0, -1).join(", ")}) VALUES (?)`,
          [draftValues],
        );
        warning = "Saved as a disabled template. Enable it from the Template Library when it is ready.";
      }
      NotificationTemplateModel.clearCache();
      await CampaignModel.audit({ actor: req.user, action: "template_created", details: { template_id: result.insertId, template_key: key, published: publish && !warning }, ip: req.ip });
      return res.status(201).json({ success: true, warning, data: serializeTemplate(await loadTemplate(result.insertId), req.user) });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "A template with this key already exists." });
      return handleError(res, error, "create template");
    }
  }

  async updateTemplate(req, res) {
    try {
      const template = await loadTemplate(positiveInt(req.params.id));
      if (!template) return res.status(404).json({ success: false, message: "Template not found" });
      const perms = templatePermissions(req.user, template);
      const body = req.body || {};

      if (!perms.edit) {
        return deny(req, res, {
          action: "template_update",
          reason: perms.systemEvent
            ? "System event (transactional) templates are managed by the backend and cannot be changed here."
            : "Your account is not allowed to change notification templates.",
        });
      }

      const next = {
        title_en: body.title_en ?? template.title_en,
        body_en: body.body_en ?? template.body_en,
        title_hi: body.title_hi === undefined ? template.title_hi : body.title_hi || null,
        body_hi: body.body_hi === undefined ? template.body_hi : body.body_hi || null,
        title_mr: body.title_mr === undefined ? template.title_mr : body.title_mr || null,
        body_mr: body.body_mr === undefined ? template.body_mr : body.body_mr || null,
      };
      const { value, errors } = validateCampaignInput({ ...next, name: template.template_key, category: "marketing", module: "common", priority: body.priority ?? template.priority });
      const contentErrors = errors.filter((error) => /title|message|Hindi|Marathi/i.test(error));
      if (contentErrors.length) return res.status(400).json({ success: false, message: contentErrors.join(" "), errors: contentErrors });

      let deepLink = template.deep_link_pattern;
      if ("deep_link_pattern" in body) {
        deepLink = body.deep_link_pattern ? String(body.deep_link_pattern) : null;
        if (deepLink && !/^rp:\/\/[a-z0-9\-/{}_]{1,200}$/.test(deepLink)) {
          return res.status(400).json({ success: false, message: "Deep links must use the rp:// scheme with simple path segments." });
        }
      }

      const previous = { ...template, approved_languages: [...approvedLanguagesFor(template)].join(",") };
      const approved = carryApprovedLanguages(previous, value, parseApprovedLanguages(body.approved_languages), perms.approveTranslations);
      const isEnabled = perms.publish && "is_enabled" in body ? (body.is_enabled ? 1 : 0) : Number(template.is_enabled);

      await db.query(
        `UPDATE notification_templates
         SET title_en = ?, body_en = ?, title_hi = ?, body_hi = ?, title_mr = ?, body_mr = ?,
             priority = ?, deep_link_pattern = ?, localization_status = ?, is_enabled = ?
         WHERE template_id = ?`,
        [value.title_en, value.body_en, value.title_hi, value.body_hi, value.title_mr, value.body_mr,
          value.priority, deepLink, `approved:${approved}`, isEnabled, template.template_id],
      );
      NotificationTemplateModel.clearCache();
      await CampaignModel.audit({
        actor: req.user,
        action: "template_updated",
        details: { template_id: template.template_id, enabled: isEnabled, approved_languages: approved },
        ip: req.ip,
      });
      return res.json({ success: true, data: serializeTemplate(await loadTemplate(template.template_id), req.user) });
    } catch (error) {
      return handleError(res, error, "update template");
    }
  }

  /* ================= CAMPAIGNS ================= */

  /**
   * Validate a create/update body into column values. Template campaigns take
   * their category from the template, and translation approvals carry over
   * only for text that is unchanged from what was approved.
   */
  async buildCampaignValues(req, previous = null) {
    const body = { ...(req.body || {}) };
    let template = null;
    const templateErrors = [];

    // A template fixes the category (so announcement rules and consent apply
    // to the template's real nature, not to what the request claims).
    if (body.source === "template" && positiveInt(body.template_id)) {
      template = await loadTemplate(positiveInt(body.template_id));
      if (!template) templateErrors.push("Template not found.");
      else {
        const category = campaignCategoryForTemplate(template);
        if (!category) templateErrors.push("This is an event template used by the system (e.g. order or payment updates) and cannot be sent as a campaign.");
        else body.category = category;
      }
    }
    const { value, errors } = validateCampaignInput(body);
    errors.unshift(...templateErrors);

    // The sender reviews and publishes their own translations (no admin step),
    // but only through the explicit per-language checkbox: unreviewed or
    // edited translations are never approved implicitly.
    const baseline = previous || (template
      ? { ...template, approved_languages: [...approvedLanguagesFor(template)].join(",") }
      : { approved_languages: "" });
    value.approved_languages = carryApprovedLanguages(baseline, value, value.approved_languages, canSendNotifications(req.user));
    delete value.module_option;
    return { value, errors, template };
  }

  async loadManaged(req, res, action) {
    const campaignId = positiveInt(req.params.id);
    const campaign = campaignId ? await CampaignModel.findById(campaignId) : null;
    if (!campaign) {
      res.status(404).json({ success: false, message: "Campaign not found" });
      return null;
    }
    if (!canManage(req.user, campaign)) {
      await deny(req, res, { action, campaignId, reason: "You can only manage campaigns you created.", status: 404 });
      return null;
    }
    return campaign;
  }

  async listCampaigns(req, res) {
    try {
      const statuses = String(req.query.status || "").split(",").map((status) => status.trim()).filter((status) => /^[a-z_]{1,20}$/.test(status));
      const moduleOption = MODULE_OPTIONS.find((option) => option.value === req.query.module);
      const result = await CampaignModel.list(req.user, {
        statuses,
        module: moduleOption?.module || null,
        search: String(req.query.search || "").trim().slice(0, 100),
        page: req.query.page,
        limit: req.query.limit,
      });
      return res.json({ success: true, data: { ...result, rows: result.rows.map((row) => serializeCampaign(row, req.user)) } });
    } catch (error) {
      return handleError(res, error, "list campaigns");
    }
  }

  async getCampaign(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "view");
      if (!campaign) return undefined;
      const [summary, audit, rich] = await Promise.all([
        CampaignModel.recipientSummary(campaign.campaign_id),
        CampaignModel.auditTrail(campaign.campaign_id),
        validateRichContent(campaign),
      ]);
      const products = campaign.catalog_product_ids?.length ? await MediaModel.productsByIds(campaign.catalog_product_ids.map(Number)) : [];
      return res.json({
        success: true,
        data: {
          ...serializeCampaign(campaign, req.user),
          summary,
          audit,
          media_assets: rich.media,
          catalog_products: products,
          destination: campaign.destination_type ? getDestination(campaign.destination_type) : null,
          warnings: [...rich.warnings, ...rich.errors],
        },
      });
    } catch (error) {
      return handleError(res, error, "get campaign");
    }
  }

  /** Where delivery stands and where it stopped. Counts only, no tokens. */
  async campaignDiagnostics(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "view");
      if (!campaign) return undefined;
      // The worker acts with the creator's current authority, not the viewer's.
      const [[creator]] = await db.query("SELECT user_id, role FROM eusers WHERE user_id = ? LIMIT 1", [campaign.created_by]);
      const scope = await AudienceModel.getScope(creator || { user_id: campaign.created_by, role: null });
      const permission = checkAudiencePermission(campaign.audience_type, campaign.audience_filter || {}, scope);
      const [summary, audience, [[activity]]] = await Promise.all([
        CampaignModel.recipientSummary(campaign.campaign_id),
        permission.allowed
          ? AudienceModel.deliveryReadiness(campaign.audience_type, campaign.audience_filter || {}, scope, campaign.category, sendableProjectIds())
          : { candidates: 0, withDevice: 0, consented: 0, noPreferenceRecord: 0, optedOut: 0, reachable: 0, unknownProjectDevices: 0, unreachable: 0, expectedDeviceAttempts: 0, otherProjectOnly: 0, missingPreferences: null },
        db.query(`SELECT ${sessionToUtcSql("MAX(updated_at)")} AS at FROM notification_campaign_recipients WHERE campaign_id = ?`, [campaign.campaign_id]),
      ]);
      const worker = campaignWorkerState();
      const result = diagnoseCampaign({
        campaign,
        schedulerRunning: worker.campaignWorkerEnabled,
        workerReason: worker.reason,
        firebase: firebaseStatus,
        creatorAuthorised: canSendNotifications(creator),
        audience,
        summary,
        lastWorkerActivityAt: activity?.at ? new Date(`${String(activity.at).replace(" ", "T")}Z`) : null,
      });
      return res.json({
        success: true,
        data: { ...result, worker, audience, summary, scopeAllowed: permission.allowed, scopeReason: permission.allowed ? null : permission.reason },
      });
    } catch (error) {
      return handleError(res, error, "campaign diagnostics");
    }
  }

  async createCampaign(req, res) {
    try {
      // Double-click / concurrent-request protection: the dashboard sends one
      // client_request_id per compose session, stored under a UNIQUE
      // (created_by, client_request_id) key, so only one insert can win.
      const clientRequestId = typeof req.body?.client_request_id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(req.body.client_request_id)
        ? req.body.client_request_id
        : null;
      const returnExisting = async () => {
        const existingId = clientRequestId ? await CampaignModel.findByClientRequest(req.user.user_id, clientRequestId) : null;
        return existingId
          ? res.status(200).json({ success: true, duplicate: true, data: serializeCampaign(await CampaignModel.findById(existingId), req.user) })
          : null;
      };
      if (clientRequestId) {
        const sent = await returnExisting();
        if (sent) return sent;
      }

      const { value, errors } = await this.buildCampaignValues(req);
      if (!errors.length) errors.push(...(await validateRichContent(value)).errors);
      if (errors.length) return res.status(400).json({ success: false, message: errors[0], errors });

      const scope = await AudienceModel.getScope(req.user);
      const permission = checkAudiencePermission(value.audience_type, value.audience_filter, scope);
      if (!permission.allowed) return deny(req, res, { action: "create", reason: permission.reason });

      value.estimated_recipients = (await AudienceModel.preview(value.audience_type, value.audience_filter, scope)).total;
      let campaignId;
      try {
        campaignId = await CampaignModel.create(value, req.user, { clientRequestId });
      } catch (error) {
        // A concurrent request with the same id won the race.
        if (error.code === "ER_DUP_ENTRY" && clientRequestId) {
          const sent = await returnExisting();
          if (sent) return sent;
        }
        throw error;
      }
      await CampaignModel.audit({
        campaignId, actor: req.user, action: "created",
        details: { audience_type: value.audience_type, category: value.category },
        ip: req.ip,
      });
      return res.status(201).json({ success: true, data: serializeCampaign(await CampaignModel.findById(campaignId), req.user) });
    } catch (error) {
      return handleError(res, error, "create campaign");
    }
  }

  async updateCampaign(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "update");
      if (!campaign) return undefined;
      if (!EDITABLE_STATUSES.includes(campaign.status) || (campaign.status === "scheduled" && campaign.occurrences_started > 0)) {
        return res.status(409).json({ success: false, message: "This campaign has started sending. Cancel it and create a new campaign instead." });
      }
      if (campaignExpired(campaign)) return refuseExpired(res);

      const { value, errors } = await this.buildCampaignValues(req, campaign);
      if (!errors.length) errors.push(...(await validateRichContent(value)).errors);
      if (errors.length) return res.status(400).json({ success: false, message: errors[0], errors });

      const scope = await AudienceModel.getScope(req.user);
      const permission = checkAudiencePermission(value.audience_type, value.audience_filter, scope);
      if (!permission.allowed) return deny(req, res, { action: "update", campaignId: campaign.campaign_id, reason: permission.reason });

      value.estimated_recipients = (await AudienceModel.preview(value.audience_type, value.audience_filter, scope)).total;
      const updated = await CampaignModel.update(campaign.campaign_id, value, req.user, EDITABLE_STATUSES);
      if (!updated) return res.status(409).json({ success: false, message: "The campaign changed while you were editing. Reload and try again." });

      // Editing an unsent campaign takes it off the schedule until it is sent
      // or scheduled again. Historical approval fields are kept, not erased.
      if (campaign.status !== "draft") {
        await CampaignModel.transition(campaign.campaign_id, EDITABLE_STATUSES, "draft", { next_run_at: null });
      }
      await CampaignModel.audit({ campaignId: campaign.campaign_id, actor: req.user, action: "updated", details: { previous_status: campaign.status }, ip: req.ip });
      return res.json({ success: true, data: serializeCampaign(await CampaignModel.findById(campaign.campaign_id), req.user) });
    } catch (error) {
      return handleError(res, error, "update campaign");
    }
  }

  /** Sends only to the NOTIFICATION_TEST_USER_IDS allow-list, never to the audience. */
  /**
   * Send test: ONE allow-listed test employee, ONE registered device, one FCM
   * send with no retry (singleDeviceTestPush). Never a multi-device or
   * audience send; never changes the campaign's status; needs no worker.
   * Test accounts are development accounts, so consent rules are not applied.
   * body: { user_id?, device_id?, language? } - required when ambiguous.
   */
  async testCampaign(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "test");
      if (!campaign) return undefined;
      if (["cancelled", "expired"].includes(campaign.status)) {
        return res.status(409).json({ success: false, message: "Cancelled campaigns cannot be tested." });
      }
      if (campaignExpired(campaign)) return refuseExpired(res);

      const testUsers = await AudienceModel.getTestUsers();
      if (!testUsers.length) {
        return deny(req, res, {
          action: "test", campaignId: campaign.campaign_id, status: 400,
          reason: "No authorised test users are configured. Set NOTIFICATION_TEST_USER_IDS in the server configuration.",
        });
      }
      const requestedUser = req.body?.user_id == null ? null : Number(req.body.user_id);
      const user = requestedUser == null
        ? (testUsers.length === 1 ? testUsers[0] : null)
        : testUsers.find((candidate) => Number(candidate.user_id) === requestedUser);
      if (!user) {
        return deny(req, res, {
          action: "test", campaignId: campaign.campaign_id, status: requestedUser == null ? 400 : 403,
          reason: requestedUser == null ? "Choose which test employee should receive the test." : "That employee is not an authorised test user.",
        });
      }
      const deviceId = req.body?.device_id == null || req.body.device_id === "" ? null : Number(req.body.device_id);
      if (deviceId != null && !(Number.isSafeInteger(deviceId) && deviceId > 0)) {
        return res.status(400).json({ success: false, message: "Choose a valid test device." });
      }

      const forcedLanguage = ["en", "hi", "mr"].includes(req.body?.language) ? req.body.language : null;
      let rendered;
      try {
        rendered = renderCampaignForRecipient(campaign, { language: forcedLanguage || user.language, firstName: String(user.name || "").split(/\s+/)[0] });
      } catch (error) {
        if (!(error instanceof TemplateRenderError)) throw error;
        return res.status(400).json({ success: false, message: error.message });
      }
      // Same image/destination checks as a real send, so the test is faithful.
      const delivery = await buildDeliveryContext(campaign);
      const payload = buildCampaignPayload(campaign, { user_id: user.user_id, occurrence_no: 0 }, rendered, delivery);
      payload.metadata = { ...payload.metadata, test: true };
      payload.idempotency_key = undefined;
      payload.reference_id = `campaign-test-${campaign.campaign_id}-${Date.now()}`;

      let outcome;
      try {
        outcome = await sendToSingleDevice(user.user_id, payload, { deviceId });
      } catch (error) {
        if (!(error instanceof TestPushError)) throw error;
        await CampaignModel.audit({ campaignId: campaign.campaign_id, actor: req.user, action: "test_sent", decision: "denied", details: { user_id: user.user_id, device_id: deviceId, reason: error.code, ...(error.details || {}) }, ip: req.ip });
        const message = error.code === "DEVICE_NOT_UNIQUE" && error.details?.primaryProjectDevices > 1
          ? "This test employee has more than one registered device. Choose the device to send to."
          : error.message;
        return res.status(error.status).json({ success: false, code: error.code, message, devices: error.details });
      }

      const result = {
        user_id: user.user_id,
        name: user.name,
        language: rendered.language,
        image_sent: Boolean(payload.image_url),
        image_fallback: Boolean(payload.metadata.image_fallback),
        destination: payload.screen || null,
        destination_blocked: delivery.blocked,
        inbox_saved: Boolean(outcome.notificationId),
        devices_attempted: 1,
        firebase_accepted: outcome.accepted ? 1 : 0,
        device: outcome.device,
        fcm_message_id: outcome.fcmMessageId,
        channel: outcome.channel,
        skipped_reason: null,
        errors: outcome.accepted ? [] : [outcome.errorCode],
      };
      await CampaignModel.audit({
        campaignId: campaign.campaign_id, actor: req.user, action: "test_sent", decision: outcome.accepted ? "allowed" : "failed",
        details: { users: [user.user_id], device_id: outcome.device.id, notification_id: outcome.notificationId, fcm_message_id: outcome.fcmMessageId, error_code: outcome.errorCode },
        ip: req.ip,
      });
      return res.status(outcome.accepted ? 200 : 502).json({ success: outcome.accepted, data: [result], ...(outcome.accepted ? {} : { message: `Firebase did not accept the test (${outcome.errorCode}). It was not retried.` }) });
    } catch (error) {
      return handleError(res, error, "test campaign");
    }
  }

  /** The allow-listed test employees and their registered devices (tokens masked). */
  async testDevices(req, res) {
    try {
      const users = await AudienceModel.getTestUsers();
      const devices = await listTestDevices(users.map((user) => Number(user.user_id)));
      return res.json({
        success: true,
        data: users.map((user) => ({
          user_id: Number(user.user_id),
          name: user.name,
          devices: devices.filter((device) => device.user_id === Number(user.user_id)),
        })),
      });
    } catch (error) {
      return handleError(res, error, "test devices");
    }
  }

  /**
   * Send Now or Schedule, directly by the sender (no admin approval).
   * body: { mode: "now" | "schedule", send_date?, send_time?, timezone?, confirm_recipients? }
   * Also reschedules (or sends now) a scheduled campaign that has not started.
   * The status change is a compare-and-set, so repeated clicks cannot queue
   * the campaign twice, and recipients are materialised once per occurrence.
   */
  async sendCampaign(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "send");
      if (!campaign) return undefined;
      if (!canSendNotifications(req.user)) {
        return deny(req, res, { action: "send", campaignId: campaign.campaign_id, reason: "Your account is not allowed to send notifications." });
      }
      const notStarted = Number(campaign.occurrences_started || 0) === 0;
      if (!SENDABLE_STATUSES.includes(campaign.status) || (campaign.status === "scheduled" && !notStarted)) {
        return res.status(409).json({ success: false, message: "This campaign has already started sending or is closed." });
      }
      if (campaignExpired(campaign)) return refuseExpired(res);

      const mode = req.body?.mode === "now" ? "now" : "schedule";
      const now = new Date();

      // Resolve the delivery time: Send Now ignores any stored schedule.
      let deliveryMode = mode === "now" ? "now" : campaign.delivery_mode === "now" ? "once" : campaign.delivery_mode;
      let scheduledAt = mode === "now" ? now : campaign.scheduled_at;
      let timezone = campaign.timezone;
      if (mode === "schedule" && (req.body?.send_date || req.body?.send_time)) {
        const moduleValue = MODULE_OPTIONS.find((option) => option.module === campaign.module && !option.screen)?.value || "common";
        const { value, errors } = validateCampaignInput({ ...campaign, module: moduleValue, ...req.body, delivery_mode: deliveryMode });
        const timeErrors = errors.filter((error) => /date|time|Expiry/i.test(error));
        if (timeErrors.length) return res.status(400).json({ success: false, message: timeErrors[0] });
        scheduledAt = value.scheduled_at;
        timezone = value.timezone;
      }

      const errors = validateForSubmission({ ...campaign, delivery_mode: deliveryMode, scheduled_at: scheduledAt }, now);
      if (campaign.expires_at && scheduledAt && scheduledAt >= campaign.expires_at) errors.push("The campaign expires before it would be sent.");
      if (campaign.source === "template") {
        const template = await loadTemplate(campaign.template_id);
        if (!template || Number(template.is_enabled) !== 1) {
          errors.push("The selected template is disabled. Enable it in the Template Library, or switch to \"Write a new notification\".");
        }
      }
      errors.push(...(await validateRichContent(campaign, { checkReachable: true })).errors);
      if (errors.length) return res.status(400).json({ success: false, message: errors[0], errors });

      const scope = await AudienceModel.getScope(req.user);
      const permission = checkAudiencePermission(campaign.audience_type, campaign.audience_filter, scope);
      if (!permission.allowed) return deny(req, res, { action: "send", campaignId: campaign.campaign_id, reason: permission.reason });

      const preview = await AudienceModel.preview(campaign.audience_type, campaign.audience_filter, scope);
      if (!preview.total) return res.status(400).json({ success: false, message: "The selected audience has no active employees." });

      // Truthful status: never accept Send Now when pushes cannot leave.
      if (mode === "now" && !firebaseStatus.enabled) {
        return res.status(409).json({
          success: false,
          code: "FIREBASE_UNAVAILABLE",
          message: firebaseStatus.credentialCheck === "pending"
            ? "Firebase credentials are still being verified on the server. Try again in a few seconds."
            : `Push sending is not configured on the server (${firebaseStatus.reason || "Firebase disabled"}). Save as draft or schedule for later.`,
        });
      }

      // Nor when nothing could be delivered: no worker on this server, an
      // expiry the worker cannot meet, or nobody who opted in. A later
      // schedule is still accepted (consent or the environment can change
      // before it runs) but says so instead of looking like progress.
      const readiness = await AudienceModel.deliveryReadiness(campaign.audience_type, campaign.audience_filter, scope, campaign.category, sendableProjectIds());
      const blockers = sendBlockers({
        category: campaign.category,
        audience: readiness,
        schedulerRunning: campaignWorkerState().campaignWorkerEnabled,
        firebaseEnabled: true, // handled above, with its own message
        startAt: scheduledAt,
        expiresAt: campaign.expires_at,
      });
      if (blockers.includes("expiry_too_close")) {
        return res.status(400).json({ success: false, code: "EXPIRY_TOO_CLOSE", message: `${BLOCKER_MESSAGES.expiry_too_close} Choose a later expiry or clear it.` });
      }
      if (mode === "now" && blockers.length) {
        return res.status(409).json({ success: false, code: blockers[0].toUpperCase(), message: BLOCKER_MESSAGES[blockers[0]], blockers, audience: readiness });
      }

      // One explicit confirmation of the exact audience size for large sends.
      if (preview.total > LARGE_SEND_THRESHOLD && Number(req.body?.confirm_recipients) !== preview.total) {
        return res.status(409).json({
          success: false,
          code: "CONFIRMATION_REQUIRED",
          message: `This will reach ${preview.total} employees. Confirm the recipient count to continue.`,
          recipients: preview.total,
        });
      }

      const moved = await CampaignModel.transition(campaign.campaign_id, SENDABLE_STATUSES, "scheduled", {
        delivery_mode: deliveryMode,
        scheduled_at: scheduledAt,
        timezone,
        next_run_at: scheduledAt,
        submitted_at: now,
        estimated_recipients: preview.total,
        rejection_reason: null,
      });
      if (!moved) return res.status(409).json({ success: false, message: "The campaign changed. Reload and try again." });
      // Send Now: start a worker run straight away instead of waiting for the
      // next minute's tick. Only when this process runs the worker; all the
      // usual checks (scope, consent, quiet hours, caps) happen inside it.
      if (mode === "now" && campaignWorkerState().campaignWorkerEnabled) {
        setImmediate(() => runCampaignWorkerExclusive().catch((error) => console.error("[Campaign Worker] Send-now run failed:", error.message)));
      }
      await CampaignModel.audit({
        campaignId: campaign.campaign_id,
        actor: req.user,
        action: mode === "now" ? "send_now" : "scheduled",
        details: {
          next_run_at: toSqlUtc(scheduledAt), timezone, recipients: preview.total, eligible_languages: preview.languages,
          approved_languages: campaign.approved_languages || "",
          consented: readiness.consented, reachable: readiness.reachable, ...(blockers.length ? { blockers } : {}),
        },
        ip: req.ip,
      });

      return res.json({
        success: true,
        data: serializeCampaign(await CampaignModel.findById(campaign.campaign_id), req.user),
        warning: !firebaseStatus.enabled
          ? "Firebase is not configured. The campaign stays queued and is sent once push credentials are installed."
          : blockers.length ? blockers.map((code) => BLOCKER_MESSAGES[code]).join(" ") : null,
      });
    } catch (error) {
      return handleError(res, error, "send campaign");
    }
  }

  /**
   * Re-queue recipients whose push failed for a retryable reason (Firebase
   * outage, configuration, network). Their inbox row already exists and is
   * reused, so a retry never creates a second notification.
   */
  async retryFailed(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "retry");
      if (!campaign) return undefined;
      if (!canSendNotifications(req.user)) return deny(req, res, { action: "retry", campaignId: campaign.campaign_id, reason: "Your account is not allowed to send notifications." });
      if (!["completed", "partially_failed", "failed"].includes(campaign.status)) {
        return res.status(409).json({ success: false, message: "Only finished campaigns with failures can be retried." });
      }
      if (campaignExpired(campaign)) return refuseExpired(res);
      if (!firebaseStatus.enabled) {
        return res.status(409).json({ success: false, code: "FIREBASE_UNAVAILABLE", message: "Push sending is not configured on the server, so a retry would fail again." });
      }
      // Company access may have been revoked since the campaign was sent.
      const scope = await AudienceModel.getScope(req.user);
      const permission = checkAudiencePermission(campaign.audience_type, campaign.audience_filter, scope);
      if (!permission.allowed) return deny(req, res, { action: "retry", campaignId: campaign.campaign_id, reason: permission.reason });

      const requeued = await CampaignModel.requeueFailedRecipients(campaign.campaign_id, campaign.occurrences_started, RETRYABLE_ERROR_CODES);
      if (!requeued) return res.status(409).json({ success: false, message: "No failed recipients are eligible for retry (permanent errors such as invalid devices are not retried)." });
      await CampaignModel.transition(campaign.campaign_id, ["completed", "partially_failed", "failed"], "sending");
      await CampaignModel.audit({ campaignId: campaign.campaign_id, actor: req.user, action: "retry_failed", details: { requeued }, ip: req.ip });
      return res.json({ success: true, requeued, data: serializeCampaign(await CampaignModel.findById(campaign.campaign_id), req.user) });
    } catch (error) {
      return handleError(res, error, "retry failed");
    }
  }

  async cancelCampaigns(req, res) {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
      return res.status(400).json({ success: false, message: "Choose 1 to 100 valid campaign IDs." });
    }
    try {
      const cancelled = [];
      for (const id of new Set(ids)) {
        const result = await this.callInternal("cancelCampaign", req, { params: { id: String(id) } });
        if (result.body?.success) cancelled.push(id);
      }
      return res.json({ success: true, data: { cancelled } });
    } catch (error) {
      return handleError(res, error, "cancel campaigns");
    }
  }

  async cancelCampaign(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "cancel");
      if (!campaign) return undefined;
      const moved = await CampaignModel.transition(campaign.campaign_id, CANCELLABLE_STATUSES, "cancelled", {
        cancelled_by: req.user.user_id, cancelled_at: new Date(), next_run_at: null,
      });
      if (!moved) return res.status(409).json({ success: false, message: "This campaign can no longer be cancelled." });
      const cancelledRecipients = await CampaignModel.cancelPendingRecipients(campaign.campaign_id);
      await CampaignModel.audit({ campaignId: campaign.campaign_id, actor: req.user, action: "cancelled", details: { previous_status: campaign.status, cancelled_recipients: cancelledRecipients }, ip: req.ip });
      return res.json({ success: true, data: serializeCampaign(await CampaignModel.findById(campaign.campaign_id), req.user) });
    } catch (error) {
      return handleError(res, error, "cancel campaign");
    }
  }

  async campaignRecipients(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "view_recipients");
      if (!campaign) return undefined;
      const status = ["pending", "processing", "sent", "inbox_only", "failed", "skipped", "cancelled"].includes(req.query.status) ? req.query.status : null;
      const data = await CampaignModel.listRecipients(campaign.campaign_id, { status, page: req.query.page, limit: req.query.limit });
      return res.json({ success: true, data });
    } catch (error) {
      return handleError(res, error, "campaign recipients");
    }
  }

  async campaignAttempts(req, res) {
    try {
      const campaign = await this.loadManaged(req, res, "view_attempts");
      if (!campaign) return undefined;
      const data = await CampaignModel.listAttempts(campaign.campaign_id, { page: req.query.page, limit: req.query.limit });
      return res.json({ success: true, data });
    } catch (error) {
      return handleError(res, error, "campaign attempts");
    }
  }

  /* ================= AUDIENCE ================= */
  async previewAudience(req, res) {
    try {
      const { value } = validateCampaignInput({ ...(req.body || {}), name: "preview", module: "common", category: req.body?.category || "marketing", title_en: "x", body_en: "x" });
      const scope = await AudienceModel.getScope(req.user);
      const permission = checkAudiencePermission(value.audience_type, value.audience_filter, scope);
      if (!permission.allowed) return res.json({ success: true, data: { allowed: false, reason: permission.reason } });

      const preview = await AudienceModel.preview(value.audience_type, value.audience_filter, scope);
      const eligible = value.category === "marketing" ? preview.marketingConsented
        : value.category === "engagement" ? preview.engagementConsented
          : preview.total;
      const dailyCap = value.category === "announcement"
        ? Number(process.env.NOTIFICATION_ANNOUNCEMENT_DAILY_CAP || 2)
        : Number(process.env.NOTIFICATION_PROMO_DAILY_CAP || 2);
      const readiness = await AudienceModel.deliveryReadiness(value.audience_type, value.audience_filter, scope, value.category, sendableProjectIds(), {
        dailyCap, sinceUtc: toSqlUtc(startOfDayUtc(new Date(), EMPLOYEE_TIMEZONE)),
      });
      return res.json({
        success: true,
        data: {
          allowed: true, ...preview, eligible, category: value.category,
          // Why employees drop out, and who is reachable on the current app build.
          optedOut: readiness.optedOut, reachable: readiness.reachable, unknownProjectDevices: readiness.unknownProjectDevices,
          // Recomputed on every preview call (and again by the send guard).
          unreachable: readiness.unreachable, expectedDeviceAttempts: readiness.expectedDeviceAttempts,
          otherProjectOnly: readiness.otherProjectOnly, missingPreferences: readiness.missingPreferences,
          // Send now today reaches only reachableAfterCap: the rest already had their daily limit.
          dailyCap, cappedToday: readiness.cappedToday, reachableAfterCap: readiness.reachableAfterCap,
        },
      });
    } catch (error) {
      return handleError(res, error, "audience preview");
    }
  }

  async audienceCompanies(req, res) {
    try {
      const scope = await AudienceModel.getScope(req.user);
      return res.json({ success: true, data: await AudienceModel.listCompanies(scope) });
    } catch (error) {
      return handleError(res, error, "audience companies");
    }
  }

  async audienceEmployees(req, res) {
    try {
      const scope = await AudienceModel.getScope(req.user);
      const rows = await AudienceModel.searchEmployees(scope, {
        search: String(req.query.search || "").trim().slice(0, 80),
        companyId: positiveInt(req.query.company_id),
      });
      return res.json({ success: true, data: rows });
    } catch (error) {
      return handleError(res, error, "audience employees");
    }
  }

  /** Server-side render of all three languages, using the delivery code path. */
  async renderPreview(req, res) {
    try {
      const { value } = validateCampaignInput({ ...(req.body || {}), name: req.body?.name || "preview", category: req.body?.category || "marketing" });
      const campaign = { ...value, approved_languages: parseApprovedLanguages(req.body?.approved_languages).join(",") };
      const previews = {};
      for (const language of ["en", "hi", "mr"]) {
        try {
          const rendered = renderCampaignForRecipient(campaign, { language, firstName: "Asha" });
          previews[language] = { ...rendered, fallback: rendered.language !== language };
        } catch (error) {
          if (!(error instanceof TemplateRenderError)) throw error;
          previews[language] = { error: error.message, missing: error.missing };
        }
      }
      return res.json({ success: true, data: previews });
    } catch (error) {
      return handleError(res, error, "render preview");
    }
  }

  /* ================= ANALYTICS ================= */
  async analytics(req, res) {
    try {
      const { fromUtc, toUtc } = parseDateRange(req.query);
      const visible = CampaignModel.visibilityFilter(req.user);
      const where = [visible.sql];
      const params = [...visible.params];
      if (fromUtc) { where.push(`${sessionToUtcSql("r.created_at")} >= ?`); params.push(fromUtc); }
      if (toUtc) { where.push(`${sessionToUtcSql("r.created_at")} < ?`); params.push(toUtc); }

      const [byModule] = await db.query(
        `SELECT nc.module, COUNT(DISTINCT nc.campaign_id) AS campaigns, COUNT(r.recipient_id) AS recipients,
                SUM(r.status = 'sent') AS sent, SUM(r.devices_accepted > 0) AS firebase_accepted,
                SUM(r.status = 'failed') AS failed, SUM(r.status = 'skipped') AS skipped, SUM(n.is_read = 1) AS read_in_inbox
         FROM notification_campaign_recipients r
         JOIN notification_campaigns nc ON nc.campaign_id = r.campaign_id
         LEFT JOIN notifications n ON n.notification_id = r.notification_id
         WHERE ${where.join(" AND ")}
         GROUP BY nc.module ORDER BY recipients DESC`,
        params,
      );
      const [byLanguage] = await db.query(
        `SELECT r.language, COUNT(*) AS recipients, SUM(r.status = 'sent') AS sent
         FROM notification_campaign_recipients r JOIN notification_campaigns nc ON nc.campaign_id = r.campaign_id
         WHERE ${where.join(" AND ")} GROUP BY r.language`,
        params,
      );
      const [skipReasons] = await db.query(
        `SELECT COALESCE(r.skip_reason, r.last_error_code) AS reason, r.status, COUNT(*) AS total
         FROM notification_campaign_recipients r JOIN notification_campaigns nc ON nc.campaign_id = r.campaign_id
         WHERE ${where.join(" AND ")} AND r.status IN ('skipped', 'failed')
         GROUP BY reason, r.status ORDER BY total DESC LIMIT 20`,
        params,
      );
      // Days are calendar days in the employee timezone (not the DB session's).
      const employeeOffset = utcOffsetString(EMPLOYEE_TIMEZONE);
      const [byDay] = await db.query(
        `SELECT DATE(CONVERT_TZ(r.updated_at, @@session.time_zone, ?)) AS day, SUM(r.status = 'sent') AS sent,
                SUM(r.devices_accepted > 0) AS firebase_accepted, SUM(r.status = 'inbox_only') AS inbox_only, SUM(r.status = 'failed') AS failed
         FROM notification_campaign_recipients r JOIN notification_campaigns nc ON nc.campaign_id = r.campaign_id
         WHERE ${where.join(" AND ")} GROUP BY DATE(CONVERT_TZ(r.updated_at, @@session.time_zone, ?)) ORDER BY day DESC LIMIT 31`,
        [employeeOffset, ...params, employeeOffset],
      );

      // Rich-content breakdowns need migration 20261028_01; text analytics work without it.
      let byContent = [];
      let opensAvailable = false;
      try {
        [byContent] = await db.query(
          `SELECT nc.content_type, COALESCE(nc.destination_type, 'module_default') AS destination_type,
                  COUNT(DISTINCT nc.campaign_id) AS campaigns, COUNT(r.recipient_id) AS recipients,
                  SUM(r.devices_accepted > 0) AS firebase_accepted, SUM(r.status = 'failed') AS failed,
                  SUM(r.attempts > 1) AS retried, SUM(r.image_fallback = 1) AS image_fallbacks,
                  SUM(oe.opened_target) AS opened_target, SUM(oe.opened_fallback) AS opened_fallback
           FROM notification_campaign_recipients r
           JOIN notification_campaigns nc ON nc.campaign_id = r.campaign_id
           LEFT JOIN (
             SELECT notification_id, user_id, MAX(outcome = 'opened_target') AS opened_target,
                    MAX(outcome = 'fallback') AS opened_fallback
             FROM notification_open_events GROUP BY notification_id, user_id
           ) oe ON oe.notification_id = r.notification_id AND oe.user_id = r.user_id
           WHERE ${where.join(" AND ")}
           GROUP BY nc.content_type, COALESCE(nc.destination_type, 'module_default')
           ORDER BY recipients DESC`,
          params,
        );
        opensAvailable = true;
      } catch (error) {
        if (!["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(error.code)) throw error;
      }

      // Headline totals and per-category figures, campaigns only (automatic
      // operational notifications are never mixed in). Device-level counts
      // come from the push attempt log; opens only from app-reported taps.
      const [[totals]] = await db.query(
        `SELECT COUNT(DISTINCT nc.campaign_id) AS campaigns, COUNT(r.recipient_id) AS recipients,
                COUNT(n.notification_id) AS in_inbox, SUM(r.status = 'skipped') AS excluded,
                SUM(r.notification_id IS NOT NULL OR r.attempts > 0) AS eligible,
                SUM(r.status = 'skipped' AND r.skip_reason IN ('daily_cap_reached','quiet_hours','opted_out','no_consent_record')) AS policy_skipped,
                SUM(r.status = 'inbox_only' AND r.skip_reason = 'no_active_device') AS no_active_device,
                SUM(r.status = 'inbox_only' AND r.skip_reason = 'no_compatible_device') AS no_compatible_device,
                SUM(r.status IN ('pending', 'processing')) AS queued,
                SUM(r.devices_accepted > 0) AS firebase_accepted, SUM(r.status = 'failed') AS failed
         FROM notification_campaign_recipients r JOIN notification_campaigns nc ON nc.campaign_id = r.campaign_id
         LEFT JOIN notifications n ON n.notification_id = r.notification_id AND n.user_id = r.user_id
         WHERE ${where.join(" AND ")}`,
        params,
      );
      const [byCategory] = await db.query(
        `SELECT nc.category, COUNT(DISTINCT nc.campaign_id) AS campaigns, COUNT(r.recipient_id) AS recipients,
                SUM(r.devices_accepted > 0) AS firebase_accepted, SUM(r.status = 'failed') AS failed,
                SUM(r.status = 'skipped') AS excluded
         FROM notification_campaign_recipients r JOIN notification_campaigns nc ON nc.campaign_id = r.campaign_id
         WHERE ${where.join(" AND ")} GROUP BY nc.category ORDER BY recipients DESC`,
        params,
      );
      const push = await CampaignModel.pushAttemptSummary(where.join(" AND "), params);
      let opened = null;
      let openedWithAcceptedPush = null;
      if (opensAvailable) {
        const [[row]] = await db.query(
          `SELECT COUNT(DISTINCT oe.notification_id) AS opened,
                  COUNT(DISTINCT CASE WHEN r.devices_accepted > 0 THEN oe.notification_id END) AS opened_with_accepted_push
           FROM notification_campaign_recipients r JOIN notification_campaigns nc ON nc.campaign_id = r.campaign_id
           JOIN notification_open_events oe ON oe.notification_id = r.notification_id AND oe.user_id = r.user_id
           WHERE ${where.join(" AND ")}`,
          params,
        );
        opened = Number(row.opened || 0);
        openedWithAcceptedPush = Number(row.opened_with_accepted_push || 0);
      }
      const accepted = Number(totals.firebase_accepted || 0);
      const summary = {
        campaigns: Number(totals.campaigns || 0),
        recipients: Number(totals.recipients || 0),
        eligible: Number(totals.eligible || 0),
        policySkipped: Number(totals.policy_skipped || 0),
        noActiveDevice: Number(totals.no_active_device || 0),
        noCompatibleDevice: Number(totals.no_compatible_device || 0),
        inInbox: Number(totals.in_inbox || 0),
        excluded: Number(totals.excluded || 0),
        queued: Number(totals.queued || 0),
        firebaseAccepted: accepted,
        failed: Number(totals.failed || 0),
        deviceAttempts: push?.attempts ?? null,
        deviceAccepted: push?.accepted ?? null,
        deviceRejected: push?.rejected ?? null,
        invalidRegistrations: push?.invalidRegistrations ?? null,
        // Taps reported by the app; null when open tracking is unavailable.
        opened,
        // Opens per employee whose push Firebase accepted. A lower bound:
        // taps on old app builds are not reported. Device delivery is not
        // measurable (FCM acceptance is not proof of display).
        openRate: openedWithAcceptedPush === null || !accepted ? null : Math.round((openedWithAcceptedPush / accepted) * 1000) / 10,
      };

      const n = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === "string" && /^\d+$/.test(value) && key !== "day" ? Number(value) : value])));
      return res.json({
        success: true,
        data: { summary, firebaseErrors: push?.errors ?? null, byCategory: n(byCategory), byModule: n(byModule), byLanguage: n(byLanguage), skipReasons: n(skipReasons), byDay: n(byDay), byContent: n(byContent), opensAvailable },
      });
    } catch (error) {
      return handleError(res, error, "analytics");
    }
  }

  /* ================= CATALOG (read-only, existing product/service tables) ================= */
  // The catalog is shared across companies, so it is not RM-scoped; the
  // audience (who receives the campaign) remains company-scoped.
  async catalogProducts(req, res) {
    try {
      const ids = String(req.query.ids || "").split(",").map(Number).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 20);
      const data = ids.length
        ? await MediaModel.productsByIds(ids)
        : await MediaModel.searchProducts({ search: String(req.query.search || "").trim().slice(0, 80), categoryId: positiveInt(req.query.category_id) });
      return res.json({ success: true, data });
    } catch (error) {
      return handleError(res, error, "catalog products");
    }
  }

  async catalogOptions(req, res) {
    try {
      const kind = req.params.kind;
      const loaders = {
        categories: () => MediaModel.listCategories(),
        services: () => MediaModel.listServices({ search: String(req.query.search || "").trim().slice(0, 80) }),
        "service-categories": () => MediaModel.listServiceCategories(),
        "service-banners": () => MediaModel.listServiceBanners(),
        promotions: () => MediaModel.listOfferCampaigns(),
        "promotional-banners": () => MediaModel.listPromotionalBanners(),
      };
      if (!loaders[kind]) return res.status(404).json({ success: false, message: "Unknown catalog list" });
      return res.json({ success: true, data: await loaders[kind]() });
    } catch (error) {
      return handleError(res, error, "catalog options");
    }
  }

  /* ================= MEDIA LIBRARY ================= */
  async listMedia(req, res) {
    try {
      const source = ["upload", "product", "service", "service_banner", "category"].includes(req.query.source) ? req.query.source : null;
      const language = ["en", "hi", "mr", "neutral"].includes(req.query.language) ? req.query.language : null;
      return res.json({ success: true, data: await MediaModel.listMedia({ source, language, page: req.query.page, limit: req.query.limit }) });
    } catch (error) {
      return handleError(res, error, "list media");
    }
  }

  async storeMedia(req, buffer, { source, sourceRefId = null, label = null, declaredMime = null }) {
    const image = await normalizeNotificationImage(buffer, { declaredMime });
    const key = notificationStorageKey();
    await uploadToR2(image.buffer, key, image.mimeType);
    const language = ["en", "hi", "mr"].includes(req.body?.language) ? req.body.language : null;
    const media = await MediaModel.insertMedia({
      source,
      source_ref_id: sourceRefId,
      label: label ? String(label).slice(0, 150) : null,
      language,
      storage_key: key,
      public_url: getPublicUrl(key),
      mime_type: image.mimeType,
      width: image.width,
      height: image.height,
      bytes: image.bytes,
    }, req.user);
    await CampaignModel.audit({ actor: req.user, action: "media_added", details: { media_id: media.media_id, source, source_ref_id: sourceRefId, bytes: image.bytes }, ip: req.ip });
    return media;
  }

  async uploadMedia(req, res) {
    try {
      if (!req.file) return res.status(400).json({ success: false, message: "Choose an image file to upload." });
      const media = await this.storeMedia(req, req.file.buffer, {
        source: "upload",
        label: req.body?.label || req.file.originalname,
        declaredMime: req.file.mimetype,
      });
      return res.status(201).json({ success: true, data: media });
    } catch (error) {
      return handleError(res, error, "upload media");
    }
  }

  /** Copy an approved catalog image (product/service/banner/category) into the library. */
  async importMedia(req, res) {
    try {
      const source = req.body?.source;
      const id = positiveInt(req.body?.id);
      if (!["product", "service", "service_banner", "category"].includes(source) || !id) {
        return res.status(400).json({ success: false, message: "Choose a product, service, banner or category image." });
      }
      const sourceUrl = await MediaModel.sourceImage(source, id);
      if (!sourceUrl) return res.status(404).json({ success: false, message: "That item has no available image, or is not published." });
      const buffer = await fetchAllowedImage(sourceUrl.split("?")[0]);
      const media = await this.storeMedia(req, buffer, { source, sourceRefId: String(id), label: req.body?.label });
      return res.status(201).json({ success: true, data: media });
    } catch (error) {
      return handleError(res, error, "import media");
    }
  }

  async archiveMedia(req, res) {
    try {
      const mediaId = positiveInt(req.params.id);
      const media = mediaId ? await MediaModel.findById(mediaId) : null;
      if (!media) return res.status(404).json({ success: false, message: "Image not found" });
      // The library is shared by all RMs (the router admits RMs only). Archiving
      // stops future use; scheduled campaigns using it fall back to text and are flagged.
      await MediaModel.archiveMedia(mediaId);
      await CampaignModel.audit({ actor: req.user, action: "media_archived", details: { media_id: mediaId }, ip: req.ip });
      return res.json({ success: true });
    } catch (error) {
      return handleError(res, error, "archive media");
    }
  }

  async checkMedia(req, res) {
    try {
      const media = await MediaModel.findById(positiveInt(req.params.id));
      if (!media || media.status !== "active") return res.status(404).json({ success: false, message: "Image not found" });
      return res.json({ success: true, data: await checkImageAvailable(media.public_url) });
    } catch (error) {
      return handleError(res, error, "check media");
    }
  }

  /** Resolve which image each language would receive, for the composer preview. */
  async previewMedia(req, res) {
    try {
      const media = req.body?.media && typeof req.body.media === "object" ? req.body.media : {};
      const rows = await MediaModel.findActiveByIds(Object.values(media));
      const byId = new Map(rows.map((row) => [Number(row.media_id), row]));
      const campaign = { ...req.body, media, content_type: req.body?.content_type || "image" };
      const perLanguage = Object.fromEntries(["en", "hi", "mr"].map((lang) => [lang, byId.get(Number(mediaIdForLanguage(media, lang))) || null]));
      return res.json({ success: true, data: { perLanguage, warnings: mediaLanguageWarnings(campaign, byId) } });
    } catch (error) {
      return handleError(res, error, "preview media");
    }
  }

  /* ================= BULK CAMPAIGNS (Excel / CSV import & export) ================= */

  /** Calls another handler of this controller in-process, so bulk rows get exactly the same checks. */
  async callInternal(name, req, { body = {}, params = {} } = {}) {
    const out = { status: 200, body: null };
    const res = { status(code) { out.status = code; return res; }, json(payload) { out.body = payload; return res; } };
    await this[name]({ user: req.user, ip: req.ip, headers: req.headers, params, body, query: {} }, res);
    return out;
  }

  async bulkOptions(scope) {
    const [catalog, audienceOptions] = await Promise.all([MediaModel.bulkCatalog(), AudienceModel.audienceOptions(scope)]);
    return { catalog, audienceOptions, scopeGlobal: scope.global };
  }

  sendSheet(res, format, rows, { catalog, audienceOptions, exportMode = false, scopeGlobal = true, fileName }) {
    if (format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}.csv"`);
      return res.send(Bulk.toCsv(rows, exportMode));
    }
    return Bulk.buildWorkbook({ catalog, audienceOptions, rows, exportMode, scopeGlobal }).then((buffer) => {
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}.xlsx"`);
      return res.send(buffer);
    });
  }

  async bulkTemplate(req, res) {
    try {
      const scope = await AudienceModel.getScope(req.user);
      const options = await this.bulkOptions(scope);
      const rows = Bulk.examples(Bulk.exampleDate(), options.catalog);
      return await this.sendSheet(res, req.query.format === "csv" ? "csv" : "xlsx", rows, { ...options, fileName: "notification-campaigns-template" });
    } catch (error) {
      return handleError(res, error, "bulk template");
    }
  }

  /** The caller's campaigns in the import columns (plus status and ID), to edit and re-upload. */
  async bulkExport(req, res) {
    try {
      const scope = await AudienceModel.getScope(req.user);
      const statuses = String(req.query.status || "").split(",").map((status) => status.trim()).filter((status) => /^[a-z_]{1,20}$/.test(status));
      const rows = [];
      for (let page = 1; page <= 20; page++) {
        const result = await CampaignModel.list(req.user, { statuses, page, limit: 100 });
        rows.push(...result.rows);
        if (rows.length >= Number(result.total) || !result.rows.length) break;
      }
      const options = await this.bulkOptions(scope);
      const companies = new Map(options.audienceOptions.map((o) => [o.company_id, o.company_name]));
      const names = {};
      for (const entity of Object.keys(Bulk.ENTITY_LISTS)) {
        const ids = rows.filter((row) => getDestination(row.destination_type)?.entity === entity).map((row) => row.destination_id);
        names[entity] = await MediaModel.catalogNames(entity, ids);
        const active = new Set(options.catalog[entity].map((item) => item.id));
        for (const [id, entry] of names[entity]) entry.active = active.has(id);
      }
      const exported = rows.map((row) => Bulk.campaignToRow(row, { companies, names }));
      return await this.sendSheet(res, req.query.format === "csv" ? "csv" : "xlsx", exported, { exportMode: true, ...options, fileName: "notification-campaigns-export" });
    } catch (error) {
      return handleError(res, error, "bulk export");
    }
  }

  /**
   * Upload a sheet: every row is checked (commit=0). With commit=1 the valid rows are created
   * through createCampaign and, unless schedule=0, scheduled through sendCampaign.
   */
  async bulkUpload(req, res) {
    try {
      if (!req.file) return res.status(422).json({ success: false, message: "Choose an .xlsx or .csv file to upload." });
      const commit = ["1", "true"].includes(String(req.body?.commit));
      const schedule = String(req.body?.schedule ?? "1") !== "0";
      const confirmLarge = ["1", "true"].includes(String(req.body?.confirm_large));
      const sheetRows = Bulk.readRows(req.file.buffer, req.file.originalname);
      if (!sheetRows.length) return res.status(422).json({ success: false, message: "No campaigns found. Add one row per campaign under the header row." });
      if (sheetRows.length > Bulk.MAX_ROWS) return res.status(422).json({ success: false, message: `Upload at most ${Bulk.MAX_ROWS} campaigns at a time.` });

      const scope = await AudienceModel.getScope(req.user);
      if (req.body.edits) {
        let edits;
        try { edits = JSON.parse(req.body.edits); } catch { return res.status(422).json({ success: false, message: "Invalid edits." }); }
        for (const row of sheetRows) {
          const patch = edits?.[row.row_number];
          for (const [key] of Bulk.COLUMNS) if (typeof patch?.[key] === "string") row[key] = patch[key].trim();
        }
      }
      const options = await this.bulkOptions(scope);
      const audienceTotals = new Map();
      const seen = new Set();
      const now = new Date();
      const rows = [];
      for (const sheetRow of sheetRows) {
        const { body, value, errors, labels } = Bulk.rowToBody(sheetRow, { ...options, now });
        const warnings = [];
        if (!errors.length) {
          const permission = checkAudiencePermission(value.audience_type, value.audience_filter, scope);
          if (!permission.allowed) errors.push(permission.reason);
        }
        if (!errors.length) errors.push(...(await validateRichContent(value)).errors);
        const key = `${body.name.toLowerCase()}|${value.scheduled_at?.getTime()}`;
        if (!errors.length && seen.has(key)) errors.push("The same campaign name, date and time appear twice in the file.");
        if (!errors.length) seen.add(key);
        let recipients = null;
        if (!errors.length) {
          const audienceKey = JSON.stringify([value.audience_type, value.audience_filter]);
          if (!audienceTotals.has(audienceKey)) {
            audienceTotals.set(audienceKey, await AudienceModel.bulkPreferences(value.audience_type, value.audience_filter, scope));
          }
          recipients = 0;
          let quiet = 0, excluded = 0;
          const nowMinutes = minutesInZone(value.scheduled_at, EMPLOYEE_TIMEZONE);
          for (const group of audienceTotals.get(audienceKey)) {
            const size = Number(group.employees);
            recipients += size;
            const effective = effectivePreferences(value.category, group);
            const reason = effective.reason || checkPromotionalEligibility({
              category: value.category, preferences: effective.preferences, nowMinutes,
            }).reason;
            if (reason === "quiet_hours") quiet += size;
            else if (reason) excluded += size;
          }
          if (excluded) warnings.push(excluded + " employees currently lack consent for this category.");
          if (quiet) warnings.push(quiet + " employees currently have quiet hours at the scheduled time.");
          if (!recipients) errors.push("This audience has no active employees.");
          else if (recipients > LARGE_SEND_THRESHOLD) warnings.push(`Reaches ${recipients} employees.`);
        }
        const employee = value.scheduled_at && zonedParts(value.scheduled_at, EMPLOYEE_TIMEZONE);
        const employeeTime = employee && [employee.year, employee.month, employee.day, employee.hour, employee.minute].map(n => String(n).padStart(2, "0"));
        rows.push({
          employeeTime: employeeTime && employeeTime.slice(0, 3).join("-") + " " + employeeTime.slice(3).join(":"),
          input: Bulk.rowInput(sheetRow), ...labels,
          expiry_date: body.expiry_date || "", expiry_time: body.expiry_date ? body.expiry_time || "23:59" : "",
          row_number: sheetRow.row_number, name: body.name, module: labels.module, category: labels.category, category_value: body.category,
          destination: labels.destination || "Module default screen", audience: labels.audience, title_en: body.title_en, body_en: body.body_en,
          send_date: body.send_date, send_time: body.send_time, timezone: body.timezone, recipients,
          status: errors.length ? "invalid" : "ready", errors, warnings, body,
        });
      }
      // Daily caps: each employee gets at most N promotional (Marketing + Engagement) and N announcement pushes a day.
      const caps = { promotional: Number(process.env.NOTIFICATION_PROMO_DAILY_CAP || 2), announcement: Number(process.env.NOTIFICATION_ANNOUNCEMENT_DAILY_CAP || 2) };
      const perDay = new Map();
      for (const row of rows.filter((item) => item.status === "ready")) {
        const group = row.category_value === "announcement" ? "announcement" : "promotional";
        const dayKey = `${row.employeeTime.slice(0, 10)}|${group}`;
        perDay.set(dayKey, (perDay.get(dayKey) || 0) + 1);
      }
      for (const row of rows.filter((item) => item.status === "ready")) {
        const group = row.category_value === "announcement" ? "announcement" : "promotional";
        const count = perDay.get(`${row.employeeTime.slice(0, 10)}|${group}`);
        if (count > caps[group]) {
          row.warnings.push(`${count} ${group === "announcement" ? "announcements" : "Marketing/Engagement campaigns"} on ${row.employeeTime.slice(0, 10)} (${EMPLOYEE_TIMEZONE}). Each employee receives at most ${caps[group]} a day; the later ones are skipped for employees who already reached the limit.`);
        }
      }
      const ready = rows.filter((row) => row.status === "ready");
      const large = ready.filter((row) => row.recipients > LARGE_SEND_THRESHOLD).length;
      const summary = () => ({
        total: rows.length, ready: ready.length, invalid: rows.length - ready.length, large, large_threshold: LARGE_SEND_THRESHOLD,
        with_warnings: rows.filter((row) => row.warnings.length).length,
        first_send: ready.map((row) => row.employeeTime).sort()[0] || null,
        last_send: ready.map((row) => row.employeeTime).sort().at(-1) || null,
        scheduled: rows.filter((row) => row.result === "scheduled").length,
        drafts: rows.filter((row) => row.result === "draft").length,
        failed: rows.filter((row) => row.result === "failed").length,
      });
      const publicRows = () => rows.map(({ body, category_value, employeeTime, ...row }) => row);
      const review = crypto.createHash("sha256").update(JSON.stringify(ready.map((r) => [r.body, r.recipients]))).digest("hex");
      if (!commit) {
        const lists = Bulk.lists();
        lists.audiences = lists.audiences.filter(({ value }) => value === "company" || value === (scope.global ? "all_companies" : "assigned_companies"));
        return res.json({ success: true, data: { committed: false, schedule, summary: summary(), rows: publicRows(), options: { ...options, lists }, review } });
      }
      if (req.body.review !== review) {
        return res.status(409).json({ success: false, message: "Ready rows or recipient counts changed. Check the file again before confirming." });
      }

      if (schedule && !canSendNotifications(req.user)) {
        return deny(req, res, { action: "bulk_schedule", reason: "Your account is not allowed to send notifications. Upload them as drafts instead." });
      }
      if (schedule && large && !confirmLarge) {
        return res.status(409).json({ success: false, code: "CONFIRMATION_REQUIRED", message: `${large} campaign(s) reach more than ${LARGE_SEND_THRESHOLD} employees. Confirm the recipient counts to continue.` });
      }
      for (const row of ready) {
        // The same row uploaded again finds the campaign it already created (no duplicates).
        const clientRequestId = `bulk-${crypto.createHash("sha1").update(JSON.stringify([req.user.user_id, row.body])).digest("hex").slice(0, 40)}`;
        const created = await this.callInternal("createCampaign", req, { body: { ...row.body, client_request_id: clientRequestId } });
        if (!created.body?.success) { row.result = "failed"; row.errors.push(created.body?.message || "The campaign could not be created."); continue; }
        const campaign = created.body.data;
        row.campaign_id = campaign.campaign_id;
        if (created.body.duplicate) row.warnings.push("Already uploaded earlier: the existing campaign was reused, not created again.");
        if (!schedule) { row.result = campaign.status === "scheduled" ? "scheduled" : "draft"; continue; }
        if (campaign.status === "scheduled") { row.result = "scheduled"; continue; }
        if (campaign.status !== "draft") { row.result = "failed"; row.errors.push(`The existing campaign is ${campaign.status}; it was not scheduled again.`); continue; }
        const sent = await this.callInternal("sendCampaign", req, {
          params: { id: String(campaign.campaign_id) },
          body: { mode: "schedule", ...(confirmLarge && row.recipients ? { confirm_recipients: row.recipients } : {}) },
        });
        if (sent.body?.success) {
          row.result = "scheduled";
          if (sent.body.warning) row.warnings.push(sent.body.warning);
        } else {
          row.result = "draft";
          row.errors.push(`Saved as a draft, not scheduled: ${sent.body?.message || "scheduling failed."}`);
        }
      }
      await CampaignModel.audit({ campaignId: null, actor: req.user, action: "bulk_upload", details: { file: req.file.originalname, ...summary() }, ip: req.ip });
      return res.status(201).json({ success: true, data: { committed: true, schedule, summary: summary(), rows: publicRows() } });
    } catch (error) {
      if (error.status === 422) return res.status(422).json({ success: false, message: error.message });
      return handleError(res, error, "bulk upload");
    }
  }
}

module.exports = new RmNotificationController();
