/**
 * The "Due" section: what needs the investor's attention, in three parts.
 *
 *   actions            things only the investor can do (authorise an order, pay, approve a mandate, accept terms)
 *   sips               SIP and XSIP instalments coming up
 *   mandates_expiring  autopay mandates that end soon
 *
 * Everything is read from our own records (kept current by `refresh` and `mf:settle`), so the call
 * is cheap and never asks NSE. It only ever shows the caller's own items.
 */
const { nextDueDate } = require("./notificationService");
const { todayIso, addDays } = require("../utils/dates");
const { badRequest } = require("../utils/errors");

const DEFAULT_DAYS = 30;
const MAX_DAYS = 90;
const RECENT_ORDER_DAYS = 7; // NSE lets an unpaid order lapse in a few days
const RECENT_MANDATE_DAYS = 14;
const DEAD_ORDER_STATUS = /^(INVALID|REJECTED|CANCEL)/i;

const day = (value) => String(value || "").slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

function createDueService({ repo, terms, now = () => new Date() }) {
  const names = async (rows) => {
    const codes = [...new Set(rows.map((row) => row.scheme_code).filter(Boolean))];
    return new Map((codes.length ? await repo.schemesByCode(codes) : []).map((row) => [row.scheme_code, row.scheme_name]));
  };

  async function get(userId, query = {}) {
    const raw = query.days;
    if (raw !== undefined && (typeof raw !== "string" || !/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > MAX_DAYS)) {
      throw badRequest(`days must be a number from 1 to ${MAX_DAYS}`, { field: "days" });
    }
    const days = raw === undefined ? DEFAULT_DAYS : Number(raw);
    const today = todayIso(now());
    const horizon = addDays(today, days);

    const [orders, mandates, plans, termsState] = await Promise.all([
      repo.findMany("orders", { user_id: userId, status: ["SUBMITTED"], order_type: "PURCHASE" }, { limit: 200 }),
      repo.findMany("mandates", { user_id: userId, status: ["REGISTERED", "APPROVED"] }, { limit: 200 }),
      repo.findMany("plans", { user_id: userId, status: ["REGISTERED"] }, { limit: 200 }),
      terms ? terms.status(userId) : { required: false, accepted: true },
    ]);
    const schemeNames = await names([...orders, ...plans]);
    const nameOf = (code) => schemeNames.get(code) || code;

    const actions = [];
    if (termsState.required && !termsState.accepted) {
      actions.push({
        type: "TERMS", priority: 1, title: "Accept the terms and risk disclosure",
        message: "You need to accept the latest terms before you can invest.",
        reference_type: "terms", reference_id: null, expires_on: null,
        action: { label: "Read and accept", method: "GET", path: "/terms", body: null, url: termsState.url || null },
      });
    }

    for (const order of orders) {
      const created = day(order.created_at);
      if (!created || daysBetween(created, today) > RECENT_ORDER_DAYS) continue;
      if (!["PENDING", "INITIATED"].includes(order.payment_status)) continue;
      if (DEAD_ORDER_STATUS.test(String(order.nse_order_status || ""))) continue;
      const needsAuthorisation = /2FA/i.test(String(order.remark || ""));
      actions.push({
        type: needsAuthorisation ? "ORDER_AUTHORISE" : "ORDER_PAY",
        priority: 2,
        title: needsAuthorisation ? "Authorise your order" : "Complete payment for your order",
        message: `${nameOf(order.scheme_code)}: ₹${Number(order.amount).toLocaleString("en-IN")}`,
        reference_type: "order", reference_id: order.id, expires_on: null,
        // Until the member is "trusted" NSE only takes payment on its own page: the same link serves both steps.
        action: { label: needsAuthorisation ? "Authorise" : "Pay", method: "POST", path: "/links", body: { target: "ORDER", id: order.id } },
      });
    }

    for (const mandate of mandates) {
      const end = day(mandate.end_date);
      if (mandate.status === "REGISTERED" && end >= today && daysBetween(day(mandate.created_at), today) <= RECENT_MANDATE_DAYS) {
        actions.push({
          type: "MANDATE_AUTHORISE", priority: 3, title: "Approve your autopay mandate",
          message: `Autopay of up to ₹${Number(mandate.amount).toLocaleString("en-IN")} until ${end} needs your bank's approval.`,
          reference_type: "mandate", reference_id: mandate.id, expires_on: null,
          action: { label: "Approve", method: "POST", path: "/links", body: { target: "MANDATE", id: mandate.id } },
        });
      }
    }

    const mandateById = new Map(mandates.map((mandate) => [mandate.id, mandate]));
    const sips = [];
    for (const plan of plans) {
      if (!["SIP", "XSIP"].includes(plan.plan_type)) continue;
      const due = nextDueDate(plan, today);
      if (!due || due > horizon) continue;
      const mandate = plan.mandate_id ? mandateById.get(plan.mandate_id) : null;
      const mandateEnd = mandate ? day(mandate.end_date) : null;
      sips.push({
        plan_id: plan.id, plan_type: plan.plan_type, scheme_code: plan.scheme_code, scheme_name: nameOf(plan.scheme_code),
        amount: plan.amount, frequency: plan.frequency, due_date: due, days_left: daysBetween(today, due),
        mandate_id: plan.mandate_id || null,
        warning: mandateEnd && mandateEnd < due ? "Your autopay mandate ends before this instalment. Set up a new one." : null,
      });
    }
    sips.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.plan_id - b.plan_id);

    const expiring = mandates
      .filter((mandate) => mandate.status === "APPROVED" && day(mandate.end_date) >= today && day(mandate.end_date) <= horizon)
      .map((mandate) => ({
        mandate_id: mandate.id, amount: mandate.amount, end_date: day(mandate.end_date), days_left: daysBetween(today, day(mandate.end_date)),
      }))
      .sort((a, b) => a.end_date.localeCompare(b.end_date));

    actions.sort((a, b) => a.priority - b.priority || String(a.reference_id).localeCompare(String(b.reference_id)));
    return {
      as_of: today, days,
      counts: { actions: actions.length, sips: sips.length, mandates_expiring: expiring.length, total: actions.length + sips.length + expiring.length },
      actions, sips, mandates_expiring: expiring,
    };
  }

  return { get };
}

module.exports = { createDueService };
