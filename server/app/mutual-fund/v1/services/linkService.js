/**
 * NSE authorisation links (the investor's two-factor approval pages).
 *
 * The app names one of its own records; the NSE product type and reference id
 * are worked out here, so a user cannot request someone else's link.
 */
const { validate, oneOf, int, bool } = require("../utils/schema");
const { badRequest, conflict, rejected } = require("../utils/errors");
const access = require("./investorAccess");

const SHAPE = {
  target: oneOf(["ACCOUNT", "ORDER", "PLAN", "MANDATE"], { required: true }),
  id: int(),
  action: oneOf(["REGISTER", "CANCEL", "TOPUP", "STEPUP"]),
  resend: bool(),
};
const ORDER_PRODUCTS = { PURCHASE: "PUR", REDEMPTION: "RED", SWITCH: "SWH_REG" };
const PLAN_PRODUCTS = {
  REGISTER: { SIP: "SIP_REG", XSIP: "XSIP_REG", STP: "STP_REG", SWP: "SWP_REG" },
  CANCEL: { SIP: "SIP_CAN", XSIP: "XSIP_CAN", STP: "STP_CAN", SWP: "SWP_CAN" },
  TOPUP: { SIP_TOPUP: "SIP_TOPUP" },
  STEPUP: { SIP: "SIP_STEPUP", XSIP: "SIP_STEPUP" },
};

function createLinkService({ repo, nse }) {
  async function resolve(userId, input) {
    const investor = await access.requireRegistered(repo, userId);
    if (input.target === "ACCOUNT") return { productType: "CL_ACT", productRefId: investor.client_code };
    if (!input.id) throw badRequest("id is required", { field: "id" });

    let productType;
    let productRefId;
    if (input.target === "ORDER") {
      const order = await access.owned(repo, "orders", userId, input.id, "Order");
      [productType, productRefId] = [ORDER_PRODUCTS[order.order_type], order.nse_order_id];
    } else if (input.target === "MANDATE") {
      const mandate = await access.owned(repo, "mandates", userId, input.id, "Mandate");
      [productType, productRefId] = ["MANDATE_AUTH", mandate.nse_mandate_id];
    } else {
      const plan = await access.owned(repo, "plans", userId, input.id, "Plan");
      [productType, productRefId] = [PLAN_PRODUCTS[input.action || "REGISTER"][plan.plan_type], plan.nse_reg_no];
    }
    if (!productType || !productRefId) throw conflict("NO_LINK", "No authorisation link is available for this item");
    return { productType, productRefId };
  }

  async function link(userId, body) {
    const input = validate(SHAPE, body);
    // NSE offers the step-up link only as a resent message.
    const resend = input.resend || input.action === "STEPUP";
    const request = await resolve(userId, input);

    if (resend) {
      const response = await nse.post("resendComm", request);
      if (String(response?.response_status || "").toUpperCase() !== "S") throw rejected(response?.error_remark);
      return { resent: true };
    }
    const response = await nse.post("getLink", request);
    if (!response?.firstHolderLink) throw rejected(response?.errorMessage || "No link is available");
    return {
      first_holder_link: response.firstHolderLink,
      second_holder_link: response.secondHolderLink || null,
      third_holder_link: response.thirdHolderLink || null,
    };
  }

  return { link };
}

module.exports = { createLinkService };
