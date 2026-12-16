// Test doubles for SSO. The fake identity provider stands in for
// openid-client: it remembers each authorization request and, like the real
// library, rejects a code exchange whose state, nonce or PKCE (S256) verifier
// does not match. Nothing here talks to Google, Microsoft or a database.
const crypto = require("node:crypto");

const rand = () => crypto.randomBytes(32).toString("base64url");
const s256 = (value) => crypto.createHash("sha256").update(value).digest("base64url");

function oidcError(code, message) {
  return Object.assign(new Error(message), { name: "ClientError", code });
}

function createFakeOidc() {
  const calls = { discovery: [], authorize: [], grants: [] };
  const issued = new Map();
  const oidc = {
    ClientSecretPost: () => ({ kind: "client_secret_post" }),
    async discovery(url, clientId) {
      calls.discovery.push(url.href);
      return { issuer: url.href, clientId };
    },
    randomState: rand,
    randomNonce: rand,
    randomPKCECodeVerifier: rand,
    async calculatePKCECodeChallenge(verifier) {
      return s256(verifier);
    },
    buildAuthorizationUrl(config, params) {
      const url = new URL(`${config.issuer.replace(/\/$/, "")}/authorize`);
      url.searchParams.set("client_id", config.clientId);
      url.searchParams.set("response_type", "code");
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      calls.authorize.push(url.toString());
      return url;
    },
    async authorizationCodeGrant(config, currentUrl, checks) {
      calls.grants.push({ issuer: config.issuer, url: currentUrl.toString(), checks });
      const code = currentUrl.searchParams.get("code");
      const entry = issued.get(code);
      if (!entry) throw Object.assign(new Error("invalid_grant"), { name: "ResponseBodyError", code: "OAUTH_RESPONSE_BODY_ERROR" });
      issued.delete(code);
      if (currentUrl.searchParams.get("state") !== checks.expectedState) throw oidcError("OAUTH_INVALID_RESPONSE", "state mismatch");
      if (entry.challenge !== s256(checks.pkceCodeVerifier) || entry.method !== "S256") throw oidcError("OAUTH_RESPONSE_BODY_ERROR", "PKCE failed");
      if (entry.redirectUri !== `${currentUrl.origin}${currentUrl.pathname}`) throw oidcError("OAUTH_RESPONSE_BODY_ERROR", "redirect_uri mismatch");
      const claims = { nonce: entry.nonce, ...entry.claims };
      if (claims.nonce !== checks.expectedNonce) throw oidcError("OAUTH_JWT_CLAIM_COMPARISON_FAILED", 'unexpected ID Token "nonce"');
      return { access_token: "provider-access-token", claims: () => claims };
    },
  };

  /** The user approves at the provider: returns the callback query. */
  function approve(authorizationUrl, claims, { nonce } = {}) {
    const url = new URL(authorizationUrl);
    const code = rand();
    issued.set(code, {
      challenge: url.searchParams.get("code_challenge"),
      method: url.searchParams.get("code_challenge_method"),
      nonce: nonce ?? url.searchParams.get("nonce"),
      redirectUri: url.searchParams.get("redirect_uri"),
      claims,
    });
    return { code, state: url.searchParams.get("state") };
  }

  return { oidc, calls, approve };
}

/* ----------------------------- Clock ----------------------------- */

function createClock(start = Date.UTC(2026, 11, 11, 10, 0, 0)) {
  return {
    now: start,
    advance(seconds) {
      this.now += seconds * 1000;
    },
  };
}

function dupEntry() {
  return Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" });
}

/* -------------------------- Directory seed ------------------------ */

function createDirectory() {
  return {
    companies: [
      { company_id: 10, company_name: "Acme", status: 1 },
      { company_id: 20, company_name: "Beta", status: 1 },
      { company_id: 30, company_name: "Contoso", status: 1 },
    ],
    employees: [
      { id: 101, company_id: 10, email: "asha@acme.test", status: 1, name: "Asha", contact: "9000000001" },
      { id: 102, company_id: 10, email: "ravi@acme.test", status: 0, name: "Ravi", contact: "9000000002" },
      { id: 103, company_id: 10, email: "new@acme.test", status: 1, name: "New", contact: null },
      { id: 201, company_id: 20, email: "bo@acme.test", status: 1, name: "Bo", contact: null },
      { id: 301, company_id: 30, email: "mia@contoso.test", status: 1, name: "Mia", contact: null },
    ],
    customers: [
      { user_id: 1001, company_user_id: 101, status: 1, is_verified: 1 },
      { user_id: 1002, company_user_id: 102, status: 1, is_verified: 1 },
      { user_id: 2001, company_user_id: 201, status: 1, is_verified: 1 },
      { user_id: 3001, company_user_id: 301, status: 1, is_verified: 1 },
    ],
  };
}

