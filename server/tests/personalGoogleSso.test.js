// Personal Gmail sign-in tests. The real openid-client runs against a local
// mock Google that signs RS256 ID tokens. Storage is in memory but enforces
// the same unique keys and single-use rules as the migration.
// Run: node --test tests/personalGoogleSso.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

// Never open a real MySQL pool: config/database connects on load. Storage is
// injected below; any accidental real query fails loudly.
{
  const resolved = require.resolve(path.join(__dirname, "../config/database"));
  const fail = async (sql) => { throw new Error(`Unexpected real DB query: ${sql}`); };
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: { execute: fail, query: fail, getConnection: fail } };
}

const { startMockIdp } = require("./helpers/mockOidcProvider");
const { createPersonalGoogleService, issueLinkAuthorizationAfterOtp } = require("../app/common/services/sso/personalGoogleService");
const { getSsoEnv, isPersonalGoogleEnabled, isProviderConfigured } = require("../app/common/services/sso/ssoConfig");
const { sha256 } = require("../app/common/services/sso/ssoService");

const BASE_ENV = {
  SSO_PUBLIC_API_BASE_URL: "https://staging.example.test/api/crm",
  SSO_FRONTEND_URL: "https://staging.example.test/employee-login",
  SSO_GOOGLE_CLIENT_ID: "google-client",
  SSO_GOOGLE_CLIENT_SECRET: "google-secret",
  SSO_MICROSOFT_CLIENT_ID: "ms-client",
  SSO_MICROSOFT_CLIENT_SECRET: "ms-secret",
};
const ENV = { ...BASE_ENV, SSO_PERSONAL_GOOGLE_ENABLED: "true" };
const CLIENT = { clientId: ENV.SSO_GOOGLE_CLIENT_ID, clientSecret: ENV.SSO_GOOGLE_CLIENT_SECRET };

/* --------------------------- In-memory stores --------------------------- */

