// Company SSO administration rules: provider settings and email-domain
// ownership. Used by controllers/companySsoController.js.
const crypto = require("crypto");
const dns = require("dns").promises;
const cfg = require("../utils/ssoConfig");
const ssoModel = require("../models/ssoModel");
const { SsoError, GUID } = require("./ssoService");

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const TXT_PREFIX = "rewardplanners-sso-verification=";
// Consumer mailbox domains can never prove company ownership.
const CONSUMER_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "yahoo.com", "yahoo.co.in", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com",
  "rediffmail.com", "zoho.com", "gmx.com", "yandex.com",
]);
const MICROSOFT_RESERVED_TENANTS = new Set(["common", "organizations", "consumers"]);

const deps = { model: ssoModel, resolveTxt: (domain) => dns.resolveTxt(domain) };

function parsePositiveId(value, code) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new SsoError(code, 400);
  return id;
}

function parseBoolean(value) {
  if (value === true || value === 1 || value === "1" || value === "true") return true;
  if (value === false || value === 0 || value === "0" || value === "false") return false;
  throw new SsoError("SSO_SETTINGS_INVALID", 400);
}

function normalizeDomain(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/\.$/, "");
}

async function assertCompany(companyId) {
  const id = parsePositiveId(companyId, "SSO_COMPANY_INVALID");
  if (!(await deps.model.companyExists(id))) throw new SsoError("SSO_COMPANY_NOT_FOUND", 404);
  return id;
}

/** admin: every company. rm: only companies assigned in rm_company_assignments. */
async function canManageCompany(user, companyId) {
  if (user?.role === "admin") return true;
  if (user?.role === "rm") return deps.model.isRmAssignedToCompany(user.user_id, companyId);
  return false;
}

function dnsRecord(domain) {
  return { type: "TXT", host: domain.domain, value: `${TXT_PREFIX}${domain.verification_token}` };
}

async function getOverview(companyId) {
  const id = await assertCompany(companyId);
  const [settings, domains] = await Promise.all([deps.model.getSettings(id), deps.model.listDomains(id)]);
  const conflicts = await deps.model.findOtherCompaniesWithDomain(id, domains.map((row) => row.domain));
  return {
    settings: settings
      ? {
          provider: settings.provider,
          enabled: Number(settings.enabled) === 1,
          microsoft_tenant_id: settings.microsoft_tenant_id,
          updated_at: settings.updated_at,
        }
      : null,
    domains: domains.map((row) => ({
      id: row.id,
      domain: row.domain,
      verified: Boolean(row.verified_at),
      verified_at: row.verified_at,
      verification_method: row.verification_method,
      dns_record: dnsRecord(row),
    })),
    domain_conflicts: conflicts.map((row) => ({
      domain: row.domain,
      company_id: row.company_id,
      company_name: row.company_name,
      verified: Boolean(row.verified_at),
    })),
    providers: {
      google: { configured: cfg.isProviderConfigured("google") },
      microsoft: { configured: cfg.isProviderConfigured("microsoft") },
    },
    callback_urls: cfg.callbackUrls(),
  };
}

async function saveSettings(companyId, body = {}, actor) {
  const id = await assertCompany(companyId);
  const provider = body.provider;
  if (!cfg.PROVIDERS.includes(provider)) throw new SsoError("SSO_SETTINGS_INVALID", 400);
  const enabled = parseBoolean(body.enabled ?? false);

  let tenantId = null;
  if (provider === "microsoft") {
    tenantId = typeof body.microsoft_tenant_id === "string" ? body.microsoft_tenant_id.trim().toLowerCase() : "";
    // A tenant GUID pins sign-in to that one directory; multi-tenant aliases are refused.
    if (MICROSOFT_RESERVED_TENANTS.has(tenantId) || !GUID.test(tenantId)) throw new SsoError("SSO_TENANT_INVALID", 400);
  }

  if (enabled) {
    if (!cfg.isProviderConfigured(provider)) throw new SsoError("SSO_PROVIDER_NOT_CONFIGURED", 409);
    if ((await deps.model.countVerifiedDomains(id)) < 1) throw new SsoError("SSO_DOMAIN_REQUIRED", 409);
  }

  await deps.model.upsertSettings({ companyId: id, provider, enabled, microsoftTenantId: tenantId, updatedBy: actor?.user_id });
  return getOverview(id);
}

