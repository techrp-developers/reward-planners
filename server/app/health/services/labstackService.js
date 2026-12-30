const http = require("node:http");
const https = require("node:https");
const axios = require("axios");
const defaultHealthProfileModel = require("../models/healthProfileModel");

const SHARED_HTTP_AGENT = new http.Agent({ keepAlive: true });
const SHARED_HTTPS_AGENT = new https.Agent({ keepAlive: true });
const {
  MAX_TOKEN_EXPIRY_SECONDS,
  LabstackConfigError,
  resolveLabstackConfig,
  assertLabstackConfigured,
} = require("./labstackConfig");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_YMD_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_DMY_REGEX = /^(\d{2})[-/](\d{2})[-/](\d{4})$/;
const MAX_FLAGS = 50;
const MAX_MEMBER_UNIQUE_IDS = 50;
const MAX_FEEDBACK_COMMENT_LENGTH = 1000;
const FEEDBACK_TYPES = new Set(["SAMPLE_COLLECTION", "ORDER_COMPLETE"]);
const WIDGET_TYPES = new Set(["lab", "gym"]);

class LabstackServiceError extends Error {
  constructor(message, statusCode = 400, code = "LABSTACK_ERROR", details = null) {
    super(message);
    this.name = "LabstackServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function buildUniqueMemberId(userId) {
  return `RP_USER_${userId}`;
}

function cleanString(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const trimmed = String(value).trim();
  return trimmed || null;
}

function assignIfPresent(target, key, value) {
  if (value !== undefined && value !== null && value !== "") {
    target[key] = value;
  }
}

function normalizeMobile(rawValue, { strict = false, fieldName = "mobile" } = {}) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return null;
  }

  if (typeof rawValue !== "string" && typeof rawValue !== "number") {
    if (strict) {
      throw new LabstackServiceError(`${fieldName} must be a valid phone number`, 400, "INVALID_MOBILE");
    }
    return null;
  }

  let digits = String(rawValue).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  if (digits.length < 10 || digits.length > 15) {
    if (strict) {
      throw new LabstackServiceError(
        `${fieldName} must contain between 10 and 15 digits`,
        400,
        "INVALID_MOBILE",
      );
    }
    return null;
  }

  return digits;
}