function customerWithEmployment(dir, userId) {
  const customer = dir.customers.find((row) => row.user_id === Number(userId));
  if (!customer) return null;
  const employee = dir.employees.find((row) => row.id === customer.company_user_id);
  const company = employee && dir.companies.find((row) => row.company_id === employee.company_id);
  return {
    user_id: customer.user_id,
    customer_status: customer.status,
    is_verified: customer.is_verified,
    employee_id: customer.company_user_id ?? null,
    company_id: employee?.company_id ?? null,
    employment_status: employee?.status ?? null,
    name: employee?.name ?? null,
    email: employee?.email ?? null,
    phone: employee?.contact ?? null,
    company_status: company?.status ?? null,
  };
}

/* --------------------------- ssoModel fake ------------------------- */

function createFakeSsoModel({ clock = createClock(), dir = createDirectory() } = {}) {
  const db = { settings: new Map(), domains: [], identities: [], transactions: [], rmAssignments: [] };
  let seq = 0;
  const live = (row, consumedKey, expiresKey) => row && !row[consumedKey] && row[expiresKey] > clock.now;
  const model = {
    db,
    dir,
    clock,
    async findEnabledCompaniesByDomain(domain) {
      return db.domains
        .filter((row) => row.domain === domain && row.verified_at)
        .map((row) => ({ row, settings: db.settings.get(row.company_id), company: dir.companies.find((c) => c.company_id === row.company_id) }))
        .filter(({ settings, company }) => settings?.enabled && company?.status === 1)
        .map(({ settings, company }) => ({ company_id: company.company_id, provider: settings.provider, microsoft_tenant_id: settings.microsoft_tenant_id, company_name: company.company_name }));
    },
    async getEnabledSettings(companyId) {
      const settings = db.settings.get(Number(companyId));
      const company = dir.companies.find((c) => c.company_id === Number(companyId));
      return settings?.enabled && company?.status === 1 ? { company_id: Number(companyId), ...settings } : null;
    },
    async getVerifiedDomains(companyId) {
      return db.domains.filter((row) => row.company_id === Number(companyId) && row.verified_at).map((row) => row.domain);
    },
    async createTransaction(tx) {
      const row = { id: ++seq, state_hash: tx.stateHash, browser_hash: tx.browserHash, provider: tx.provider, company_id: tx.companyId, nonce: tx.nonce, code_verifier: tx.codeVerifier, expires: clock.now + tx.ttlSeconds * 1000 };
      db.transactions.push(row);
      return row.id;
    },
    async consumeTransaction(stateHash) {
      const row = db.transactions.find((tx) => tx.state_hash === stateHash);
      if (!live(row, "consumed", "expires")) return null;
      row.consumed = true;
      return { ...row };
    },
    async setHandoff({ transactionId, handoffHash, userId, companyId, ttlSeconds }) {
      const row = db.transactions.find((tx) => tx.id === transactionId);
      if (!row || row.handoff_hash) return false;
      Object.assign(row, { handoff_hash: handoffHash, handoff_user_id: userId, handoff_company_id: companyId, handoff_expires: clock.now + ttlSeconds * 1000 });
      return true;
    },
    async consumeHandoff(handoffHash) {
      const row = db.transactions.find((tx) => tx.handoff_hash === handoffHash);
      if (!live(row, "handoff_consumed", "handoff_expires")) return null;
      row.handoff_consumed = true;
      return { user_id: row.handoff_user_id, company_id: row.handoff_company_id };
    },
    async findIdentity(issuer, subject) {
      return db.identities.find((row) => row.issuer === issuer && row.subject === subject) || null;
    },
    async findIdentityForUser(userId, issuer) {
      return db.identities.find((row) => row.user_id === Number(userId) && row.issuer === issuer) || null;
    },
    async createIdentity(identity) {
      if (db.identities.some((row) => (row.issuer === identity.issuer && row.subject === identity.subject) || (row.user_id === identity.userId && row.issuer === identity.issuer))) throw dupEntry();
      db.identities.push({ id: ++seq, user_id: identity.userId, company_id: identity.companyId, provider: identity.provider, issuer: identity.issuer, subject: identity.subject, email: identity.email });
    },
    async touchIdentity(id) {
      const row = db.identities.find((identity) => identity.id === id);
      if (row) row.touched = (row.touched || 0) + 1;
    },
    async findEmployeesByCompanyEmail(companyId, email) {
      return dir.employees.filter((row) => row.company_id === Number(companyId) && row.email === email);
    },
    async hasActiveEmployeeElsewhere(companyId, email) {
      return dir.employees.some((row) => row.company_id !== Number(companyId) && row.email === email && row.status === 1);
    },
    async findCustomerByCompanyUserId(employeeId) {
      const row = dir.customers.find((customer) => customer.company_user_id === employeeId);
      return row ? { user_id: row.user_id } : null;
    },
    async findCustomerWithEmployment(userId) {
      return customerWithEmployment(dir, userId);
    },
    async companyExists(companyId) {
      return dir.companies.some((row) => row.company_id === Number(companyId));
    },
    async isRmAssignedToCompany(rmUserId, companyId) {
      return db.rmAssignments.some((row) => row.rm_user_id === rmUserId && row.company_id === Number(companyId));
    },
    async getSettings(companyId) {
      const row = db.settings.get(Number(companyId));
      return row ? { company_id: Number(companyId), ...row, enabled: row.enabled ? 1 : 0 } : null;
    },
    async upsertSettings({ companyId, provider, enabled, microsoftTenantId }) {
      db.settings.set(companyId, { provider, enabled: Boolean(enabled), microsoft_tenant_id: microsoftTenantId });
    },
    async listDomains(companyId) {
      return db.domains.filter((row) => row.company_id === Number(companyId));
    },
    async getDomain(companyId, domainId) {
      return db.domains.find((row) => row.company_id === Number(companyId) && row.id === Number(domainId)) || null;
    },
    async addDomain({ companyId, domain, verificationToken }) {
      if (db.domains.some((row) => row.company_id === companyId && row.domain === domain)) throw dupEntry();
      const row = { id: ++seq, company_id: companyId, domain, verification_token: verificationToken, verified_at: null, verification_method: null };
      db.domains.push(row);
      return row.id;
    },
    async markDomainVerified({ companyId, domainId, method }) {
      const row = db.domains.find((domain) => domain.company_id === companyId && domain.id === domainId);
      Object.assign(row, { verified_at: "2026-12-11 10:00:00", verification_method: method });
      return true;
    },
    async deleteDomain(companyId, domainId) {
      const index = db.domains.findIndex((row) => row.company_id === companyId && row.id === domainId);
      if (index >= 0) db.domains.splice(index, 1);
      return index >= 0;
    },
    async countVerifiedDomains(companyId) {
      return db.domains.filter((row) => row.company_id === Number(companyId) && row.verified_at).length;
    },
    async disableSettings(companyId) {
      const row = db.settings.get(companyId);
      if (row) row.enabled = false;
    },
    async findOtherCompaniesWithDomain(companyId, domains) {
      return db.domains.filter((row) => row.company_id !== companyId && domains.includes(row.domain));
    },
    async getConnection() {
      return { beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {} };
    },
    /** Test helper: an enabled company with verified domains. */
    enable(companyId, { provider = "google", tenant = null, domains = [] } = {}) {
      db.settings.set(companyId, { provider, enabled: true, microsoft_tenant_id: tenant });
      for (const domain of domains) db.domains.push({ id: ++seq, company_id: companyId, domain, verification_token: "t".repeat(48), verified_at: "2026-12-01 00:00:00" });
    },
  };
  return model;
}

