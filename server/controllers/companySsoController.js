// Admin management of company-level SSO settings and verified domains.
// Mounted under /company/:id/sso (and /api/crm/company/:id/sso), admin only.
const crypto = require("crypto");
const dns = require("dns").promises;
const ssoModel = require("../app/common/models/ssoModel");
const { PROVIDERS, getSsoEnv, isProviderConfigured } = require("../app/common/services/sso/ssoConfig");
const { normalizeDomain, GUID_RE } = require("../app/common/services/sso/ssoService");

const TXT_PREFIX = "rewardplanners-sso-verification=";

function createCompanySsoController({ model = ssoModel, resolveTxt = (d) => dns.resolveTxt(d), env = process.env } = {}) {
  function companyIdOf(req) {
    const id = Number(req.params.id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  async function loadCompany(req, res) {
    const companyId = companyIdOf(req);
    if (!companyId || !(await model.companyExists(companyId))) {
      res.status(404).json({ success: false, message: "Company not found" });
      return null;
    }
    return companyId;
  }

  function presentDomain(row) {
    return {
      id: row.id,
      domain: row.domain,
      verified: Boolean(row.verified_at),
      verified_at: row.verified_at,
      verification_method: row.verification_method || null,
      dns_record: { type: "TXT", host: row.domain, value: `${TXT_PREFIX}${row.verification_token}` },
    };
  }

  async function snapshot(companyId) {
    const [settings, domains] = await Promise.all([model.getSettings(companyId), model.listDomains(companyId)]);
    const conflicts = [];
    for (const row of domains.filter((d) => d.verified_at)) {
      const others = await model.findOtherCompaniesWithDomain(companyId, row.domain);
      if (others.length) conflicts.push({ domain: row.domain, companies: others });
    }
    const ssoEnv = getSsoEnv(env);
    return {
      settings: settings
        ? {
            provider: settings.provider,
            enabled: Boolean(settings.enabled),
            microsoft_tenant_id: settings.microsoft_tenant_id || null,
            updated_at: settings.updated_at,
          }
        : { provider: null, enabled: false, microsoft_tenant_id: null },
      domains: domains.map(presentDomain),
      // Shared domains are allowed; employees are asked to choose their company at login.
      domain_conflicts: conflicts,
      providers: PROVIDERS.map((provider) => ({
        provider,
        configured: isProviderConfigured(provider, env),
        callback_url: ssoEnv.providers[provider].callbackUrl || null,
      })),
    };
  }

  return {
    async get(req, res) {
      try {
        const companyId = await loadCompany(req, res);
        if (!companyId) return undefined;
        return res.json({ success: true, data: await snapshot(companyId) });
      } catch (error) {
        console.error("Get company SSO:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to load SSO settings." });
      }
    },

    async save(req, res) {
      try {
        const companyId = await loadCompany(req, res);
        if (!companyId) return undefined;

        const provider = String(req.body?.provider || "").trim().toLowerCase();
        const enabled = req.body?.enabled === true || req.body?.enabled === 1 || req.body?.enabled === "1" || req.body?.enabled === "true";
        const tenantRaw = String(req.body?.microsoft_tenant_id || "").trim().toLowerCase();

        if (!PROVIDERS.includes(provider)) {
          return res.status(400).json({ success: false, message: "provider must be google or microsoft." });
        }
        if (provider === "microsoft" && !GUID_RE.test(tenantRaw)) {
          return res.status(400).json({
            success: false,
            message: "microsoft_tenant_id must be the Entra directory (tenant) ID GUID, not 'common' or a domain name.",
          });
        }
        if (enabled) {
          if (!isProviderConfigured(provider, env)) {
            return res.status(409).json({ success: false, message: `The ${provider} SSO client is not configured on the server.` });
          }
          if ((await model.countVerifiedDomains(companyId)) === 0) {
            return res.status(409).json({ success: false, message: "Verify at least one email domain before enabling SSO." });
          }
        }

        await model.upsertSettings({
          companyId,
          provider,
          enabled,
          microsoftTenantId: provider === "microsoft" ? tenantRaw : null,
          updatedBy: req.user?.user_id || null,
        });
        return res.json({ success: true, data: await snapshot(companyId) });
      } catch (error) {
        console.error("Save company SSO:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to save SSO settings." });
      }
    },

    async addDomain(req, res) {
      try {
        const companyId = await loadCompany(req, res);
        if (!companyId) return undefined;
        const domain = normalizeDomain(req.body?.domain);
        if (!domain) return res.status(400).json({ success: false, message: "Enter a valid domain, e.g. example.com." });
        try {
          await model.addDomain(companyId, domain, crypto.randomBytes(24).toString("base64url"));
        } catch (error) {
          if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ success: false, message: "This domain is already listed for the company." });
          }
          throw error;
        }
        return res.status(201).json({ success: true, data: await snapshot(companyId) });
      } catch (error) {
        console.error("Add SSO domain:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to add domain." });
      }
    },

    async verifyDomain(req, res) {
      try {
        const companyId = await loadCompany(req, res);
        if (!companyId) return undefined;
        const row = await model.getDomain(companyId, Number(req.params.domainId));
        if (!row) return res.status(404).json({ success: false, message: "Domain not found" });

        const method = req.body?.method === "manual" ? "manual" : "dns";
        if (method === "dns") {
          let records = [];
          try {
            records = (await resolveTxt(row.domain)).map((chunks) => chunks.join(""));
          } catch (error) {
            records = [];
          }
          if (!records.includes(`${TXT_PREFIX}${row.verification_token}`)) {
            return res.status(422).json({
              success: false,
              message: "Verification TXT record not found yet. DNS changes can take time to propagate.",
              data: { dns_record: presentDomain(row).dns_record },
            });
          }
        }
        // Manual verification is for RP admins who confirmed ownership out of band.
        await model.markDomainVerified(companyId, row.id, method, req.user?.user_id || null);
        return res.json({ success: true, data: await snapshot(companyId) });
      } catch (error) {
        console.error("Verify SSO domain:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to verify domain." });
      }
    },

    async deleteDomain(req, res) {
      try {
        const companyId = await loadCompany(req, res);
        if (!companyId) return undefined;
        const removed = await model.deleteDomain(companyId, Number(req.params.domainId));
        if (!removed) return res.status(404).json({ success: false, message: "Domain not found" });
        const current = await model.getSettings(companyId);
        if (current?.enabled && (await model.countVerifiedDomains(companyId)) === 0) {
          await model.upsertSettings({
            companyId,
            provider: current.provider,
            enabled: false,
            microsoftTenantId: current.microsoft_tenant_id,
            updatedBy: req.user?.user_id || null,
          });
        }
        return res.json({ success: true, data: await snapshot(companyId) });
      } catch (error) {
        console.error("Delete SSO domain:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to remove domain." });
      }
    },
  };
}

module.exports = createCompanySsoController();
module.exports.createCompanySsoController = createCompanySsoController;
module.exports.TXT_PREFIX = TXT_PREFIX;