function createWorld() {
  const db = {
    companies: [
      { company_id: 1, status: 1 },
      { company_id: 2, status: 1 },
      { company_id: 3, status: 0 }, // inactive company
    ],
    employees: [
      { id: 10, company_id: 1, name: "Asha", phone: "9000000001", status: 1 },
      { id: 11, company_id: 1, name: "Ina", phone: "9000000002", status: 0 }, // inactive employee
      { id: 12, company_id: 1, name: "New", phone: "9000000003", status: 1 }, // customer not activated
      { id: 20, company_id: 2, name: "Mo", phone: "9000000004", status: 1 },
      { id: 30, company_id: 3, name: "Cy", phone: "9000000005", status: 1 },
    ],
    customers: [
      { user_id: 100, company_user_id: 10, name: "Asha", email: "asha@acme.test", status: 1, is_verified: 1 },
      { user_id: 101, company_user_id: 11, name: "Ina", email: "ina@acme.test", status: 1, is_verified: 1 },
      { user_id: 102, company_user_id: 12, name: "New", email: "new@acme.test", status: 1, is_verified: 0 },
      { user_id: 200, company_user_id: 20, name: "Mo", email: "mo@contoso.test", status: 1, is_verified: 1 },
      { user_id: 300, company_user_id: 30, name: "Cy", email: "cy@gone.test", status: 1, is_verified: 1 },
    ],
    linkAuths: [],
    tx: [],
    identities: [],
  };
  const now = () => new Date();
  const dup = () => Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" });

  const accounts = {
    async findCustomerWithEmployment(userId) {
      const c = db.customers.find((x) => x.user_id === Number(userId));
      if (!c) return null;
      const e = db.employees.find((x) => x.id === c.company_user_id);
      const co = e && db.companies.find((x) => x.company_id === e.company_id);
      return {
        user_id: c.user_id, name: c.name, email: c.email, status: c.status, is_verified: c.is_verified,
        employee_id: e?.id ?? null, employee_company_id: e?.company_id ?? null, employee_name: e?.name,
        employee_phone: e?.phone, employment_status: e?.status ?? null, company_status: co?.status ?? null,
      };
    },
  };

  const model = {
    async revokeLinkAuthorizations(userId) {
      for (const a of db.linkAuths) if (a.userId === userId && !a.consumed) a.consumed = true;
    },
    async createLinkAuthorization(a) {
      if (db.linkAuths.some((x) => x.tokenHash === a.tokenHash)) throw dup();
      db.linkAuths.push({ ...a, consumed: false });
    },
    async consumeLinkAuthorization(tokenHash) {
      const a = db.linkAuths.find((x) => x.tokenHash === tokenHash && !x.consumed && x.expiresAt > now());
      if (!a) return null;
      a.consumed = true;
      return { user_id: a.userId, company_id: a.companyId, employee_id: a.employeeId };
    },
    async createTransaction(t) {
      db.tx.push({ id: db.tx.length + 1, ...t, consumed: false });
    },
    async consumeTransaction(stateHash) {
      const t = db.tx.find((x) => x.stateHash === stateHash && !x.consumed && x.expiresAt > now());
      if (!t) return null;
      t.consumed = true;
      return {
        id: t.id, browser_hash: t.browserHash, purpose: t.purpose, link_user_id: t.linkUserId,
        link_company_id: t.linkCompanyId, link_employee_id: t.linkEmployeeId, nonce: t.nonce, code_verifier: t.codeVerifier,
      };
    },
    async setHandoff(id, h) {
      Object.assign(db.tx.find((x) => x.id === id), { handoff: { ...h, consumed: false } });
    },
    async consumeHandoff(hash) {
      const t = db.tx.find((x) => x.handoff && x.handoff.handoffHash === hash && !x.handoff.consumed && x.handoff.expiresAt > now());
      if (!t) return null;
      t.handoff.consumed = true;
      return { user_id: t.handoff.userId, company_id: t.handoff.companyId, employee_id: t.handoff.employeeId };
    },
    async findIdentityBySubject(subject) {
      return db.identities.find((i) => i.subject === subject) || null;
    },
    async findIdentityForUser(userId) {
      return db.identities.find((i) => i.user_id === userId) || null;
    },
    async createIdentity({ userId, companyId, employeeId, subject, email }) {
      // uq_personal_google_subject + uq_personal_google_user
      if (db.identities.some((i) => i.subject === subject || i.user_id === userId)) throw dup();
      db.identities.push({ id: db.identities.length + 1, user_id: userId, company_id: companyId, employee_id: employeeId, subject, email });
    },
    async touchIdentity() {},
  };
  return { db, accounts, model };
}

/* -------------------------------- Harness ------------------------------- */

let idp;
test.before(async () => { idp = await startMockIdp(); });
test.after(async () => { await idp.close(); });

function setup(env = ENV) {
  const world = createWorld();
  const sessions = [];
  const service = createPersonalGoogleService({
    env,
    model: world.model,
    accounts: world.accounts,
    log: { warn() {}, error() {} },
    issuer: `${idp.base}/google`,
    loadOidc: async () => {
      const oidc = await import("openid-client");
      // Only the local mock runs over plain HTTP; production keeps HTTPS enforcement.
      return { ...oidc, discovery: (url, id, secret) => oidc.discovery(url, id, secret, undefined, { execute: [oidc.allowInsecureRequests] }) };
    },
    completeLogin: async ({ user, employee }) => {
      sessions.push({ user, employee });
      return { success: true, accessToken: `access-${user.user_id}`, refreshToken: `refresh-${user.user_id}` };
    },
  });
  return { ...world, service, sessions };
}

const iss = () => `${idp.base}/google`;
const gmail = (extra = {}) => ({ iss: iss(), sub: "g-personal-asha", email: "asha.personal@gmail.com", email_verified: true, ...extra });
const issueFor = (t, userId, companyId, employeeId) => t.service.issueLinkAuthorization({ userId, companyId, employeeId, ip: "127.0.0.1" });

async function linkWith(t, linkToken, claims, tamper) {
  const start = await t.service.startLink({ linkToken });
  let query = idp.authorize(start.authorizationUrl, { ...CLIENT, claims });
  let browserToken = start.browserToken;
  if (tamper) ({ query, browserToken } = tamper({ query, browserToken }));
  return t.service.handleCallback({ query, browserToken });
}

