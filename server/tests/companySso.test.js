// Company SSO (Google Workspace / Microsoft Entra ID) with a fake identity
// provider and an in-memory model. These are protocol and rule tests; they do
// not prove that sign-in against the real Google or Microsoft services works.
const test = require("node:test");
const assert = require("node:assert/strict");
const { SSO_ENV, createFakeOidc, createFakeSsoModel, createRes, stubDatabase, withEnv } = require("./helpers/ssoFakes");

stubDatabase();
const sso = require("../app/common/services/ssoService");
const ssoController = require("../app/common/controller/ssoController");
const completion = require("../app/common/utils/employeeLoginCompletion");

const TENANT = "11111111-2222-3333-4444-555555555555";
const OTHER_TENANT = "99999999-2222-3333-4444-555555555555";

function setup(t, env = SSO_ENV) {
  withEnv(t, env);
  const idp = createFakeOidc();
  const model = createFakeSsoModel();
  const original = { ...sso._deps };
  Object.assign(sso._deps, { model, loadOidc: async () => idp.oidc, now: () => model.clock.now });
  sso._oidcCache.clear();
  t.after(() => {
    Object.assign(sso._deps, original);
    sso._oidcCache.clear();
  });
  model.enable(10, { provider: "google", domains: ["acme.test"] });
  model.enable(30, { provider: "microsoft", tenant: TENANT, domains: ["contoso.test"] });
  return { idp, model };
}

const googleClaims = (overrides = {}) => ({
  iss: "https://accounts.google.com",
  sub: "google-sub-asha",
  email: "asha@acme.test",
  email_verified: true,
  hd: "acme.test",
  ...overrides,
});

const microsoftClaims = (overrides = {}) => ({
  iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
  tid: TENANT,
  oid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  sub: "pairwise-sub",
  preferred_username: "mia@contoso.test",
  ...overrides,
});

async function signIn({ idp, email = "asha@acme.test", companyId, claims, provider = "google", browser, nonce }) {
  const started = await sso.startLogin({ email, companyId });
  const query = idp.approve(started.redirectUrl, claims, { nonce });
  return sso.handleCallback({ provider, query, browserToken: browser ?? started.browserToken });
}

