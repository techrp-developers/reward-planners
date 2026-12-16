/**
 * Payment for purchase orders.
 *
 * Each order is "claimed" before NSE is called, so one order cannot be paid by
 * two requests at once.
 *
 * NSE documents no signature for payment callbacks, so a callback body is not
 * proof of payment. It is accepted only on a per-payment secret URL, and a UPI
 * result is confirmed with NSE's status API before anything is marked paid.
 */
const { validate, str, oneOf, int, date } = require("../utils/schema");
const { badRequest, conflict, rejected, notFound, NseError } = require("../utils/errors");
const { todayIso, addDays, slash } = require("../utils/dates");
const { randomToken } = require("../utils/secure");
const access = require("./investorAccess");
const { submitOnce } = require("./submit");

const PAY_SHAPE = {
  payment_mode: oneOf(["MANDATE", "CHEQUE", "UPI", "NETBANKING", "NEFT"], { required: true }),
  mandate_id: int(),
  bank_id: int(),
  vpa: str({ max: 255 }),
  cheque_no: str({ max: 7, pattern: "digits" }),
  cheque_date: date(),
  utr_no: str({ max: 30, pattern: "code" }),
};
const NEEDS = {
  MANDATE: ["mandate_id"], CHEQUE: ["bank_id", "cheque_no", "cheque_date"],
  UPI: ["bank_id", "vpa"], NETBANKING: ["bank_id"], NEFT: ["utr_no"],
};
const ONLINE_MODES = ["UPI", "NETBANKING"];
const UPI_FAILED = ["FAILED", "EXPIRED", "REJECTED"];

const publicPayment = (row) => ({
  id: row.id, payment_mode: row.payment_mode, order_ids: JSON.parse(row.order_ids), amount: row.amount,
  status: row.status, payment_url: row.short_url || null, basket_id: row.basket_id || null, remark: row.remark || null,
});

