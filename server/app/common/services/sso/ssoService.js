// Company SSO (OpenID Connect) for employee login.
//
// Flow: discover (work email is only a routing hint) -> start (state, nonce,
// PKCE, browser-bound transaction) -> provider -> callback (openid-client
// validates the code exchange and ID token; we then pin the Google Workspace
// domain / Microsoft tenant, match an active employee of the SAME company,
// and link the identity) -> one-time handoff code -> exchange for the normal
// RP customer session.
const crypto = require("crypto");
const { PROVIDERS, getSsoEnv, isProviderConfigured } = require("./ssoConfig");

const TRANSACTION_TTL_MS = 10 * 60 * 1000;
const HANDOFF_TTL_MS = 2 * 60 * 1000;
const DISCOVERY_CACHE_MS = 60 * 60 * 1000;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const GOOGLE_ISSUER = "https://accounts.google.com";

class SsoError extends Error {
  constructor(code, status = 400, details) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function normalizeDomain(value) {
  const domain = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  return DOMAIN_RE.test(domain) ? domain : null;
}

function parseEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 320) return null;
  const parts = email.split("@");
  if (parts.length !== 2 || !parts[0] || parts[0].length > 64 || /\s/.test(parts[0])) return null;
  const domain = normalizeDomain(parts[1]);
  return domain ? { email: `${parts[0]}@${domain}`, domain } : null;
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a || ""), "hex");
  const right = Buffer.from(String(b || ""), "hex");
  return left.length === 32 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function issuerFor(provider, settings) {
  if (provider === "google") return GOOGLE_ISSUER;
  return `https://login.microsoftonline.com/${String(settings.microsoft_tenant_id).toLowerCase()}/v2.0`;
}

