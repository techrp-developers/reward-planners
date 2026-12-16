// Company SSO rules (Google Workspace, Microsoft Entra ID) and the OpenID
// Connect helpers personal Gmail reuses. Controllers handle HTTP; the model
// only runs SQL; every security decision is made here.
//
// Protocol: authorization code + PKCE (S256), state and nonce, validated by
// openid-client. Each attempt is bound to the browser that started it by an
// HttpOnly cookie whose SHA-256 must match the stored transaction. Secrets
// (state, browser token, handoff code) are stored only as SHA-256 hashes; the
// nonce and PKCE verifier are stored as-is because the code exchange needs them.
const crypto = require("crypto");
const cfg = require("../utils/ssoConfig");
const ssoModel = require("../models/ssoModel");

class SsoError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.name = "SsoError";
    this.code = code;
    this.status = status;
  }
}

const GOOGLE_ISSUER = "https://accounts.google.com";
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>()",;:\\[\]]{1,64}@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/;
const SUBJECT = /^[\x21-\x7e]{1,255}$/;
const HANDOFF_CODE = /^[A-Za-z0-9_-]{32,128}$/;
const OIDC_CACHE_MS = 60 * 60 * 1000;

// Overridable in tests: the OIDC library, the model and the clock.
const deps = {
  model: ssoModel,
  loadOidc: () => import("openid-client"),
  now: () => Date.now(),
};

const sha256 = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function microsoftIssuer(tenantId) {
  return `https://login.microsoftonline.com/${String(tenantId).toLowerCase()}/v2.0`;
}

/** Lower-cased email and domain, or null. */
function parseEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 320) return null;
  const match = EMAIL.exec(email);
  return match ? { email, domain: match[1] } : null;
}

function queryString(value) {
  return typeof value === "string" ? value : "";
}

/* ------------------------------ OIDC ------------------------------ */

const oidcCache = new Map();

async function getOidcConfig(provider, tenantId) {
  const issuer = provider === "google" ? GOOGLE_ISSUER : microsoftIssuer(tenantId);
  const { clientId, clientSecret } = cfg.providerCredentials(provider);
  const key = `${issuer}|${clientId}`;
  const cached = oidcCache.get(key);
  if (cached && cached.expires > deps.now()) return cached.config;

  const oidc = await deps.loadOidc();
  let config;
  try {
    // discovery() rejects metadata whose issuer differs from this URL, so a
    // Microsoft configuration is pinned to the one tenant.
    config = await oidc.discovery(new URL(issuer), clientId, { client_secret: clientSecret }, oidc.ClientSecretPost(clientSecret));
  } catch (error) {
    console.error(`[SSO] ${provider} discovery failed:`, error?.code || error?.name || "error");
    throw new SsoError("SSO_PROVIDER_UNAVAILABLE", 503);
  }
  oidcCache.set(key, { config, expires: deps.now() + OIDC_CACHE_MS });
  return config;
}

/** Authorization URL plus the values the transaction must remember. */
async function buildAuthorization({ provider, tenantId, redirectUri, params = {} }) {
  const oidc = await deps.loadOidc();
  const config = await getOidcConfig(provider, tenantId);
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
    ...params,
  });
  return { redirectUrl: url.toString(), state, nonce, codeVerifier, browserToken: randomToken() };
}

function isNetworkError(error) {
  return [error, error?.cause].some(
    (e) =>
      e &&
      ((e.name === "TypeError" && /fetch failed/i.test(String(e.message))) ||
        e.name === "AbortError" ||
        e.name === "TimeoutError" ||
        /^E[A-Z]+$/.test(String(e.code || ""))),
  );
}

