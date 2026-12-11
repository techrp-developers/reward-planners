// Company SSO HTTP layer: reads requests, sets the rp_sso_tx cookie, redirects
// or returns JSON, and maps errors to codes. Rules live in ssoService.
const cfg = require("../utils/ssoConfig");
const ssoService = require("../services/ssoService");
const { completeEmployeeLogin } = require("../utils/employeeLoginCompletion");
const { parseCookies } = require("../../../utils/authSession");

const MESSAGES = {
  SSO_EMAIL_INVALID: "Enter a valid work email address.",
  SSO_COMPANY_INVALID: "The selected company is not valid.",
  SSO_NOT_AVAILABLE: "Single sign-on is not available for this account.",
  SSO_DOMAIN_AMBIGUOUS: "Several companies use this email domain. Choose your company to continue.",
  SSO_PROVIDER_DENIED: "Sign-in was cancelled or denied by your identity provider.",
  SSO_PROVIDER_UNAVAILABLE: "Your identity provider is not reachable right now. Please try again.",
  SSO_STATE_INVALID: "This sign-in attempt has expired or was started in another browser. Please start again.",
  SSO_TOKEN_INVALID: "Your identity provider's response could not be verified. Please start again.",
  SSO_EMAIL_NOT_VERIFIED: "Your identity provider has not verified this email address.",
  SSO_WRONG_ORGANIZATION: "Sign in with your company account.",
  SSO_WRONG_COMPANY: "This account belongs to a different company.",
  SSO_ACCOUNT_NOT_FOUND: "No employee account matches this sign-in. Please contact your HR.",
  SSO_ACCOUNT_AMBIGUOUS: "More than one employee record matches this account. Please contact your HR.",
  SSO_ACCOUNT_NOT_ACTIVATED: "Activate your account with the one-time code first, then use single sign-on.",
  SSO_ACCOUNT_INACTIVE: "User inactive. Please contact your HR.",
  SSO_IDENTITY_CONFLICT: "This account is already linked to a different sign-in identity. Please contact support.",
  SSO_HANDOFF_INVALID: "This sign-in link has expired or was already used. Please sign in again.",
  SSO_FRONTEND_NOT_CONFIGURED: "Single sign-on is not configured on this server.",
  SSO_SERVER_ERROR: "Unable to complete sign-in. Please try again.",
};

function errorCode(error) {
  if (error instanceof ssoService.SsoError) return error.code;
  console.error("[SSO] unexpected error:", error?.code || error?.name || "error");
  return "SSO_SERVER_ERROR";
}

function sendError(res, error, messages = MESSAGES) {
  const code = errorCode(error);
  const status = error instanceof ssoService.SsoError ? error.status : 500;
  return res.status(status).json({ success: false, code, message: messages[code] || MESSAGES.SSO_SERVER_ERROR });
}

function cookieOptions(maxAgeMs) {
  return {
    httpOnly: true,
    secure: cfg.secureCookies(),
    sameSite: "lax",
    path: cfg.cookiePath(),
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}

function setTransactionCookie(res, name, value) {
  res.cookie(name, value, cookieOptions(cfg.TTL_SECONDS.transaction * 1000));
}

function clearTransactionCookie(res, name) {
  res.clearCookie(name, cookieOptions());
}

function readCookie(req, name) {
  try {
    return parseCookies(req)[name] || "";
  } catch {
    return "";
  }
}

/** Browser redirect to the employee web app; JSON 503 if it is not configured. */
function redirectToFrontend(res, pathname, options) {
  const url = cfg.frontendRedirect(pathname, options);
  if (!url) {
    return res.status(503).json({ success: false, code: "SSO_FRONTEND_NOT_CONFIGURED", message: MESSAGES.SSO_FRONTEND_NOT_CONFIGURED });
  }
  // The handoff code travels in the fragment; never leak the URL in Referer.
  res.set("Referrer-Policy", "no-referrer");
  return res.redirect(303, url);
}

function redirectLoginError(res, error) {
  return redirectToFrontend(res, "/login", { query: { sso_error: errorCode(error) } });
}

const ssoController = {
  async discover(req, res) {
    try {
      const result = await ssoService.discover(req.body?.email);
      return res.json({ success: true, ...result });
    } catch (error) {
      return sendError(res, error);
    }
  },

  async start(req, res) {
    try {
      const { redirectUrl, browserToken } = await ssoService.startLogin({
        email: req.query.email,
        companyId: req.query.company_id,
      });
      setTransactionCookie(res, cfg.COOKIES.company, browserToken);
      return res.redirect(303, redirectUrl);
    } catch (error) {
      return redirectLoginError(res, error);
    }
  },

  async callback(req, res) {
    const browserToken = readCookie(req, cfg.COOKIES.company);
    clearTransactionCookie(res, cfg.COOKIES.company);
    try {
      const { handoffCode } = await ssoService.handleCallback({
        provider: req.params.provider,
        query: req.query,
        browserToken,
      });
      return redirectToFrontend(res, "/sso/callback", { fragment: { code: handoffCode } });
    } catch (error) {
      return redirectLoginError(res, error);
    }
  },

  async exchange(req, res) {
    try {
      const account = await ssoService.exchange(req.body?.code);
      const body = await completeEmployeeLogin({ userId: account.userId, employee: account.employee, req, res });
      return res.json(body);
    } catch (error) {
      return sendError(res, error);
    }
  },
};

module.exports = ssoController;
module.exports.MESSAGES = MESSAGES;
module.exports.helpers = {
  clearTransactionCookie,
  errorCode,
  readCookie,
  redirectToFrontend,
  sendError,
  setTransactionCookie,
};
