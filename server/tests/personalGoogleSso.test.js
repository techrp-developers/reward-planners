// Personal Gmail linking and sign-in with a fake Google and in-memory models.
// Protocol and rule tests only; they do not exercise the real Google service.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SSO_ENV, createFakeOidc, createFakePersonalModel, createFakeSsoModel, createRes, stubDatabase, withEnv,
} = require("./helpers/ssoFakes");

stubDatabase();
const sso = require("../app/common/services/ssoService");
const personal = require("../app/common/services/personalGoogleService");
const controller = require("../app/common/controller/personalGoogleController");

const FRONTEND_ORIGIN = "http://localhost:5173";

function setup(t, env = SSO_ENV) {
  withEnv(t, env);
  const idp = createFakeOidc();
  const ssoModel = createFakeSsoModel();
  const model = createFakePersonalModel({ clock: ssoModel.clock });
  const originalSso = { ...sso._deps };
  const originalPersonal = { ...personal._deps };
  Object.assign(sso._deps, { model: ssoModel, loadOidc: async () => idp.oidc, now: () => ssoModel.clock.now });
  Object.assign(personal._deps, { model });
  sso._oidcCache.clear();
  t.after(() => {
    Object.assign(sso._deps, originalSso);
    Object.assign(personal._deps, originalPersonal);
    sso._oidcCache.clear();
  });
  return { idp, model, ssoModel, clock: ssoModel.clock };
}

const gmail = (overrides = {}) => ({
  iss: "https://accounts.google.com",
  sub: "1234567890",
  email: "asha.personal@gmail.com",
  email_verified: true,
  ...overrides,
});

// Asha: user 1001, employee 101, company 10 (see helpers/ssoFakes createDirectory).
const ASHA = { userId: 1001, companyId: 10, employeeId: 101 };

async function issueToken(account = ASHA) {
  const result = await personal.issueLinkAuthorizationAfterOtp({ requested: true, otpVerified: true, ...account, ip: "127.0.0.1" });
  assert.ok(result.linkToken, JSON.stringify(result));
  return result.linkToken;
}

async function link({ idp, claims = gmail(), token, origin = FRONTEND_ORIGIN }) {
  const started = await personal.startLink({ linkToken: token ?? (await issueToken()), origin });
  const query = idp.approve(started.redirectUrl, claims);
  return personal.handleCallback({ query, browserToken: started.browserToken });
}

async function login({ idp, claims = gmail() }) {
  const started = await personal.startLogin();
  const query = idp.approve(started.redirectUrl, claims);
  return personal.handleCallback({ query, browserToken: started.browserToken });
}

async function rejects(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

/* ------------------------------- Linking ------------------------------- */

test("a link token from a verified OTP links the Gmail subject to that exact customer", async (t) => {
  const { idp, model } = setup(t);
  const token = await issueToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(model.db.links[0].token_hash, sso.sha256(token), "only the hash is stored");
  assert.equal(model.db.links[0].expires - model.clock.now, 300_000);

  const started = await personal.startLink({ linkToken: token, origin: FRONTEND_ORIGIN });
  assert.match(started.browserToken, /^link\./);
  const url = new URL(started.redirectUrl);
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:5000/api/crm/v1/auth/sso/personal-google/callback");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("prompt"), "select_account");
  assert.equal(url.searchParams.get("hd"), null);

  const result = await personal.handleCallback({ query: idp.approve(started.redirectUrl, gmail()), browserToken: started.browserToken });
  assert.deepEqual([result.purpose, result.status, result.result], ["link", "success", "linked"]);
  assert.deepEqual(
    (({ user_id, company_id, employee_id, subject }) => ({ user_id, company_id, employee_id, subject }))(model.db.identities[0]),
    { user_id: 1001, company_id: 10, employee_id: 101, subject: "1234567890" },
  );
});

test("link tokens are single-use, expire after 5 minutes, and a new one revokes the old", async (t) => {
  const { idp, model } = setup(t);
  const token = await issueToken();
  await personal.startLink({ linkToken: token, origin: FRONTEND_ORIGIN });
  await rejects(personal.startLink({ linkToken: token, origin: FRONTEND_ORIGIN }), "SSO_LINK_INVALID");

  const expiring = await issueToken();
  model.clock.advance(301);
  await rejects(personal.startLink({ linkToken: expiring, origin: FRONTEND_ORIGIN }), "SSO_LINK_INVALID");

  const first = await issueToken();
  const second = await issueToken();
  await rejects(personal.startLink({ linkToken: first, origin: FRONTEND_ORIGIN }), "SSO_LINK_INVALID");
  await link({ idp, token: second });
  await rejects(personal.startLink({ linkToken: "x".repeat(10), origin: FRONTEND_ORIGIN }), "SSO_LINK_INVALID");
});

test("concurrent use of one link token: exactly one starts", async (t) => {
  setup(t);
  const token = await issueToken();
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => personal.startLink({ linkToken: token, origin: FRONTEND_ORIGIN })));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
});