/** Exchanges the code and returns validated ID-token claims. */
async function exchangeCode({ provider, tenantId, redirectUri, query, transaction }) {
  const oidc = await deps.loadOidc();
  const config = await getOidcConfig(provider, tenantId);
  const currentUrl = new URL(redirectUri);
  for (const [key, value] of Object.entries(query || {})) {
    if (typeof value === "string") currentUrl.searchParams.set(key, value);
  }
  let tokens;
  try {
    tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
      pkceCodeVerifier: transaction.code_verifier,
      expectedState: queryString(query.state),
      expectedNonce: transaction.nonce,
      idTokenExpected: true,
    });
  } catch (error) {
    console.error(`[SSO] ${provider} code exchange failed:`, error?.code || error?.name || "error");
    if (isNetworkError(error)) throw new SsoError("SSO_PROVIDER_UNAVAILABLE", 503);
    throw new SsoError("SSO_TOKEN_INVALID", 400);
  }
  const claims = typeof tokens?.claims === "function" ? tokens.claims() : null;
  if (!claims) throw new SsoError("SSO_TOKEN_INVALID", 400);
  return claims;
}

/* --------------------------- Eligibility --------------------------- */

/**
 * The customer must exist, be verified and active, and belong (through an
 * active employee record) to the given active company. Optional employeeId
 * pins the exact employee record.
 */
async function assertEligible(userId, companyId, employeeId = null) {
  const row = userId ? await deps.model.findCustomerWithEmployment(userId) : null;
  if (!row || row.employee_id == null) throw new SsoError("SSO_ACCOUNT_NOT_FOUND", 404);
  if (Number(row.company_id) !== Number(companyId)) throw new SsoError("SSO_WRONG_COMPANY", 403);
  if (employeeId != null && Number(row.employee_id) !== Number(employeeId)) throw new SsoError("SSO_WRONG_COMPANY", 403);
  if (Number(row.is_verified) !== 1) throw new SsoError("SSO_ACCOUNT_NOT_ACTIVATED", 403);
  if (Number(row.customer_status) !== 1 || Number(row.employment_status) !== 1 || Number(row.company_status) !== 1) {
    throw new SsoError("SSO_ACCOUNT_INACTIVE", 403);
  }
  return {
    userId: Number(row.user_id),
    companyId: Number(row.company_id),
    employeeId: Number(row.employee_id),
    employee: { name: row.name, email: row.email, phone: row.phone, company_id: Number(row.company_id) },
  };
}

/* -------------------------- Company SSO --------------------------- */

function isUsable(row) {
  if (!cfg.isProviderConfigured(row.provider)) return false;
  return row.provider !== "microsoft" || GUID.test(String(row.microsoft_tenant_id || ""));
}

async function eligibleCompanies(domain) {
  const rows = await deps.model.findEnabledCompaniesByDomain(domain);
  return rows.filter(isUsable);
}

/** The email only routes the user to a provider; it never decides who signs in. */
async function discover(rawEmail) {
  const parsed = parseEmail(rawEmail);
  if (!parsed) throw new SsoError("SSO_EMAIL_INVALID", 400);
  const companies = await eligibleCompanies(parsed.domain);
  if (!companies.length) return { mode: "none" };
  if (companies.length === 1) return { mode: "redirect", provider: companies[0].provider, companyId: Number(companies[0].company_id) };
  return {
    mode: "choose",
    companies: companies.map((row) => ({ companyId: Number(row.company_id), companyName: row.company_name, provider: row.provider })),
  };
}