async function rejects(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

/* ------------------------------ Discover ------------------------------ */

test("discover routes by verified domain of enabled companies only", async (t) => {
  const { model } = setup(t);
  assert.deepEqual(await sso.discover("Asha@ACME.test"), { mode: "redirect", provider: "google", companyId: 10 });
  assert.deepEqual(await sso.discover("someone@unknown.test"), { mode: "none" });
  model.db.domains.push({ id: 900, company_id: 20, domain: "beta.test", verified_at: null });
  model.db.settings.set(20, { provider: "google", enabled: true });
  assert.deepEqual(await sso.discover("x@beta.test"), { mode: "none" }, "unverified domain");
  await rejects(sso.discover("not-an-email"), "SSO_EMAIL_INVALID");
});

test("a domain shared by two companies requires an explicit company choice", async (t) => {
  const { idp, model } = setup(t);
  model.enable(20, { provider: "google", domains: ["acme.test"] });
  const result = await sso.discover("bo@acme.test");
  assert.equal(result.mode, "choose");
  assert.deepEqual(result.companies.map((c) => c.companyId).sort(), [10, 20]);
  await rejects(sso.startLogin({ email: "bo@acme.test" }), "SSO_DOMAIN_AMBIGUOUS");
  await rejects(sso.startLogin({ email: "bo@acme.test", companyId: 30 }), "SSO_NOT_AVAILABLE");
  const { handoffCode } = await signIn({ idp, email: "bo@acme.test", companyId: 20, claims: googleClaims({ sub: "g-bo", email: "bo@acme.test" }) });
  const account = await sso.exchange(handoffCode);
  assert.deepEqual([account.userId, account.companyId], [2001, 20]);
});

test("unconfigured providers and Microsoft without a tenant GUID are not offered", async (t) => {
  const { model } = setup(t, { ...SSO_ENV, SSO_MICROSOFT_CLIENT_SECRET: "" });
  assert.deepEqual(await sso.discover("mia@contoso.test"), { mode: "none" });
  model.db.settings.set(30, { provider: "microsoft", enabled: true, microsoft_tenant_id: "common" });
  process.env.SSO_MICROSOFT_CLIENT_SECRET = "s";
  assert.deepEqual(await sso.discover("mia@contoso.test"), { mode: "none" });
});

/* ------------------------------- Start -------------------------------- */

test("start builds a PKCE S256 + state + nonce request and stores only hashes of secrets", async (t) => {
  const { idp, model } = setup(t);
  const { redirectUrl, browserToken } = await sso.startLogin({ email: "asha@acme.test" });
  const url = new URL(redirectUrl);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:5000/api/crm/v1/auth/sso/google/callback");
  assert.equal(url.searchParams.get("scope"), "openid email profile");
  assert.equal(url.searchParams.get("hd"), "acme.test");
  assert.equal(url.searchParams.get("login_hint"), "asha@acme.test");
  assert.equal(url.searchParams.get("prompt"), "select_account");
  assert.deepEqual(idp.calls.discovery, ["https://accounts.google.com/"]);

  const [tx] = model.db.transactions;
  const state = url.searchParams.get("state");
  assert.equal(tx.state_hash, sso.sha256(state));
  assert.equal(tx.browser_hash, sso.sha256(browserToken));
  assert.notEqual(tx.state_hash, state);
  assert.equal(tx.nonce, url.searchParams.get("nonce"), "nonce is kept for ID-token validation");
  assert.ok(tx.code_verifier.length >= 43, "PKCE verifier is kept for the code exchange");
  assert.equal(tx.expires - model.clock.now, 600_000);
});

test("Microsoft discovery and issuer are pinned to the configured tenant", async (t) => {
  const { idp } = setup(t);
  const { redirectUrl } = await sso.startLogin({ email: "mia@contoso.test" });
  assert.deepEqual(idp.calls.discovery, [`https://login.microsoftonline.com/${TENANT}/v2.0`]);
  assert.equal(new URL(redirectUrl).searchParams.get("hd"), null);
});

/* ------------------------- Successful sign-in ------------------------- */

test("Google Workspace sign-in links the identity and hands off once", async (t) => {
  const { idp, model } = setup(t);
  const { handoffCode } = await signIn({ idp, claims: googleClaims() });
  assert.match(handoffCode, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(model.db.identities.length, 1);
  assert.deepEqual(
    { user: model.db.identities[0].user_id, issuer: model.db.identities[0].issuer, subject: model.db.identities[0].subject },
    { user: 1001, issuer: "https://accounts.google.com", subject: "google-sub-asha" },
  );
  const tx = model.db.transactions[0];
  assert.equal(tx.handoff_hash, sso.sha256(handoffCode));
  assert.equal(tx.handoff_expires - model.clock.now, 120_000);

  const account = await sso.exchange(handoffCode);
  assert.equal(account.userId, 1001);
  assert.equal(account.employee.email, "asha@acme.test");
  await rejects(sso.exchange(handoffCode), "SSO_HANDOFF_INVALID");
});

test("Microsoft sign-in uses oid as the subject and the tenant issuer", async (t) => {
  const { idp, model } = setup(t);
  const { handoffCode } = await signIn({ idp, email: "mia@contoso.test", provider: "microsoft", claims: microsoftClaims() });
  assert.equal(model.db.identities[0].subject, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
  assert.equal(model.db.identities[0].issuer, `https://login.microsoftonline.com/${TENANT}/v2.0`);
  assert.equal((await sso.exchange(handoffCode)).userId, 3001);
});

test("a returning user resolves through the stored identity, not a new link", async (t) => {
  const { idp, model } = setup(t);
  await signIn({ idp, claims: googleClaims() });
  await signIn({ idp, claims: googleClaims() });
  assert.equal(model.db.identities.length, 1);
  assert.equal(model.db.identities[0].touched, 1);
});

/* -------------------- State, browser binding, nonce -------------------- */

test("invalid, replayed, expired, wrong-provider and wrong-browser callbacks are rejected", async (t) => {
  const { idp, model } = setup(t);

  let started = await sso.startLogin({ email: "asha@acme.test" });
  let query = idp.approve(started.redirectUrl, googleClaims());
  await rejects(sso.handleCallback({ provider: "google", query: { ...query, state: "forged" }, browserToken: started.browserToken }), "SSO_STATE_INVALID");
  await rejects(sso.handleCallback({ provider: "google", query, browserToken: "other-browser" }), "SSO_STATE_INVALID");
  await rejects(sso.handleCallback({ provider: "google", query, browserToken: started.browserToken }), "SSO_STATE_INVALID", "consumed by the failed attempt");

  started = await sso.startLogin({ email: "asha@acme.test" });
  query = idp.approve(started.redirectUrl, googleClaims());
  await rejects(sso.handleCallback({ provider: "google", query, browserToken: "" }), "SSO_STATE_INVALID");

  started = await sso.startLogin({ email: "asha@acme.test" });
  query = idp.approve(started.redirectUrl, googleClaims());
  await rejects(sso.handleCallback({ provider: "microsoft", query, browserToken: started.browserToken }), "SSO_STATE_INVALID");

  started = await sso.startLogin({ email: "asha@acme.test" });
  query = idp.approve(started.redirectUrl, googleClaims());
  model.clock.advance(601);
  await rejects(sso.handleCallback({ provider: "google", query, browserToken: started.browserToken }), "SSO_STATE_INVALID");

  started = await sso.startLogin({ email: "asha@acme.test" });
  query = idp.approve(started.redirectUrl, googleClaims());
  await sso.handleCallback({ provider: "google", query, browserToken: started.browserToken });
  await rejects(sso.handleCallback({ provider: "google", query, browserToken: started.browserToken }), "SSO_STATE_INVALID", "replay");

  await rejects(sso.handleCallback({ provider: "google", query: { error: "access_denied", state: query.state } }), "SSO_PROVIDER_DENIED");
});

test("an ID token with the wrong nonce is rejected", async (t) => {
  const { idp, model } = setup(t);
  await rejects(signIn({ idp, claims: googleClaims(), nonce: "attacker-nonce" }), "SSO_TOKEN_INVALID");
  assert.equal(model.db.identities.length, 0);
});

test("concurrent callbacks for one transaction: exactly one succeeds", async (t) => {
  const { idp } = setup(t);
  const started = await sso.startLogin({ email: "asha@acme.test" });
  const query = idp.approve(started.redirectUrl, googleClaims());
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () => sso.handleCallback({ provider: "google", query, browserToken: started.browserToken })),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(results.filter((r) => r.status === "rejected").every((r) => r.reason.code === "SSO_STATE_INVALID"));
});

test("concurrent handoff exchanges: exactly one succeeds; expired handoffs fail", async (t) => {
  const { idp, model } = setup(t);
  const { handoffCode } = await signIn({ idp, claims: googleClaims() });
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => sso.exchange(handoffCode)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);

  const second = await signIn({ idp, claims: googleClaims() });
  model.clock.advance(121);
  await rejects(sso.exchange(second.handoffCode), "SSO_HANDOFF_INVALID");
  await rejects(sso.exchange("short"), "SSO_HANDOFF_INVALID");
});

/* --------------------------- Provider claims --------------------------- */

test("Google claims: unverified email, consumer Gmail and foreign Workspace are rejected", async (t) => {
  const { idp, model } = setup(t);
  await rejects(signIn({ idp, claims: googleClaims({ email_verified: false }) }), "SSO_EMAIL_NOT_VERIFIED");
  await rejects(signIn({ idp, claims: googleClaims({ hd: undefined, email: "asha@gmail.com" }) }), "SSO_WRONG_ORGANIZATION");
  await rejects(signIn({ idp, claims: googleClaims({ hd: "evil.test", email: "asha@evil.test" }) }), "SSO_WRONG_ORGANIZATION");
  await rejects(signIn({ idp, claims: googleClaims({ email: "asha@other.test" }) }), "SSO_WRONG_ORGANIZATION", "email outside verified domains");
  await rejects(signIn({ idp, claims: googleClaims({ iss: "https://evil.test" }) }), "SSO_TOKEN_INVALID");
  assert.equal(model.db.identities.length, 0);
});

test("a consumer Google account created with a company email address (no hd) is rejected", async (t) => {
  const { idp, model } = setup(t);
  // Anyone can register a Google account on asha@acme.test without being in the
  // Workspace; it has a verified email in the company domain but no hd claim.
  await rejects(signIn({ idp, claims: googleClaims({ hd: undefined, sub: "consumer-account" }) }), "SSO_WRONG_ORGANIZATION");
  await rejects(signIn({ idp, claims: googleClaims({ hd: "other-workspace.test", sub: "foreign-workspace" }) }), "SSO_WRONG_ORGANIZATION");
  assert.equal(model.db.identities.length, 0);
});

test("Microsoft claims: other tenant, guest account and tenant issuer mismatch are rejected", async (t) => {
  const { idp, model } = setup(t);
  const ms = (claims) => signIn({ idp, email: "mia@contoso.test", provider: "microsoft", claims });
  await rejects(ms(microsoftClaims({ tid: OTHER_TENANT })), "SSO_WRONG_ORGANIZATION");
  await rejects(ms(microsoftClaims({ preferred_username: "mia_gmail.com#EXT#@contoso.onmicrosoft.com" })), "SSO_WRONG_ORGANIZATION");
  await rejects(ms(microsoftClaims({ preferred_username: "mia@gmail.com" })), "SSO_WRONG_ORGANIZATION");
  await rejects(ms(microsoftClaims({ iss: `https://login.microsoftonline.com/${OTHER_TENANT}/v2.0` })), "SSO_TOKEN_INVALID");
  assert.equal(model.db.identities.length, 0);
});

/* ------------------------- Account resolution ------------------------- */

test("account rules: inactive, not activated, wrong company, missing, ambiguous", async (t) => {
  const { idp, model } = setup(t);
  await rejects(signIn({ idp, email: "ravi@acme.test", claims: googleClaims({ sub: "g-ravi", email: "ravi@acme.test" }) }), "SSO_ACCOUNT_INACTIVE");
  await rejects(signIn({ idp, email: "new@acme.test", claims: googleClaims({ sub: "g-new", email: "new@acme.test" }) }), "SSO_ACCOUNT_NOT_ACTIVATED");
  await rejects(signIn({ idp, email: "bo@acme.test", claims: googleClaims({ sub: "g-bo", email: "bo@acme.test" }) }), "SSO_WRONG_COMPANY");
  await rejects(signIn({ idp, email: "ghost@acme.test", claims: googleClaims({ sub: "g-ghost", email: "ghost@acme.test" }) }), "SSO_ACCOUNT_NOT_FOUND");
  model.dir.employees.push({ id: 104, company_id: 10, email: "asha@acme.test", status: 1, name: "Asha 2" });
  await rejects(signIn({ idp, claims: googleClaims() }), "SSO_ACCOUNT_AMBIGUOUS");
  assert.equal(model.db.identities.length, 0);
  assert.equal(model.dir.customers.length, 4, "SSO never creates customers");
  assert.equal(model.dir.employees.length, 6, "SSO never creates employees");
});

test("inactive customer, company or unverified customer are refused", async (t) => {
  const { idp, model } = setup(t);
  model.dir.customers[0].status = 0;
  await rejects(signIn({ idp, claims: googleClaims() }), "SSO_ACCOUNT_INACTIVE");
  model.dir.customers[0].status = 1;
  model.dir.customers[0].is_verified = 0;
  await rejects(signIn({ idp, claims: googleClaims() }), "SSO_ACCOUNT_NOT_ACTIVATED");
  model.dir.customers[0].is_verified = 1;
  model.dir.companies[0].status = 0;
  await rejects(sso.startLogin({ email: "asha@acme.test" }), "SSO_NOT_AVAILABLE");
});

test("an existing link is never re-pointed and conflicts are rejected", async (t) => {
  const { idp, model } = setup(t);
  await signIn({ idp, claims: googleClaims() });
  await rejects(signIn({ idp, claims: googleClaims({ sub: "a-different-google-account" }) }), "SSO_IDENTITY_CONFLICT");
  assert.equal(model.db.identities.length, 1);
  assert.equal(model.db.identities[0].subject, "google-sub-asha");

  model.enable(20, { provider: "google", domains: ["acme.test"] });
  await rejects(signIn({ idp, companyId: 20, claims: googleClaims() }), "SSO_WRONG_COMPANY", "identity belongs to company 10");
});

test("a duplicate-insert race accepts only the identical link", async (t) => {
  const { model } = setup(t);
  const identity = { companyId: 10, provider: "google", issuer: "https://accounts.google.com", subject: "race-sub", email: "asha@acme.test" };
  const realCreate = model.createIdentity;
  model.createIdentity = async (row) => {
    await realCreate(row);
    throw Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" });
  };
  const account = await sso.linkIdentity(identity);
  assert.equal(account.userId, 1001);

  model.createIdentity = async () => {
    model.db.identities.push({ id: 99, user_id: 2001, company_id: 20, issuer: identity.issuer, subject: "stolen-sub" });
    throw Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" });
  };
  model.db.identities = model.db.identities.filter((row) => row.subject !== "race-sub");
  await rejects(sso.linkIdentity({ ...identity, subject: "stolen-sub" }), "SSO_IDENTITY_CONFLICT");
});

test("eligibility is checked again at exchange and SSO disabled mid-flight stops sign-in", async (t) => {
  const { idp, model } = setup(t);
  let { handoffCode } = await signIn({ idp, claims: googleClaims() });
  model.dir.employees[0].status = 0;
  await rejects(sso.exchange(handoffCode), "SSO_ACCOUNT_INACTIVE");
  model.dir.employees[0].status = 1;

  ({ handoffCode } = await signIn({ idp, claims: googleClaims() }));
  model.db.settings.get(10).enabled = false;
  await rejects(sso.exchange(handoffCode), "SSO_NOT_AVAILABLE");

  model.db.settings.get(10).enabled = true;
  const started = await sso.startLogin({ email: "asha@acme.test" });
  const query = idp.approve(started.redirectUrl, googleClaims());
  model.db.settings.get(10).enabled = false;
  await rejects(sso.handleCallback({ provider: "google", query, browserToken: started.browserToken }), "SSO_NOT_AVAILABLE");
});

/* ------------------------------ Controller ----------------------------- */

test("controller: start sets the HttpOnly Lax transaction cookie and redirects with 303", async (t) => {
  setup(t);
  const res = createRes();
  await ssoController.start({ query: { email: "asha@acme.test" } }, res);
  assert.equal(res.statusCode, 303);
  assert.match(res.redirectedTo, /^https:\/\/accounts\.google\.com\/authorize\?/);
  const [cookie] = res.cookies;
  assert.equal(cookie.name, "rp_sso_tx");
  assert.deepEqual(
    { httpOnly: cookie.options.httpOnly, sameSite: cookie.options.sameSite, path: cookie.options.path, maxAge: cookie.options.maxAge, secure: cookie.options.secure },
    { httpOnly: true, sameSite: "lax", path: "/api/crm/v1/auth/sso", maxAge: 600_000, secure: false },
  );
});

test("controller: callback puts only the handoff code in the fragment under /employee-login", async (t) => {
  const { idp } = setup(t);
  const startRes = createRes();
  await ssoController.start({ query: { email: "asha@acme.test" } }, startRes);
  const query = idp.approve(startRes.redirectedTo, googleClaims());
  const res = createRes();
  await ssoController.callback(
    { params: { provider: "google" }, query, headers: { cookie: `rp_sso_tx=${startRes.cookies[0].value}` } },
    res,
  );
  assert.equal(res.statusCode, 303);
  const location = new URL(res.redirectedTo);
  assert.equal(`${location.origin}${location.pathname}`, "http://localhost:5173/employee-login/sso/callback");
  assert.equal(location.search, "");
  assert.match(location.hash, /^#code=[A-Za-z0-9_-]{43}$/);
  assert.doesNotMatch(res.redirectedTo, /accessToken|refreshToken|provider-access-token/);
  assert.equal(res.headers["referrer-policy"], "no-referrer");
  assert.equal(res.cleared[0].name, "rp_sso_tx");
});

test("controller: callback errors go to /employee-login/login?sso_error=CODE", async (t) => {
  setup(t);
  const res = createRes();
  await ssoController.callback({ params: { provider: "google" }, query: { code: "c", state: "s" }, headers: {} }, res);
  assert.equal(res.redirectedTo, "http://localhost:5173/employee-login/login?sso_error=SSO_STATE_INVALID");
  const denied = createRes();
  await ssoController.callback({ params: { provider: "google" }, query: { error: "access_denied" }, headers: {} }, denied);
  assert.equal(denied.redirectedTo, "http://localhost:5173/employee-login/login?sso_error=SSO_PROVIDER_DENIED");
});

test("controller: exchange returns the same body as OTP login via the shared completion", async (t) => {
  const { idp } = setup(t);
  const original = { ...completion._deps };
  t.after(() => Object.assign(completion._deps, original));
  let walletCalls = 0;
  Object.assign(completion._deps, {
    issueCustomerSession: async () => ({ accessToken: "a.b.c", refreshToken: "r" }),
    updateLoginMeta: async () => {},
    createWalletOnFirstLogin: async () => ++walletCalls === 1,
    notifyUser: () => {},
    defer: () => {},
  });
  const { handoffCode } = await signIn({ idp, claims: googleClaims() });
  const res = createRes();
  await ssoController.exchange({ body: { code: handoffCode }, ip: "127.0.0.1" }, res);
  assert.deepEqual(res.body, {
    success: true,
    message: "Login successful",
    user: { userId: 1001, name: "Asha", email: "asha@acme.test", phone: "9000000001" },
    accessToken: "a.b.c",
    refreshToken: "r",
    firstLoginReward: { awarded: true, coins: res.body.firstLoginReward.coins },
  });

  const again = createRes();
  await ssoController.exchange({ body: { code: handoffCode } }, again);
  assert.equal(again.statusCode, 400);
  assert.deepEqual([again.body.success, again.body.code], [false, "SSO_HANDOFF_INVALID"]);
});
