const DEFAULT_TEST_WIDGET_BASE_URL = "https://widget.labstack.in";
const DEFAULT_TEST_CONSOLE_BASE_URL = "https://integration.labstack.in";
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_TOKEN_EXPIRY_SECONDS = 365 * 24 * 60 * 60; // 1 year per LabStack Widget V1.0.3 spec

class LabstackConfigError extends Error {
  constructor(message, code = "LABSTACK_CONFIG_ERROR", statusCode = 500) {
    super(message);
    this.name = "LabstackConfigError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function normalizeHttpUrl(rawUrl, fieldName, { allowHttpInDev = false, isProduction = false } = {}) {
  const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new LabstackConfigError(`${fieldName} must be a valid absolute URL`, "LABSTACK_CONFIG_INVALID", 500);
  }

  const allowedProtocols = allowHttpInDev && !isProduction ? ["https:", "http:"] : ["https:"];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new LabstackConfigError(
      `${fieldName} must use HTTPS${allowHttpInDev && !isProduction ? " (or HTTP in non-production)" : ""}`,
      "LABSTACK_CONFIG_INVALID",
      500,
    );
  }

  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

function parsePositiveInt(rawValue, fieldName) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return null;
  }
  const num = Number(rawValue);
  if (!Number.isInteger(num) || num <= 0) {
    throw new LabstackConfigError(`${fieldName} must be a positive integer`, "LABSTACK_CONFIG_INVALID", 500);
  }
  return num;
}

function parseFlagsList(rawFlags) {
  if (!rawFlags) return [];
  return Array.from(
    new Set(
      String(rawFlags)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

/**
 * Resolves and validates LabStack environment settings without exposing secrets.
 */
function resolveLabstackConfig(env = process.env) {
  const isProduction = String(env.NODE_ENV || "").toLowerCase() === "production";

  const widgetBaseUrl =
    normalizeHttpUrl(env.LABSTACK_WIDGET_BASE_URL, "LABSTACK_WIDGET_BASE_URL", {
      allowHttpInDev: true,
      isProduction,
    }) || DEFAULT_TEST_WIDGET_BASE_URL;

  const consoleBaseUrl =
    normalizeHttpUrl(env.LABSTACK_CONSOLE_BASE_URL, "LABSTACK_CONSOLE_BASE_URL", {
      allowHttpInDev: true,
      isProduction,
    }) || DEFAULT_TEST_CONSOLE_BASE_URL;

  const apiKey = String(env.LABSTACK_API_KEY || "").trim() || null;
  const defaultConfigId = parsePositiveInt(env.LABSTACK_WIDGET_CONFIG_ID, "LABSTACK_WIDGET_CONFIG_ID");
  const gymConfigId = parsePositiveInt(
    env.LABSTACK_GYM_WIDGET_CONFIG_ID,
    "LABSTACK_GYM_WIDGET_CONFIG_ID",
  );
  const defaultTokenTtlSeconds = parsePositiveInt(
    env.LABSTACK_WIDGET_TOKEN_TTL_SECONDS,
    "LABSTACK_WIDGET_TOKEN_TTL_SECONDS",
  );
  if (defaultTokenTtlSeconds && defaultTokenTtlSeconds > MAX_TOKEN_EXPIRY_SECONDS) {
    throw new LabstackConfigError(
      "LABSTACK_WIDGET_TOKEN_TTL_SECONDS cannot exceed 31536000 (1 year)",
      "LABSTACK_CONFIG_INVALID",
      500,
    );
  }

  const timeoutRaw = parsePositiveInt(env.LABSTACK_TIMEOUT_MS, "LABSTACK_TIMEOUT_MS");
  const timeoutMs = timeoutRaw || DEFAULT_TIMEOUT_MS;
  const defaultFlags = parseFlagsList(env.LABSTACK_DEFAULT_FLAGS);

  if (isProduction) {
    if (widgetBaseUrl === DEFAULT_TEST_WIDGET_BASE_URL) {
      console.warn("[LabStack] Warning: NODE_ENV is production while LABSTACK_WIDGET_BASE_URL points to test host");
    }
    if (consoleBaseUrl === DEFAULT_TEST_CONSOLE_BASE_URL) {
      console.warn("[LabStack] Warning: NODE_ENV is production while LABSTACK_CONSOLE_BASE_URL points to integration host");
    }
  }

  return {
    isProduction,
    widgetBaseUrl,
    consoleBaseUrl,
    embedScriptUrl: `${widgetBaseUrl}/embed.js`,
    apiKey,
    defaultConfigId,
    gymConfigId,
    defaultTokenTtlSeconds,
    defaultFlags,
    timeoutMs,
    isConfigured: Boolean(apiKey),
    isGymConfigured: Boolean(apiKey && gymConfigId),
  };
}

/**
 * Ensures server-side credentials are configured before contacting LabStack APIs.
 */
function assertLabstackConfigured(env = process.env) {
  const config = resolveLabstackConfig(env);
  if (!config.apiKey) {
    throw new LabstackConfigError(
      "LABSTACK_API_KEY is not configured on the server",
      "LABSTACK_NOT_CONFIGURED",
      503,
    );
  }
  return config;
}

module.exports = {
  DEFAULT_TEST_WIDGET_BASE_URL,
  DEFAULT_TEST_CONSOLE_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  MAX_TOKEN_EXPIRY_SECONDS,
  LabstackConfigError,
  resolveLabstackConfig,
  assertLabstackConfigured,
};
