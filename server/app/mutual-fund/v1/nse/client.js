/**
 * HTTP client for NSE Invest.
 *
 * Connection rules (NSE "Connection level pre-requisite"):
 *  - TLS 1.3 only.
 *  - NSE's edge silently drops requests (they time out) unless the browser-like
 *    headers below are present.
 *  - The server's outbound IP must be whitelisted by NSE.
 *
 * Requests are never retried here: most calls create orders or registrations.
 * Request and response bodies are never logged: they contain PAN and bank data.
 */
const https = require("https");
const axios = require("axios");
const ENDPOINTS = require("./endpoints");
const { authorizationHeader } = require("./auth");
const { NseError } = require("../utils/errors");

// Errors raised before any bytes reach NSE: the request definitely did not run.
const NOT_SENT = new Set(["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN", "ERR_TLS_CERT_ALTNAME_INVALID", "EPROTO"]);

/**
 * NSE explains a rejected request in the body of its 4xx reply. Pull out one short
 * plain-text reason so the app can show it. Anything that is not a short string is
 * dropped, and the body itself is never logged by default.
 */
function refusalText(data) {
  const pick = (value) => (Array.isArray(value) ? pick(value[0]) : value);
  const candidates = [data, data?.message, data?.error, data?.errors, data?.response_message, data?.errorMessage, data?.status_message]
    .map(pick)
    .filter((value) => typeof value === "string");
  const text = (candidates[0] || "").replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
  return text && text.length <= 300 && !text.startsWith("<") ? text : "";
}

function createNseClient(config, { http } = {}) {
  // Raw NSE error bodies can echo investor data, so this debug switch cannot be turned on against
  // production, whatever the environment says. It is for UAT only.
  const debugBodies = process.env.NSE_DEBUG_ERRORS === "true" && !/^https:\/\/www\.nseinvest\.com/i.test(String(config.baseUrl || ""));
  const transport = http || axios.create({
    httpsAgent: new https.Agent({ keepAlive: true, minVersion: "TLSv1.3" }),
  });

  async function post(name, body, { responseType = "json" } = {}) {
    const path = config.pathOverrides?.[name] || ENDPOINTS[name];
    if (!path) throw new Error(`Unknown NSE endpoint "${name}"`);

    let response;
    try {
      response = await transport.request({
        method: "post",
        url: `${config.baseUrl}/nsemfdesk/api${path}`,
        data: body,
        timeout: config.timeoutMs,
        responseType,
        maxRedirects: 0,
        validateStatus: () => true,
        headers: {
          "Content-Type": "application/json",
          memberId: config.memberId,
          Authorization: authorizationHeader(config),
          "User-Agent": "PostmanRuntime/7.43.0",
          "Accept-Language": "en-US",
          Accept: "",
          Connection: "keep-alive",
          Referer: "www.google.com",
        },
      });
    } catch (error) {
      console.error(`[mf] NSE ${name} transport error: ${error.code || "UNKNOWN"}`);
      throw new NseError("Could not reach NSE. Please try again later.", {
        outcomeUnknown: !NOT_SENT.has(error.code),
      });
    }

    const { status, data } = response;
    if (status < 200 || status >= 300) {
      console.error(`[mf] NSE ${name} HTTP ${status}`);
      // Opt-in, UAT only: show NSE's raw error body to debug a rejected payload.
      if (debugBodies) console.error(`[mf] NSE ${name} body: ${JSON.stringify(data).slice(0, 1500)}`);
      // 4xx: NSE refused the request outright. 5xx: it may have been processed.
      const detail = status >= 400 && status < 500 && status !== 401 && status !== 403 ? refusalText(data) : "";
      throw new NseError(
        status === 401 || status === 403
          ? "NSE refused the server's credentials or IP address."
          : detail || "NSE could not process the request.",
        { outcomeUnknown: status >= 500, httpStatus: status },
      );
    }
    if (responseType === "json" && (!data || typeof data !== "object")) {
      console.error(`[mf] NSE ${name} returned a non-JSON response`);
      throw new NseError("NSE returned an unexpected response.", { outcomeUnknown: true, httpStatus: status });
    }
    return data;
  }

  return { post };
}

module.exports = { createNseClient };