async function loginWith(t, claims) {
  const start = await t.service.startLogin();
  const query = idp.authorize(start.authorizationUrl, { ...CLIENT, claims });
  const result = await t.service.handleCallback({ query, browserToken: start.browserToken });
  return t.service.exchange({ code: result.handoffCode, req: {}, res: {} });
}

async function rejectsWith(promise, code) {
  await assert.rejects(promise, (error) => { assert.equal(error.code, code); return true; });
}

/* --------------------------------- Tests -------------------------------- */

test("feature flag: disabled by default, only exact 'true' with a configured Google client enables it", async () => {
  assert.equal(isPersonalGoogleEnabled(BASE_ENV), false);
  assert.equal(isPersonalGoogleEnabled({ ...BASE_ENV, SSO_PERSONAL_GOOGLE_ENABLED: "1" }), false);
  assert.equal(isPersonalGoogleEnabled({ ...BASE_ENV, SSO_PERSONAL_GOOGLE_ENABLED: "yes" }), false);
  assert.equal(isPersonalGoogleEnabled({ ...ENV, SSO_GOOGLE_CLIENT_SECRET: "" }), false);
  assert.equal(isPersonalGoogleEnabled(ENV), true);

  const off = setup(BASE_ENV);
  await rejectsWith(issueFor(off, 100, 1, 10), "SSO_PERSONAL_GOOGLE_DISABLED");
  await rejectsWith(off.service.startLogin(), "SSO_PERSONAL_GOOGLE_DISABLED");
  await rejectsWith(off.service.startLink({ linkToken: "x".repeat(43) }), "SSO_PERSONAL_GOOGLE_DISABLED");
  await rejectsWith(off.service.handleCallback({ query: {}, browserToken: "b" }), "SSO_PERSONAL_GOOGLE_DISABLED");
  await rejectsWith(off.service.exchange({ code: "c".repeat(43) }), "SSO_PERSONAL_GOOGLE_DISABLED");
  // The OTP hook leaves the OTP response untouched while disabled.
  assert.equal(await issueLinkAuthorizationAfterOtp({ req: { body: { link_personal_google: true } }, userId: 100, employee: { id: 10, company_id: 1 } }, off.service), undefined);
  assert.equal(off.db.linkAuths.length, 0);
});

test("company SSO config is unchanged; personal Gmail has its own callback", () => {
  const env = getSsoEnv(ENV);
  assert.equal(env.providers.google.callbackUrl, "https://staging.example.test/api/crm/v1/auth/sso/google/callback");
  assert.equal(env.providers.microsoft.callbackUrl, "https://staging.example.test/api/crm/v1/auth/sso/microsoft/callback");
  assert.equal(env.personalGoogle.callbackUrl, "https://staging.example.test/api/crm/v1/auth/sso/personal-google/callback");
  assert.equal(isProviderConfigured("google", BASE_ENV), true);
});

test("successful link after OTP, then personal Gmail login issues the normal RP session", async () => {
  const t = setup();
  const { linkToken, expiresInSeconds } = await issueFor(t, 100, 1, 10);
  assert.equal(expiresInSeconds, 300);
  // Only the hash is stored.
  assert.equal(t.db.linkAuths[0].tokenHash, sha256(linkToken));
  assert.ok(!JSON.stringify(t.db.linkAuths).includes(linkToken));

  const start = await t.service.startLink({ linkToken });
  const u = new URL(start.authorizationUrl);
  assert.equal(u.searchParams.get("redirect_uri"), "https://staging.example.test/api/crm/v1/auth/sso/personal-google/callback");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("prompt"), "select_account");
  assert.equal(u.searchParams.get("hd"), null);
  assert.equal(u.searchParams.get("client_secret"), null);
  const query = idp.authorize(start.authorizationUrl, { ...CLIENT, claims: gmail() });
  assert.deepEqual(await t.service.handleCallback({ query, browserToken: start.browserToken }), { purpose: "link" });

  assert.equal(t.db.identities.length, 1);
  assert.deepEqual(
    { ...t.db.identities[0], id: undefined },
    { id: undefined, user_id: 100, company_id: 1, employee_id: 10, subject: "g-personal-asha", email: "asha.personal@gmail.com" },
  );
  assert.equal(t.sessions.length, 0, "linking alone issues no new session");

  const body = await loginWith(t, gmail({ email: "renamed@gmail.com" }));
  assert.equal(body.accessToken, "access-100");
  assert.equal(t.sessions.length, 1);
  assert.equal(t.sessions[0].user.user_id, 100);
  assert.equal(t.sessions[0].employee.company_id, 1);
});

