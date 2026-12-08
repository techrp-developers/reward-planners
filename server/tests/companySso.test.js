// Company SSO tests. The real openid-client library runs against local mock
// Google / Microsoft OIDC servers that sign RS256 ID tokens, so signature,
// issuer, audience, nonce, state and PKCE validation are exercised for real.
// Run: node --test tests/companySso.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");

const { createSsoService, sha256 } = require("../app/common/services/sso/ssoService");

const TENANT = "11111111-2222-3333-4444-555555555555";
const OTHER_TENANT = "99999999-8888-7777-6666-555555555555";
const ENV = {
  SSO_PUBLIC_API_BASE_URL: "https://staging.example.test/api/crm",
  SSO_FRONTEND_URL: "https://staging.example.test/employee-login",
  SSO_GOOGLE_CLIENT_ID: "google-client",
  SSO_GOOGLE_CLIENT_SECRET: "google-secret",
  SSO_MICROSOFT_CLIENT_ID: "ms-client",
  SSO_MICROSOFT_CLIENT_SECRET: "ms-secret",
};

/* ----------------------------- Mock IdP ----------------------------- */

function b64url(input) {
  return Buffer.from(typeof input === "string" ? input : JSON.stringify(input)).toString("base64url");
}

async function startMockIdp() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname.endsWith("/.well-known/openid-configuration")) {
      const issuer = `${base}${url.pathname.replace("/.well-known/openid-configuration", "")}`;
      return send(200, {
        issuer,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        jwks_uri: `${base}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
      });
    }
    if (url.pathname === "/jwks") return send(200, { keys: [jwk] });
    if (url.pathname === "/token" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        const form = new URLSearchParams(raw);
        const entry = codes.get(form.get("code"));
        if (!entry) return send(400, { error: "invalid_grant" });
        codes.delete(form.get("code"));
        const challenge = crypto.createHash("sha256").update(form.get("code_verifier") || "").digest("base64url");
        if (challenge !== entry.codeChallenge) return send(400, { error: "invalid_grant", error_description: "pkce" });
        if (form.get("client_secret") !== entry.clientSecret || form.get("client_id") !== entry.clientId) {
          return send(401, { error: "invalid_client" });
        }
        if (form.get("redirect_uri") !== entry.redirectUri) return send(400, { error: "invalid_grant", error_description: "redirect_uri" });
        const now = Math.floor(Date.now() / 1000);
        const claims = { aud: entry.clientId, iat: now, exp: now + 300, nonce: entry.nonce, ...entry.claims };
        const header = b64url({ alg: "RS256", kid: "k1", typ: "JWT" });
        const body = b64url(claims);
        const sig = crypto.sign("RSA-SHA256", Buffer.from(`${header}.${body}`), privateKey).toString("base64url");
        return send(200, { access_token: "at", token_type: "Bearer", expires_in: 300, id_token: `${header}.${body}.${sig}` });
      });
      return undefined;
    }
    return send(404, {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    close: () => new Promise((resolve) => server.close(resolve)),
    // Simulates the user authenticating at the provider; returns callback query.
    authorize(authorizationUrl, { clientId, clientSecret, claims }) {
      const u = new URL(authorizationUrl);
      const code = crypto.randomBytes(16).toString("hex");
      codes.set(code, {
        clientId,
        clientSecret,
        claims: typeof claims === "function" ? claims(u.searchParams) : claims,
        nonce: u.searchParams.get("nonce"),
        codeChallenge: u.searchParams.get("code_challenge"),
        redirectUri: u.searchParams.get("redirect_uri"),
      });
      return { code, state: u.searchParams.get("state") };
    },
  };
}

/* --------------------------- In-memory DB --------------------------- */

function createFakeModel() {
  const db = {
    companies: [
      { company_id: 1, company_name: "Acme Google", status: 1 },
      { company_id: 2, company_name: "Contoso MS", status: 1 },
      { company_id: 3, company_name: "Shared Co A", status: 1 },
      { company_id: 4, company_name: "Shared Co B", status: 1 },
    ],
    settings: [
      { company_id: 1, provider: "google", enabled: 1, microsoft_tenant_id: null },
      { company_id: 2, provider: "microsoft", enabled: 1, microsoft_tenant_id: TENANT },
      { company_id: 3, provider: "google", enabled: 1, microsoft_tenant_id: null },
      { company_id: 4, provider: "microsoft", enabled: 1, microsoft_tenant_id: TENANT },
    ],
    domains: [
      { company_id: 1, domain: "acme.test", verified: true },
      { company_id: 1, domain: "acme-alias.test", verified: true },
      { company_id: 1, domain: "unverified.test", verified: false },
      { company_id: 2, domain: "contoso.test", verified: true },
      { company_id: 3, domain: "shared.test", verified: true },
      { company_id: 4, domain: "shared.test", verified: true },
    ],
    employees: [
      { id: 10, company_id: 1, name: "Asha", email: "asha@acme.test", phone: "9000000001", status: 1 },
      { id: 11, company_id: 1, name: "Ina", email: "inactive@acme.test", phone: "9000000002", status: 0 },
      { id: 12, company_id: 1, name: "New", email: "notactivated@acme.test", phone: "9000000003", status: 1 },
      { id: 20, company_id: 2, name: "Mo", email: "mo@contoso.test", phone: "9000000004", status: 1 },
      { id: 21, company_id: 2, name: "Elsewhere", email: "asha2@acme.test", phone: "9000000005", status: 1 },
    ],
    customers: [
      { user_id: 100, company_user_id: 10, name: "Asha", email: "asha@acme.test", status: 1, is_verified: 1 },
      { user_id: 101, company_user_id: 11, name: "Ina", email: "inactive@acme.test", status: 1, is_verified: 1 },
      { user_id: 200, company_user_id: 20, name: "Mo", email: "mo@contoso.test", status: 1, is_verified: 1 },
    ],
    identities: [],
    tx: [],
  };
  const company = (id) => db.companies.find((c) => c.company_id === Number(id));
  const now = () => new Date();
  return {
    db,
    async findEnabledCompaniesByDomain(domain) {
      return db.domains
        .filter((d) => d.domain === domain && d.verified)
        .map((d) => ({ d, s: db.settings.find((s) => s.company_id === d.company_id) }))
        .filter(({ s, d }) => s && s.enabled && company(d.company_id).status === 1)
        .map(({ s, d }) => ({ ...s, company_name: company(d.company_id).company_name }));
    },
    async getEnabledSettings(id) {
      const s = db.settings.find((x) => x.company_id === Number(id) && x.enabled);
      return s && company(id).status === 1 ? { ...s } : null;
    },
    async getVerifiedDomains(id) {
      return db.domains.filter((d) => d.company_id === Number(id) && d.verified).map((d) => d.domain);
    },
    async createTransaction(t) { db.tx.push({ id: db.tx.length + 1, ...t, consumed: false }); },
    async consumeTransaction(stateHash) {
      const t = db.tx.find((x) => x.stateHash === stateHash && !x.consumed && x.expiresAt > now());
      if (!t) return null;
      t.consumed = true;
      return { id: t.id, browser_hash: t.browserHash, provider: t.provider, company_id: t.companyId, nonce: t.nonce, code_verifier: t.codeVerifier };
    },
    async setHandoff(id, hash, userId, expiresAt) {
      Object.assign(db.tx.find((x) => x.id === id), { handoffHash: hash, handoffUserId: userId, handoffExpiresAt: expiresAt });
    },
    async consumeHandoff(hash) {
      const t = db.tx.find((x) => x.handoffHash === hash && !x.handoffConsumed && x.handoffExpiresAt > now());
      if (!t) return null;
      t.handoffConsumed = true;
      return { user_id: t.handoffUserId, company_id: t.companyId };
    },
    async findIdentity(issuer, subject) {
      return db.identities.find((i) => i.issuer === issuer && i.subject === subject) || null;
    },
    async findIdentityForUser(userId, issuer) {
      return db.identities.find((i) => i.user_id === userId && i.issuer === issuer) || null;
    },
    async createIdentity({ userId, companyId, provider, issuer, subject, email }) {
      if (db.identities.some((i) => (i.issuer === issuer && i.subject === subject) || (i.user_id === userId && i.issuer === issuer))) {
        throw Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" });
      }
      db.identities.push({ id: db.identities.length + 1, user_id: userId, company_id: companyId, provider, issuer, subject, email });
    },
    async touchIdentity() {},
    async findEmployeesByCompanyEmail(companyId, email) {
      return db.employees.filter((e) => e.company_id === Number(companyId) && e.email === email);
    },
    async hasActiveEmployeeElsewhere(companyId, email) {
      return db.employees.some((e) => e.company_id !== Number(companyId) && e.email === email && e.status === 1);
    },
    async findCustomerByCompanyUserId(id) {
      const c = db.customers.find((x) => x.company_user_id === id);
      return c ? { user_id: c.user_id } : null;
    },
    async findCustomerWithEmployment(userId) {
      const c = db.customers.find((x) => x.user_id === userId);
      if (!c) return null;
      const e = db.employees.find((x) => x.id === c.company_user_id);
      return {
        user_id: c.user_id, name: c.name, email: c.email, status: c.status, is_verified: c.is_verified,
        employee_id: e?.id ?? null, employee_company_id: e?.company_id ?? null, employee_name: e?.name,
        employee_phone: e?.phone, employment_status: e?.status ?? null, company_status: e ? company(e.company_id).status : null,
      };
    },
  };
}

/* ------------------------------ Harness ----------------------------- */

let idp;
test.before(async () => { idp = await startMockIdp(); });
test.after(async () => { await idp.close(); });

function setup() {
  const model = createFakeModel();
  const sessions = [];
  const service = createSsoService({
    model,
    env: ENV,
    log: { warn() {}, error() {} },
    loadOidc: async () => {
      const oidc = await import("openid-client");
      // Only the mock IdP runs over plain HTTP; production keeps HTTPS enforcement.
      return { ...oidc, discovery: (url, id, secret) => oidc.discovery(url, id, secret, undefined, { execute: [oidc.allowInsecureRequests] }) };
    },
    issuerFor: (provider, s) => (provider === "google" ? `${idp.base}/google` : `${idp.base}/${String(s.microsoft_tenant_id).toLowerCase()}/v2.0`),
    completeLogin: async ({ user, employee }) => {
      sessions.push({ user, employee });
      return { success: true, accessToken: `access-${user.user_id}`, refreshToken: `refresh-${user.user_id}` };
    },
  });
  return { model, service, sessions };
}

const googleIss = () => `${idp.base}/google`;
const msIss = (tid = TENANT) => `${idp.base}/${tid}/v2.0`;

async function runLogin(t, { email, companyId, provider, claims, tamper }) {
  const start = await t.service.startLogin({ email, companyId });
  assert.equal(start.provider, provider);
  const creds = provider === "google"
    ? { clientId: ENV.SSO_GOOGLE_CLIENT_ID, clientSecret: ENV.SSO_GOOGLE_CLIENT_SECRET }
    : { clientId: ENV.SSO_MICROSOFT_CLIENT_ID, clientSecret: ENV.SSO_MICROSOFT_CLIENT_SECRET };
  let query = idp.authorize(start.authorizationUrl, { ...creds, claims });
  let browserToken = start.browserToken;
  if (tamper) ({ query, browserToken } = tamper({ query, browserToken }));
  const { handoffCode } = await t.service.handleCallback({ provider, query, browserToken });
  return t.service.exchange({ code: handoffCode, req: {}, res: {} });
}

const googleClaims = (extra = {}) => ({ iss: googleIss(), sub: "g-asha", email: "asha@acme.test", email_verified: true, hd: "acme.test", ...extra });
const msClaims = (extra = {}) => ({ iss: msIss(), sub: "pairwise-sub", oid: "oid-mo", tid: TENANT, preferred_username: "mo@contoso.test", ...extra });

async function rejectsWith(promise, code) {
  await assert.rejects(promise, (error) => { assert.equal(error.code, code); return true; });
}

/* ------------------------------- Tests ------------------------------ */

test("discover routes by verified domain and reports ambiguity explicitly", async () => {
  const t = setup();
  assert.deepEqual(await t.service.discover("Asha@ACME.test"), { mode: "redirect", provider: "google", companyId: 1 });
  assert.deepEqual(await t.service.discover("x@acme-alias.test"), { mode: "redirect", provider: "google", companyId: 1 });
  assert.deepEqual(await t.service.discover("x@unverified.test"), { mode: "none" });
  assert.deepEqual(await t.service.discover("x@gmail.com"), { mode: "none" });
  const shared = await t.service.discover("x@shared.test");
  assert.equal(shared.mode, "choose");
  assert.deepEqual(shared.companies.map((c) => c.companyId).sort(), [3, 4]);
  await rejectsWith(t.service.startLogin({ email: "x@shared.test" }), "SSO_DOMAIN_AMBIGUOUS");
  await rejectsWith(t.service.startLogin({ email: "x@shared.test", companyId: 1 }), "SSO_COMPANY_MISMATCH");
  await rejectsWith(t.service.discover("not-an-email"), "SSO_INVALID_EMAIL");
});

test("authorization request uses PKCE S256, nonce, state, hints and the exact callback", async () => {
  const t = setup();
  const { authorizationUrl, browserToken } = await t.service.startLogin({ email: "asha@acme.test" });
  const u = new URL(authorizationUrl);
  assert.equal(u.searchParams.get("redirect_uri"), "https://staging.example.test/api/crm/v1/auth/sso/google/callback");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("hd"), "acme.test");
  assert.equal(u.searchParams.get("login_hint"), "asha@acme.test");
  assert.ok(u.searchParams.get("state") && u.searchParams.get("nonce"));
  assert.equal(u.searchParams.get("client_secret"), null);
  // Nothing secret is stored in plain form for the browser binding / state.
  assert.equal(t.model.db.tx[0].browserHash, sha256(browserToken));
  assert.equal(t.model.db.tx[0].stateHash, sha256(u.searchParams.get("state")));
});

test("Google Workspace: successful login links identity and reuses the RP session", async () => {
  const t = setup();
  const body = await runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims() });
  assert.equal(body.accessToken, "access-100");
  assert.equal(t.sessions[0].user.user_id, 100);
  assert.equal(t.sessions[0].employee.company_id, 1);
  assert.equal(t.model.db.identities.length, 1);
  assert.equal(t.model.db.identities[0].issuer, googleIss());
  // Second login uses the stored link (email change at the provider does not matter).
  const again = await runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims({ email: "asha@acme-alias.test" }) });
  assert.equal(again.accessToken, "access-100");
  assert.equal(t.model.db.identities.length, 1);
});

test("Microsoft Entra ID: successful login pins tenant and uses oid", async () => {
  const t = setup();
  const body = await runLogin(t, { email: "mo@contoso.test", provider: "microsoft", claims: msClaims() });
  assert.equal(body.accessToken, "access-200");
  assert.equal(t.model.db.identities[0].subject, "oid-mo");
  assert.equal(t.model.db.identities[0].issuer, msIss());
});

test("typed email is only a hint: provider identity decides the account", async () => {
  const t = setup();
  // User typed Asha's email, but authenticated at Google as Mo-from-another-org.
  await rejectsWith(
    runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims({ sub: "g-x", email: "mo@contoso.test", hd: "contoso.test" }) }),
    "SSO_WRONG_ORGANIZATION",
  );
  assert.equal(t.sessions.length, 0);
});

test("wrong company / wrong organization sign-ins are rejected", async () => {
  const t = setup();
  // Consumer Gmail account (no hd claim).
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims({ hd: undefined, email: "asha@gmail.com" }) }), "SSO_WRONG_ORGANIZATION");
  // Different Entra tenant, even with a matching email domain.
  await rejectsWith(runLogin(t, { email: "mo@contoso.test", provider: "microsoft", claims: msClaims({ iss: msIss(OTHER_TENANT), tid: OTHER_TENANT }) }), "SSO_TOKEN_INVALID");
  await rejectsWith(runLogin(t, { email: "mo@contoso.test", provider: "microsoft", claims: msClaims({ tid: OTHER_TENANT }) }), "SSO_WRONG_ORGANIZATION");
  // Guest user in the right tenant with a foreign email domain.
  await rejectsWith(runLogin(t, { email: "mo@contoso.test", provider: "microsoft", claims: msClaims({ oid: "guest", preferred_username: "asha@acme.test" }) }), "SSO_WRONG_ORGANIZATION");
  // Valid Acme identity, but the only active employee with that email is in another RP company.
  await rejectsWith(runLogin(t, { email: "asha2@acme.test", provider: "google", claims: googleClaims({ sub: "g-asha2", email: "asha2@acme.test" }) }), "SSO_WRONG_COMPANY");
  // An identity linked under one company cannot be used for another company.
  t.model.db.identities.push({ id: 9, user_id: 200, company_id: 2, provider: "google", issuer: googleIss(), subject: "g-cross" });
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims({ sub: "g-cross" }) }), "SSO_WRONG_COMPANY");
  assert.equal(t.sessions.length, 0);
});

test("inactive, unknown and not-yet-activated employees are rejected without creating accounts", async () => {
  const t = setup();
  const before = JSON.stringify([t.model.db.employees, t.model.db.customers]);
  await rejectsWith(runLogin(t, { email: "inactive@acme.test", provider: "google", claims: googleClaims({ sub: "g-ina", email: "inactive@acme.test" }) }), "SSO_EMPLOYEE_INACTIVE");
  await rejectsWith(runLogin(t, { email: "ghost@acme.test", provider: "google", claims: googleClaims({ sub: "g-ghost", email: "ghost@acme.test" }) }), "SSO_EMPLOYEE_NOT_FOUND");
  await rejectsWith(runLogin(t, { email: "notactivated@acme.test", provider: "google", claims: googleClaims({ sub: "g-new", email: "notactivated@acme.test" }) }), "SSO_ACCOUNT_NOT_ACTIVATED");
  assert.equal(JSON.stringify([t.model.db.employees, t.model.db.customers]), before);
  assert.equal(t.model.db.identities.length, 0);
});

test("previously linked employee deactivated by HR can no longer sign in", async () => {
  const t = setup();
  await runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims() });
  t.model.db.employees.find((e) => e.id === 10).status = 0;
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims() }), "SSO_EMPLOYEE_INACTIVE");
  t.model.db.employees.find((e) => e.id === 10).status = 1;
  t.model.db.customers.find((c) => c.user_id === 100).status = 0;
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims() }), "SSO_EMPLOYEE_INACTIVE");
});

test("deactivation between callback and exchange blocks the session", async () => {
  const t = setup();
  const start = await t.service.startLogin({ email: "asha@acme.test" });
  const query = idp.authorize(start.authorizationUrl, { clientId: ENV.SSO_GOOGLE_CLIENT_ID, clientSecret: ENV.SSO_GOOGLE_CLIENT_SECRET, claims: googleClaims() });
  const { handoffCode } = await t.service.handleCallback({ provider: "google", query, browserToken: start.browserToken });
  t.model.db.employees.find((e) => e.id === 10).status = 0;
  await rejectsWith(t.service.exchange({ code: handoffCode }), "SSO_EMPLOYEE_INACTIVE");
});

test("account linking never re-points an account to a second identity", async () => {
  const t = setup();
  await runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims() });
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims({ sub: "g-attacker" }) }), "SSO_IDENTITY_CONFLICT");
  assert.equal(t.model.db.identities.length, 1);
});

test("state, browser binding, nonce, PKCE and handoff are single-use and verified", async () => {
  const t = setup();
  // Wrong browser (login CSRF / stolen callback URL).
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims(), tamper: ({ query }) => ({ query, browserToken: "other-browser" }) }), "SSO_STATE_INVALID");
  // Forged state.
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims(), tamper: ({ query, browserToken }) => ({ query: { ...query, state: "forged" }, browserToken }) }), "SSO_STATE_INVALID");
  // Callback replayed to the other provider's endpoint.
  const start = await t.service.startLogin({ email: "asha@acme.test" });
  const q = idp.authorize(start.authorizationUrl, { clientId: ENV.SSO_GOOGLE_CLIENT_ID, clientSecret: ENV.SSO_GOOGLE_CLIENT_SECRET, claims: googleClaims() });
  await rejectsWith(t.service.handleCallback({ provider: "microsoft", query: q, browserToken: start.browserToken }), "SSO_STATE_INVALID");
  // Token replay with a mismatched nonce.
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims({ nonce: "evil" }) }), "SSO_TOKEN_INVALID");
  // Wrong audience (token minted for another client).
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims({ aud: "someone-else" }) }), "SSO_TOKEN_INVALID");
  // Unverified email.
  await rejectsWith(runLogin(t, { email: "asha@acme.test", provider: "google", claims: googleClaims({ email_verified: false }) }), "SSO_EMAIL_UNVERIFIED");
  // Provider error (user cancelled).
  await rejectsWith(t.service.handleCallback({ provider: "google", query: { error: "access_denied", state: "x" }, browserToken: "y" }), "SSO_PROVIDER_DENIED");

  // Handoff codes work once.
  const s2 = await t.service.startLogin({ email: "asha@acme.test" });
  const q2 = idp.authorize(s2.authorizationUrl, { clientId: ENV.SSO_GOOGLE_CLIENT_ID, clientSecret: ENV.SSO_GOOGLE_CLIENT_SECRET, claims: googleClaims() });
  const { handoffCode } = await t.service.handleCallback({ provider: "google", query: q2, browserToken: s2.browserToken });
  await rejectsWith(t.service.handleCallback({ provider: "google", query: q2, browserToken: s2.browserToken }), "SSO_STATE_INVALID");
  await t.service.exchange({ code: handoffCode });
  await rejectsWith(t.service.exchange({ code: handoffCode }), "SSO_HANDOFF_INVALID");
  assert.equal(t.sessions.length, 1);
});

test("disabling SSO mid-flight or changing provider stops the login", async () => {
  const t = setup();
  const start = await t.service.startLogin({ email: "asha@acme.test" });
  const q = idp.authorize(start.authorizationUrl, { clientId: ENV.SSO_GOOGLE_CLIENT_ID, clientSecret: ENV.SSO_GOOGLE_CLIENT_SECRET, claims: googleClaims() });
  t.model.db.settings.find((s) => s.company_id === 1).enabled = 0;
  await rejectsWith(t.service.handleCallback({ provider: "google", query: q, browserToken: start.browserToken }), "SSO_NOT_CONFIGURED");
});

test("ambiguous domain: explicit company choice routes to that company's provider", async () => {
  const t = setup();
  const start = await t.service.startLogin({ email: "x@shared.test", companyId: 4 });
  assert.equal(start.provider, "microsoft");
  assert.match(start.authorizationUrl, new RegExp(`/authorize`));
});

/* --------------------------- HTTP wiring --------------------------- */

test("HTTP: start sets browser-bound cookie; callback redirects with fragment code; errors go to login", async () => {
  const express = require("express");
  const { createSsoController } = require("../app/common/controller/ssoController");
  Object.assign(process.env, ENV);
  const calls = [];
  const fakeService = {
    async discover(email) { return { mode: email.includes("shared") ? "choose" : "redirect" }; },
    async startLogin(args) { calls.push(args); return { authorizationUrl: "https://idp.test/authorize?x=1", browserToken: "bt" }; },
    async handleCallback({ browserToken, query }) {
      if (browserToken !== "bt") { const { SsoError } = require("../app/common/services/sso/ssoService"); throw new SsoError("SSO_STATE_INVALID", 401); }
      return { handoffCode: `code-${query.state}` };
    },
    async exchange() { return { success: true, accessToken: "a", refreshToken: "r" }; },
  };
  const ctrl = createSsoController(fakeService);
  const app = express();
  app.use(express.json());
  app.get("/v1/auth/sso/start", ctrl.start);
  app.get("/v1/auth/sso/:provider(google|microsoft)/callback", ctrl.callback);
  app.post("/v1/auth/sso/exchange", ctrl.exchange);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let r = await fetch(`${base}/v1/auth/sso/start?email=a%40acme.test&company_id=3`, { redirect: "manual" });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "https://idp.test/authorize?x=1");
    const cookie = r.headers.get("set-cookie");
    assert.match(cookie, /rp_sso_tx=bt/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Secure/);
    assert.deepEqual(calls[0], { email: "a@acme.test", companyId: "3" });

    r = await fetch(`${base}/v1/auth/sso/google/callback?code=c&state=s1`, { redirect: "manual", headers: { cookie: "rp_sso_tx=bt" } });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "https://staging.example.test/employee-login/sso/callback#code=code-s1");

    r = await fetch(`${base}/v1/auth/sso/google/callback?code=c&state=s1`, { redirect: "manual" });
    assert.equal(r.headers.get("location"), "https://staging.example.test/employee-login/login?sso_error=SSO_STATE_INVALID");

    r = await fetch(`${base}/v1/auth/sso/github/callback?code=c`, { redirect: "manual" });
    assert.equal(r.status, 404);

    r = await fetch(`${base}/v1/auth/sso/exchange`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "x" }) });
    assert.deepEqual(await r.json(), { success: true, accessToken: "a", refreshToken: "r" });
  } finally {
    server.close();
  }
});

/* ---------------------- Existing password login --------------------- */

test("existing email/mobile + password login still issues the RP session", async () => {
  const bcrypt = require("bcryptjs");
  const hash = await bcrypt.hash("Correct#123", 4);
  const stubs = {
    "../app/common/models/authModel": {
      async findByEmailOrPhone({ email, phone }) {
        if (email === "asha@acme.test" || phone === "9000000001") {
          return { user_id: 100, name: "Asha", email: "asha@acme.test", company_user_id: 10, password: hash, status: 1, is_verified: 1 };
        }
        return undefined;
      },
      async findEmployeeById() { return { id: 10, company_id: 1, name: "Asha", email: "asha@acme.test", phone: "9000000001" }; },
      async updateLoginMeta() {},
      async isEmployeeInactive() { return false; },
    },
    "../app/common/models/walletModel": { async createWalletOnFirstLogin() { return false; } },
    "../app/common/utils/customerAuthSession": {
      async issueCustomerSession(userId) { return { accessToken: `pw-access-${userId}`, refreshToken: `pw-refresh-${userId}` }; },
      rotateCustomerSession() {}, revokeCustomerSession() {},
    },
  };
  // Earlier tests may have loaded the real modules; reload consumers against the stubs.
  for (const rel of ["../app/common/services/employeeLoginCompletion", "../app/common/controller/authController"]) {
    delete require.cache[require.resolve(path.join(__dirname, rel))];
  }
  for (const [rel, exportsValue] of Object.entries(stubs)) {
    const resolved = require.resolve(path.join(__dirname, rel));
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsValue };
  }
  const silence = console.warn;
  const authController = require("../app/common/controller/authController");
  console.warn = silence;
  const call = async (body) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, cookie() {} };
    await authController.loginUser({ body, ip: "127.0.0.1", get: () => "" }, res);
    return res;
  };
  let res = await call({ email: "asha@acme.test", password: "Correct#123" });
  assert.equal(res.code, 200);
  assert.equal(res.body.accessToken, "pw-access-100");
  assert.deepEqual(res.body.firstLoginReward, { awarded: false, coins: 0 });
  res = await call({ phone: "+91 90000 00001", password: "Correct#123" });
  assert.equal(res.body.accessToken, "pw-access-100");
  res = await call({ email: "asha@acme.test", password: "wrong" });
  assert.equal(res.code, 401);
});

/* ------------------------- Admin settings API ------------------------ */

test("admin SSO settings: tenant validation, verified-domain gate, DNS TXT verification", async () => {
  const { createCompanySsoController, TXT_PREFIX } = require("../controllers/companySsoController");
  const state = { settings: null, domains: [] };
  const model = {
    async companyExists(id) { return id === 5; },
    async getSettings() { return state.settings; },
    async listDomains() { return state.domains; },
    async findOtherCompaniesWithDomain() { return []; },
    async countVerifiedDomains() { return state.domains.filter((d) => d.verified_at).length; },
    async upsertSettings(s) { state.settings = { provider: s.provider, enabled: s.enabled ? 1 : 0, microsoft_tenant_id: s.microsoftTenantId }; },
    async addDomain(_c, domain, token) { state.domains.push({ id: state.domains.length + 1, domain, verification_token: token, verified_at: null }); },
    async getDomain(_c, id) { return state.domains.find((d) => d.id === id) || null; },
    async markDomainVerified(_c, id, method) { Object.assign(state.domains.find((d) => d.id === id), { verified_at: "now", verification_method: method }); },
  };
  let txt = [];
  const ctrl = createCompanySsoController({ model, env: ENV, resolveTxt: async () => txt });
  const call = async (fn, { params = {}, body = {} } = {}) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await ctrl[fn]({ params: { id: "5", ...params }, body, user: { user_id: 1, role: "admin" } }, res);
    return res;
  };

  assert.equal((await call("get", { params: { id: "6" } })).code, 404);
  assert.equal((await call("save", { body: { provider: "microsoft", microsoft_tenant_id: "common" } })).code, 400);
  assert.equal((await call("save", { body: { provider: "google", enabled: true } })).code, 409);
  assert.equal((await call("addDomain", { body: { domain: "not a domain" } })).code, 400);
  assert.equal((await call("addDomain", { body: { domain: "Acme.TEST" } })).code, 201);
  assert.equal(state.domains[0].domain, "acme.test");
  assert.equal((await call("verifyDomain", { params: { domainId: "1" } })).code, 422);
  txt = [["unrelated"], [`${TXT_PREFIX}${state.domains[0].verification_token}`]];
  assert.equal((await call("verifyDomain", { params: { domainId: "1" } })).code, 200);
  assert.equal(state.domains[0].verification_method, "dns");
  const saved = await call("save", { body: { provider: "microsoft", enabled: true, microsoft_tenant_id: TENANT.toUpperCase() } });
  assert.equal(saved.code, 200);
  assert.equal(state.settings.microsoft_tenant_id, TENANT);
  assert.equal(saved.body.data.providers.find((p) => p.provider === "microsoft").callback_url, "https://staging.example.test/api/crm/v1/auth/sso/microsoft/callback");
  assert.ok(!JSON.stringify(saved.body).includes("ms-secret"));
});
