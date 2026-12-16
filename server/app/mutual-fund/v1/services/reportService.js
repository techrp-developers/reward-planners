/**
 * Investor-facing reports.
 *
 * Every request is limited to the signed-in user's own client code (or PAN or
 * order numbers), and every returned row is checked again, because NSE ignores
 * some filters when others are present. Rows that cannot be attributed to the
 * user are dropped.
 */
const { validate, date } = require("../utils/schema");
const { badRequest, notFound } = require("../utils/errors");
const { todayIso, addDays, daysBetween, dash } = require("../utils/dates");
const envelope = require("../nse/envelope");
const access = require("./investorAccess");

const iso = (value) => value;

/**
 * maxDays: widest from/to range NSE allows. dates: NSE's format.
 * forward: the report lists upcoming instalments, so it looks ahead from today.
 * body(ctx): the request, given already formatted from/to and the investor.
 */
const filters = (extra) => (ctx) => ({ from_date: ctx.from, to_date: ctx.to, client_code: ctx.clientCode, ...extra });
const orderFilters = (extra) => filters({
  trans_type: "ALL", order_type: "ALL", sub_order_type: "ALL", order_status: "", settlement_type: "",
  order_ids: "", member_unique_ids: "", ...extra,
});
const statementFilters = (extra) => filters({
  order_ids: "", order_type: "ALL", sub_order_type: "ALL", transaction_type: "", order_status: "",
  settlement_type: "", member_unique_ids: "", ...extra,
});
const registrationReport = (endpoint, idParam, extra = {}) => ({
  endpoint, maxDays: 30, format: dash, body: filters({ [idParam]: "", member_unique_ids: "", ...extra }),
});
const dueReport = (endpoint, idParam) => ({
  endpoint, maxDays: 7, format: dash, forward: true, body: filters({ [idParam]: "" }),
});
const payoutReport = (endpoint) => ({
  endpoint, maxDays: 30, format: dash, needsOrders: "REDEMPTION",
  body: (ctx) => ({ report_type: "Order Date", from_date: ctx.from, to_date: ctx.to, amc_code: "", order_id: ctx.orderIds, member_unique_ids: "" }),
});

const REPORTS = Object.freeze({
  "orders": { endpoint: "orderStatus", maxDays: 6, format: iso, body: orderFilters() },
  "provisional-orders": { endpoint: "provisionalOrders", maxDays: 6, format: iso, body: orderFilters({ date_type: "REQUEST DATE" }) },
  "allotments": { endpoint: "allotments", maxDays: 30, format: dash, body: statementFilters({ date_type: "ORD_DATE" }) },
  "redemptions": { endpoint: "redemptions", maxDays: 30, format: dash, body: statementFilters() },
  "redemption-payouts": payoutReport("redemptionPayout"),
  "redemption-payouts-non-demat": payoutReport("redemptionPayoutNonDemat"),
  "transactions": {
    endpoint: "transactionDetail", maxDays: 7, format: dash,
    body: filters({ applicant_name: "", pan: "", order_id: "", systematic_reg_id: "", date_type: "REQUEST_DATE" }),
  },
  "order-lifecycle": { endpoint: "orderLifecycle", maxDays: 7, format: dash, body: filters({ Product_type: "", product_id: "" }) },
  "fatca": {
    endpoint: "fatcaReport", maxDays: 30, format: dash, byPan: true,
    body: (ctx) => ({ pan_pkern_no: ctx.pan, from_date: ctx.from, to_date: ctx.to }),
  },
  "elog-uploads": { endpoint: "elogReport", maxDays: 30, format: dash, body: filters() },
  "aof-uploads": { endpoint: "aofReport", maxDays: 30, format: dash, body: filters() },
  "sip-registrations": registrationReport("sipRegReport", "sip_reg_id"),
  "sip-cancellations": registrationReport("sipCancelReport", "sip_reg_id"),
  "sip-dues": dueReport("sipDueReport", "sip_reg_id"),
  "sip-topups": registrationReport("sipTopupReport", "parent_sip_reg_id"),
  "sip-step-ups": registrationReport("stepUpReport", "sip_reg_id"),
  "xsip-registrations": registrationReport("xsipRegReport", "xsip_reg_id"),
  "xsip-cancellations": registrationReport("xsipCancelReport", "xsip_reg_id"),
  "xsip-dues": dueReport("xsipDueReport", "xsip_reg_id"),
  "xsip-topups": registrationReport("xsipTopupReport", "parent_xsip_reg_id"),
  "stp-registrations": registrationReport("stpRegReport", "stp_reg_id"),
  "stp-cancellations": registrationReport("stpCancelReport", "stp_reg_id"),
  "stp-dues": dueReport("stpDueReport", "stp_reg_id"),
  "swp-registrations": registrationReport("swpRegReport", "swp_reg_id"),
  "swp-cancellations": registrationReport("swpCancelReport", "swp_reg_id"),
  "swp-dues": dueReport("swpDueReport", "swp_reg_id"),
});

/** Defaults to the widest allowed window ending today (or starting today for dues). */
function dateRange(spec, query) {
  const input = validate({ from_date: date(), to_date: date() }, query);
  const today = todayIso();
  let { from_date: from, to_date: to } = input;
  if (spec.forward) {
    from = from || today;
    to = to || addDays(from, spec.maxDays);
    if (from < today) throw badRequest("from_date cannot be in the past for this report", { field: "from_date" });
  } else {
    to = to || (from ? addDays(from, spec.maxDays) : today);
    from = from || addDays(to, -spec.maxDays);
  }
  const span = daysBetween(from, to);
  if (span < 0 || span > spec.maxDays) {
    throw badRequest(`The date range for this report can be at most ${spec.maxDays} days`, { field: "to_date" });
  }
  return { from, to };
}

function createReportService({ repo, nse, vault }) {
  async function run(userId, name, query = {}) {
    const spec = Object.hasOwn(REPORTS, name) ? REPORTS[name] : null;
    if (!spec) throw notFound("Report");
    const { from, to } = dateRange(spec, query);
    const investor = await access.requireRegistered(repo, userId);
    const ctx = { from: spec.format(from), to: spec.format(to), clientCode: investor.client_code };
    const result = (rows) => ({ report: name, from_date: from, to_date: to, count: rows.length, rows });

    if (spec.needsOrders) {
      const orders = await repo.findMany("orders", { user_id: userId, order_type: spec.needsOrders }, { limit: 50 });
      ctx.orderIds = orders.map((order) => order.nse_order_id).filter(Boolean).join(",");
      // An empty order filter would ask NSE for every client's payouts.
      if (!ctx.orderIds) return result([]);
    }
    if (spec.byPan) {
      ctx.pan = vault.open(investor.ucc_sealed).primary_holder_pan;
      if (!ctx.pan) return result([]);
    }

    const rows = envelope.reportRows(await nse.post(spec.endpoint, spec.body(ctx)));
    if (!spec.byPan) return result(access.onlyOwnRows(rows, investor.client_code));
    return result(rows.filter((row) =>
      [row.pan_rp, row.pan_pkern_no, row.pan].some((value) => String(value || "").toUpperCase() === ctx.pan)));
  }

  return { run, names: () => Object.keys(REPORTS) };
}

module.exports = { createReportService, REPORTS };