test("linking without a valid OTP-issued authorization is refused; email matching never links", async () => {
  const t = setup();
  await rejectsWith(t.service.startLink({ linkToken: undefined }), "SSO_LINK_INVALID");
  await rejectsWith(t.service.startLink({ linkToken: "short" }), "SSO_LINK_INVALID");
  await rejectsWith(t.service.startLink({ linkToken: "A".repeat(43) }), "SSO_LINK_INVALID");

  // Expired authorization.
  const { linkToken } = await issueFor(t, 100, 1, 10);
  t.db.linkAuths[0].expiresAt = new Date(Date.now() - 1000);
  await rejectsWith(t.service.startLink({ linkToken }), "SSO_LINK_INVALID");

  // A Gmail whose address equals an employee's work email is still NOT linked.
  await rejectsWith(loginWith(t, gmail({ sub: "g-lookalike", email: "asha@gmail.com" })), "SSO_PERSONAL_NOT_LINKED");
  t.db.customers[0].email = "asha@gmail.com";
  await rejectsWith(loginWith(t, gmail({ sub: "g-lookalike", email: "asha@gmail.com" })), "SSO_PERSONAL_NOT_LINKED");
  assert.equal(t.db.identities.length, 0);

  // OTP hook: not requested -> nothing; bypass (test-account) OTP -> refused, nothing stored.
  const employee = { id: 10, company_id: 1 };
  assert.equal(await issueLinkAuthorizationAfterOtp({ req: { body: {} }, userId: 100, employee }, t.service), undefined);
  assert.equal(await issueLinkAuthorizationAfterOtp({ req: { body: { link_personal_google: "yes" } }, userId: 100, employee }, t.service), undefined);
  const bypass = await issueLinkAuthorizationAfterOtp({ req: { body: { link_personal_google: true } }, userId: 100, employee, otpBypassed: true }, t.service);
  assert.deepEqual(bypass, { error: "SSO_LINK_OTP_REQUIRED" });
  assert.equal(t.db.linkAuths.length, 1, "no authorization created for the bypass code");
  const real = await issueLinkAuthorizationAfterOtp({ req: { body: { link_personal_google: true }, ip: "1.2.3.4" }, userId: 100, employee, otpBypassed: false }, t.service);
  assert.match(real.linkToken, /^[A-Za-z0-9_-]{43}$/);
});

test("only verified personal Gmail accounts can be linked", async () => {
  const t = setup();
  const cases = [
    [{ email_verified: false }, "SSO_EMAIL_UNVERIFIED"],
    [{ email_verified: "true" }, "SSO_EMAIL_UNVERIFIED"],
    [{ hd: "acme.test", email: "asha@acme.test" }, "SSO_PERSONAL_WORKSPACE_ACCOUNT"],
    [{ email: "asha@outlook.com" }, "SSO_PERSONAL_NOT_GMAIL"],
    [{ email: undefined }, "SSO_EMAIL_MISSING"],
  ];
  for (const [extra, code] of cases) {
    const { linkToken } = await issueFor(t, 100, 1, 10);
    await rejectsWith(linkWith(t, linkToken, gmail(extra)), code);
  }
  // Token from another issuer is rejected by openid-client (iss mismatch with discovery).
  const { linkToken } = await issueFor(t, 100, 1, 10);
  await rejectsWith(linkWith(t, linkToken, gmail({ iss: "https://accounts.google.com" })), "SSO_TOKEN_INVALID");
  assert.equal(t.db.identities.length, 0);
});

