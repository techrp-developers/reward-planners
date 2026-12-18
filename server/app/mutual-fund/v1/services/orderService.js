/** Lumpsum purchase, redemption and switch orders. */
const { validate, str, oneOf, amount, units, int, date } = require("../utils/schema");
const { badRequest, conflict, rejected, NseError } = require("../utils/errors");
const { todayIso, addDays, slash, dash } = require("../utils/dates");
const { uniqueRef } = require("../utils/secure");
const envelope = require("../nse/envelope");
const access = require("./investorAccess");
const { submitOnce } = require("./submit");

const SCHEME = str({ required: true, max: 20, upper: true, pattern: "code" });
const FOLIO = str({ max: 20, pattern: "code" });
const PURCHASE_SHAPE = {
  scheme_code: SCHEME, amount: amount({ required: true }), buy_sell_type: oneOf(["FRESH", "ADDITIONAL"]),
  folio_no: FOLIO, mandate_id: int(), remarks: str({ max: 200 }),
};
const REDEEM_SHAPE = {
  scheme_code: SCHEME, amount: amount(), units: units(), all_units: oneOf(["Y", "N"]),
  folio_no: FOLIO, bank_id: int(), remarks: str({ max: 200 }),
};
const SWITCH_SHAPE = {
  from_scheme_code: SCHEME, to_scheme_code: SCHEME, amount: amount(), units: units(),
  all_units: oneOf(["Y", "N"]), folio_no: FOLIO, buy_sell_type: oneOf(["FRESH", "ADDITIONAL"]), remarks: str({ max: 200 }),
};
const UTR_SHAPE = {
  bank_id: int({ required: true }), bank_name: str({ required: true, max: 100 }),
  utr_no: str({ required: true, max: 30, pattern: "code" }), transfer_date: date({ required: true }),
};

/** NSE holding mode for transactions: P = physical (folio), C = CDSL, N = NSDL. */
const dematMode = (investor) => (investor.client_type !== "D" ? "P" : investor.default_dp === "NSDL" ? "N" : "C");

function exactlyOneQuantity(input) {
  const given = [input.amount, input.units, input.all_units === "Y"].filter(Boolean).length;
  if (given !== 1) throw badRequest("Send exactly one of amount, units, or all_units = Y");
}

const publicOrder = (row) => ({
  id: row.id, order_type: row.order_type, status: row.status, order_id: row.nse_order_id || null,
  switch_in_order_id: row.nse_si_order_id || null, scheme_code: row.scheme_code, to_scheme_code: row.to_scheme_code || null,
  amount: row.amount ?? null, units: row.units ?? null, all_units: row.all_units === "Y", folio_no: row.folio_no || null,
  payment_status: row.payment_status, nse_order_status: row.nse_order_status || null, remark: row.remark || null,
  allotted_nav: row.allotted_nav ?? null, allotted_units: row.allotted_units ?? null,
  allotted_amount: row.allotted_amount ?? null, created_at: row.created_at || null,
});

