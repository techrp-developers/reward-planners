/**
 * Mutual fund (NSE Invest / NSEMF) settings, read from environment variables.
 *
 * Nothing here is ever accepted from the mobile app: member code, API
 * credentials and distributor identifiers (ARN / EUIN) are server-side only.
 * See app/mutual-fund/README.md for the full variable list.
 */
const text = (value) => String(value || "").trim();

// NSE wants "ARN-123456" and "E123456"; accept the bare digits people often store.
const arnCode = (value) => (/^\d+$/.test(text(value)) ? `ARN-${text(value)}` : text(value).toUpperCase());
const euinCode = (value) => (/^\d{6}$/.test(text(value)) ? `E${text(value)}` : text(value).toUpperCase());

function loadConfig(env = process.env) {
  let pathOverrides = {};
  if (text(env.NSE_PATH_OVERRIDES)) {
    try {
      pathOverrides = JSON.parse(env.NSE_PATH_OVERRIDES);
    } catch {
      throw new Error("NSE_PATH_OVERRIDES must be valid JSON");
    }
  }

  return {
    nse: {
      baseUrl: text(env.NSE_BASE_URL).replace(/\/+$/, ""),
      memberId: text(env.NSE_MEMBER_CODE),
      loginUserId: text(env.NSE_LOGIN_USER_ID),
      apiSecret: text(env.NSE_API_SECRET),
      licenseKey: text(env.NSE_MEMBER_LICENSE_KEY),
      timeoutMs: Number(env.NSE_TIMEOUT_MS) || 30000,
      pathOverrides,
    },
    distributor: {
      arn: arnCode(env.NSE_ARN_CODE),
      euin: euinCode(env.NSE_EUIN),
      subBrokerCode: text(env.NSE_SUB_BROKER_CODE),
    },
    clientCodePrefix: text(env.NSE_CLIENT_CODE_PREFIX || "RP").toUpperCase(),
    // 32 random bytes, base64. Encrypts PAN, bank accounts and KYC data at rest.
    dataKey: text(env.MF_DATA_ENCRYPTION_KEY),
    // Public https origin NSE can reach for payment callbacks (optional).
    callbackBaseUrl: text(env.MF_CALLBACK_BASE_URL).replace(/\/+$/, ""),
    // Whether NSE has enabled this member to upload the investor's consent itself (eLOG).
    // Off by default: on UAT NSE refused it ("MEMBER IS NOT TRUSTED"), and the investor's consent
    // is then recorded on NSE's own authorisation page instead, which works for every member.
    elogEnabled: text(env.MF_ELOG_ENABLED).toLowerCase() === "true",
    // Version label of the terms and risk disclosure investors must accept before investing (empty = off),
    // and where the app can show them.
    // Optional: limit "Recommended" to these fund houses (comma separated, matched inside the fund house name).
    // Use it while NSE has mapped only some fund houses to the member; empty means all.
    recommendOnly: text(env.MF_RECOMMEND_ONLY).split(",").map((name) => name.trim()).filter(Boolean),
    termsVersion: text(env.MF_TERMS_VERSION).slice(0, 30),
    termsUrl: text(env.MF_TERMS_URL),
  };
}

/** Names of required settings that are missing or unusable. */
function missingSettings(config) {
  const required = {
    NSE_BASE_URL: config.nse.baseUrl,
    NSE_MEMBER_CODE: config.nse.memberId,
    NSE_LOGIN_USER_ID: config.nse.loginUserId,
    NSE_API_SECRET: config.nse.apiSecret,
    NSE_MEMBER_LICENSE_KEY: config.nse.licenseKey,
  };
  const missing = Object.keys(required).filter((name) => !required[name]);
  if (Buffer.from(config.dataKey, "base64").length !== 32) missing.push("MF_DATA_ENCRYPTION_KEY");
  if (!/^[A-Z0-9]{1,3}$/.test(config.clientCodePrefix)) missing.push("NSE_CLIENT_CODE_PREFIX");
  if (config.distributor.arn && !/^ARN-\d+$/.test(config.distributor.arn)) missing.push("NSE_ARN_CODE");
  if (config.distributor.euin && !/^E\d{6}$/.test(config.distributor.euin)) missing.push("NSE_EUIN");
  return missing;
}

module.exports = { loadConfig, missingSettings };