test("replay: link tokens, state, browser binding and handoff codes are all single-use", async () => {
  const t = setup();
  const first = await issueFor(t, 100, 1, 10);
  const second = await issueFor(t, 100, 1, 10);
  // Issuing a new authorization revokes the older unused one.
  await rejectsWith(t.service.startLink({ linkToken: first.linkToken }), "SSO_LINK_INVALID");

  const start = await t.service.startLink({ linkToken: second.linkToken });
  await rejectsWith(t.service.startLink({ linkToken: second.linkToken }), "SSO_LINK_INVALID");

  // Callback from a different browser (no / wrong binding cookie).
  const q1 = idp.authorize(start.authorizationUrl, { ...CLIENT, claims: gmail() });
  await rejectsWith(t.service.handleCallback({ query: q1, browserToken: "other-browser" }), "SSO_STATE_INVALID");
  // The state was consumed by that attempt, so even the right browser cannot reuse it.
  await rejectsWith(t.service.handleCallback({ query: q1, browserToken: start.browserToken }), "SSO_STATE_INVALID");
  await rejectsWith(t.service.handleCallback({ query: q1, browserToken: "" }), "SSO_STATE_INVALID");
  assert.equal(t.db.identities.length, 0);

  // Successful link, then replaying its callback fails.
  const third = await issueFor(t, 100, 1, 10);
  const s3 = await t.service.startLink({ linkToken: third.linkToken });
  const q3 = idp.authorize(s3.authorizationUrl, { ...CLIENT, claims: gmail() });
  await t.service.handleCallback({ query: q3, browserToken: s3.browserToken });
  await rejectsWith(t.service.handleCallback({ query: q3, browserToken: s3.browserToken }), "SSO_STATE_INVALID");

  // Handoff code works once.
  const ls = await t.service.startLogin();
  const lq = idp.authorize(ls.authorizationUrl, { ...CLIENT, claims: gmail() });
  const { handoffCode } = await t.service.handleCallback({ query: lq, browserToken: ls.browserToken });
  await t.service.exchange({ code: handoffCode, req: {}, res: {} });
  await rejectsWith(t.service.exchange({ code: handoffCode, req: {}, res: {} }), "SSO_HANDOFF_INVALID");
  assert.equal(t.sessions.length, 1);

  // Expired transaction.
  const s4 = await t.service.startLogin();
  t.db.tx.at(-1).expiresAt = new Date(Date.now() - 1000);
  const q4 = idp.authorize(s4.authorizationUrl, { ...CLIENT, claims: gmail() });
  await rejectsWith(t.service.handleCallback({ query: q4, browserToken: s4.browserToken }), "SSO_STATE_INVALID");
});

test("wrong employee or company: authorization, callback and login all re-check the exact employee", async () => {
  const t = setup();
  await rejectsWith(issueFor(t, 100, 2, 10), "SSO_WRONG_COMPANY");
  await rejectsWith(issueFor(t, 100, 1, 20), "SSO_WRONG_COMPANY");
  await rejectsWith(issueFor(t, 999, 1, 10), "SSO_EMPLOYEE_NOT_FOUND");

  // Employee moves company between link start and callback.
  const a = await issueFor(t, 100, 1, 10);
  const start = await t.service.startLink({ linkToken: a.linkToken });
  t.db.employees.find((e) => e.id === 10).company_id = 2;
  const q = idp.authorize(start.authorizationUrl, { ...CLIENT, claims: gmail() });
  await rejectsWith(t.service.handleCallback({ query: q, browserToken: start.browserToken }), "SSO_WRONG_COMPANY");
  assert.equal(t.db.identities.length, 0);

  // Linked, then the customer is re-pointed to another employee record: login refused.
  t.db.employees.find((e) => e.id === 10).company_id = 1;
  const b = await issueFor(t, 100, 1, 10);
  await linkWith(t, b.linkToken, gmail());
  t.db.customers.find((c) => c.user_id === 100).company_user_id = 20;
  await rejectsWith(loginWith(t, gmail()), "SSO_WRONG_COMPANY");
  assert.equal(t.sessions.length, 0);
});