/* ---------------------- personalGoogleModel fake ------------------- */

function createFakePersonalModel({ clock = createClock() } = {}) {
  const db = { links: [], transactions: [], identities: [] };
  let seq = 0;
  const live = (row, consumedKey, expiresKey) => row && !row[consumedKey] && row[expiresKey] > clock.now;
  return {
    db,
    clock,
    async revokeLinkAuthorizations(userId) {
      for (const row of db.links) if (row.user_id === userId && !row.consumed) row.consumed = true;
    },
    async createLinkAuthorization({ tokenHash, userId, companyId, employeeId, ttlSeconds }) {
      db.links.push({ token_hash: tokenHash, user_id: userId, company_id: companyId, employee_id: employeeId, expires: clock.now + ttlSeconds * 1000 });
    },
    async consumeLinkAuthorization(tokenHash) {
      const row = db.links.find((link) => link.token_hash === tokenHash);
      if (!live(row, "consumed", "expires")) return null;
      row.consumed = true;
      return { user_id: row.user_id, company_id: row.company_id, employee_id: row.employee_id };
    },
    async createTransaction(tx) {
      const row = {
        id: ++seq, state_hash: tx.stateHash, browser_hash: tx.browserHash, purpose: tx.purpose,
        link_user_id: tx.link?.userId ?? null, link_company_id: tx.link?.companyId ?? null, link_employee_id: tx.link?.employeeId ?? null,
        nonce: tx.nonce, code_verifier: tx.codeVerifier, expires: clock.now + tx.ttlSeconds * 1000,
      };
      db.transactions.push(row);
      return row.id;
    },
    async consumeTransaction(stateHash) {
      const row = db.transactions.find((tx) => tx.state_hash === stateHash);
      if (!live(row, "consumed", "expires")) return null;
      row.consumed = true;
      return { ...row };
    },
    async setHandoff({ transactionId, handoffHash, userId, companyId, employeeId, ttlSeconds }) {
      const row = db.transactions.find((tx) => tx.id === transactionId);
      if (!row || row.handoff_hash) return false;
      Object.assign(row, { handoff_hash: handoffHash, handoff_user_id: userId, handoff_company_id: companyId, handoff_employee_id: employeeId, handoff_expires: clock.now + ttlSeconds * 1000 });
      return true;
    },
    async consumeHandoff(handoffHash) {
      const row = db.transactions.find((tx) => tx.handoff_hash === handoffHash);
      if (!live(row, "handoff_consumed", "handoff_expires")) return null;
      row.handoff_consumed = true;
      return { user_id: row.handoff_user_id, company_id: row.handoff_company_id, employee_id: row.handoff_employee_id };
    },
    async findIdentityBySubject(subject) {
      return db.identities.find((row) => row.subject === subject) || null;
    },
    async findIdentityForUser(userId) {
      return db.identities.find((row) => row.user_id === Number(userId)) || null;
    },
    async createIdentity({ userId, companyId, employeeId, subject, email }) {
      if (db.identities.some((row) => row.subject === subject || row.user_id === userId)) throw dupEntry();
      db.identities.push({ id: ++seq, user_id: userId, company_id: companyId, employee_id: employeeId, subject, email });
    },
    async touchIdentity(id) {
      const row = db.identities.find((identity) => identity.id === id);
      if (row) row.touched = (row.touched || 0) + 1;
    },
  };
}