function createSsoService(deps = {}) {
  const model = deps.model || require("../../models/ssoModel");
  const loadOidc = deps.loadOidc || (() => import("openid-client"));
  const env = deps.env || process.env;
  const completeLogin =
    deps.completeLogin || require("../employeeLoginCompletion").completeEmployeeLogin;
  const log = deps.log || console;
  // Tests point the issuers at local mock providers; production uses the real ones.
  const resolveIssuer = deps.issuerFor || issuerFor;
  const discoveryCache = new Map();

  function usable(company) {
    if (!PROVIDERS.includes(company.provider)) return false;
    if (!isProviderConfigured(company.provider, env)) return false;
    return company.provider !== "microsoft" || GUID_RE.test(String(company.microsoft_tenant_id || ""));
  }

  async function getOidcConfig(provider, settings) {
    const issuer = resolveIssuer(provider, settings);
    const key = `${provider}|${issuer}`;
    const cached = discoveryCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return { config: await cached.config, issuer };

    const { clientId, clientSecret } = getSsoEnv(env).providers[provider];
    const oidc = await loadOidc();
    // discovery() rejects metadata whose issuer differs from the requested one,
    // so a tenant-specific Microsoft URL pins the expected `iss` to that tenant.
    const config = oidc.discovery(new URL(issuer), clientId, clientSecret);
    discoveryCache.set(key, { config, expiresAt: Date.now() + DISCOVERY_CACHE_MS });
    try {
      return { config: await config, issuer };
    } catch (error) {
      discoveryCache.delete(key);
      log.error("SSO discovery failed:", provider, error.code || error.message);
      throw new SsoError("SSO_PROVIDER_UNAVAILABLE", 503);
    }
  }

  async function resolveCompanies(email) {
    const parsed = parseEmail(email);
    if (!parsed) throw new SsoError("SSO_INVALID_EMAIL", 400);
    const rows = await model.findEnabledCompaniesByDomain(parsed.domain);
    return { parsed, companies: rows.filter(usable) };
  }

  /** Routing only: the typed email is a hint and is never trusted for authorisation. */
  async function discover(email) {
    const { companies } = await resolveCompanies(email);
    if (!companies.length) return { mode: "none" };
    if (companies.length === 1) {
      return { mode: "redirect", provider: companies[0].provider, companyId: companies[0].company_id };
    }
    return {
      mode: "choose",
      companies: companies.map((c) => ({
        companyId: c.company_id,
        companyName: c.company_name,
        provider: c.provider,
      })),
    };
  }

  async function startLogin({ email, companyId }) {
    const { parsed, companies } = await resolveCompanies(email);
    if (!companies.length) throw new SsoError("SSO_NOT_CONFIGURED", 404);

    let company;
    if (companyId !== undefined && companyId !== null && companyId !== "") {
      company = companies.find((c) => String(c.company_id) === String(companyId));
      if (!company) throw new SsoError("SSO_COMPANY_MISMATCH", 400);
    } else if (companies.length === 1) {
      [company] = companies;
    } else {
      throw new SsoError("SSO_DOMAIN_AMBIGUOUS", 409);
    }

    const provider = company.provider;
    const { config } = await getOidcConfig(provider, company);
    const oidc = await loadOidc();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
    const browserToken = randomToken();

    await model.createTransaction({
      stateHash: sha256(state),
      browserHash: sha256(browserToken),
      provider,
      companyId: company.company_id,
      nonce,
      codeVerifier,
      expiresAt: new Date(Date.now() + TRANSACTION_TTL_MS),
    });

    const params = {
      redirect_uri: getSsoEnv(env).providers[provider].callbackUrl,
      scope: "openid email profile",
      response_type: "code",
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      login_hint: parsed.email,
      prompt: "select_account",
    };
    // `hd` only pre-filters Google's account chooser; it is enforced on callback.
    if (provider === "google") params.hd = parsed.domain;

    const url = oidc.buildAuthorizationUrl(config, params);
    return { authorizationUrl: url.href, browserToken, provider };
  }

  function verifyIdentity(provider, claims, { issuer, tenantId, domains }) {
    if (!claims || claims.iss !== issuer) throw new SsoError("SSO_TOKEN_INVALID", 401);

    let subject;
    let rawEmail;
    if (provider === "google") {
      if (claims.email_verified !== true) throw new SsoError("SSO_EMAIL_UNVERIFIED", 403);
      // `hd` is present only for Google Workspace accounts; consumer Gmail has none.
      const hostedDomain = normalizeDomain(claims.hd);
      if (!hostedDomain || !domains.includes(hostedDomain)) {
        throw new SsoError("SSO_WRONG_ORGANIZATION", 403);
      }
      subject = claims.sub;
      rawEmail = claims.email;
    } else {
      if (String(claims.tid || "").toLowerCase() !== String(tenantId || "").toLowerCase()) {
        throw new SsoError("SSO_WRONG_ORGANIZATION", 403);
      }
      // `oid` is the immutable user id within the tenant (stable across apps).
      subject = claims.oid;
      rawEmail = claims.email || claims.preferred_username;
    }

    if (typeof subject !== "string" || !subject) throw new SsoError("SSO_TOKEN_INVALID", 401);
    const parsed = parseEmail(rawEmail);
    if (!parsed) throw new SsoError("SSO_EMAIL_MISSING", 403);
    // Guests / external accounts in the tenant carry foreign domains and are rejected here.
    if (!domains.includes(parsed.domain)) throw new SsoError("SSO_WRONG_ORGANIZATION", 403);

    return { provider, issuer, subject, email: parsed.email };
  }

  async function assertEligible(userId, companyId) {
    const account = await model.findCustomerWithEmployment(userId);
    if (!account || account.employee_id == null) throw new SsoError("SSO_EMPLOYEE_NOT_FOUND", 404);
    if (Number(account.employee_company_id) !== Number(companyId)) {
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

  /** Safe linking: never creates employees or customers; never re-points an existing link. */
  async function linkIdentity({ identity, companyId }) {
    const existing = await model.findIdentity(identity.issuer, identity.subject);
    if (existing) {
      if (Number(existing.company_id) !== Number(companyId)) {
        throw new SsoError("SSO_WRONG_COMPANY", 403);
      }
      const account = await assertEligible(existing.user_id, companyId);
      await model.touchIdentity(existing.id, identity.email);
      return account;
    }

    const employees = await model.findEmployeesByCompanyEmail(companyId, identity.email);
    const active = employees.filter((e) => Number(e.status) === 1);
    if (!active.length) {
      if (employees.length) throw new SsoError("SSO_EMPLOYEE_INACTIVE", 403);
      if (await model.hasActiveEmployeeElsewhere(companyId, identity.email)) {
        throw new SsoError("SSO_WRONG_COMPANY", 403);
      }
      throw new SsoError("SSO_EMPLOYEE_NOT_FOUND", 404);
    }
    if (active.length > 1) throw new SsoError("SSO_ACCOUNT_AMBIGUOUS", 409);

    const customer = await model.findCustomerByCompanyUserId(active[0].id);
    if (!customer) throw new SsoError("SSO_ACCOUNT_NOT_ACTIVATED", 403);

    const linked = await model.findIdentityForUser(customer.user_id, identity.issuer);
    if (linked && linked.subject !== identity.subject) {
      throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
    }

    const account = await assertEligible(customer.user_id, companyId);
    try {
      await model.createIdentity({
        userId: customer.user_id,
        companyId,
        provider: identity.provider,
        issuer: identity.issuer,
        subject: identity.subject,
        email: identity.email,
      });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
      throw error;
    }
    return account;
  }

  async function handleCallback({ provider, query, browserToken }) {
    if (!PROVIDERS.includes(provider)) throw new SsoError("SSO_INVALID_REQUEST", 400);
    if (query.error) {
      log.warn("SSO provider returned error:", provider, String(query.error).slice(0, 64));
      throw new SsoError("SSO_PROVIDER_DENIED", 401);
    }

    const state = typeof query.state === "string" ? query.state : "";
    if (!state || !browserToken) throw new SsoError("SSO_STATE_INVALID", 401);
    const tx = await model.consumeTransaction(sha256(state));
    if (!tx || tx.provider !== provider || !safeEqualHex(tx.browser_hash, sha256(browserToken))) {
      throw new SsoError("SSO_STATE_INVALID", 401);
    }

    const settings = await model.getEnabledSettings(tx.company_id);
    if (!settings || settings.provider !== provider || !usable(settings)) {
      throw new SsoError("SSO_NOT_CONFIGURED", 404);
    }

    const { config, issuer } = await getOidcConfig(provider, settings);
    const oidc = await loadOidc();
    const currentUrl = new URL(getSsoEnv(env).providers[provider].callbackUrl);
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
      log.warn("SSO code exchange rejected:", provider, error.code || error.name);
      throw new SsoError("SSO_TOKEN_INVALID", 401);
    }

    const domains = await model.getVerifiedDomains(tx.company_id);
    const identity = verifyIdentity(provider, claims, {
      issuer,
      tenantId: settings.microsoft_tenant_id,
      domains,
    });
    const account = await linkIdentity({ identity, companyId: tx.company_id });

    const handoffCode = randomToken();
    await model.setHandoff(
      tx.id,
      sha256(handoffCode),
      account.user_id,
      new Date(Date.now() + HANDOFF_TTL_MS),
    );
    return { handoffCode };
  }

  async function exchange({ code, req, res }) {
    if (typeof code !== "string" || code.length < 32 || code.length > 128) {
      throw new SsoError("SSO_HANDOFF_INVALID", 401);
    }
    const handoff = await model.consumeHandoff(sha256(code));
    if (!handoff) throw new SsoError("SSO_HANDOFF_INVALID", 401);

    // Re-check eligibility: the employee may have been deactivated meanwhile.
    const account = await assertEligible(handoff.user_id, handoff.company_id);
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

  return { discover, startLogin, handleCallback, exchange, verifyIdentity, linkIdentity };
}

module.exports = {
  createSsoService,
  SsoError,
  parseEmail,
  normalizeDomain,
  GUID_RE,
  sha256,
  randomToken,
};