test("inactive or non-activated accounts can neither link nor log in", async () => {
  const t = setup();
  await rejectsWith(issueFor(t, 101, 1, 11), "SSO_EMPLOYEE_INACTIVE");
  await rejectsWith(issueFor(t, 300, 3, 30), "SSO_EMPLOYEE_INACTIVE");
  await rejectsWith(issueFor(t, 102, 1, 12), "SSO_ACCOUNT_NOT_ACTIVATED");

  // Deactivated between authorization and link start.
  const a = await issueFor(t, 100, 1, 10);
  t.db.employees.find((e) => e.id === 10).status = 0;
  await rejectsWith(t.service.startLink({ linkToken: a.linkToken }), "SSO_EMPLOYEE_INACTIVE");
  t.db.employees.find((e) => e.id === 10).status = 1;

  const b = await issueFor(t, 100, 1, 10);
  await linkWith(t, b.linkToken, gmail());

  // Customer deactivated after linking: login refused.
  t.db.customers.find((c) => c.user_id === 100).status = 0;
  await rejectsWith(loginWith(t, gmail()), "SSO_EMPLOYEE_INACTIVE");
  t.db.customers.find((c) => c.user_id === 100).status = 1;

  // Company deactivated between callback and exchange: no session.
  const ls = await t.service.startLogin();
  const lq = idp.authorize(ls.authorizationUrl, { ...CLIENT, claims: gmail() });
  const { handoffCode } = await t.service.handleCallback({ query: lq, browserToken: ls.browserToken });
  t.db.companies.find((c) => c.company_id === 1).status = 0;
  await rejectsWith(t.service.exchange({ code: handoffCode, req: {}, res: {} }), "SSO_EMPLOYEE_INACTIVE");
  assert.equal(t.sessions.length, 0);
});

test("identity conflicts: one Gmail per account, one account per Gmail, links are never re-pointed", async () => {
  const t = setup();
  const a = await issueFor(t, 100, 1, 10);
  await linkWith(t, a.linkToken, gmail());

  // Another employee tries to link the same Google account.
  const b = await issueFor(t, 200, 2, 20);
  await rejectsWith(linkWith(t, b.linkToken, gmail()), "SSO_IDENTITY_CONFLICT");

  // Same employee tries to link a second Google account.
  const c = await issueFor(t, 100, 1, 10);
  await rejectsWith(linkWith(t, c.linkToken, gmail({ sub: "g-second", email: "second@gmail.com" })), "SSO_IDENTITY_CONFLICT");

  // Re-linking the same Google account to the same employee is idempotent.
  const d = await issueFor(t, 100, 1, 10);
  assert.deepEqual(await linkWith(t, d.linkToken, gmail()), { purpose: "link" });

  assert.equal(t.db.identities.length, 1);
  assert.equal(t.db.identities[0].user_id, 100);

  // Database-level duplicate (race) is reported as a conflict, not a server error.
  const raced = setup();
  const r = await issueFor(raced, 200, 2, 20);
  raced.model.findIdentityBySubject = async () => null;
  raced.model.findIdentityForUser = async () => null;
  raced.db.identities.push({ id: 9, user_id: 100, company_id: 1, employee_id: 10, subject: "g-personal-asha" });
  await rejectsWith(linkWith(raced, r.linkToken, gmail()), "SSO_IDENTITY_CONFLICT");
});

test("never creates employees or customers", async () => {
  const t = setup();
  const before = { employees: t.db.employees.length, customers: t.db.customers.length };
  await rejectsWith(loginWith(t, gmail({ sub: "g-stranger", email: "stranger@gmail.com" })), "SSO_PERSONAL_NOT_LINKED");
  const a = await issueFor(t, 100, 1, 10);
  await linkWith(t, a.linkToken, gmail());
  await loginWith(t, gmail());
  assert.deepEqual({ employees: t.db.employees.length, customers: t.db.customers.length }, before);
});

/* ------------------------------ HTTP layer ------------------------------ */

