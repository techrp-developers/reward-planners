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

function createNseClient(config, { http } = {}) {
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
      // 4xx: NSE refused the request outright. 5xx: it may have been processed.
      throw new NseError(
        status === 401 || status === 403 ? "NSE refused the server's credentials or IP address." : "NSE could not process the request.",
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