async function startLogin({ email, companyId }) {
  const parsed = parseEmail(email);
  if (!parsed) throw new SsoError("SSO_EMAIL_INVALID", 400);
  const companies = await eligibleCompanies(parsed.domain);

  let company;
  if (companyId !== undefined && companyId !== null && companyId !== "") {
    const id = Number(companyId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new SsoError("SSO_COMPANY_INVALID", 400);
    company = companies.find((row) => Number(row.company_id) === id);
    if (!company) throw new SsoError("SSO_NOT_AVAILABLE", 404);
  } else if (companies.length === 1) {
    [company] = companies;
  } else if (!companies.length) {
    throw new SsoError("SSO_NOT_AVAILABLE", 404);
  } else {
    throw new SsoError("SSO_DOMAIN_AMBIGUOUS", 409);
  }

  const provider = company.provider;
  const params = { login_hint: parsed.email };
  // hd only filters Google's account chooser; the hd claim is enforced at callback.
  if (provider === "google") params.hd = parsed.domain;

  const authorization = await buildAuthorization({
    provider,
    tenantId: company.microsoft_tenant_id,
    redirectUri: cfg.callbackUrl(provider),
    params,
  });
  await deps.model.createTransaction({
    stateHash: sha256(authorization.state),
    browserHash: sha256(authorization.browserToken),
    provider,
    companyId: Number(company.company_id),
    nonce: authorization.nonce,
    codeVerifier: authorization.codeVerifier,
    ttlSeconds: cfg.TTL_SECONDS.transaction,
  });
  return { redirectUrl: authorization.redirectUrl, browserToken: authorization.browserToken };
}

function verifyIdentity(provider, claims, settings, verifiedDomains) {
  const domains = new Set(verifiedDomains.map((domain) => String(domain).toLowerCase()));
  let issuer;
  let subject;
  let rawEmail;

  if (provider === "google") {
    if (claims.iss !== GOOGLE_ISSUER) throw new SsoError("SSO_TOKEN_INVALID", 400);
    if (claims.email_verified !== true) throw new SsoError("SSO_EMAIL_NOT_VERIFIED", 403);
    const hd = typeof claims.hd === "string" ? claims.hd.toLowerCase() : "";
    // Consumer Gmail has no hd claim.
    if (!hd || !domains.has(hd)) throw new SsoError("SSO_WRONG_ORGANIZATION", 403);
    issuer = GOOGLE_ISSUER;
    subject = claims.sub;
    rawEmail = claims.email;
  } else {
    const tenant = String(settings.microsoft_tenant_id || "").toLowerCase();
    if (typeof claims.tid !== "string" || claims.tid.toLowerCase() !== tenant) throw new SsoError("SSO_WRONG_ORGANIZATION", 403);
    issuer = microsoftIssuer(tenant);
    if (claims.iss !== issuer) throw new SsoError("SSO_TOKEN_INVALID", 400);
    // oid is the user's stable id across applications in the tenant.
    subject = claims.oid;
    rawEmail = claims.email || claims.preferred_username;
  }

  if (typeof subject !== "string" || !SUBJECT.test(subject)) throw new SsoError("SSO_TOKEN_INVALID", 400);
  const parsed = parseEmail(rawEmail);
  if (!parsed) throw new SsoError("SSO_EMAIL_INVALID", 403);
  // Rejects guest accounts and addresses outside the company's verified domains.
  if (!domains.has(parsed.domain)) throw new SsoError("SSO_WRONG_ORGANIZATION", 403);
  return { issuer, subject: provider === "microsoft" ? subject.toLowerCase() : subject, email: parsed.email };
}

/**
 * Resolves the identity to an existing customer of this company. Never
 * creates employees or customers and never re-points an existing link.
 */
async function linkIdentity({ companyId, provider, issuer, subject, email }) {
  const model = deps.model;
  const existing = await model.findIdentity(issuer, subject);
  if (existing) {
    if (Number(existing.company_id) !== Number(companyId)) throw new SsoError("SSO_WRONG_COMPANY", 403);
    const account = await assertEligible(existing.user_id, companyId);
    await model.touchIdentity(existing.id, email);
    return account;
  }

  const employees = await model.findEmployeesByCompanyEmail(companyId, email);
  const active = employees.filter((row) => Number(row.status) === 1);
  if (!active.length) {
    if (employees.length) throw new SsoError("SSO_ACCOUNT_INACTIVE", 403);
    if (await model.hasActiveEmployeeElsewhere(companyId, email)) throw new SsoError("SSO_WRONG_COMPANY", 403);
    throw new SsoError("SSO_ACCOUNT_NOT_FOUND", 404);
  }
  if (active.length > 1) throw new SsoError("SSO_ACCOUNT_AMBIGUOUS", 409);

  const customer = await model.findCustomerByCompanyUserId(active[0].id);
  if (!customer) throw new SsoError("SSO_ACCOUNT_NOT_ACTIVATED", 403);
  const account = await assertEligible(customer.user_id, companyId, active[0].id);

  const current = await model.findIdentityForUser(account.userId, issuer);
  if (current) {
    if (current.subject !== subject) throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
    await model.touchIdentity(current.id, email);
    return account;
  }
  try {
    await model.createIdentity({ userId: account.userId, companyId: account.companyId, provider, issuer, subject, email });
  } catch (error) {
    if (error?.code !== "ER_DUP_ENTRY") throw error;
    // A concurrent callback linked first: accept only the identical link.
    const winner = await model.findIdentity(issuer, subject);
    if (!winner || Number(winner.user_id) !== account.userId) throw new SsoError("SSO_IDENTITY_CONFLICT", 409);
  }
  return account;
}

async function handleCallback({ provider, query = {}, browserToken }) {
  if (!cfg.PROVIDERS.includes(provider)) throw new SsoError("SSO_NOT_AVAILABLE", 404);
  if (query.error) throw new SsoError("SSO_PROVIDER_DENIED", 400);
  const state = queryString(query.state);
  if (!state || state.length > 512 || !queryString(query.code)) throw new SsoError("SSO_STATE_INVALID", 400);

  const transaction = await deps.model.consumeTransaction(sha256(state));
  if (
    !transaction ||
    transaction.provider !== provider ||
    !browserToken ||
    !safeEqualHex(transaction.browser_hash, sha256(browserToken))
  ) {
    throw new SsoError("SSO_STATE_INVALID", 400);
  }

  // SSO may have been disabled or switched provider while the user was away.
  const settings = await deps.model.getEnabledSettings(transaction.company_id);
  if (!settings || settings.provider !== provider || !isUsable(settings)) throw new SsoError("SSO_NOT_AVAILABLE", 404);

  const claims = await exchangeCode({
    provider,
    tenantId: settings.microsoft_tenant_id,
    redirectUri: cfg.callbackUrl(provider),
    query,
    transaction,
  });
  const domains = await deps.model.getVerifiedDomains(transaction.company_id);
  const identity = verifyIdentity(provider, claims, settings, domains);
  const account = await linkIdentity({ companyId: Number(transaction.company_id), provider, ...identity });

  const handoffCode = randomToken();
  const stored = await deps.model.setHandoff({
    transactionId: transaction.id,
    handoffHash: sha256(handoffCode),
    userId: account.userId,
    companyId: account.companyId,
    ttlSeconds: cfg.TTL_SECONDS.handoff,
  });
  if (!stored) throw new SsoError("SSO_STATE_INVALID", 400);
  return { handoffCode };
}

function assertHandoffCode(code) {
  if (typeof code !== "string" || !HANDOFF_CODE.test(code)) throw new SsoError("SSO_HANDOFF_INVALID", 400);
}

/** One-time handoff -> eligible account (re-checked now, not at callback time). */
async function exchange(code) {
  assertHandoffCode(code);
  const row = await deps.model.consumeHandoff(sha256(code));
  if (!row) throw new SsoError("SSO_HANDOFF_INVALID", 400);
  const settings = await deps.model.getEnabledSettings(row.company_id);
  if (!settings || !isUsable(settings)) throw new SsoError("SSO_NOT_AVAILABLE", 404);
  return assertEligible(row.user_id, row.company_id);
}

module.exports = {
  GOOGLE_ISSUER,
  GUID,
  SsoError,
  assertEligible,
  assertHandoffCode,
  buildAuthorization,
  discover,
  exchange,
  exchangeCode,
  handleCallback,
  isUsable,
  linkIdentity,
  microsoftIssuer,
  parseEmail,
  randomToken,
  safeEqualHex,
  sha256,
  startLogin,
  verifyIdentity,
  _deps: deps,
  _oidcCache: oidcCache,
};