test("controller: 404 while disabled, origin check on link start, redirects carry no secrets", async () => {
  const express = require("express");
  const { createPersonalGoogleController, TX_COOKIE } = require("../app/common/controller/personalGoogleController");
  const saved = { ...process.env };
  Object.assign(process.env, ENV); // controller reads getSsoEnv() from process.env

  let enabled = false;
  const calls = [];
  const fake = {
    enabled: () => enabled,
    async startLink({ linkToken }) { calls.push(["startLink", linkToken]); return { authorizationUrl: "https://accounts.example/auth?x=1", browserToken: "bt" }; },
    async startLogin() { return { authorizationUrl: "https://accounts.example/auth?y=1", browserToken: "bt2" }; },
    async handleCallback({ browserToken, query }) {
      if (browserToken !== "bt") {
        const { SsoError } = require("../app/common/services/sso/ssoService");
        throw Object.assign(new SsoError("SSO_STATE_INVALID", 401), { purpose: query.p });
      }
      return query.p === "link" ? { purpose: "link" } : { purpose: "login", handoffCode: "h".repeat(43) };
    },
    async exchange() { return { success: true, accessToken: "a", refreshToken: "r" }; },
  };
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  const c = createPersonalGoogleController(fake);
  app.get("/config", c.config);
  app.post("/link/start", c.linkStart);
  app.get("/start", c.start);
  app.get("/callback", c.callback);
  app.post("/exchange", c.exchange);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const go = (path, init = {}) => fetch(base + path, { redirect: "manual", ...init });
  const form = (body, headers = {}) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body });
  try {
    assert.deepEqual(await (await go("/config")).json(), { success: true, data: { enabled: false } });
    for (const [path, init] of [["/start"], ["/callback"], ["/link/start", form("link_token=x")], ["/exchange", { method: "POST" }]]) {
      const r = await go(path, init);
      assert.equal(r.status, 404, path);
      assert.equal((await r.json()).code, "SSO_PERSONAL_GOOGLE_DISABLED");
    }

    enabled = true;
    // Cross-site or origin-less link start is refused before the token is touched.
    for (const headers of [{ origin: "https://evil.example" }, {}, { referer: "https://evil.example/x" }]) {
      const r = await go("/link/start", form("link_token=tok", headers));
      assert.equal(r.status, 303);
      assert.equal(r.headers.get("location"), "https://staging.example.test/employee-login/sso/personal-google/linked?status=error&sso_error=SSO_LINK_ORIGIN_INVALID");
    }
    assert.equal(calls.length, 0);

    const ok = await go("/link/start", form("link_token=tok", { origin: "https://staging.example.test" }));
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get("location"), "https://accounts.example/auth?x=1");
    assert.match(ok.headers.get("set-cookie"), new RegExp(`^${TX_COOKIE}=bt;.*HttpOnly.*Secure.*SameSite=Lax`, "i"));
    assert.deepEqual(calls, [["startLink", "tok"]]);

    const linked = await go("/callback?p=link&state=s", { headers: { cookie: `${TX_COOKIE}=bt` } });
    assert.equal(linked.headers.get("location"), "https://staging.example.test/employee-login/sso/personal-google/linked?status=success");
    const login = await go("/callback?p=login&state=s", { headers: { cookie: `${TX_COOKIE}=bt` } });
    assert.equal(login.headers.get("location"), `https://staging.example.test/employee-login/sso/callback#code=${"h".repeat(43)}&flow=personal-google`);
    assert.equal(login.headers.get("referrer-policy"), "no-referrer");
    const badLink = await go("/callback?p=link&state=s", { headers: { cookie: `${TX_COOKIE}=nope` } });
    assert.equal(badLink.headers.get("location"), "https://staging.example.test/employee-login/sso/personal-google/linked?status=error&sso_error=SSO_STATE_INVALID");
    const badLogin = await go("/callback?p=login&state=s");
    assert.equal(badLogin.headers.get("location"), "https://staging.example.test/employee-login/login?sso_error=SSO_STATE_INVALID");

    const ex = await go("/exchange", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "c" }) });
    assert.equal(ex.headers.get("cache-control"), "no-store");
    assert.equal((await ex.json()).accessToken, "a");
  } finally {
    server.close();
    server.closeAllConnections();
    for (const key of Object.keys(ENV)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
