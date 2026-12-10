// Personal Gmail sign-in for EXISTING employees (opt-in, off by default).
//
// Separate from company SSO (ssoService.js): its own tables, callback and
// cookie, so Google Workspace domain pinning and Microsoft tenant pinning are
// untouched.
//
// Linking (first time):
//   1. Employee completes the normal OTP login (/v1/auth/verify-otp) with
//      link_personal_google=true. Only a real OTP (never the test-account
//      bypass code) yields a single-use link token (5 min, stored hashed).
//   2. The browser POSTs that token to /sso/personal-google/link/start. It is
//      consumed atomically and bound into a browser-bound OIDC transaction.
//   3. Google returns to /sso/personal-google/callback; the ID token is
//      validated by openid-client (signature, iss, aud, nonce, state, PKCE).
//      The Google `sub` is linked to the user the OTP proved; email is never
//      used to decide WHO is linked.
// Login (afterwards): Google `sub` -> linked identity -> eligibility re-check
//   -> one-time handoff -> exchange for the normal RP session.
const crypto = require("crypto");
const { isPersonalGoogleEnabled, getSsoEnv } = require("./ssoConfig");
const { SsoError, parseEmail, sha256, randomToken } = require("./ssoService");

const GOOGLE_ISSUER = "https://accounts.google.com";
const PERSONAL_GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);
const LINK_TTL_MS = 5 * 60 * 1000;
const TRANSACTION_TTL_MS = 10 * 60 * 1000;
const HANDOFF_TTL_MS = 2 * 60 * 1000;
const DISCOVERY_CACHE_MS = 60 * 60 * 1000;
const LINK_TOKEN_RE = /^[A-Za-z0-9_-]{40,128}$/;

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a || ""), "hex");
  const right = Buffer.from(String(b || ""), "hex");
  return left.length === 32 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function createPersonalGoogleService(deps = {}) {
  const env = deps.env || process.env;
  const log = deps.log || console;
  const issuer = deps.issuer || GOOGLE_ISSUER;
  const loadOidc = deps.loadOidc || (() => import("openid-client"));
  // Lazy so that merely importing this module (authController does) never
  // loads database-backed modules.
  const model = () => deps.model || require("../../models/personalGoogleModel");
  const accounts = () => deps.accounts || require("../../models/ssoModel");
  const completeLogin = (args) =>
    (deps.completeLogin || require("../employeeLoginCompletion").completeEmployeeLogin)(args);
  let discovery = null;

  function enabled() {
    return isPersonalGoogleEnabled(env);
  }

  function requireEnabled() {
    if (!enabled()) throw new SsoError("SSO_PERSONAL_GOOGLE_DISABLED", 404);
  }

  /** Same employment rules as company SSO, plus the exact employee record. */
  async function assertEligible(userId, companyId, employeeId) {
    const account = await accounts().findCustomerWithEmployment(userId);
    if (!account || account.employee_id == null) throw new SsoError("SSO_EMPLOYEE_NOT_FOUND", 404);
    if (
      Number(account.employee_company_id) !== Number(companyId) ||
      Number(account.employee_id) !== Number(employeeId)
    ) {
      throw new SsoError("SSO_WRONG_COMPANY", 403);
    }
    if (
      Number(account.status) !== 1 ||
      Number(account.employment_status) !== 1 ||
      Number(account.company_status) !== 1
    ) {
      throw new SsoError("SSO_EMPLOYEE_INACTIVE", 403);
    }
    if (Number(account.is_verified) !== 1) throw new SsoError("SSO_ACCOUNT_NOT_ACTIVATED", 403);
    return account;
  }

  /* ------------------------- Link authorization ------------------------- */

  /** Called only after a successful, real OTP verification. */
  async function issueLinkAuthorization({ userId, companyId, employeeId, ip }) {
    requireEnabled();
    await assertEligible(userId, companyId, employeeId);
    const linkToken = randomToken(32);
    await model().revokeLinkAuthorizations(userId);
    await model().createLinkAuthorization({
      tokenHash: sha256(linkToken),
      userId,
      companyId,
      employeeId,
      expiresAt: new Date(Date.now() + LINK_TTL_MS),
      ip,
    });
    return { linkToken, expiresInSeconds: LINK_TTL_MS / 1000 };
  }

  /* ------------------------------- OIDC -------------------------------- */

  async function getOidcConfig() {
    if (discovery && discovery.expiresAt > Date.now()) return discovery.config;
    const { clientId, clientSecret } = getSsoEnv(env).providers.google;
    const oidc = await loadOidc();
    const config = oidc.discovery(new URL(issuer), clientId, clientSecret);
    discovery = { config, expiresAt: Date.now() + DISCOVERY_CACHE_MS };
    try {
      return await config;
    } catch (error) {
      discovery = null;
      log.error("Personal Google discovery failed:", error.code || error.message);
      throw new SsoError("SSO_PROVIDER_UNAVAILABLE", 503);
    }
  }

  async function beginAuthorization({ purpose, link }) {
    const config = await getOidcConfig();
    const oidc = await loadOidc();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
    const browserToken = randomToken();

    await model().createTransaction({
      stateHash: sha256(state),
      browserHash: sha256(browserToken),
      purpose,
      linkUserId: link?.user_id,
      linkCompanyId: link?.company_id,
      linkEmployeeId: link?.employee_id,
      nonce,
      codeVerifier,
      expiresAt: new Date(Date.now() + TRANSACTION_TTL_MS),
    });

    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: getSsoEnv(env).personalGoogle.callbackUrl,
      scope: "openid email profile",
      response_type: "code",
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      // Always show the account chooser so the user consciously picks the account.
      prompt: "select_account",
    });
    return { authorizationUrl: url.href, browserToken, purpose };
  }

  async function startLink({ linkToken }) {
    requireEnabled();
    if (typeof linkToken !== "string" || !LINK_TOKEN_RE.test(linkToken)) {
      throw new SsoError("SSO_LINK_INVALID", 401);
    }
    const auth = await model().consumeLinkAuthorization(sha256(linkToken));
    if (!auth) throw new SsoError("SSO_LINK_INVALID", 401);
    await assertEligible(auth.user_id, auth.company_id, auth.employee_id);
    return beginAuthorization({ purpose: "link", link: auth });
  }

  async function startLogin() {
    requireEnabled();
    return beginAuthorization({ purpose: "login" });
  }

  /** Only verified, consumer Gmail accounts. Workspace accounts use company SSO. */
  function verifyPersonalClaims(claims) {
    if (!claims || claims.iss !== issuer) throw new SsoError("SSO_TOKEN_INVALID", 401);
    if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) {
      throw new SsoError("SSO_TOKEN_INVALID", 401);
    }
    if (claims.email_verified !== true) throw new SsoError("SSO_EMAIL_UNVERIFIED", 403);
    if (claims.hd) throw new SsoError("SSO_PERSONAL_WORKSPACE_ACCOUNT", 403);
    const parsed = parseEmail(claims.email);
    if (!parsed) throw new SsoError("SSO_EMAIL_MISSING", 403);
    if (!PERSONAL_GMAIL_DOMAINS.has(parsed.domain)) throw new SsoError("SSO_PERSONAL_NOT_GMAIL", 403);
    return { subject: claims.sub, email: parsed.email };
  }

  /** Links the Google `sub` to the user the OTP proved. Never re-points a link. */
  async function linkIdentity(tx, identity) {
    const account = await assertEligible(tx.link_user_id, tx.link_company_id, tx.link_employee_id);
    const userId = account.user_id;

    const bySubject = await model().findIdentityBySubject(identity.subject);
    if (bySubject) {
      if (Number(bySubject.user_id) !== Number(userId)) throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
      if (
        Number(bySubject.company_id) !== Number(tx.link_company_id) ||
        Number(bySubject.employee_id) !== Number(tx.link_employee_id)
      ) {
        throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
      }
      await model().touchIdentity(bySubject.id, identity.email);
      return account; // Already linked to this same account: idempotent.
    }

    const forUser = await model().findIdentityForUser(userId);
    if (forUser) throw new SsoError("SSO_IDENTITY_CONFLICT", 409);

    try {
      await model().createIdentity({
        userId,
        companyId: tx.link_company_id,
        employeeId: tx.link_employee_id,
        subject: identity.subject,
        email: identity.email,
      });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
      throw error;
    }
    return account;
  }

  async function handleCallback({ query = {}, browserToken }) {
    requireEnabled();
    if (query.error) {
      log.warn("Personal Google returned error:", String(query.error).slice(0, 64));
      throw new SsoError("SSO_PROVIDER_DENIED", 401);
    }
    const state = typeof query.state === "string" ? query.state : "";
    if (!state || !browserToken) throw new SsoError("SSO_STATE_INVALID", 401);
    const tx = await model().consumeTransaction(sha256(state));
    if (!tx || !safeEqualHex(tx.browser_hash, sha256(browserToken))) {
      throw new SsoError("SSO_STATE_INVALID", 401);
    }

    try {
      const config = await getOidcConfig();
      const oidc = await loadOidc();
      const currentUrl = new URL(getSsoEnv(env).personalGoogle.callbackUrl);
      for (const [key, value] of Object.entries(query)) {
        if (typeof value === "string") currentUrl.searchParams.set(key, value);
      }

      let claims;
      try {
        const tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
          pkceCodeVerifier: tx.code_verifier,
          expectedNonce: tx.nonce,
          expectedState: state,
          idTokenExpected: true,
        });
        claims = tokens.claims();
      } catch (error) {
        log.warn("Personal Google code exchange rejected:", error.code || error.name);
        throw new SsoError("SSO_TOKEN_INVALID", 401);
      }

      const identity = verifyPersonalClaims(claims);

      if (tx.purpose === "link") {
        await linkIdentity(tx, identity);
        return { purpose: "link" };
      }

      const linked = await model().findIdentityBySubject(identity.subject);
      // Email matching is deliberately NOT used: an unlinked account is refused.
      if (!linked) throw new SsoError("SSO_PERSONAL_NOT_LINKED", 403);
      const account = await assertEligible(linked.user_id, linked.company_id, linked.employee_id);
      await model().touchIdentity(linked.id, identity.email);

      const handoffCode = randomToken();
      await model().setHandoff(tx.id, {
        handoffHash: sha256(handoffCode),
        userId: account.user_id,
        companyId: linked.company_id,
        employeeId: linked.employee_id,
        expiresAt: new Date(Date.now() + HANDOFF_TTL_MS),
      });
      return { purpose: "login", handoffCode };
    } catch (error) {
      error.purpose = tx.purpose;
      throw error;
    }
  }

  async function exchange({ code, req, res }) {
    requireEnabled();
    if (typeof code !== "string" || code.length < 32 || code.length > 128) {
      throw new SsoError("SSO_HANDOFF_INVALID", 401);
    }
    const handoff = await model().consumeHandoff(sha256(code));
    if (!handoff) throw new SsoError("SSO_HANDOFF_INVALID", 401);
    // Re-check: the employee may have been deactivated or moved meanwhile.
    const account = await assertEligible(handoff.user_id, handoff.company_id, handoff.employee_id);
    return completeLogin({
      user: { user_id: account.user_id, email: account.email, name: account.name },
      employee: {
        phone: account.employee_phone,
        company_id: account.employee_company_id,
        name: account.employee_name,
      },
      req,
      res,
    });
  }

  return {
    enabled,
    issueLinkAuthorization,
    startLink,
    startLogin,
    handleCallback,
    exchange,
    verifyPersonalClaims,
  };
}

