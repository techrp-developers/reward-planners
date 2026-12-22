/**
 * Removes secrets that travel inside a URL before it is written to a log.
 *
 * The mutual fund payment callback is identified only by a random token in its path
 * (/v1/mf/callbacks/payment/<48 hex>). Anyone who reads that token from a log could tell the server
 * a payment failed, so it must never be logged.
 */
const MF_CALLBACK_TOKEN = /(\/v1\/mf\/callbacks\/payment\/)[A-Za-z0-9_-]+/g;

const redactUrl = (url) => String(url ?? "").replace(MF_CALLBACK_TOKEN, "$1[redacted]");

module.exports = { redactUrl };
