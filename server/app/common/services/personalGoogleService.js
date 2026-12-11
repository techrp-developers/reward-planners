// Personal Gmail sign-in. Separate from company SSO: its own tables, cookie
// (rp_sso_pg_tx) and callback. A Gmail account is linked only to the exact
// customer, company and employee a real OTP verification proved, and is never
// matched to employee records by email address.
//
//   OTP verify (link_personal_google:true) -> 5-minute one-time link token
//   POST link/start (form, frontend Origin) -> Google -> callback -> link
//   GET start -> Google -> callback -> 2-minute handoff -> POST exchange
const cfg = require("../utils/ssoConfig");
const personalGoogleModel = require("../models/personalGoogleModel");
const sso = require("./ssoService");

const { SsoError, sha256, randomToken, safeEqualHex, GOOGLE_ISSUER } = sso;

const LINK_TOKEN = /^[A-Za-z0-9_-]{40,128}$/;
const SUBJECT = /^[\x21-\x7e]{1,255}$/;
const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);
const PURPOSES = ["link", "login"];

const deps = { model: personalGoogleModel };

function assertEnabled() {
  if (!cfg.isPersonalGoogleEnabled()) throw new SsoError("SSO_PERSONAL_GOOGLE_DISABLED", 404);
}

/** Cookie values are "<purpose>.<random>" so an error can be shown on the right page. */
function purposeFromCookie(cookie) {
  const purpose = typeof cookie === "string" ? cookie.split(".", 1)[0] : "";
  return PURPOSES.includes(purpose) ? purpose : "login";
}

/* ---------------------------- OTP hook ---------------------------- */

async function issueLinkAuthorization({ userId, companyId, employeeId, ip }) {
  const account = await sso.assertEligible(userId, companyId, employeeId);
  const linkToken = randomToken(32);
  await deps.model.revokeLinkAuthorizations(account.userId);
  await deps.model.createLinkAuthorization({
    tokenHash: sha256(linkToken),
    userId: account.userId,
    companyId: account.companyId,
    employeeId: account.employeeId,
    ip,
    ttlSeconds: cfg.TTL_SECONDS.linkAuthorization,
  });
  return { linkToken, expiresInSeconds: cfg.TTL_SECONDS.linkAuthorization };
}

/**
 * Called by verify-otp after the OTP check and session issue. Returns null
 * when linking was not requested or the feature is off (the OTP response is
 * then unchanged), otherwise { linkToken, expiresInSeconds } or { error }.
 * A login that used the development/test bypass code never authorizes a link.
 */
async function issueLinkAuthorizationAfterOtp({ requested, otpVerified, userId, companyId, employeeId, ip }) {
  if (!requested || !cfg.isPersonalGoogleEnabled()) return null;
  if (otpVerified !== true) return { error: "SSO_LINK_OTP_REQUIRED" };
  try {
    return await issueLinkAuthorization({ userId, companyId, employeeId, ip });
  } catch (error) {
    if (error instanceof SsoError) return { error: error.code };
    console.error("[SSO] personal Google link authorization failed:", error?.code || error?.name || "error");
    return { error: "SSO_LINK_UNAVAILABLE" };
  }
}

/* --------------------------- Start flows --------------------------- */

async function beginAuthorization(purpose, link = null) {
  const authorization = await sso.buildAuthorization({
    provider: "google",
    redirectUri: cfg.callbackUrl("personal-google"),
  });
  const browserToken = `${purpose}.${authorization.browserToken}`;
  await deps.model.createTransaction({
    stateHash: sha256(authorization.state),
    browserHash: sha256(browserToken),
    purpose,
    link,
    nonce: authorization.nonce,
    codeVerifier: authorization.codeVerifier,
    ttlSeconds: cfg.TTL_SECONDS.transaction,
  });
  return { redirectUrl: authorization.redirectUrl, browserToken };
}

function requestOrigin({ origin, referer }) {
  if (typeof origin === "string" && origin && origin !== "null") return origin;
  if (typeof referer === "string" && referer) {
    try {
      return new URL(referer).origin;
    } catch {
      return "";
    }
  }
  return "";
}

/** Form POST from the employee web app with the token issued at OTP verify. */
async function startLink({ linkToken, origin, referer }) {
  assertEnabled();
  const expected = cfg.frontendOrigin();
  if (!expected || requestOrigin({ origin, referer }) !== expected) throw new SsoError("SSO_LINK_ORIGIN_INVALID", 403);
  if (typeof linkToken !== "string" || !LINK_TOKEN.test(linkToken)) throw new SsoError("SSO_LINK_INVALID", 400);

  const authorization = await deps.model.consumeLinkAuthorization(sha256(linkToken));
  if (!authorization) throw new SsoError("SSO_LINK_INVALID", 400);
  const account = await sso.assertEligible(authorization.user_id, authorization.company_id, authorization.employee_id);
  return beginAuthorization("link", {
    userId: account.userId,
    companyId: account.companyId,
    employeeId: account.employeeId,
  });
}

