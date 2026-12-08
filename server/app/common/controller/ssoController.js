// HTTP layer for employee SSO. Business rules live in services/sso/ssoService.js.
const { createSsoService, SsoError } = require("../services/sso/ssoService");
const { getSsoEnv } = require("../services/sso/ssoConfig");
const { parseCookies } = require("../../../utils/authSession");

const TX_COOKIE = "rp_sso_tx";

const MESSAGES = {
  SSO_INVALID_EMAIL: "Enter a valid work email address.",
  SSO_NOT_CONFIGURED: "Single sign-on isn't set up for this email domain. Please log in with your password.",
  SSO_DOMAIN_AMBIGUOUS: "This email domain is used by more than one company. Please choose your company.",
  SSO_COMPANY_MISMATCH: "The selected company does not use single sign-on for this email domain.",
  SSO_PROVIDER_UNAVAILABLE: "Your sign-in provider is unavailable right now. Please try again shortly.",
  SSO_PROVIDER_DENIED: "Sign-in was cancelled or denied by your organisation.",
  SSO_STATE_INVALID: "Your sign-in session expired. Please try again.",
  SSO_TOKEN_INVALID: "We couldn't verify your sign-in. Please try again.",
  SSO_EMAIL_UNVERIFIED: "Your work email is not verified with your provider.",
  SSO_EMAIL_MISSING: "Your provider did not share a work email address.",
  SSO_WRONG_ORGANIZATION: "Please sign in with your company work account.",
  SSO_WRONG_COMPANY: "This account belongs to a different company on Reward Planners.",
  SSO_EMPLOYEE_NOT_FOUND: "We couldn't find an employee account for this email. Please contact your HR.",
  SSO_EMPLOYEE_INACTIVE: "User inactive. Please contact your HR.",
  SSO_ACCOUNT_NOT_ACTIVATED: "Your Reward Planners account isn't activated yet. Please activate it first.",
  SSO_ACCOUNT_AMBIGUOUS: "More than one employee record uses this email. Please contact your HR.",
  SSO_IDENTITY_CONFLICT: "This Reward Planners account is linked to a different work identity. Please contact support.",
  SSO_HANDOFF_INVALID: "Your sign-in link expired. Please try again.",
  SSO_INVALID_REQUEST: "Invalid sign-in request.",
};

function errorBody(code, details) {
  return { success: false, code, message: MESSAGES[code] || MESSAGES.SSO_TOKEN_INVALID, ...details };
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: getSsoEnv().secureCookies,
    // Lax is required so the cookie is sent on the provider's top-level GET redirect.
    sameSite: "lax",
    path: "/",
    ...(maxAge ? { maxAge } : {}),
  };
}

function createSsoController(service = createSsoService()) {
  function handleError(res, error, fallbackLog) {
    if (error instanceof SsoError) return res.status(error.status).json(errorBody(error.code, error.details));
    console.error(fallbackLog, error.code || error.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }

  function redirectToFrontend(res, pathAndQuery) {
    const { frontendUrl } = getSsoEnv();
    if (!frontendUrl) return res.status(503).json(errorBody("SSO_NOT_CONFIGURED"));
    return res.redirect(303, `${frontendUrl}${pathAndQuery}`);
  }

  return {
    // POST /v1/auth/sso/discover { email }
    async discover(req, res) {
      try {
        const result = await service.discover(req.body?.email);
        return res.json({ success: true, data: result });
      } catch (error) {
        return handleError(res, error, "SSO discover error:");
      }
    },

    // GET /v1/auth/sso/start?email=&company_id=  (top-level navigation)
    async start(req, res) {
      try {
        const { authorizationUrl, browserToken } = await service.startLogin({
          email: req.query.email,
          companyId: req.query.company_id,
        });
        res.cookie(TX_COOKIE, browserToken, cookieOptions(10 * 60 * 1000));
        res.set("Cache-Control", "no-store");
        return res.redirect(303, authorizationUrl);
      } catch (error) {
        const code = error instanceof SsoError ? error.code : "SSO_PROVIDER_UNAVAILABLE";
        if (!(error instanceof SsoError)) console.error("SSO start error:", error.code || error.message);
        return redirectToFrontend(res, `/login?sso_error=${encodeURIComponent(code)}`);
      }
    },

    // GET /v1/auth/sso/:provider/callback
    async callback(req, res) {
      const browserToken = parseCookies(req)[TX_COOKIE] || "";
      res.clearCookie(TX_COOKIE, cookieOptions());
      res.set("Cache-Control", "no-store");
      res.set("Referrer-Policy", "no-referrer");
      try {
        const { handoffCode } = await service.handleCallback({
          provider: req.params.provider,
          query: req.query || {},
          browserToken,
        });
        // Fragment: never sent to servers or leaked via Referer.
        return redirectToFrontend(res, `/sso/callback#code=${encodeURIComponent(handoffCode)}`);
      } catch (error) {
        const code = error instanceof SsoError ? error.code : "SSO_TOKEN_INVALID";
        if (!(error instanceof SsoError)) console.error("SSO callback error:", error.code || error.message);
        return redirectToFrontend(res, `/login?sso_error=${encodeURIComponent(code)}`);
      }
    },

    // POST /v1/auth/sso/exchange { code } -> same body as POST /v1/auth/login
    async exchange(req, res) {
      try {
        const body = await service.exchange({ code: req.body?.code, req, res });
        res.set("Cache-Control", "no-store");
        return res.json(body);
      } catch (error) {
        return handleError(res, error, "SSO exchange error:");
      }
    },
  };
}

module.exports = createSsoController();
module.exports.createSsoController = createSsoController;
module.exports.MESSAGES = MESSAGES;
