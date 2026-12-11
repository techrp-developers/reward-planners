// Company SSO administration (dashboard). Routes: routes/companyRoute.js,
// behind authenticateToken + authorizeRoles("admin", "rm") + authorizeCompany.
const adminService = require("../app/common/services/companySsoAdminService");
const { SsoError } = require("../app/common/services/ssoService");

const MESSAGES = {
  SSO_COMPANY_INVALID: "Invalid company id.",
  SSO_COMPANY_NOT_FOUND: "Company not found.",
  SSO_COMPANY_FORBIDDEN: "You do not have access to this company.",
  SSO_SETTINGS_INVALID: "Choose google or microsoft and a valid enabled value.",
  SSO_TENANT_INVALID: "Microsoft sign-in needs the directory (tenant) ID GUID; common, organizations and consumers are not allowed.",
  SSO_PROVIDER_NOT_CONFIGURED: "This provider is not configured on the server.",
  SSO_DOMAIN_REQUIRED: "Verify at least one email domain before enabling SSO.",
  SSO_DOMAIN_INVALID: "Enter a valid domain such as example.com.",
  SSO_DOMAIN_NOT_ALLOWED: "Public email domains cannot be used for company SSO.",
  SSO_DOMAIN_EXISTS: "This domain is already added for this company.",
  SSO_DOMAIN_NOT_FOUND: "Domain not found.",
  SSO_DOMAIN_DNS_NOT_FOUND: "The verification TXT record was not found. DNS changes can take time to appear.",
  SSO_DNS_UNAVAILABLE: "DNS lookup failed. Please try again.",
  SSO_MANUAL_VERIFY_FORBIDDEN: "Only a Reward Planners admin can confirm a domain manually.",
  SSO_VERIFY_METHOD_INVALID: "Use method dns or manual.",
};

function sendError(res, error) {
  if (error instanceof SsoError) {
    return res.status(error.status).json({ success: false, code: error.code, message: MESSAGES[error.code] || error.code });
  }
  console.error("[SSO admin] unexpected error:", error?.code || error?.name || "error");
  return res.status(500).json({ success: false, message: "Server error" });
}

const companySsoController = {
  async authorizeCompany(req, res, next) {
    try {
      const companyId = Number(req.params.id);
      if (!Number.isSafeInteger(companyId) || companyId <= 0) throw new SsoError("SSO_COMPANY_INVALID", 400);
      if (!(await adminService.canManageCompany(req.user, companyId))) throw new SsoError("SSO_COMPANY_FORBIDDEN", 403);
      return next();
    } catch (error) {
      return sendError(res, error);
    }
  },

  async get(req, res) {
    try {
      return res.json({ success: true, data: await adminService.getOverview(req.params.id) });
    } catch (error) {
      return sendError(res, error);
    }
  },

  async update(req, res) {
    try {
      return res.json({ success: true, data: await adminService.saveSettings(req.params.id, req.body, req.user) });
    } catch (error) {
      return sendError(res, error);
    }
  },

  async addDomain(req, res) {
    try {
      return res.status(201).json({ success: true, data: await adminService.addDomain(req.params.id, req.body?.domain, req.user) });
    } catch (error) {
      return sendError(res, error);
    }
  },

  async verifyDomain(req, res) {
    try {
      const data = await adminService.verifyDomain(req.params.id, req.params.domainId, req.body?.method, req.user);
      return res.json({ success: true, data });
    } catch (error) {
      return sendError(res, error);
    }
  },

  async deleteDomain(req, res) {
    try {
      return res.json({ success: true, data: await adminService.deleteDomain(req.params.id, req.params.domainId, req.user) });
    } catch (error) {
      return sendError(res, error);
    }
  },
};

module.exports = companySsoController;