async function startLogin() {
  assertEnabled();
  return beginAuthorization("login");
}

/* ----------------------------- Callback ---------------------------- */

function verifyPersonalClaims(claims) {
  if (claims.iss !== GOOGLE_ISSUER) throw new SsoError("SSO_TOKEN_INVALID", 400);
  if (typeof claims.sub !== "string" || !SUBJECT.test(claims.sub)) throw new SsoError("SSO_TOKEN_INVALID", 400);
  if (claims.email_verified !== true) throw new SsoError("SSO_EMAIL_NOT_VERIFIED", 403);
  // Workspace accounts carry hd; they belong to company SSO, not this flow.
  if (claims.hd) throw new SsoError("SSO_PERSONAL_WORKSPACE_ACCOUNT", 403);
  const parsed = sso.parseEmail(claims.email);
  if (!parsed || !GMAIL_DOMAINS.has(parsed.domain)) throw new SsoError("SSO_PERSONAL_GMAIL_REQUIRED", 403);
  return { subject: claims.sub, email: parsed.email };
}

/** Links the Google subject to the OTP-proven customer; never overwrites. */
async function linkIdentity({ account, subject, email }) {
  const model = deps.model;
  const bySubject = await model.findIdentityBySubject(subject);
  if (bySubject) {
    if (Number(bySubject.user_id) !== account.userId) throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
    return "already_linked";
  }
  const forUser = await model.findIdentityForUser(account.userId);
  if (forUser) throw new SsoError("SSO_IDENTITY_CONFLICT", 409);

  try {
    await model.createIdentity({
      userId: account.userId,
      companyId: account.companyId,
      employeeId: account.employeeId,
      subject,
      email,
    });
  } catch (error) {
    if (error?.code !== "ER_DUP_ENTRY") throw error;
    // A concurrent link won the unique key: only the identical link is accepted.
    const winner = await model.findIdentityBySubject(subject);
    if (!winner || Number(winner.user_id) !== account.userId) throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
    return "already_linked";
  }
  return "linked";
}

async function handleCallback({ query = {}, browserToken }) {
  let purpose = purposeFromCookie(browserToken);
  try {
    assertEnabled();
    if (query.error) throw new SsoError("SSO_PROVIDER_DENIED", 400);
    const state = typeof query.state === "string" ? query.state : "";
    if (!state || state.length > 512 || typeof query.code !== "string" || !query.code) throw new SsoError("SSO_STATE_INVALID", 400);

    const transaction = await deps.model.consumeTransaction(sha256(state));
    if (
      !transaction ||
      !browserToken ||
      !safeEqualHex(transaction.browser_hash, sha256(browserToken)) ||
      !browserToken.startsWith(`${transaction.purpose}.`)
    ) {
      throw new SsoError("SSO_STATE_INVALID", 400);
    }
    purpose = transaction.purpose;

    const claims = await sso.exchangeCode({
      provider: "google",
      redirectUri: cfg.callbackUrl("personal-google"),
      query,
      transaction,
    });
    const identity = verifyPersonalClaims(claims);

    if (purpose === "link") {
      const account = await sso.assertEligible(transaction.link_user_id, transaction.link_company_id, transaction.link_employee_id);
      const result = await linkIdentity({ account, ...identity });
      return { purpose, status: "success", result };
    }

    const linked = await deps.model.findIdentityBySubject(identity.subject);
    if (!linked) throw new SsoError("SSO_PERSONAL_NOT_LINKED", 404);
    const account = await sso.assertEligible(linked.user_id, linked.company_id, linked.employee_id);
    await deps.model.touchIdentity(linked.id, identity.email);

    const handoffCode = randomToken();
    const stored = await deps.model.setHandoff({
      transactionId: transaction.id,
      handoffHash: sha256(handoffCode),
      userId: account.userId,
      companyId: account.companyId,
      employeeId: account.employeeId,
      ttlSeconds: cfg.TTL_SECONDS.handoff,
    });
    if (!stored) throw new SsoError("SSO_STATE_INVALID", 400);
    return { purpose, handoffCode };
  } catch (error) {
    if (error && typeof error === "object") error.purpose = purpose;
    throw error;
  }
}

async function exchange(code) {
  assertEnabled();
  sso.assertHandoffCode(code);
  const row = await deps.model.consumeHandoff(sha256(code));
  if (!row) throw new SsoError("SSO_HANDOFF_INVALID", 400);
  const account = await sso.assertEligible(row.user_id, row.company_id, row.employee_id);
  // The link may have been removed between callback and exchange.
  const linked = await deps.model.findIdentityForUser(account.userId);
  if (!linked) throw new SsoError("SSO_PERSONAL_NOT_LINKED", 404);
  return account;
}

module.exports = {
  exchange,
  handleCallback,
  issueLinkAuthorization,
  issueLinkAuthorizationAfterOtp,
  linkIdentity,
  purposeFromCookie,
  startLink,
  startLogin,
  verifyPersonalClaims,
  _deps: deps,
};
