/** Protection for personal data (PAN, bank account numbers, KYC details). */
const crypto = require("crypto");

function createVault(base64Key) {
  const key = Buffer.from(base64Key || "", "base64");
  const requireKey = () => {
    if (key.length !== 32) throw new Error("MF_DATA_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
    return key;
  };

  return {
    /** AES-256-GCM; output is "iv.tag.ciphertext" in base64. */
    seal(value) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", requireKey(), iv);
      const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
      return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64")).join(".");
    },
    open(sealed) {
      const [iv, tag, data] = String(sealed).split(".").map((part) => Buffer.from(part, "base64"));
      const decipher = crypto.createDecipheriv("aes-256-gcm", requireKey(), iv);
      decipher.setAuthTag(tag);
      return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
    },
    /** Keyed hash, used to find duplicates (e.g. one PAN, one account) without storing plain text. */
    fingerprint(value) {
      return crypto.createHmac("sha256", requireKey()).update(String(value).toUpperCase()).digest("hex");
    },
  };
}

const mask = (value, visible = 4) => {
  const text = String(value || "");
  return text ? `${"X".repeat(Math.max(text.length - visible, 0))}${text.slice(-visible)}` : "";
};

const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString("hex");

/** Short unique reference that fits NSE's member_unique_id / member_mandate_no limits. */
const uniqueRef = (prefix) => `${prefix}${Date.now().toString(36)}${crypto.randomBytes(4).toString("hex")}`.toUpperCase().slice(0, 20);

module.exports = { createVault, mask, randomToken, uniqueRef };
