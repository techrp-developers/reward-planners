// SSO configuration shared by company SSO (Google Workspace, Microsoft Entra ID)
// and personal Gmail sign-in. Values are read on every call so tests and a
// restarted process always see the current environment.
//
//   SSO_PUBLIC_API_BASE_URL   public API base, e.g. https://rewardplanners.com/api/crm
//   SSO_FRONTEND_URL          employee web app base, e.g. https://rewardplanners.com/employee-login
//   SSO_GOOGLE_CLIENT_ID / SSO_GOOGLE_CLIENT_SECRET
//   SSO_MICROSOFT_CLIENT_ID / SSO_MICROSOFT_CLIENT_SECRET
//   SSO_PERSONAL_GOOGLE_ENABLED=true   (exactly "true")

const PROVIDERS = ["google", "microsoft"];
const CALLBACK_PROVIDERS = ["google", "microsoft", "personal-google"];
const SSO_ROUTE_PATH = "/v1/auth/sso";

const TTL_SECONDS = Object.freeze({
  transaction: 10 * 60,
  linkAuthorization: 5 * 60,
  handoff: 2 * 60,
});

const COOKIES = Object.freeze({
  company: "rp_sso_tx",
  personalGoogle: "rp_sso_pg_tx",
});

function env(name) {
  return String(process.env[name] || "").trim();
}

function stripTrailingSlashes(value) {
  return value.replace(/\/+$/, "");
}

function parseHttpUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

// The public base must end at the proxy prefix (/api/crm), not at /v1. Accept
// a trailing /v1 by mistake rather than producing /api/crm/v1/v1/...
function publicApiBaseUrl() {
  const url = parseHttpUrl(env("SSO_PUBLIC_API_BASE_URL"));
  if (!url) return "";
  return stripTrailingSlashes(`${url.origin}${url.pathname}`).replace(/\/v1$/, "");
}

function frontendUrl() {
  const url = parseHttpUrl(env("SSO_FRONTEND_URL"));
  if (!url) return "";
  return stripTrailingSlashes(`${url.origin}${url.pathname}`);
}

function frontendOrigin() {
  const base = frontendUrl();
  return base ? new URL(base).origin : "";
}

function providerCredentials(provider) {
  if (provider === "google") {
    return { clientId: env("SSO_GOOGLE_CLIENT_ID"), clientSecret: env("SSO_GOOGLE_CLIENT_SECRET") };
  }
  if (provider === "microsoft") {
    return { clientId: env("SSO_MICROSOFT_CLIENT_ID"), clientSecret: env("SSO_MICROSOFT_CLIENT_SECRET") };
  }
  return { clientId: "", clientSecret: "" };
}

function isProviderConfigured(provider) {
  if (!PROVIDERS.includes(provider)) return false;
  const { clientId, clientSecret } = providerCredentials(provider);
  return Boolean(clientId && clientSecret && publicApiBaseUrl() && frontendUrl());
}

function isPersonalGoogleEnabled() {
  return env("SSO_PERSONAL_GOOGLE_ENABLED") === "true" && isProviderConfigured("google");
}

/** Public callback registered with the provider, e.g. <base>/v1/auth/sso/google/callback. */
function callbackUrl(provider) {
  if (!CALLBACK_PROVIDERS.includes(provider)) throw new Error(`Unknown SSO callback provider: ${provider}`);
  const base = publicApiBaseUrl();
  return base ? `${base}${SSO_ROUTE_PATH}/${provider}/callback` : "";
}

/** Path the transaction cookies are scoped to: the public SSO route prefix. */
function cookiePath() {
  const base = publicApiBaseUrl();
  const prefix = base ? new URL(base).pathname.replace(/\/+$/, "") : "";
  return `${prefix}${SSO_ROUTE_PATH}`;
}

function secureCookies() {
  return process.env.NODE_ENV === "production" || publicApiBaseUrl().startsWith("https://");
}

/**
 * Frontend URL below SSO_FRONTEND_URL, keeping its base path:
 * frontendRedirect("/sso/callback", { fragment: { code } })
 *   -> https://host/employee-login/sso/callback#code=...
 */
function frontendRedirect(pathname, { query, fragment } = {}) {
  const base = frontendUrl();
  if (!base) return "";
  const url = new URL(`${base}${pathname.startsWith("/") ? pathname : `/${pathname}`}`);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  if (fragment) url.hash = new URLSearchParams(fragment).toString();
  return url.toString();
}

function callbackUrls() {
  return Object.fromEntries(CALLBACK_PROVIDERS.map((provider) => [provider, callbackUrl(provider)]));
}

module.exports = {
  COOKIES,
  PROVIDERS,
  SSO_ROUTE_PATH,
  TTL_SECONDS,
  callbackUrl,
  callbackUrls,
  cookiePath,
  frontendOrigin,
  frontendRedirect,
  frontendUrl,
  isPersonalGoogleEnabled,
  isProviderConfigured,
  providerCredentials,
  publicApiBaseUrl,
  secureCookies,
};
