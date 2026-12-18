/**
 * Minimal HTTP client for the two public data sources (AMFI and mfapi.in).
 *
 * Only these hosts can be called, including after redirects (AMFI moved its file to a new
 * host once). Nothing a user sends ever becomes part of a URL except a scheme code that
 * was validated as digits. No NSE credentials or investor data go to these hosts.
 */
const axios = require("axios");

const ALLOWED_HOSTS = new Set(["www.amfiindia.com", "portal.amfiindia.com", "api.mfapi.in"]);
const MAX_BYTES = 40 * 1024 * 1024;

const URLS = Object.freeze({
  amfiNav: "https://www.amfiindia.com/spages/NAVAll.txt",
  history: (amfiCode) => `https://api.mfapi.in/mf/${encodeURIComponent(amfiCode)}`,
});

function assertAllowed(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error(`Blocked request to ${parsed.hostname}`);
  }
}

function createPublicHttp({ timeoutMs = 20000 } = {}) {
  const client = axios.create({
    timeout: timeoutMs,
    maxRedirects: 3,
    maxContentLength: MAX_BYTES,
    headers: { "User-Agent": "RewardPlanners-MF/1.0", Accept: "*/*" },
    // Runs for every redirect hop as well as the first request.
    beforeRedirect: (options) => assertAllowed(`https://${options.hostname}${options.path || "/"}`),
  });
  async function get(url, responseType) {
    assertAllowed(url);
    const response = await client.get(url, { responseType });
    return response.data;
  }
  return {
    getText: (url) => get(url, "text"),
    getJson: (url) => get(url, "json"),
  };
}

module.exports = { createPublicHttp, URLS, ALLOWED_HOSTS };
