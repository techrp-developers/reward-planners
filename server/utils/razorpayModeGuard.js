// Prevents real-money Razorpay operations outside production.
//
// The local .env historically carried LIVE keys. Anything that moves money (creating an
// order a customer can pay, creating a refund) is refused when the configured key is a live
// key and NODE_ENV is not 'production', unless RAZORPAY_ALLOW_LIVE_OUTSIDE_PRODUCTION=true is
// set deliberately. Read-only calls (fetching an order/payment for reconciliation) stay allowed.
// Never logs or returns key material: only the mode.

function razorpayMode(key = process.env.RAZOR_API_KEY) {
  const value = String(key || "");
  if (value.startsWith("rzp_live_")) return "live";
  if (value.startsWith("rzp_test_")) return "test";
  return value ? "unknown" : "missing";
}

function liveBlocked(env = process.env) {
  return razorpayMode(env.RAZOR_API_KEY) === "live"
    && env.NODE_ENV !== "production"
    && env.RAZORPAY_ALLOW_LIVE_OUTSIDE_PRODUCTION !== "true";
}

/** Throws 503 RAZORPAY_LIVE_BLOCKED before a live money movement in a non-production environment. */
function assertRazorpayMoneyMovementAllowed(action, env = process.env) {
  if (!liveBlocked(env)) return;
  throw Object.assign(new Error("Online payments are disabled in this environment: the server is configured with live Razorpay keys outside production. Configure Razorpay test keys."), {
    status: 503, code: "RAZORPAY_LIVE_BLOCKED", action,
  });
}

module.exports = { razorpayMode, liveBlocked, assertRazorpayMoneyMovementAllowed };