function isValidCalendarDate(year, month, day) {
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function formatDateOnly(rawValue, { strict = false, fieldName = "date" } = {}) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return null;
  }

  let candidate = rawValue;
  if (candidate instanceof Date) {
    if (Number.isNaN(candidate.getTime())) {
      if (strict) {
        throw new LabstackServiceError(`${fieldName} must be a valid YYYY-MM-DD date`, 400, "INVALID_DATE");
      }
      return null;
    }
    return candidate.toISOString().slice(0, 10);
  }

  const text = String(candidate).trim();
  if (!text || text.startsWith("0000-00-00")) {
    return null;
  }

  const isoPrefix = text.length > 10 && text[10] === "T" ? text.slice(0, 10) : text;
  const ymdMatch = DATE_YMD_REGEX.exec(isoPrefix);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${ymdMatch[1]}-${ymdMatch[2]}-${ymdMatch[3]}`;
    }
    if (strict) {
      throw new LabstackServiceError(`${fieldName} is not a valid calendar date`, 400, "INVALID_DATE");
    }
    return null;
  }

  const dmyMatch = DATE_DMY_REGEX.exec(text);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
    }
  }

  if (strict) {
    throw new LabstackServiceError(`${fieldName} must use YYYY-MM-DD format`, 400, "INVALID_DATE");
  }
  return null;
}

function normalizeEmail(rawValue, { strict = false, fieldName = "email" } = {}) {
  const email = cleanString(rawValue);
  if (!email) return null;
  if (!EMAIL_REGEX.test(email)) {
    if (strict) {
      throw new LabstackServiceError(`${fieldName} must be a valid email address`, 400, "INVALID_EMAIL");
    }
    return null;
  }
  return email.toLowerCase();
}

function normalizeGender(rawValue, { strict = false, fieldName = "gender" } = {}) {
  const cleaned = cleanString(rawValue);
  if (!cleaned) return null;

  const lower = cleaned.toLowerCase();
  if (lower === "male" || lower === "m") return "Male";
  if (lower === "female" || lower === "f") return "Female";
  if (lower === "other" || lower === "o") return "Other";

  if (strict) {
    throw new LabstackServiceError(
      `${fieldName} must be one of Male, Female, or Other`,
      400,
      "INVALID_GENDER",
    );
  }
  return cleaned;
}

function formatAddressLines(addressRow) {
  if (!addressRow) return null;
  const parts = [addressRow.address1, addressRow.address2, addressRow.landmark]
    .map(cleanString)
    .filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function validatePolicies(policies) {
  if (policies === undefined || policies === null) return null;
  if (!Array.isArray(policies)) {
    throw new LabstackServiceError("member.policies must be an array", 400, "INVALID_POLICIES");
  }

  return policies.map((policy, idx) => {
    if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
      throw new LabstackServiceError(`member.policies[${idx}] must be an object`, 400, "INVALID_POLICIES");
    }

    const planId = cleanString(policy.planId);
    if (!planId) {
      throw new LabstackServiceError(
        `member.policies[${idx}].planId is required`,
        400,
        "INVALID_POLICIES",
      );
    }

    const policyStartDate = formatDateOnly(policy.policyStartDate, {
      strict: true,
      fieldName: `member.policies[${idx}].policyStartDate`,
    });
    const policyEndDate = formatDateOnly(policy.policyEndDate, {
      strict: true,
      fieldName: `member.policies[${idx}].policyEndDate`,
    });

    if (!policyStartDate || !policyEndDate) {
      throw new LabstackServiceError(
        `member.policies[${idx}] requires policyStartDate and policyEndDate`,
        400,
        "INVALID_POLICIES",
      );
    }

    if (policyStartDate > policyEndDate) {
      throw new LabstackServiceError(
        `member.policies[${idx}].policyStartDate cannot be after policyEndDate`,
        400,
        "INVALID_POLICIES",
      );
    }

    return { planId, policyStartDate, policyEndDate };
  });
}

function validateDependents(dependents, primaryMobile) {
  if (dependents === undefined || dependents === null) return null;
  if (!Array.isArray(dependents)) {
    throw new LabstackServiceError("member.dependents must be an array", 400, "INVALID_DEPENDENTS");
  }

  return dependents.map((dep, idx) => {
    if (!dep || typeof dep !== "object" || Array.isArray(dep)) {
      throw new LabstackServiceError(
        `member.dependents[${idx}] must be an object`,
        400,
        "INVALID_DEPENDENTS",
      );
    }

    const name = cleanString(dep.name);
    if (!name) {
      throw new LabstackServiceError(
        `member.dependents[${idx}].name is required`,
        400,
        "INVALID_DEPENDENTS",
      );
    }

    const explicitMobile = dep.mobile !== undefined ? dep.mobile : dep.phone;
    const mobile =
      explicitMobile !== undefined
        ? normalizeMobile(explicitMobile, {
            strict: true,
            fieldName: `member.dependents[${idx}].mobile`,
          })
        : primaryMobile;

    if (!mobile) {
      throw new LabstackServiceError(
        `member.dependents[${idx}].mobile is required`,
        400,
        "INVALID_DEPENDENTS",
      );
    }

    const item = { name, mobile };
    assignIfPresent(item, "uniqueId", cleanString(dep.uniqueId));
    assignIfPresent(
      item,
      "dateOfBirth",
      formatDateOnly(dep.dateOfBirth ?? dep.dob, {
        strict: dep.dateOfBirth !== undefined || dep.dob !== undefined,
        fieldName: `member.dependents[${idx}].dateOfBirth`,
      }),
    );
    assignIfPresent(
      item,
      "email",
      normalizeEmail(dep.email, {
        strict: dep.email !== undefined,
        fieldName: `member.dependents[${idx}].email`,
      }),
    );
    assignIfPresent(
      item,
      "gender",
      normalizeGender(dep.gender, {
        strict: dep.gender !== undefined,
        fieldName: `member.dependents[${idx}].gender`,
      }),
    );
    assignIfPresent(item, "address", cleanString(dep.address));
    assignIfPresent(item, "city", cleanString(dep.city));
    assignIfPresent(item, "state", cleanString(dep.state));
    assignIfPresent(item, "pincode", cleanString(dep.pincode));

    const depPolicies = validatePolicies(dep.policies);
    if (depPolicies && depPolicies.length) {
      item.policies = depPolicies;
    }

    return item;
  });
}

function buildMemberObject({ userId, profile, overrides = {} }) {
  const input = overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides : {};

  const name = cleanString(input.name) ?? cleanString(profile?.name);
  const rawMobileInput = input.mobile !== undefined ? input.mobile : input.phone;
  const mobile =
    rawMobileInput !== undefined && rawMobileInput !== null && String(rawMobileInput).trim() !== ""
      ? normalizeMobile(rawMobileInput, { strict: true, fieldName: "member.mobile" })
      : normalizeMobile(profile?.phone, { strict: false });

  const uniqueId = buildUniqueMemberId(userId);

  const member = {};
  assignIfPresent(member, "name", name);
  assignIfPresent(member, "mobile", mobile);
  assignIfPresent(member, "uniqueId", uniqueId);

  if (input.labstackUserId !== undefined && input.labstackUserId !== null) {
    const labstackUserId = Number(input.labstackUserId);
    if (!Number.isInteger(labstackUserId) || labstackUserId <= 0) {
      throw new LabstackServiceError("member.userId must be a positive integer", 400, "INVALID_MEMBER_USER_ID");
    }
    member.userId = labstackUserId;
  }

  const rawDob = input.dateOfBirth !== undefined ? input.dateOfBirth : input.dob;
  const dob =
    rawDob !== undefined && rawDob !== null && String(rawDob).trim() !== ""
      ? formatDateOnly(rawDob, { strict: true, fieldName: "member.dateOfBirth" })
      : formatDateOnly(profile?.dob, { strict: false });
  assignIfPresent(member, "dateOfBirth", dob);

  const email =
    input.email !== undefined && input.email !== null && String(input.email).trim() !== ""
      ? normalizeEmail(input.email, { strict: true, fieldName: "member.email" })
      : normalizeEmail(profile?.email, { strict: false });
  assignIfPresent(member, "email", email);

  const gender =
    input.gender !== undefined && input.gender !== null && String(input.gender).trim() !== ""
      ? normalizeGender(input.gender, { strict: true, fieldName: "member.gender" })
      : normalizeGender(profile?.gender, { strict: false });
  assignIfPresent(member, "gender", gender);

  const address = cleanString(input.address) ?? formatAddressLines(profile?.address);
  const city = cleanString(input.city) ?? cleanString(profile?.address?.city);
  const state = cleanString(input.state) ?? cleanString(profile?.address?.state_name);
  const pincode =
    cleanString(input.pincode ?? input.zipcode) ?? cleanString(profile?.address?.zipcode);

  assignIfPresent(member, "address", address);
  assignIfPresent(member, "city", city);
  assignIfPresent(member, "state", state);
  assignIfPresent(member, "pincode", pincode);

  const policies = validatePolicies(input.policies);
  if (policies && policies.length) {
    member.policies = policies;
  }

  const dependents = validateDependents(input.dependents, mobile);
  if (dependents && dependents.length) {
    member.dependents = dependents;
  }

  return member;
}

function resolveOptionalConfigId(rawConfigId, defaultConfigId) {
  if (rawConfigId === undefined || rawConfigId === null || String(rawConfigId).trim() === "") {
    return defaultConfigId ?? null;
  }
  const num = Number(rawConfigId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new LabstackServiceError("configId must be a positive integer", 400, "INVALID_CONFIG_ID");
  }
  return num;
}

/**
 * Resolves the target LabStack widget configId from an explicit override or widgetType ("lab" | "gym").
 */
function resolveWidgetConfigId(input = {}, config = {}) {
  const rawWidgetType = input.widgetType;
  let widgetType = null;

  if (rawWidgetType !== undefined && rawWidgetType !== null && String(rawWidgetType).trim() !== "") {
    if (typeof rawWidgetType !== "string") {
      throw new LabstackServiceError("widgetType must be a string", 400, "INVALID_WIDGET_TYPE");
    }
    widgetType = rawWidgetType.trim().toLowerCase();
    if (!WIDGET_TYPES.has(widgetType)) {
      throw new LabstackServiceError("widgetType must be one of lab, gym", 400, "INVALID_WIDGET_TYPE");
    }
  }

  if (input.configId !== undefined && input.configId !== null && String(input.configId).trim() !== "") {
    return resolveOptionalConfigId(input.configId, null);
  }

  if (widgetType === "gym") {
    if (!config?.gymConfigId) {
      throw new LabstackConfigError(
        "LABSTACK_GYM_WIDGET_CONFIG_ID is not configured on the server",
        "LABSTACK_GYM_NOT_CONFIGURED",
        503,
      );
    }
    return config.gymConfigId;
  }

  return config?.defaultConfigId ?? null;
}

function resolveFlags(inputFlags, defaultFlags = []) {
  if (inputFlags !== undefined && inputFlags !== null && !Array.isArray(inputFlags)) {
    throw new LabstackServiceError("flags must be an array of strings", 400, "INVALID_FLAGS");
  }

  const combined = [...defaultFlags];
  if (Array.isArray(inputFlags)) {
    for (const flag of inputFlags) {
      const cleaned = cleanString(flag);
      if (!cleaned) {
        throw new LabstackServiceError("flags entries must be non-empty strings", 400, "INVALID_FLAGS");
      }
      combined.push(cleaned);
    }
  }

  const unique = Array.from(new Set(combined));
  if (unique.length > MAX_FLAGS) {
    throw new LabstackServiceError(`flags cannot contain more than ${MAX_FLAGS} items`, 400, "INVALID_FLAGS");
  }
  return unique;
}

function resolveExpirySeconds(rawExpiry, defaultTtl) {
  const candidate = rawExpiry !== undefined && rawExpiry !== null && rawExpiry !== "" ? rawExpiry : defaultTtl;
  if (candidate === undefined || candidate === null || candidate === "") return null;

  const num = Number(candidate);
  if (!Number.isFinite(num) || num < 60 || num > MAX_TOKEN_EXPIRY_SECONDS) {
    throw new LabstackServiceError(
      `expiresInSeconds must be between 60 and ${MAX_TOKEN_EXPIRY_SECONDS}`,
      400,
      "INVALID_EXPIRES_IN_SECONDS",
    );
  }
  return Math.floor(num);
}

function buildMemberOverrides(input = {}) {
  const topLevel = {};
  for (const key of [
    "name",
    "mobile",
    "phone",
    "dateOfBirth",
    "dob",
    "email",
    "gender",
    "address",
    "city",
    "state",
    "pincode",
    "zipcode",
    "policies",
    "dependents",
    "labstackUserId",
  ]) {
    if (input[key] !== undefined) {
      topLevel[key] = input[key];
    }
  }

  const nested =
    input.member && typeof input.member === "object" && !Array.isArray(input.member) ? input.member : {};
  return { ...topLevel, ...nested };
}

function hasExplicitMemberFields(input = {}) {
  if (input.member !== undefined) return true;
  return [
    "name",
    "mobile",
    "phone",
    "dateOfBirth",
    "dob",
    "email",
    "gender",
    "address",
    "city",
    "state",
    "pincode",
    "zipcode",
    "policies",
    "dependents",
  ].some((k) => input[k] !== undefined);
}

/**
 * Constructs a spec-compliant payload for POST {WIDGET_BASE_URL}/api/widget/generate-token.
 * Enforces mutual exclusion of member and memberUniqueIds, validates field formats,
 * and falls back cleanly to OTP mode when member name/mobile are absent unless strict.
 */
function buildGenerateTokenRequest({ userId, profile, input = {}, config }) {
  if (!userId) {
    throw new LabstackServiceError("Authenticated userId is required", 401, "UNAUTHORIZED");
  }

  if (input.member !== undefined && input.memberUniqueIds !== undefined) {
    throw new LabstackServiceError(
      "Cannot send both member and memberUniqueIds in the same token request",
      400,
      "CONFLICTING_MEMBER_FIELDS",
    );
  }

  const configId = resolveWidgetConfigId(input, config);
  const flags = resolveFlags(input.flags, config?.defaultFlags);
  const expiresInSeconds = resolveExpirySeconds(
    input.expiresInSeconds,
    config?.defaultTokenTtlSeconds,
  );

  const basePayload = {};
  if (configId !== null) basePayload.configId = configId;
  if (flags.length > 0) basePayload.flags = flags;
  if (expiresInSeconds !== null) basePayload.expiresInSeconds = expiresInSeconds;

  const uniqueId = buildUniqueMemberId(userId);

  if (input.otpOnly === true) {
    return {
      payload: basePayload,
      memberMode: "otp",
      uniqueId,
    };
  }

  if (input.memberUniqueIds !== undefined) {
    if (!Array.isArray(input.memberUniqueIds) || input.memberUniqueIds.length === 0) {
      throw new LabstackServiceError(
        "memberUniqueIds must be a non-empty array of unique IDs",
        400,
        "INVALID_MEMBER_UNIQUE_IDS",
      );
    }
    if (input.memberUniqueIds.length > MAX_MEMBER_UNIQUE_IDS) {
      throw new LabstackServiceError(
        `memberUniqueIds cannot contain more than ${MAX_MEMBER_UNIQUE_IDS} items`,
        400,
        "INVALID_MEMBER_UNIQUE_IDS",
      );
    }

    const sanitizedIds = Array.from(new Set(input.memberUniqueIds.map(cleanString).filter(Boolean)));
    if (sanitizedIds.length !== input.memberUniqueIds.length) {
      throw new LabstackServiceError(
        "memberUniqueIds cannot contain empty values",
        400,
        "INVALID_MEMBER_UNIQUE_IDS",
      );
    }

    const ownsAllIds = sanitizedIds.every(
      (id) => id === uniqueId || id.startsWith(`${uniqueId}_`),
    );
    if (!ownsAllIds) {
      throw new LabstackServiceError(
        "You can only request pre-authenticated launches for your own member ID",
        403,
        "FORBIDDEN_MEMBER_UNIQUE_ID",
      );
    }

    return {
      payload: {
        ...basePayload,
        memberUniqueIds: sanitizedIds,
      },
      memberMode: "memberUniqueIds",
      uniqueId,
    };
  }

  const memberOverrides = buildMemberOverrides(input);
  const member = buildMemberObject({ userId, profile, overrides: memberOverrides });

  if (!member.name || !member.mobile) {
    if (input.requirePreVerified === true || hasExplicitMemberFields(input)) {
      const missing = [];
      if (!member.name) missing.push("name");
      if (!member.mobile) missing.push("mobile");
      throw new LabstackServiceError(
        `Member ${missing.join(" and ")} required to pre-verify widget session`,
        400,
        "MEMBER_DETAILS_INCOMPLETE",
        { missingFields: missing },
      );
    }

    // Case 3 (PDF Section 1.1): no member fields -> widget verifies patient via OTP at booking time.
    return {
      payload: basePayload,
      memberMode: "otp",
      uniqueId,
    };
  }

  // Case 2 (PDF Section 1.1): dynamic member object gives a pre-verified session without OTP.
  return {
    payload: {
      ...basePayload,
      member,
    },
    memberMode: "member",
    uniqueId,
  };
}

function decodeBufferError(rawBuffer) {
  if (!Buffer.isBuffer(rawBuffer) && !(rawBuffer instanceof ArrayBuffer) && !ArrayBuffer.isView(rawBuffer)) {
    return rawBuffer;
  }
  try {
    const text = Buffer.from(rawBuffer).toString("utf8");
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function mapUpstreamAxiosError(error, contextLabel = "LabStack request") {
  if (error instanceof LabstackServiceError || error instanceof LabstackConfigError) {
    return error;
  }

  if (error?.code === "ECONNABORTED" || error?.code === "ETIMEDOUT") {
    return new LabstackServiceError(
      "LabStack service timed out. Please try again.",
      504,
      "LABSTACK_TIMEOUT",
    );
  }

  const response = error?.response;
  if (!response) {
    return new LabstackServiceError(
      "Unable to reach LabStack service right now. Please try again.",
      503,
      "LABSTACK_UNREACHABLE",
    );
  }

  const status = response.status;
  const parsedBody = decodeBufferError(response.data) || response.data;
  const upstreamMessage =
    cleanString(parsedBody?.error) ||
    cleanString(parsedBody?.message) ||
    `${contextLabel} failed`;

  if (status === 400) {
    const details = {};
    if (Array.isArray(parsedBody?.missingUniqueIds)) {
      details.missingUniqueIds = parsedBody.missingUniqueIds;
    }
    return new LabstackServiceError(
      upstreamMessage,
      400,
      "LABSTACK_BAD_REQUEST",
      Object.keys(details).length ? details : null,
    );
  }

  // Upstream 401/403 means our server's ls-api-key or store configId failed, not the mobile user's JWT.
  // Never return 401 to the client app so it does not trigger an unnecessary customer logout.
  if (status === 401) {
    console.error(`[LabStack] Upstream 401 on ${contextLabel} — check LABSTACK_API_KEY`);
    return new LabstackServiceError(
      "Health diagnostics provider authentication is invalid or expired.",
      502,
      "LABSTACK_AUTH_FAILED",
    );
  }

  if (status === 403) {
    console.error(`[LabStack] Upstream 403 on ${contextLabel}: ${upstreamMessage}`);
    return new LabstackServiceError(
      upstreamMessage,
      502,
      "LABSTACK_CONFIG_FORBIDDEN",
    );
  }

  if (status === 404) {
    return new LabstackServiceError(upstreamMessage, 404, "LABSTACK_NOT_FOUND");
  }

  if (status === 429) {
    const retryAfter = response.headers?.["retry-after"] || null;
    return new LabstackServiceError(
      upstreamMessage,
      429,
      "LABSTACK_RATE_LIMITED",
      retryAfter ? { retryAfter } : null,
    );
  }

  return new LabstackServiceError(
    upstreamMessage || "Health diagnostics service is temporarily unavailable. Please retry.",
    503,
    "LABSTACK_UPSTREAM_ERROR",
  );
}

function validateSlotsQuery(query = {}) {
  const date = formatDateOnly(query.date, { strict: Boolean(query.date), fieldName: "date" });
  if (!date) {
    throw new LabstackServiceError("date query parameter (YYYY-MM-DD) is required", 400, "MISSING_DATE");
  }

  const pincode = cleanString(query.pincode);
  const hasCoords = query.latitude !== undefined && query.longitude !== undefined &&
    query.latitude !== "" && query.longitude !== "";

  if (!pincode && !hasCoords) {
    throw new LabstackServiceError(
      "Provide either pincode or both latitude and longitude",
      400,
      "MISSING_LOCATION",
    );
  }

  const params = { date };
  if (pincode) {
    if (!/^\d{6}$/.test(pincode)) {
      throw new LabstackServiceError("pincode must be a 6-digit Indian postal code", 400, "INVALID_PINCODE");
    }
    params.pincode = pincode;
  }

  if (hasCoords) {
    const latitude = Number(query.latitude);
    const longitude = Number(query.longitude);
    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new LabstackServiceError(
        "latitude and longitude must be valid geographic coordinates",
        400,
        "INVALID_COORDINATES",
      );
    }
    params.latitude = latitude;
    params.longitude = longitude;
  }

  return params;
}

function validateSampleReportQuery(query = {}) {
  const packageLsId = cleanString(query.packageLsId);
  const labId = cleanString(query.labId);

  if (!packageLsId) {
    throw new LabstackServiceError("packageLsId query parameter is required", 400, "MISSING_PACKAGE_ID");
  }
  if (!labId) {
    throw new LabstackServiceError("labId query parameter is required", 400, "MISSING_LAB_ID");
  }

  return { packageLsId, labId };
}

function validateFeedbackPayload(body = {}) {
  const orderId = Number(body.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    throw new LabstackServiceError("orderId must be a positive integer", 400, "INVALID_ORDER_ID");
  }

  const feedbackType = cleanString(body.feedbackType);
  if (!feedbackType || !FEEDBACK_TYPES.has(feedbackType)) {
    throw new LabstackServiceError(
      "feedbackType must be one of SAMPLE_COLLECTION, ORDER_COMPLETE",
      400,
      "INVALID_FEEDBACK_TYPE",
    );
  }

  const rating = Number(body.rating);
  const maxRating = feedbackType === "SAMPLE_COLLECTION" ? 5 : 10;
  if (!Number.isInteger(rating) || rating < 1 || rating > maxRating) {
    throw new LabstackServiceError(
      `rating must be a whole number from 1 to ${maxRating} for ${feedbackType}`,
      400,
      "INVALID_RATING",
    );
  }

  const payload = { orderId, feedbackType, rating };

  if (feedbackType === "SAMPLE_COLLECTION") {
    for (const field of ["phleboOnTime", "goodPhleboBehavior", "easyBookingProcess"]) {
      if (typeof body[field] !== "boolean") {
        throw new LabstackServiceError(
          `${field} must be a boolean when feedbackType is SAMPLE_COLLECTION`,
          400,
          "INVALID_SURVEY_FIELD",
        );
      }
      payload[field] = body[field];
    }
  } else {
    for (const field of ["phleboOnTime", "goodPhleboBehavior", "easyBookingProcess"]) {
      if (body[field] !== undefined) {
        throw new LabstackServiceError(
          `${field} cannot be sent when feedbackType is ORDER_COMPLETE`,
          400,
          "INVALID_SURVEY_FIELD",
        );
      }
    }
  }

  if (body.comments !== undefined && body.comments !== null) {
    const comments = String(body.comments).trim();
    if (comments.length > MAX_FEEDBACK_COMMENT_LENGTH) {
      throw new LabstackServiceError(
        `comments cannot exceed ${MAX_FEEDBACK_COMMENT_LENGTH} characters`,
        400,
        "INVALID_COMMENTS",
      );
    }
    if (comments) {
      payload.comments = comments;
    }
  }

  return payload;
}

class LabstackService {
  constructor({ profileModel = defaultHealthProfileModel, httpClient = axios, env = process.env } = {}) {
    this.profileModel = profileModel;
    this.httpClient = httpClient;
    this.env = env;
  }

  getPublicWidgetConfig() {
    const config = resolveLabstackConfig(this.env);
    return {
      baseUrl: config.widgetBaseUrl,
      embedScriptUrl: config.embedScriptUrl,
      consoleBaseUrl: config.consoleBaseUrl,
      defaultConfigId: config.defaultConfigId,
      gymConfigId: config.gymConfigId,
      isConfigured: config.isConfigured,
      isGymConfigured: config.isGymConfigured,
    };
  }

  async _resolveProfile(userId, addressId = null) {
    let parsedAddressId = null;
    if (addressId !== undefined && addressId !== null && String(addressId).trim() !== "") {
      const id = Number(addressId);
      if (!Number.isInteger(id) || id <= 0) {
        throw new LabstackServiceError("addressId must be a positive integer", 400, "INVALID_ADDRESS_ID");
      }
      parsedAddressId = id;
    }

    const profile = await this.profileModel.getCustomerMemberProfile(userId, {
      addressId: parsedAddressId,
    });
    if (!profile) {
      throw new LabstackServiceError("Customer profile not found", 404, "USER_NOT_FOUND");
    }
    if (profile.requestedAddressMissing) {
      throw new LabstackServiceError("Selected address not found", 404, "ADDRESS_NOT_FOUND");
    }
    return profile;
  }

  async _request({ baseUrl, method, path, apiKey, timeoutMs, params, data, responseType = "json", label }) {
    try {
      const response = await this.httpClient.request({
        baseURL: baseUrl,
        url: path,
        method,
        timeout: timeoutMs,
        ...(this.httpClient === axios
          ? { httpAgent: SHARED_HTTP_AGENT, httpsAgent: SHARED_HTTPS_AGENT }
          : {}),
        headers: {
          "ls-api-key": apiKey,
          ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(params ? { params } : {}),
        ...(data !== undefined ? { data } : {}),
        responseType,
      });
      return response;
    } catch (error) {
      throw mapUpstreamAxiosError(error, label);
    }
  }

  async generateWidgetToken({ userId, input = {} }) {
    const config = assertLabstackConfigured(this.env);
    const profile = await this._resolveProfile(userId, input.addressId);

    const { payload, memberMode, uniqueId } = buildGenerateTokenRequest({
      userId,
      profile,
      input,
      config,
    });

    const response = await this._request({
      baseUrl: config.widgetBaseUrl,
      method: "POST",
      path: "/api/widget/generate-token",
      apiKey: config.apiKey,
      timeoutMs: config.timeoutMs,
      data: payload,
      label: "generate-token",
    });

    const body = response?.data || {};
    if (!body.ok || !body.token) {
      throw new LabstackServiceError(
        cleanString(body.error) || "LabStack did not return a valid launch token",
        502,
        "LABSTACK_INVALID_RESPONSE",
      );
    }

    const launchUrl = `${config.widgetBaseUrl}/launch/${body.token}`;

    return {
      ok: true,
      token: body.token,
      launchUrl,
      baseUrl: config.widgetBaseUrl,
      embedScriptUrl: config.embedScriptUrl,
      expiresAt: body.expiresAt ?? null,
      summary: body.summary ?? null,
      warnings: Array.isArray(body.warnings) ? body.warnings : [],
      member: {
        uniqueId,
        mode: memberMode,
      },
    };
  }

  async getLabs() {
    const config = assertLabstackConfigured(this.env);
    const response = await this._request({
      baseUrl: config.consoleBaseUrl,
      method: "GET",
      path: "/api/v1.3/network/getLabs",
      apiKey: config.apiKey,
      timeoutMs: config.timeoutMs,
      label: "getLabs",
    });
    return response.data;
  }

  async getSlots(query = {}) {
    const config = assertLabstackConfigured(this.env);
    const params = validateSlotsQuery(query);
    const response = await this._request({
      baseUrl: config.consoleBaseUrl,
      method: "GET",
      path: "/api/v1.3/availability/getSlots",
      apiKey: config.apiKey,
      timeoutMs: config.timeoutMs,
      params,
      label: "getSlots",
    });
    return response.data;
  }

  async getSampleReport(query = {}) {
    const config = assertLabstackConfigured(this.env);
    const params = validateSampleReportQuery(query);
    const response = await this._request({
      baseUrl: config.consoleBaseUrl,
      method: "GET",
      path: "/api/v1.3/network/getSampleReport",
      apiKey: config.apiKey,
      timeoutMs: config.timeoutMs,
      params,
      responseType: "arraybuffer",
      label: "getSampleReport",
    });

    return {
      buffer: Buffer.from(response.data),
      contentType: response.headers?.["content-type"] || "application/pdf",
      contentDisposition:
        response.headers?.["content-disposition"] ||
        `attachment; filename="sample-report-${params.packageLsId}-${params.labId}.pdf"`,
    };
  }

  async updatePatientDetails({ userId, input = {} }) {
    const config = assertLabstackConfigured(this.env);
    const profile = await this._resolveProfile(userId, input.addressId);
    const overrides = buildMemberOverrides(input);
    const member = buildMemberObject({ userId, profile, overrides });

    if (!member.name || !member.mobile) {
      const missing = [];
      if (!member.name) missing.push("name");
      if (!member.mobile) missing.push("mobile");
      throw new LabstackServiceError(
        `Patient ${missing.join(" and ")} required to update LabStack patient details`,
        400,
        "PATIENT_DETAILS_INCOMPLETE",
      );
    }

    const patientPayload = {};
    for (const key of [
      "name",
      "mobile",
      "email",
      "gender",
      "dateOfBirth",
      "address",
      "city",
      "state",
      "pincode",
    ]) {
      assignIfPresent(patientPayload, key, member[key]);
    }

    const response = await this._request({
      baseUrl: config.consoleBaseUrl,
      method: "POST",
      path: "/api/v1.3/patient/updatePatientDetails",
      apiKey: config.apiKey,
      timeoutMs: config.timeoutMs,
      data: patientPayload,
      label: "updatePatientDetails",
    });
    return response.data;
  }

  async submitFeedback(body = {}) {
    const config = assertLabstackConfigured(this.env);
    const payload = validateFeedbackPayload(body);
    const response = await this._request({
      baseUrl: config.consoleBaseUrl,
      method: "POST",
      path: "/api/v1.3/order/submitFeedback",
      apiKey: config.apiKey,
      timeoutMs: config.timeoutMs,
      data: payload,
      label: "submitFeedback",
    });
    return response.data;
  }
}

module.exports = new LabstackService();
module.exports.LabstackService = LabstackService;
module.exports.LabstackServiceError = LabstackServiceError;
module.exports.buildUniqueMemberId = buildUniqueMemberId;
module.exports.normalizeMobile = normalizeMobile;
module.exports.formatDateOnly = formatDateOnly;
module.exports.buildMemberObject = buildMemberObject;
module.exports.buildGenerateTokenRequest = buildGenerateTokenRequest;
module.exports.validateSlotsQuery = validateSlotsQuery;
module.exports.validateSampleReportQuery = validateSampleReportQuery;
module.exports.validateFeedbackPayload = validateFeedbackPayload;