async function addDomain(companyId, rawDomain, actor) {
  const id = await assertCompany(companyId);
  const domain = normalizeDomain(rawDomain);
  if (!DOMAIN.test(domain)) throw new SsoError("SSO_DOMAIN_INVALID", 400);
  if (CONSUMER_DOMAINS.has(domain)) throw new SsoError("SSO_DOMAIN_NOT_ALLOWED", 400);
  try {
    await deps.model.addDomain({
      companyId: id,
      domain,
      verificationToken: crypto.randomBytes(24).toString("hex"),
      createdBy: actor?.user_id,
    });
  } catch (error) {
    if (error?.code === "ER_DUP_ENTRY") throw new SsoError("SSO_DOMAIN_EXISTS", 409);
    throw error;
  }
  return getOverview(id);
}

async function verifyDomain(companyId, domainId, method, actor) {
  const id = await assertCompany(companyId);
  const recordId = parsePositiveId(domainId, "SSO_DOMAIN_NOT_FOUND");
  const domain = await deps.model.getDomain(id, recordId);
  if (!domain) throw new SsoError("SSO_DOMAIN_NOT_FOUND", 404);
  if (domain.verified_at) return getOverview(id);

  if (method === "manual") {
    // Manual confirmation is a Reward Planners admin decision only.
    if (actor?.role !== "admin") throw new SsoError("SSO_MANUAL_VERIFY_FORBIDDEN", 403);
  } else if (method === "dns") {
    let records;
    try {
      records = await deps.resolveTxt(domain.domain);
    } catch (error) {
      if (["ENOTFOUND", "ENODATA", "NXDOMAIN"].includes(error?.code)) throw new SsoError("SSO_DOMAIN_DNS_NOT_FOUND", 409);
      throw new SsoError("SSO_DNS_UNAVAILABLE", 503);
    }
    const expected = `${TXT_PREFIX}${domain.verification_token}`;
    const found = records.some((chunks) => chunks.join("").trim() === expected);
    if (!found) throw new SsoError("SSO_DOMAIN_DNS_NOT_FOUND", 409);
  } else {
    throw new SsoError("SSO_VERIFY_METHOD_INVALID", 400);
  }

  await deps.model.markDomainVerified({ companyId: id, domainId: recordId, method, verifiedBy: actor?.user_id });
  return getOverview(id);
}

async function deleteDomain(companyId, domainId, actor) {
  const id = await assertCompany(companyId);
  const recordId = parsePositiveId(domainId, "SSO_DOMAIN_NOT_FOUND");
  const conn = await deps.model.getConnection();
  let ssoDisabled = false;
  try {
    await conn.beginTransaction();
    const domain = await deps.model.getDomain(id, recordId, conn);
    if (!domain) throw new SsoError("SSO_DOMAIN_NOT_FOUND", 404);
    await deps.model.deleteDomain(id, recordId, conn);
    // SSO cannot stay enabled without a verified domain to accept.
    if ((await deps.model.countVerifiedDomains(id, conn)) === 0) {
      await deps.model.disableSettings(id, actor?.user_id, conn);
      ssoDisabled = true;
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { ...(await getOverview(id)), sso_disabled: ssoDisabled };
}

module.exports = {
  CONSUMER_DOMAINS,
  TXT_PREFIX,
  addDomain,
  canManageCompany,
  deleteDomain,
  getOverview,
  saveSettings,
  verifyDomain,
  _deps: deps,
};