test("link/start only accepts the configured frontend origin (Origin, then Referer)", async (t) => {
  setup(t);
  const token = await issueToken();
  await rejects(personal.startLink({ linkToken: token, origin: "https://evil.test" }), "SSO_LINK_ORIGIN_INVALID");
  await rejects(personal.startLink({ linkToken: token }), "SSO_LINK_ORIGIN_INVALID");
  await rejects(personal.startLink({ linkToken: token, origin: "null" }), "SSO_LINK_ORIGIN_INVALID");
  await rejects(personal.startLink({ linkToken: token, referer: "http://localhost:5174/employee-login" }), "SSO_LINK_ORIGIN_INVALID");
  const started = await personal.startLink({ linkToken: token, referer: "http://localhost:5173/employee-login/profile" });
  assert.ok(started.redirectUrl);
});

test("Gmail claims: Workspace, non-Gmail, unverified and foreign issuer are rejected", async (t) => {
  const { idp, model } = setup(t);
  await rejects(link({ idp, claims: gmail({ hd: "acme.test", email: "asha@acme.test" }) }), "SSO_PERSONAL_WORKSPACE_ACCOUNT");
  await rejects(link({ idp, claims: gmail({ email: "asha@yahoo.com" }) }), "SSO_PERSONAL_GMAIL_REQUIRED");
  await rejects(link({ idp, claims: gmail({ email_verified: false }) }), "SSO_EMAIL_NOT_VERIFIED");
  await rejects(link({ idp, claims: gmail({ iss: "https://evil.test" }) }), "SSO_TOKEN_INVALID");
  assert.equal(model.db.identities.length, 0);
  const ok = await link({ idp, claims: gmail({ email: "asha@googlemail.com", sub: "g2" }) });
  assert.equal(ok.status, "success");
});

test("one Gmail per customer and one customer per Gmail; conflicts never overwrite", async (t) => {
  const { idp, model } = setup(t);
  await link({ idp });
  const relink = await link({ idp });
  assert.equal(relink.result, "already_linked");

  await rejects(link({ idp, claims: gmail({ sub: "another-gmail" }) }), "SSO_IDENTITY_CONFLICT");

  const boToken = await issueToken({ userId: 2001, companyId: 20, employeeId: 201 });
  await rejects(link({ idp, token: boToken }), "SSO_IDENTITY_CONFLICT");

  assert.equal(model.db.identities.length, 1);
  assert.equal(model.db.identities[0].user_id, 1001);
  assert.equal(model.db.identities[0].subject, "1234567890");
});

test("a customer who already has a Gmail is refused before any insert is attempted", async (t) => {
  const { model } = setup(t);
  model.db.identities.push({ id: 1, user_id: 1001, company_id: 10, employee_id: 101, subject: "first-gmail" });
  let inserts = 0;
  model.createIdentity = async () => { inserts += 1; };
  const account = { userId: 1001, companyId: 10, employeeId: 101 };
  await rejects(personal.linkIdentity({ account, subject: "second-gmail", email: "b@gmail.com" }), "SSO_IDENTITY_CONFLICT");
  assert.equal(inserts, 0);
});