function createPaymentService({ repo, nse, vault, config, mandates }) {
  const setOrders = async (ids, from, to) => {
    for (const id of ids) await repo.update("orders", { id, payment_status: from }, { payment_status: to });
  };

  async function create(userId, key, body) {
    const input = validate(PAY_SHAPE, body);
    const orderIds = [...new Set(Array.isArray(body?.order_ids) ? body.order_ids.map(Number) : [])].sort((a, b) => a - b);
    if (!orderIds.length || orderIds.length > 50) throw badRequest("order_ids must list 1 to 50 orders", { field: "order_ids" });
    for (const field of NEEDS[input.payment_mode]) {
      if (!input[field]) throw badRequest(`${field} is required for ${input.payment_mode}`, { field });
    }
    // Without a callback there is no way to learn the result of an online payment.
    if (ONLINE_MODES.includes(input.payment_mode) && !config.callbackBaseUrl) {
      throw conflict("PAYMENT_MODE_UNAVAILABLE", `${input.payment_mode} payments are not configured yet`);
    }
    const investor = await access.requireActive(repo, userId);
    const orders = [];
    let bank = null;
    let mandate = null;
    let claimed = [];

    const result = await submitOnce({
      repo, table: "payments", userId, key, input: { ...input, order_ids: orderIds },
      build: async () => {
        for (const id of orderIds) orders.push(await access.owned(repo, "orders", userId, id, "Order"));
        if (orders.some((o) => o.order_type !== "PURCHASE" || o.status !== "SUBMITTED" || !o.nse_order_id)) {
          throw conflict("ORDER_NOT_PAYABLE", "Only submitted purchase orders can be paid");
        }
        const total = orders.reduce((sum, o) => sum + Math.round(Number(o.amount) * 100), 0) / 100;
        if (input.bank_id) bank = await access.ownedBank(repo, vault, userId, input.bank_id);
        if (input.payment_mode === "MANDATE") mandate = await mandates.requireUsable(userId, input.mandate_id, total);
        if (input.cheque_date && (input.cheque_date < addDays(todayIso(), -90) || input.cheque_date > addDays(todayIso(), 3))) {
          throw badRequest("cheque_date must be within the last 90 days or the next 3 days", { field: "cheque_date" });
        }

        for (const order of orders) {
          const ok = await repo.update("orders", { id: order.id, payment_status: ["PENDING", "FAILED"] }, { payment_status: "INITIATED" });
          if (!ok) {
            await setOrders(claimed, "INITIATED", "PENDING");
            claimed = [];
            throw conflict("PAYMENT_IN_PROGRESS", "A payment for one of these orders is already in progress or complete");
          }
          claimed.push(order.id);
        }
        return {
          payment_mode: input.payment_mode, order_ids: JSON.stringify(orderIds), amount: total.toFixed(2),
          callback_token: randomToken(),
        };
      },
      // Frees only the orders this request claimed itself.
      release: async () => setOrders(claimed, "INITIATED", "PENDING"),
      send: async (row) => {
        const response = await nse.post("payment", {
          payment_mode: input.payment_mode,
          client_code: investor.client_code,
          order_ids: orders.map((o) => o.nse_order_id).join(","),
          mandate_id: mandate?.nse_mandate_id || "",
          bank_account_no: bank?.account_no || "",
          ifsc: bank?.ifsc || "",
          cheque_no: input.cheque_no || "",
          cheque_date: slash(input.cheque_date),
          vpa: input.vpa || "",
          neft_rtgs_utr_no: input.utr_no || "",
          callback_url: ONLINE_MODES.includes(input.payment_mode)
            ? `${config.callbackBaseUrl}/v1/mf/callbacks/payment/${row.callback_token}` : "",
        });
        const status = String(response?.status || "").toLowerCase();
        if (status === "fail" || status === "failed") throw rejected(response.remark);
        if (status !== "success") throw new NseError("NSE returned an unexpected response.", { outcomeUnknown: true });
        return {
          // NSE's "success" means the payment was started, not that money arrived.
          status: "INITIATED",
          short_url: response.short_url || null,
          basket_id: response.basket_id ? String(response.basket_id) : null,
          // Lets the status API be used even if NSE's callback never arrives.
          ...(input.payment_mode === "UPI" && /^[A-Za-z0-9]{1,20}$/.test(String(response.nse_upi_ref_no || ""))
            ? { nse_ref_no: String(response.nse_upi_ref_no) } : {}),
          remark: String(response.remark || "").slice(0, 255) || null,
        };
      },
    });
    return { ...result, data: publicPayment(result.row) };
  }

  /** Asks NSE for the real UPI state and applies it to the linked orders. */
  async function verifyUpi(payment) {
    const investor = await repo.findOne("investors", { user_id: payment.user_id });
    const response = await nse.post("upiStatus", { nse_upi_ref_no: payment.nse_ref_no, client_code: investor.client_code });
    // The answer must describe this investor and this amount.
    if (String(response?.client_code || "").toUpperCase() !== investor.client_code.toUpperCase()
      || Number(response?.order_amount) !== Number(payment.amount)) return payment;

    const status = String(response.status || "").toUpperCase();
    const orderIds = JSON.parse(payment.order_ids);
    if (status === "SUCCESS") {
      await repo.update("payments", { id: payment.id }, { status: "SUCCESS" });
      await setOrders(orderIds, "INITIATED", "SUCCESS");
    } else if (UPI_FAILED.includes(status)) {
      await repo.update("payments", { id: payment.id }, { status: "FAILED", remark: String(response.remark || status).slice(0, 255) });
      await setOrders(orderIds, "INITIATED", "FAILED");
    }
    return repo.findOne("payments", { id: payment.id });
  }

  async function get(userId, id) {
    let payment = await access.owned(repo, "payments", userId, id, "Payment");
    if (payment.payment_mode === "UPI" && payment.nse_ref_no && !["SUCCESS", "FAILED"].includes(payment.status)) {
      payment = await verifyUpi(payment);
    }
    return publicPayment(payment);
  }

  /** Public endpoint called by NSE. The secret token in the URL selects the payment. */
  async function handleCallback(token, body) {
    const payment = /^[a-f0-9]{48}$/.test(String(token)) ? await repo.findOne("payments", { callback_token: token }) : null;
    if (!payment) throw notFound("Payment");
    if (["SUCCESS", "FAILED"].includes(payment.status)) return;

    if (payment.payment_mode === "UPI") {
      const ref = String(body?.nse_upi_ref_no || "");
      if (!/^[A-Za-z0-9]{1,20}$/.test(ref)) throw badRequest("nse_upi_ref_no is required");
      if (!payment.nse_ref_no) {
        try {
          await repo.update("payments", { id: payment.id }, { nse_ref_no: ref });
        } catch (error) {
          // One UPI reference can never confirm two payments.
          if (error.code === "ER_DUP_ENTRY") return;
          throw error;
        }
      }
      await verifyUpi({ ...payment, nse_ref_no: payment.nse_ref_no || ref });
      return;
    }

    // Net banking has no status API. A reported failure frees the orders so the
    // investor can try again. A reported success is NOT treated as paid: the
    // order status and allotment reports remain the source of truth.
    const reported = String(body?.status || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 20);
    const failed = ["FAILED", "REFUNDED"].includes(reported);
    await repo.update("payments", { id: payment.id }, {
      status: failed ? "FAILED" : "AWAITING_CONFIRMATION",
      remark: `NSE callback: ${reported || "UNKNOWN"}`,
    });
    if (failed) await setOrders(JSON.parse(payment.order_ids), "INITIATED", "FAILED");
  }

  /**
   * Dashboard tool for a payment stuck without a result. Marking it failed frees its
   * orders for another attempt, so the operator must confirm no money was taken
   * (check NSE's order lifecycle report or the bank first).
   */
  async function release(id, body) {
    if (body?.confirm_not_paid !== true) {
      throw badRequest("Send confirm_not_paid: true after checking that no money was taken", { field: "confirm_not_paid" });
    }
    const payment = /^\d{1,18}$/.test(String(id)) ? await repo.findOne("payments", { id: Number(id) }) : null;
    if (!payment) throw notFound("Payment");
    if (!["UNKNOWN", "INITIATED", "AWAITING_CONFIRMATION"].includes(payment.status)) {
      throw conflict("NOT_RELEASABLE", "Only a payment without a final result can be released");
    }
    const note = String(body?.note || "").trim().slice(0, 150);
    await repo.update("payments", { id: payment.id }, { status: "FAILED", remark: `Released by admin${note ? `: ${note}` : ""}` });
    await setOrders(JSON.parse(payment.order_ids), "INITIATED", "FAILED");
    return publicPayment(await repo.findOne("payments", { id: payment.id }));
  }

  return { create, get, handleCallback, release };
}

module.exports = { createPaymentService };
