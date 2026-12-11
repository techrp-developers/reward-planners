// Personal Gmail HTTP layer: the rp_sso_pg_tx cookie, redirects and error
// codes. Rules live in personalGoogleService.
const cfg = require("../utils/ssoConfig");
const personalGoogleService = require("../services/personalGoogleService");
const { completeEmployeeLogin } = require("../utils/employeeLoginCompletion");
const { MESSAGES: SSO_MESSAGES, helpers } = require("./ssoController");

const MESSAGES = {
  ...SSO_MESSAGES,
  SSO_PERSONAL_GOOGLE_DISABLED: "Personal Gmail sign-in is not available.",
  SSO_PERSONAL_NOT_LINKED: "This Gmail account is not linked to an employee account. Sign in with a one-time code and link it first.",
  SSO_PERSONAL_WORKSPACE_ACCOUNT: "Use a personal Gmail account here. Company Google accounts sign in with company SSO.",
  SSO_PERSONAL_GMAIL_REQUIRED: "Use a personal @gmail.com account.",
  SSO_LINK_INVALID: "This linking request has expired or was already used. Verify your one-time code again.",
  SSO_LINK_ORIGIN_INVALID: "This linking request did not come from the Reward Planners app.",
  SSO_LINK_OTP_REQUIRED: "Verify a one-time code to link a Gmail account.",
  SSO_LINK_UNAVAILABLE: "Gmail linking is unavailable right now.",
};

const COOKIE = cfg.COOKIES.personalGoogle;
const LINKED_PATH = "/sso/personal-google/linked";

function redirectLinkError(res, error) {
  return helpers.redirectToFrontend(res, LINKED_PATH, { query: { status: "error", sso_error: helpers.errorCode(error) } });
}

function redirectLoginError(res, error) {
  return helpers.redirectToFrontend(res, "/login", { query: { sso_error: helpers.errorCode(error) } });
}

const personalGoogleController = {
  /** 404 for every personal Gmail endpoint except config while the feature is off. */
  requireEnabled(req, res, next) {
    if (cfg.isPersonalGoogleEnabled()) return next();
    return res.status(404).json({ success: false, code: "SSO_PERSONAL_GOOGLE_DISABLED", message: MESSAGES.SSO_PERSONAL_GOOGLE_DISABLED });
  },

  config(req, res) {
    return res.json({ success: true, data: { enabled: cfg.isPersonalGoogleEnabled() } });
  },

  async linkStart(req, res) {
    try {
      const { redirectUrl, browserToken } = await personalGoogleService.startLink({
        linkToken: req.body?.link_token,
        origin: req.get("origin"),
        referer: req.get("referer"),
      });
      helpers.setTransactionCookie(res, COOKIE, browserToken);
      return res.redirect(303, redirectUrl);
    } catch (error) {
      return redirectLinkError(res, error);
    }
  },

  async start(req, res) {
    try {
      const { redirectUrl, browserToken } = await personalGoogleService.startLogin();
      helpers.setTransactionCookie(res, COOKIE, browserToken);
      return res.redirect(303, redirectUrl);
    } catch (error) {
      return redirectLoginError(res, error);
    }
  },

  async callback(req, res) {
    const browserToken = helpers.readCookie(req, COOKIE);
    helpers.clearTransactionCookie(res, COOKIE);
    try {
      const result = await personalGoogleService.handleCallback({ query: req.query, browserToken });
      if (result.purpose === "link") {
        return helpers.redirectToFrontend(res, LINKED_PATH, { query: { status: "success" } });
      }
      return helpers.redirectToFrontend(res, "/sso/callback", {
        fragment: { code: result.handoffCode, flow: "personal-google" },
      });
    } catch (error) {
      return error?.purpose === "link" ? redirectLinkError(res, error) : redirectLoginError(res, error);
    }
  },

  async exchange(req, res) {
    try {
      const account = await personalGoogleService.exchange(req.body?.code);
      const body = await completeEmployeeLogin({ userId: account.userId, employee: account.employee, req, res });
      return res.json(body);
    } catch (error) {
      return helpers.sendError(res, error, MESSAGES);
    }
  },
};

module.exports = personalGoogleController;
module.exports.MESSAGES = MESSAGES;
