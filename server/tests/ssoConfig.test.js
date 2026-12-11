const test = require("node:test");
const assert = require("node:assert/strict");
const cfg = require("../app/common/utils/ssoConfig");
const { SSO_ENV, withEnv } = require("./helpers/ssoFakes");

test("callback URLs are derived from the public base, one per provider", (t) => {
  withEnv(t, SSO_ENV);
  assert.deepEqual(cfg.callbackUrls(), {
    google: "http://localhost:5000/api/crm/v1/auth/sso/google/callback",
    microsoft: "http://localhost:5000/api/crm/v1/auth/sso/microsoft/callback",
    "personal-google": "http://localhost:5000/api/crm/v1/auth/sso/personal-google/callback",
  });
  assert.equal(cfg.cookiePath(), "/api/crm/v1/auth/sso");
});

test("a base that already ends in /v1 or a slash never duplicates path segments", (t) => {
  for (const base of ["http://localhost:5000/api/crm/", "http://localhost:5000/api/crm/v1", "http://localhost:5000/api/crm/v1/"]) {
    withEnv(t, { ...SSO_ENV, SSO_PUBLIC_API_BASE_URL: base });
    assert.equal(cfg.callbackUrl("google"), "http://localhost:5000/api/crm/v1/auth/sso/google/callback", base);
  }
  withEnv(t, { ...SSO_ENV, SSO_PUBLIC_API_BASE_URL: "https://rewardplanners.com/api/crm" });
  assert.equal(cfg.callbackUrl("microsoft"), "https://rewardplanners.com/api/crm/v1/auth/sso/microsoft/callback");
  assert.equal(cfg.secureCookies(), true, "https base forces Secure cookies");
});

test("frontend redirects keep the /employee-login base path", (t) => {
  withEnv(t, { ...SSO_ENV, SSO_FRONTEND_URL: "http://localhost:5173/employee-login/" });
  assert.equal(
    cfg.frontendRedirect("/sso/callback", { fragment: { code: "abc", flow: "personal-google" } }),
    "http://localhost:5173/employee-login/sso/callback#code=abc&flow=personal-google",
  );
  assert.equal(
    cfg.frontendRedirect("/login", { query: { sso_error: "SSO_STATE_INVALID" } }),
    "http://localhost:5173/employee-login/login?sso_error=SSO_STATE_INVALID",
  );
  assert.equal(cfg.frontendOrigin(), "http://localhost:5173");
});

test("providers count as configured only with id, secret, API base and frontend URL", (t) => {
  withEnv(t, SSO_ENV);
  assert.equal(cfg.isProviderConfigured("google"), true);
  assert.equal(cfg.isProviderConfigured("microsoft"), true);
  assert.equal(cfg.isProviderConfigured("github"), false);
  withEnv(t, { SSO_MICROSOFT_CLIENT_SECRET: "" });
  assert.equal(cfg.isProviderConfigured("microsoft"), false);
  withEnv(t, { SSO_FRONTEND_URL: "" });
  assert.equal(cfg.isProviderConfigured("google"), false);
});

test("personal Gmail needs the flag set to exactly true and a configured Google client", (t) => {
  withEnv(t, SSO_ENV);
  assert.equal(cfg.isPersonalGoogleEnabled(), true);
  for (const value of ["TRUE", "1", "yes", "", undefined]) {
    withEnv(t, { SSO_PERSONAL_GOOGLE_ENABLED: value });
    assert.equal(cfg.isPersonalGoogleEnabled(), false, String(value));
  }
  withEnv(t, { SSO_PERSONAL_GOOGLE_ENABLED: "true", SSO_GOOGLE_CLIENT_SECRET: "" });
  assert.equal(cfg.isPersonalGoogleEnabled(), false);
});

test("lifetimes match the documented values", () => {
  assert.deepEqual({ ...cfg.TTL_SECONDS }, { transaction: 600, linkAuthorization: 300, handoff: 120 });
  assert.deepEqual({ ...cfg.COOKIES }, { company: "rp_sso_tx", personalGoogle: "rp_sso_pg_tx" });
});
