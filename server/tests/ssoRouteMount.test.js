const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { SSO_ENV, stubDatabase, withEnv } = require("./helpers/ssoFakes");

stubDatabase();
const mountSsoRoutes = require("../routes/mountSsoRoutes");
const ssoRoutes = require("../app/common/routes/ssoRoute");

async function listen(app) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  const employeeAuthRoutes = express.Router();
  employeeAuthRoutes.post("/verify-otp", (req, res) => res.json({ reached: "verify-otp", path: req.originalUrl }));
  mountSsoRoutes(app, { ssoRoutes, employeeAuthRoutes });
  app.use((req, res) => res.status(404).json({ fallthrough: true }));
  return app;
}

test("SSO router is served at /api/crm/v1/auth/sso and /v1/auth/sso", async (t) => {
  withEnv(t, { ...SSO_ENV, SSO_PERSONAL_GOOGLE_ENABLED: "false" });
  const server = await listen(buildApp());
  t.after(server.close);
  for (const prefix of ["/api/crm/v1/auth/sso", "/v1/auth/sso"]) {
    const response = await fetch(`${server.origin}${prefix}/personal-google/config`);
    assert.equal(response.status, 200, prefix);
    assert.deepEqual(await response.json(), { success: true, data: { enabled: false } });
  }
});

test("disabled personal Gmail endpoints return 404 while config reports enabled:false", async (t) => {
  withEnv(t, { ...SSO_ENV, SSO_PERSONAL_GOOGLE_ENABLED: "false" });
  const server = await listen(buildApp());
  t.after(server.close);
  const base = `${server.origin}/api/crm/v1/auth/sso/personal-google`;
  const calls = [
    ["POST", "/link/start", "link_token=x"],
    ["GET", "/start"],
    ["GET", "/callback?code=a&state=b"],
    ["POST", "/exchange", JSON.stringify({ code: "x".repeat(43) })],
  ];
  for (const [method, suffix, body] of calls) {
    const response = await fetch(`${base}${suffix}`, {
      method,
      redirect: "manual",
      headers: body?.startsWith("{") ? { "content-type": "application/json" } : { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    assert.equal(response.status, 404, `${method} ${suffix}`);
    assert.equal((await response.json()).code, "SSO_PERSONAL_GOOGLE_DISABLED");
  }
});

test("only google and microsoft callbacks exist; unknown providers fall through", async (t) => {
  withEnv(t, SSO_ENV);
  const server = await listen(buildApp());
  t.after(server.close);
  const response = await fetch(`${server.origin}/api/crm/v1/auth/sso/github/callback?code=a&state=b`, { redirect: "manual" });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).fallthrough, true);
});

test("a company callback with no transaction cookie redirects to the frontend login with an error code", async (t) => {
  withEnv(t, SSO_ENV);
  const server = await listen(buildApp());
  t.after(server.close);
  const response = await fetch(`${server.origin}/api/crm/v1/auth/sso/google/callback?code=a&state=b`, { redirect: "manual" });
  assert.equal(response.status, 303);
  // No DB access is needed to reject this: the state is looked up first, and the stub
  // database refuses, so the error becomes SSO_SERVER_ERROR; either way it never leaks tokens.
  const location = new URL(response.headers.get("location"));
  assert.equal(`${location.origin}${location.pathname}`, "http://localhost:5173/employee-login/login");
  assert.match(location.searchParams.get("sso_error"), /^SSO_[A-Z_]+$/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(response.headers.get("set-cookie") || "", /rp_sso_tx=;.*Path=\/api\/crm\/v1\/auth\/sso/);
});

test("the employee auth router is aliased at /api/crm/v1/auth (same router object)", async (t) => {
  const server = await listen(buildApp());
  t.after(server.close);
  const response = await fetch(`${server.origin}/api/crm/v1/auth/verify-otp`, { method: "POST" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).reached, "verify-otp");
});

test("app.js mounts SSO before the /v1 common router and the 404 handler", () => {
  const source = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
  const sso = source.indexOf('require("./routes/mountSsoRoutes")');
  const common = source.indexOf('app.use("/v1", commonRoute)');
  const notFound = source.indexOf("app.use((req, res) => {");
  assert.ok(sso > 0 && sso < common && sso < notFound);
  assert.match(source, /ssoRoutes: require\("\.\/app\/common\/routes\/ssoRoute"\)/);
  assert.match(source, /employeeAuthRoutes: require\("\.\/app\/common\/routes\/authRoute"\)/);
});

test("company SSO admin routes are guarded by auth, role and company access", () => {
  const router = require("../routes/companyRoute");
  const ssoLayers = router.stack.filter((layer) => layer.route?.path.includes("/sso"));
  assert.deepEqual(
    ssoLayers.map((layer) => `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`),
    ["GET /:id/sso", "PUT /:id/sso", "POST /:id/sso/domains", "POST /:id/sso/domains/:domainId/verify", "DELETE /:id/sso/domains/:domainId"],
  );
  for (const layer of ssoLayers) {
    const names = layer.route.stack.map((entry) => entry.name);
    assert.ok(names.length >= 4, "authenticateToken, authorizeRoles, authorizeCompany, handler");
    assert.equal(names[2], "authorizeCompany");
  }
});