function createOrderService({ repo, nse, vault, config, mandates, schemes }) {
  const { arn, euin, subBrokerCode } = config.distributor;
  /** Distributor identifiers come from server settings only. */
  const distributor = () => ({
    sub_broker_code: subBrokerCode, sub_broker_arn: arn, euin_number: euin, euin_declaration: euin ? "Y" : "N",
  });

  async function submit(userId, key, input, build, send) {
    const result = await submitOnce({ repo, table: "orders", userId, key, input, build, send });
    return { ...result, data: publicOrder(result.row) };
  }

  /** Sends one record to the order entry API and returns NSE's order number. */
  async function sendOrder(row, details) {
    const response = await nse.post("order", {
      transaction_details: [{
        order_ref_number: "", remarks: "", kyc_flag: "Y", ...distributor(), min_redemption_flag: "N", dpc_flag: "Y",
        folio_no: "", order_amount: "", all_units: "N", redemption_units: "", bank_ref_no: "", account_no: "",
        mobile_no: "", email: "", mandate_id: "", filler1: "", ...details, member_unique_id: row.member_unique_id,
      }],
    });
    const record = envelope.transaction(response);
    return { status: "SUBMITTED", nse_order_id: String(record.trxn_order_id), remark: null };
  }

  async function purchase(userId, key, body) {
    const input = validate(PURCHASE_SHAPE, body);
    const investor = await access.requireActive(repo, userId);
    const buySellType = input.buy_sell_type || "FRESH";
    let mandate = null;

    return submit(userId, key, { kind: "PURCHASE", ...input },
      async () => {
        await schemes.assertAllowed(input.scheme_code, "purchase");
        await schemes.assertPurchaseRules(input.scheme_code, input.amount, buySellType === "ADDITIONAL");
        if (buySellType === "ADDITIONAL" && dematMode(investor) === "P" && !input.folio_no) {
          throw badRequest("folio_no is required for an additional purchase", { field: "folio_no" });
        }
        if (input.mandate_id) mandate = await mandates.requireUsable(userId, input.mandate_id, input.amount);
        return {
          order_type: "PURCHASE", scheme_code: input.scheme_code, amount: input.amount, folio_no: input.folio_no || null,
          mandate_id: input.mandate_id || null, member_unique_id: uniqueRef("PU"), payment_status: "PENDING",
        };
      },
      (row) => sendOrder(row, {
        scheme_code: input.scheme_code, trxn_type: "P", buy_sell_type: buySellType,
        client_code: investor.client_code, demat_physical: dematMode(investor), order_amount: input.amount,
        folio_no: input.folio_no || "", remarks: input.remarks || "", mandate_id: mandate?.nse_mandate_id || "",
      }));
  }

  async function redeem(userId, key, body) {
    const input = validate(REDEEM_SHAPE, body);
    const investor = await access.requireActive(repo, userId);
    const mode = dematMode(investor);
    let bank = null;

    return submit(userId, key, { kind: "REDEMPTION", ...input },
      async () => {
        exactlyOneQuantity(input);
        await schemes.assertAllowed(input.scheme_code, "redemption");
        await schemes.assertRedemptionRules(input.scheme_code, input);
        if (mode === "P" && !input.folio_no) throw badRequest("folio_no is required to redeem", { field: "folio_no" });
        if (mode !== "P" && !input.bank_id) throw badRequest("bank_id is required to redeem demat units", { field: "bank_id" });
        if (input.bank_id) bank = await access.ownedBank(repo, vault, userId, input.bank_id);
        return {
          order_type: "REDEMPTION", scheme_code: input.scheme_code, amount: input.amount || null,
          units: input.units || null, all_units: input.all_units || "N", folio_no: input.folio_no || null,
          member_unique_id: uniqueRef("RD"), payment_status: "NOT_REQUIRED",
        };
      },
      (row) => sendOrder(row, {
        scheme_code: input.scheme_code, trxn_type: "R", buy_sell_type: "FRESH", client_code: investor.client_code,
        demat_physical: mode, order_amount: input.amount || "", folio_no: input.folio_no || "",
        remarks: input.remarks || "", all_units: row.all_units, redemption_units: input.units || "",
        account_no: bank?.account_no || "",
      }));
  }

  async function switchUnits(userId, key, body) {
    const input = validate(SWITCH_SHAPE, body);
    const investor = await access.requireActive(repo, userId);
    const mode = dematMode(investor);

    return submit(userId, key, { kind: "SWITCH", ...input },
      async () => {
        exactlyOneQuantity(input);
        if (input.from_scheme_code === input.to_scheme_code) throw badRequest("Choose two different schemes");
        if (mode === "P" && !input.folio_no) throw badRequest("folio_no is required to switch", { field: "folio_no" });
        await schemes.assertAllowed(input.from_scheme_code, "redemption");
        await schemes.assertAllowed(input.to_scheme_code, "purchase");
        return {
          order_type: "SWITCH", scheme_code: input.from_scheme_code, to_scheme_code: input.to_scheme_code,
          amount: input.amount || null, units: input.units || null, all_units: input.all_units || "N",
          folio_no: input.folio_no || null, member_unique_id: uniqueRef("SW"), payment_status: "NOT_REQUIRED",
        };
      },
      async (row) => {
        const response = await nse.post("switchOrder", {
          transaction_details: [{
            order_ref_number: "", from_scheme_code: input.from_scheme_code, to_scheme_code: input.to_scheme_code,
            buy_sell_type: input.buy_sell_type || "FRESH", client_code: investor.client_code, demat_physical: mode,
            amount: input.amount || "", units: input.units || "", all_units: row.all_units,
            folio_no: input.folio_no || "", remarks: input.remarks || "", kyc_flag: "Y", ...distributor(),
            mobile_no: "", email: "", filler1: "", filler2: "", filler3: "", member_unique_id: row.member_unique_id,
          }],
        });
        const record = envelope.record(response, "transaction_details", {
          field: "trxn_status", ok: ["TRXN SUCCESS"], failed: ["TRXN FAILED"], remark: "trxn_remark",
        });
        return {
          status: "SUBMITTED", nse_order_id: String(record.trxn_so_order_id),
          nse_si_order_id: String(record.trxn_si_order_id || ""), remark: null,
        };
      });
  }

  async function list(userId, query = {}) {
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
    const offset = Math.max(Number(query.offset) || 0, 0);
    return (await repo.findMany("orders", { user_id: userId }, { limit, offset })).map(publicOrder);
  }

  const get = async (userId, id) => publicOrder(await access.owned(repo, "orders", userId, id, "Order"));

  /**
   * Updates one order from NSE's order status report (and allotment statement).
   * This is also how an UNKNOWN order is resolved, using member_unique_id.
   */
  async function refresh(userId, id) {
    const investor = await access.requireRegistered(repo, userId);
    const order = await access.owned(repo, "orders", userId, id, "Order");
    if (order.status === "FAILED" || order.status === "CANCELLED") return publicOrder(order);

    const created = String(order.created_at || "").slice(0, 10) || todayIso();
    const response = await nse.post("orderStatus", {
      from_date: created, to_date: addDays(created, 6), trans_type: "ALL", order_type: "ALL", sub_order_type: "ALL",
      client_code: investor.client_code, order_status: "", settlement_type: "",
      order_ids: order.nse_order_id || "",
      member_unique_ids: order.nse_order_id ? "" : order.member_unique_id,
    });
    const row = access.onlyOwnRows(envelope.reportRows(response), investor.client_code).find((item) =>
      (order.nse_order_id && String(item.order_id) === order.nse_order_id)
      || String(item.member_unique_id || "") === order.member_unique_id);

    // Not appearing in the report does not prove the order never reached NSE,
    // so an UNKNOWN order stays UNKNOWN instead of being marked failed.
    if (row) {
      const nseOrderId = String(row.order_id);
      const nseStatus = String(row.order_status || "").trim();
      // A cancellation whose answer was lost is settled by NSE's own order status.
      const settled = order.status === "CANCELLING" && /cancel/i.test(nseStatus) ? "CANCELLED" : order.status;
      await repo.update("orders", { id: order.id }, {
        status: ["SUBMITTING", "UNKNOWN"].includes(order.status) ? "SUBMITTED" : settled,
        nse_order_id: nseOrderId,
        nse_order_status: String(row.order_status || "").trim().slice(0, 30) || null,
        remark: String(row.order_remark || "").trim().slice(0, 255) || null,
      });
      const current = { ...order, nse_order_id: nseOrderId };
      if (order.order_type === "PURCHASE" && order.payment_status !== "SUCCESS") await refreshPayment(investor, current, created);
      await refreshAllotment(investor, current, created);
    }
    return publicOrder(await repo.findOne("orders", { id: order.id }));
  }

  async function refreshAllotment(investor, order, created) {
    const reportName = order.order_type === "REDEMPTION" ? "redemptions" : "allotments";
    const response = await nse.post(reportName, {
      order_ids: order.order_type === "SWITCH" && order.nse_si_order_id ? order.nse_si_order_id : order.nse_order_id,
      from_date: dash(created), to_date: dash(addDays(created, 29)),
      order_type: "ALL", sub_order_type: "ALL", client_code: investor.client_code, transaction_type: "",
      order_status: "", settlement_type: "", member_unique_ids: "",
      ...(reportName === "allotments" ? { date_type: "ORD_DATE" } : {}),
    });
    // A switch is allotted on its switch-in order.
    const allotId = order.order_type === "SWITCH" && order.nse_si_order_id ? order.nse_si_order_id : order.nse_order_id;
    const row = access.onlyOwnRows(envelope.reportRows(response), investor.client_code)
      .find((item) => String(item.orderno) === allotId);
    if (!row) return;
    const number = (value) => (String(value ?? "").trim() !== "" && Number.isFinite(Number(value)) ? String(value).trim() : null);
    // NSE gives the folio only once units are allotted (a first purchase has none until then).
    // Selling, switching and topping up all need it, and holdings are grouped by it.
    const folio = String(row.foliono ?? row.folio_no ?? "").trim().slice(0, 20);
    await repo.update("orders", { id: order.id }, {
      allotted_nav: number(row.allottednav),
      allotted_units: number(row.allottedqty),
      allotted_amount: number(row.allotmentamt ?? row.allottedamt),
      ...(folio && !order.folio_no ? { folio_no: folio } : {}),
    });
    if (order.order_type === "PURCHASE" && Number(row.allottedqty) > 0) await markPaid(order);
  }

  /** Marks a purchase paid, and its payment too once every order in it is paid. */
  async function markPaid(order) {
    await repo.update("orders", { id: order.id, payment_status: ["PENDING", "INITIATED", "FAILED"] }, { payment_status: "SUCCESS" });
    for (const payment of await repo.findMany("payments", { user_id: order.user_id })) {
      if (["SUCCESS", "FAILED"].includes(payment.status)) continue;
      const ids = JSON.parse(payment.order_ids);
      if (!ids.includes(order.id)) continue;
      const orders = await Promise.all(ids.map((id) => repo.findOne("orders", { id })));
      if (orders.every((item) => item?.payment_status === "SUCCESS")) {
        await repo.update("payments", { id: payment.id }, { status: "SUCCESS" });
      }
    }
  }

  /** NSE's order lifecycle report carries the payment result for every payment mode. */
  async function refreshPayment(investor, order, created) {
    let response;
    try {
      response = await nse.post("orderLifecycle", {
        from_date: dash(created), to_date: dash(addDays(created, 6)), client_code: investor.client_code,
        Product_type: "PUR", product_id: order.nse_order_id,
      });
    } catch (error) {
      // Secondary source: the order status itself must still be saved.
      if (error instanceof NseError) return;
      throw error;
    }
    const row = access.onlyOwnRows(envelope.reportRows(response), investor.client_code)
      .find((item) => String(item.product_id) === order.nse_order_id);
    if (String(row?.payment_status || "").trim().toUpperCase() === "SUCCESS") await markPaid(order);
  }

  async function cancel(userId, id, body) {
    const { remarks } = validate({ remarks: str({ max: 200 }) }, body);
    const investor = await access.requireActive(repo, userId);
    const order = await access.owned(repo, "orders", userId, id, "Order");
    if (!order.nse_order_id || !(await repo.update("orders", { id: order.id, status: "SUBMITTED" }, { status: "CANCELLING" }))) {
      throw conflict("NOT_CANCELLABLE", "This order cannot be cancelled");
    }
    try {
      envelope.cancellation(await nse.post("orderCancel", {
        can_data: [{ client_code: investor.client_code, order_no: order.nse_order_id, remarks: remarks || "Cancelled by investor" }],
      }));
    } catch (error) {
      // Restore only when NSE definitely did not cancel.
      if (!(error instanceof NseError && error.outcomeUnknown)) {
        await repo.update("orders", { id: order.id }, { status: "SUBMITTED" });
      }
      throw error;
    }
    await repo.update("orders", { id: order.id }, { status: "CANCELLED" });
    return get(userId, order.id);
  }

  /** Reports the bank reference of an NEFT/RTGS transfer made for a purchase. */
  async function updateUtr(userId, id, body) {
    const input = validate(UTR_SHAPE, body);
    if (input.transfer_date > todayIso()) throw badRequest("transfer_date cannot be in the future", { field: "transfer_date" });
    const investor = await access.requireActive(repo, userId);
    const order = await access.owned(repo, "orders", userId, id, "Order");
    if (order.order_type !== "PURCHASE" || !order.nse_order_id) throw conflict("NOT_ALLOWED", "A UTR applies only to a submitted purchase");
    const bank = await access.ownedBank(repo, vault, userId, input.bank_id);
    const response = await nse.post("utrUpdate", {
      utr_details: [{
        client_code: investor.client_code, bank_name: input.bank_name, account_no: bank.account_no, ifsc: bank.ifsc,
        utr_no: input.utr_no, transfer_date: slash(input.transfer_date), order_id: order.nse_order_id,
      }],
    });
    const result = response?.utr_details?.[0];
    if (!result) throw rejected("NSE did not confirm the UTR update");
    envelope.upload(result);
    return { order_id: order.nse_order_id, message: result.message || "UTR recorded" };
  }

  return { purchase, redeem, switchUnits, list, get, refresh, cancel, updateUtr };
}

module.exports = { createOrderService, dematMode };
