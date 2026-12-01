/**
 * NSE Invest API authentication.
 *
 * Mirrors the pre-request script in NSE's Postman collection:
 *   plain      = "<apiSecret>|<random number>"
 *   key        = PBKDF2(memberLicenseKey, hexDecode(salt), 1000 iterations, 128 bit)
 *   cipher     = AES-128-CBC/PKCS7(plain, key, iv), base64
 *   password   = base64("<ivHex>::<saltHex>::<cipher>")
 *   header     = "Basic " + base64("<loginUserId>:<password>")
 * A new password is generated for every request.
 *
 * The Postman script relies on the CryptoJS default PBKDF2 hash. SHA-1 was the
 * default before CryptoJS 4.2, which Postman bundles. This must be confirmed
 * with a real UAT call; NSE_PBKDF2_DIGEST allows switching without a release.
 */
const crypto = require("crypto");

const digest = () => process.env.NSE_PBKDF2_DIGEST || "sha1";

function encryptPassword(apiSecret, licenseKey, options = {}) {
  const iv = options.iv || crypto.randomBytes(16);
  const salt = options.salt || crypto.randomBytes(16);
  const nonce = options.nonce || crypto.randomInt(1, 10_000_000_000);
  const key = crypto.pbkdf2Sync(licenseKey, salt, 1000, 16, digest());
  const cipher = crypto.createCipheriv("aes-128-cbc", key, iv);
  const encrypted = Buffer.concat([cipher.update(`${apiSecret}|${nonce}`, "utf8"), cipher.final()]).toString("base64");
  return Buffer.from(`${iv.toString("hex")}::${salt.toString("hex")}::${encrypted}`).toString("base64");
}

const authorizationHeader = ({ loginUserId, apiSecret, licenseKey }) =>
  `Basic ${Buffer.from(`${loginUserId}:${encryptPassword(apiSecret, licenseKey)}`).toString("base64")}`;

module.exports = { encryptPassword, authorizationHeader };
