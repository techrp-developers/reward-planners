const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const originalEnv = { ...process.env };
Object.assign(process.env, {
  NODE_ENV: "production",
  SSO_PUBLIC_API_BASE_URL: "https://rewardplanners.com/api/crm",
  SSO_FRONTEND_URL: "https://rewardplanners.com/employee-login",
  SSO_GOOGLE_CLIENT_ID: "google-client",
  SSO_GOOGLE_CLIENT_SECRET: "google-secret",
  SSO_MICROSOFT_CLIENT_ID: "microsoft-client",
  SSO_MICROSOFT_CLIENT_SECRET: "microsoft-secret",
  SSO_PERSONAL_GOOGLE_ENABLED: "true",
});

const { getSsoEnv } = require("../app/common/services/sso/ssoConfig");
const ssoRoutes = require("../app/common/routes/ssoRoute");

test("SSO callback URLs and both router mounts include all three providers", async (t) => {
  const config = getSsoEnv();
  assert.equal(config.providers.google.callbackUrl, "https://rewardplanners.com/api/crm/v1/auth/sso/google/callback");
  assert.equal(config.providers.microsoft.callbackUrl, "https://rewardplanners.com/api/crm/v1/auth/sso/microsoft/callback");
  assert.equal(config.personalGoogle.callbackUrl, "https://rewardplanners.com/api/crm/v1/auth/sso/personal-google/callback");
  assert.equal(config.secureCookies, true);

  const app = express();
  app.use("/v1/auth/sso", ssoRoutes);
  app.use("/api/crm/v1/auth/sso", ssoRoutes);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  for (const prefix of ["/v1/auth/sso", "/api/crm/v1/auth/sso"]) {
    const configResponse = await fetch(`${base}${prefix}/personal-google/config`);
    assert.equal(configResponse.status, 200, prefix);

    for (const path of ["/google/callback", "/microsoft/callback", "/personal-google/callback"]) {
      const response = await fetch(`${base}${prefix}${path}`, { redirect: "manual" });
      assert.equal(response.status, 303, `${prefix}${path}`);
      assert.match(response.headers.get("location"), /sso_error=SSO_STATE_INVALID/);
    }
  }
});