test("a duplicate-insert race for the same subject accepts only the same customer", async (t) => {
  const { model } = setup(t);
  const realCreate = model.createIdentity;
  model.createIdentity = async (row) => {
    await realCreate(row);
    throw Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" });
  };
  const account = { userId: 1001, companyId: 10, employeeId: 101 };
  assert.equal(await personal.linkIdentity({ account, subject: "s1", email: "a@gmail.com" }), "already_linked");
  await rejects(personal.linkIdentity({ account: { userId: 2001, companyId: 20, employeeId: 201 }, subject: "s1", email: "b@gmail.com" }), "SSO_IDENTITY_CONFLICT");
});

test("linking re-checks eligibility: deactivated between OTP and Google callback fails", async (t) => {
  const { idp, ssoModel, model } = setup(t);
  const started = await personal.startLink({ linkToken: await issueToken(), origin: FRONTEND_ORIGIN });
  ssoModel.dir.employees[0].status = 0;
  await rejects(personal.handleCallback({ query: idp.approve(started.redirectUrl, gmail()), browserToken: started.browserToken }), "SSO_ACCOUNT_INACTIVE");
  assert.equal(model.db.identities.length, 0);
});

/* ------------------------------- Sign-in ------------------------------- */

test("returning sign-in resolves the linked subject and hands off once", async (t) => {
  const { idp, model } = setup(t);
  await link({ idp });
  const result = await login({ idp, claims: gmail({ email: "renamed@gmail.com" }) });
  assert.equal(result.purpose, "login");
  const account = await personal.exchange(result.handoffCode);
  assert.deepEqual([account.userId, account.companyId, account.employeeId], [1001, 10, 101]);
  assert.equal(model.db.identities[0].touched, 1);
  await rejects(personal.exchange(result.handoffCode), "SSO_HANDOFF_INVALID");
});

test("an unlinked Gmail is never matched by email address", async (t) => {
  const { idp, model } = setup(t);
  // asha@acme.test is an employee email, but this Gmail was never linked.
  await rejects(login({ idp, claims: gmail({ sub: "never-linked", email: "asha.acme@gmail.com" }) }), "SSO_PERSONAL_NOT_LINKED");
  assert.equal(model.db.identities.length, 0);
});

test("sign-in transactions: wrong browser, purpose swap, expiry and replay are rejected", async (t) => {
  const { idp, model } = setup(t);
  await link({ idp });

  let started = await personal.startLogin();
  let query = idp.approve(started.redirectUrl, gmail());
  await rejects(personal.handleCallback({ query, browserToken: "login.other" }), "SSO_STATE_INVALID");

  started = await personal.startLogin();
  query = idp.approve(started.redirectUrl, gmail());
  const swapped = started.browserToken.replace(/^login\./, "link.");
  await rejects(personal.handleCallback({ query, browserToken: swapped }), "SSO_STATE_INVALID");

  started = await personal.startLogin();
  query = idp.approve(started.redirectUrl, gmail());
  model.clock.advance(601);
  await rejects(personal.handleCallback({ query, browserToken: started.browserToken }), "SSO_STATE_INVALID");

  started = await personal.startLogin();
  query = idp.approve(started.redirectUrl, gmail());
  const { handoffCode } = await personal.handleCallback({ query, browserToken: started.browserToken });
  await rejects(personal.handleCallback({ query, browserToken: started.browserToken }), "SSO_STATE_INVALID");
  model.clock.advance(121);
  await rejects(personal.exchange(handoffCode), "SSO_HANDOFF_INVALID");
});

test("an ID token with the wrong nonce is rejected", async (t) => {
  const { idp } = setup(t);
  await link({ idp });
  const started = await personal.startLogin();
  const query = idp.approve(started.redirectUrl, gmail(), { nonce: "replayed-nonce" });
  await rejects(personal.handleCallback({ query, browserToken: started.browserToken }), "SSO_TOKEN_INVALID");
});

test("exchange re-checks the account and the link", async (t) => {
  const { idp, model, ssoModel } = setup(t);
  await link({ idp });
  let { handoffCode } = await login({ idp });
  ssoModel.dir.customers[0].status = 0;
  await rejects(personal.exchange(handoffCode), "SSO_ACCOUNT_INACTIVE");
  ssoModel.dir.customers[0].status = 1;

  ({ handoffCode } = await login({ idp }));
  model.db.identities.length = 0;
  await rejects(personal.exchange(handoffCode), "SSO_PERSONAL_NOT_LINKED");
});

