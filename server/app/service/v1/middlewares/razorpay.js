const Razorpay = require("razorpay");
const { razorpayMode, assertRazorpayMoneyMovementAllowed } = require("../../../../utils/razorpayModeGuard");

const razorpay = new Razorpay({
  key_id: process.env.RAZOR_API_KEY,
  key_secret: process.env.RAZOR_SECRET_KEY,
});

console.info("[Razorpay] Active credential mode:", razorpayMode());

// Order and refund creation move real money with live keys: refused outside production
// (see utils/razorpayModeGuard). Fetch/reconciliation calls are unchanged.
const createOrder = razorpay.orders.create.bind(razorpay.orders);
razorpay.orders.create = async (...args) => { assertRazorpayMoneyMovementAllowed("orders.create"); return createOrder(...args); };
if (razorpay.payments?.refund) {
  const refund = razorpay.payments.refund.bind(razorpay.payments);
  razorpay.payments.refund = async (...args) => { assertRazorpayMoneyMovementAllowed("payments.refund"); return refund(...args); };
}

module.exports = razorpay;