/* ------------------------------ Env ------------------------------ */

const SSO_ENV = {
  SSO_PUBLIC_API_BASE_URL: "http://localhost:5000/api/crm",
  SSO_FRONTEND_URL: "http://localhost:5173/employee-login",
  SSO_GOOGLE_CLIENT_ID: "test-google-client",
  SSO_GOOGLE_CLIENT_SECRET: "test-google-secret",
  SSO_MICROSOFT_CLIENT_ID: "test-microsoft-client",
  SSO_MICROSOFT_CLIENT_SECRET: "test-microsoft-secret",
  SSO_PERSONAL_GOOGLE_ENABLED: "true",
};

/** Sets env vars for one test and restores the previous values afterwards. */
function withEnv(t, values) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

/** Minimal Express-like response recorder. */
function createRes() {
  return {
    statusCode: 200,
    headers: {},
    cookies: [],
    cleared: [],
    body: undefined,
    redirectedTo: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    set(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    cookie(name, value, options) { this.cookies.push({ name, value, options }); return this; },
    clearCookie(name, options) { this.cleared.push({ name, options }); return this; },
    redirect(code, url) { this.statusCode = code; this.redirectedTo = url; return this; },
  };
}

/**
 * Mocked tests must not open a MySQL pool: replace config/database with a
 * stub that fails loudly if anything actually queries it.
 */
function stubDatabase() {
  const file = require.resolve("../../config/database");
  const refuse = async () => {
    throw new Error("Database access is not allowed in mocked SSO tests");
  };
  require.cache[file] = {
    id: file, filename: file, loaded: true,
    exports: { execute: refuse, query: refuse, getConnection: refuse, end: async () => {} },
  };
}

module.exports = {
  SSO_ENV,
  stubDatabase,
  createClock,
  createDirectory,
  createFakeOidc,
  createFakePersonalModel,
  createFakeSsoModel,
  createRes,
  s256,
  withEnv,
};