/* ------------------------------- Disabled ------------------------------ */

test("disabled: no link token is issued and start/exchange are refused", async (t) => {
  setup(t, { ...SSO_ENV, SSO_PERSONAL_GOOGLE_ENABLED: "false" });
  assert.equal(await personal.issueLinkAuthorizationAfterOtp({ requested: true, otpVerified: true, ...ASHA }), null);
  await rejects(personal.startLogin(), "SSO_PERSONAL_GOOGLE_DISABLED");
  await rejects(personal.startLink({ linkToken: "x".repeat(43), origin: FRONTEND_ORIGIN }), "SSO_PERSONAL_GOOGLE_DISABLED");
  await rejects(personal.exchange("x".repeat(43)), "SSO_PERSONAL_GOOGLE_DISABLED");
  const res = createRes();
  controller.config({}, res);
  assert.deepEqual(res.body, { success: true, data: { enabled: false } });
});

test("enabled flag without a Google client is still disabled", async (t) => {
  setup(t, { ...SSO_ENV, SSO_GOOGLE_CLIENT_ID: "" });
  const res = createRes();
  controller.config({}, res);
  assert.equal(res.body.data.enabled, false);
});

/* ------------------------------ Controller ----------------------------- */

test("controller: link callback success and error redirects keep /employee-login", async (t) => {
  const { idp } = setup(t);
  const startRes = createRes();
  await controller.linkStart(
    { body: { link_token: await issueToken() }, get: (h) => ({ origin: FRONTEND_ORIGIN }[h.toLowerCase()]) },
    startRes,
  );
  assert.equal(startRes.statusCode, 303);
  assert.equal(startRes.cookies[0].name, "rp_sso_pg_tx");
  assert.equal(startRes.cookies[0].options.path, "/api/crm/v1/auth/sso");

  const query = idp.approve(startRes.redirectedTo, gmail());
  const res = createRes();
  await controller.callback({ query, headers: { cookie: `rp_sso_pg_tx=${startRes.cookies[0].value}` } }, res);
  assert.equal(res.redirectedTo, "http://localhost:5173/employee-login/sso/personal-google/linked?status=success");
  assert.equal(res.cleared[0].name, "rp_sso_pg_tx");

  const bad = createRes();
  await controller.linkStart({ body: { link_token: "x".repeat(43) }, get: (h) => ({ origin: "https://evil.test" }[h.toLowerCase()]) }, bad);
  assert.equal(bad.redirectedTo, "http://localhost:5173/employee-login/sso/personal-google/linked?status=error&sso_error=SSO_LINK_ORIGIN_INVALID");
});

test("controller: sign-in callback returns #code=...&flow=personal-google; failures go to login", async (t) => {
  const { idp } = setup(t);
  await link({ idp });
  const startRes = createRes();
  await controller.start({}, startRes);
  const res = createRes();
  await controller.callback({ query: idp.approve(startRes.redirectedTo, gmail()), headers: { cookie: `rp_sso_pg_tx=${startRes.cookies[0].value}` } }, res);
  const location = new URL(res.redirectedTo);
  assert.equal(`${location.origin}${location.pathname}`, "http://localhost:5173/employee-login/sso/callback");
  assert.match(location.hash, /^#code=[A-Za-z0-9_-]{43}&flow=personal-google$/);
  assert.equal(res.headers["referrer-policy"], "no-referrer");

  const unlinked = createRes();
  const startAgain = createRes();
  await controller.start({}, startAgain);
  await controller.callback(
    { query: idp.approve(startAgain.redirectedTo, gmail({ sub: "nobody" })), headers: { cookie: `rp_sso_pg_tx=${startAgain.cookies[0].value}` } },
    unlinked,
  );
  assert.equal(unlinked.redirectedTo, "http://localhost:5173/employee-login/login?sso_error=SSO_PERSONAL_NOT_LINKED");
});
