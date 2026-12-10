// HTTP layer for personal Gmail sign-in. Rules live in services/sso/personalGoogleService.js.
// Every endpoint answers 404 while SSO_PERSONAL_GOOGLE_ENABLED is not "true".
const { getDefaultService } = require("../services/sso/personalGoogleService");
const { SsoError } = require("../services/sso/ssoService");
const { getSsoEnv } = require("../services/sso/ssoConfig");
const { parseCookies } = require("../../../utils/authSession");
const { MESSAGES: COMPANY_SSO_MESSAGES } = require("./ssoController");

// Separate from the company SSO cookie so the two flows never collide.
const TX_COOKIE = "rp_sso_pg_tx";

const MESSAGES = {
  ...COMPANY_SSO_MESSAGES,
  SSO_PERSONAL_GOOGLE_DISABLED: "Gmail sign-in is not available.",
  SSO_PERSONAL_NOT_LINKED: "This Gmail account isn't linked to a Reward Planners employee account. Log in with OTP first and link it.",
  SSO_PERSONAL_NOT_GMAIL: "Please choose a personal Gmail account.",
  SSO_PERSONAL_WORKSPACE_ACCOUNT: "This is a company Google account. Please use your company sign-in.",
  SSO_LINK_INVALID: "Your Gmail linking request expired. Log in with OTP again to link Gmail.",
  SSO_LINK_ORIGIN_INVALID: "Invalid Gmail linking request.",
  SSO_LINK_OTP_REQUIRED: "Verify with a one-time password to link Gmail.",
};

function errorBody(code) {
  return { success: false, code, message: MESSAGES[code] || MESSAGES.SSO_TOKEN_INVALID };
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: getSsoEnv().secureCookies,
    sameSite: "lax",
    path: "/",
    ...(maxAge ? { maxAge } : {}),
  };
}

// The link start is a top-level form POST from the employee web app. Require
// that it came from that app, so another site cannot push a victim's browser
// through someone else's link token.
function isFromFrontend(req) {
  let expected;
  try {
    expected = new URL(getSsoEnv().frontendUrl).origin;
  } catch {
    return false;
  }
  const origin = req.get?.("origin");
  if (origin) return origin === expected;
  const referer = req.get?.("referer");
  if (!referer) return false;
  try {
    return new URL(referer).origin === expected;
  } catch {
    return false;
  }
}

function createPersonalGoogleController(service = getDefaultService()) {
  function notEnabled(res) {
    return res.status(404).json(errorBody("SSO_PERSONAL_GOOGLE_DISABLED"));
  }

  function redirectToFrontend(res, pathAndQuery) {
    const { frontendUrl } = getSsoEnv();
    if (!frontendUrl) return res.status(503).json(errorBody("SSO_NOT_CONFIGURED"));
    return res.redirect(303, `${frontendUrl}${pathAndQuery}`);
  }

  const loginError = (res, code) => redirectToFrontend(res, `/login?sso_error=${encodeURIComponent(code)}`);
  const linkResult = (res, code) =>
    redirectToFrontend(
      res,
      code
        ? `/sso/personal-google/linked?status=error&sso_error=${encodeURIComponent(code)}`
        : "/sso/personal-google/linked?status=success",
    );

  return {
    // GET /v1/auth/sso/personal-google/config -> lets the web app decide whether to show the button.
    config(req, res) {
      return res.json({ success: true, data: { enabled: service.enabled() } });
    },

    // POST /v1/auth/sso/personal-google/link/start  (form or JSON: link_token)
    async linkStart(req, res) {
      if (!service.enabled()) return notEnabled(res);
      res.set("Cache-Control", "no-store");
      if (!isFromFrontend(req)) return linkResult(res, "SSO_LINK_ORIGIN_INVALID");
      try {
        const { authorizationUrl, browserToken } = await service.startLink({
          linkToken: req.body?.link_token,
        });
        res.cookie(TX_COOKIE, browserToken, cookieOptions(10 * 60 * 1000));
        return res.redirect(303, authorizationUrl);
      } catch (error) {
        const code = error instanceof SsoError ? error.code : "SSO_PROVIDER_UNAVAILABLE";
        if (!(error instanceof SsoError)) console.error("Personal Google link start error:", error.code || error.message);
        return linkResult(res, code);
      }
    },

    // GET /v1/auth/sso/personal-google/start  (top-level navigation)
    async start(req, res) {
      if (!service.enabled()) return notEnabled(res);
      res.set("Cache-Control", "no-store");
      try {
        const { authorizationUrl, browserToken } = await service.startLogin();
        res.cookie(TX_COOKIE, browserToken, cookieOptions(10 * 60 * 1000));
        return res.redirect(303, authorizationUrl);
      } catch (error) {
        const code = error instanceof SsoError ? error.code : "SSO_PROVIDER_UNAVAILABLE";
        if (!(error instanceof SsoError)) console.error("Personal Google start error:", error.code || error.message);
        return loginError(res, code);
      }
    },

    // GET /v1/auth/sso/personal-google/callback
    async callback(req, res) {
      if (!service.enabled()) return notEnabled(res);
      const browserToken = parseCookies(req)[TX_COOKIE] || "";
      res.clearCookie(TX_COOKIE, cookieOptions());
      res.set("Cache-Control", "no-store");
      res.set("Referrer-Policy", "no-referrer");
      try {
        const result = await service.handleCallback({ query: req.query || {}, browserToken });
        if (result.purpose === "link") return linkResult(res, null);
        // Fragment: never sent to servers or leaked via Referer.
        return redirectToFrontend(
          res,
          `/sso/callback#code=${encodeURIComponent(result.handoffCode)}&flow=personal-google`,
        );
      } catch (error) {
        const code = error instanceof SsoError ? error.code : "SSO_TOKEN_INVALID";
        if (!(error instanceof SsoError)) console.error("Personal Google callback error:", error.code || error.message);
        return error.purpose === "link" ? linkResult(res, code) : loginError(res, code);
      }
    },

    // POST /v1/auth/sso/personal-google/exchange { code } -> same body as POST /v1/auth/login
    async exchange(req, res) {
      if (!service.enabled()) return notEnabled(res);
      try {
        const body = await service.exchange({ code: req.body?.code, req, res });
        res.set("Cache-Control", "no-store");
        return res.json(body);
      } catch (error) {
        if (error instanceof SsoError) return res.status(error.status).json(errorBody(error.code));
        console.error("Personal Google exchange error:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Server error" });
      }
    },
  };
}

module.exports = createPersonalGoogleController();
module.exports.createPersonalGoogleController = createPersonalGoogleController;
module.exports.MESSAGES = MESSAGES;
module.exports.TX_COOKIE = TX_COOKIE;
