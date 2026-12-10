// Backend-only SSO configuration. Secrets never leave the server.
const PROVIDERS = ["google", "microsoft"];

function trimSlash(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function getSsoEnv(env = process.env) {
  const apiBase = trimSlash(env.SSO_PUBLIC_API_BASE_URL);
  const frontend = trimSlash(env.SSO_FRONTEND_URL);
  return {
    apiBase,
    frontendUrl: frontend,
    secureCookies: env.NODE_ENV === "production" || apiBase.startsWith("https://"),
    providers: {
      google: {
        clientId: String(env.SSO_GOOGLE_CLIENT_ID || "").trim(),
        clientSecret: String(env.SSO_GOOGLE_CLIENT_SECRET || "").trim(),
        callbackUrl: apiBase ? `${apiBase}/v1/auth/sso/google/callback` : "",
      },
      microsoft: {
        clientId: String(env.SSO_MICROSOFT_CLIENT_ID || "").trim(),
        clientSecret: String(env.SSO_MICROSOFT_CLIENT_SECRET || "").trim(),
        callbackUrl: apiBase ? `${apiBase}/v1/auth/sso/microsoft/callback` : "",
      },
    },
    // Personal Gmail sign-in reuses the Google OAuth client but has its own
    // callback, so it never shares state with the Workspace flow.
    personalGoogle: {
      callbackUrl: apiBase ? `${apiBase}/v1/auth/sso/personal-google/callback` : "",
    },
  };
}

function isProviderConfigured(provider, env = process.env) {
  const config = getSsoEnv(env);
  const p = config.providers[provider];
  return Boolean(p && p.clientId && p.clientSecret && config.apiBase && config.frontendUrl);
}

// Off unless SSO_PERSONAL_GOOGLE_ENABLED is exactly "true" AND the Google
// client is fully configured. Independent of company Workspace/Entra SSO.
function isPersonalGoogleEnabled(env = process.env) {
  if (String(env.SSO_PERSONAL_GOOGLE_ENABLED || "").trim().toLowerCase() !== "true") return false;
  return isProviderConfigured("google", env);
}

module.exports = { PROVIDERS, getSsoEnv, isProviderConfigured, isPersonalGoogleEnabled };