let defaultService;
function getDefaultService() {
  if (!defaultService) defaultService = createPersonalGoogleService();
  return defaultService;
}

function wantsPersonalGoogleLink(body) {
  const value = body?.link_personal_google;
  return value === true || value === "true";
}

/**
 * Hook for the existing OTP verification. Returns undefined (response
 * unchanged) unless the feature is enabled AND the client asked to link.
 * Never fails the OTP login itself.
 */
async function issueLinkAuthorizationAfterOtp(
  { req, userId, employee, otpBypassed },
  service = getDefaultService(),
) {
  if (!wantsPersonalGoogleLink(req?.body) || !service.enabled()) return undefined;
  // The test-account bypass code proves nothing about ownership.
  if (otpBypassed) return { error: "SSO_LINK_OTP_REQUIRED" };
  try {
    return await service.issueLinkAuthorization({
      userId,
      companyId: employee?.company_id,
      employeeId: employee?.id,
      ip: req?.ip,
    });
  } catch (error) {
    if (error instanceof SsoError) return { error: error.code };
    console.error("Personal Google link authorization failed:", error.code || error.message);
    return { error: "SSO_LINK_UNAVAILABLE" };
  }
}

module.exports = {
  createPersonalGoogleService,
  getDefaultService,
  issueLinkAuthorizationAfterOtp,
  wantsPersonalGoogleLink,
  PERSONAL_GMAIL_DOMAINS,
  GOOGLE_ISSUER,
};
