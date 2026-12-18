/**
 * The "Activity" screen: one newest-first timeline of everything the investor did,
 * merged from orders, payments, SIP/STP/SWP plans and mandates. Read only, and every
 * query is scoped to the signed-in user.
 */
const { badRequest } = require("../utils/errors");

const PER_TABLE = 100;
const money = (value) => (value === null || value === undefined || value === "" ? null : Number(value));
const at = (value) => String(value || "").slice(0, 19).replace("T", " ");

const ORDER_TITLES = { PURCHASE: "Purchase", REDEMPTION: "Redemption", SWITCH: "Switch" };

/** DONE, IN_PROGRESS or FAILED: the colour the app shows, whatever the detailed status is. */
function orderGroup(order) {
  if (Number(order.allotted_units) > 0) return "DONE";
  if (["FAILED", "CANCELLED"].includes(order.status)) return "FAILED";
  return "IN_PROGRESS";
}

const PLAN_GROUPS = { REGISTERED: "DONE", PAUSED: "DONE", CANCELLED: "FAILED", FAILED: "FAILED" };
const MANDATE_GROUPS = { APPROVED: "DONE", FAILED: "FAILED" };
const PAYMENT_GROUPS = { SUCCESS: "DONE", FAILED: "FAILED" };

function createActivityService({ repo }) {
  async function timeline(userId, query = {}) {
    const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 30, 1), 100);
    const before = query.before ? String(query.before) : null;
    if (before && !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/.test(before)) {
      throw badRequest("before must be YYYY-MM-DD or YYYY-MM-DD HH:MM:SS", { field: "before" });
    }

    const [orders, plans, mandates, payments] = await Promise.all(
      ["orders", "plans", "mandates", "payments"].map((table) => repo.findMany(table, { user_id: userId }, { limit: PER_TABLE })),
    );
    const codes = [...new Set([...orders, ...plans].flatMap((row) => [row.scheme_code, row.to_scheme_code]).filter(Boolean))];
    const names = new Map((await repo.schemesByCode(codes)).map((row) => [row.scheme_code, row.scheme_name]));
    const nameOf = (code) => names.get(code) || code;

    const events = [
      ...orders.map((order) => ({
        type: "ORDER", id: order.id, at: at(order.created_at),
        title: `${ORDER_TITLES[order.order_type] || order.order_type}: ${nameOf(order.scheme_code)}`,
        subtitle: order.order_type === "SWITCH" && order.to_scheme_code ? `Into ${nameOf(order.to_scheme_code)}` : order.remark || null,
        amount: money(order.allotted_amount) ?? money(order.amount), units: money(order.allotted_units) ?? money(order.units),
        status: order.status, status_group: orderGroup(order),
        detail: Number(order.allotted_units) > 0 ? "Units allotted" : order.payment_status === "PENDING" && order.order_type === "PURCHASE" ? "Payment pending" : null,
      })),
      ...plans.map((plan) => ({
        type: "PLAN", id: plan.id, at: at(plan.created_at),
        title: `${plan.plan_type}: ${nameOf(plan.scheme_code)}`,
        subtitle: [plan.frequency, plan.installments ? `${plan.installments} instalments` : null].filter(Boolean).join(", ") || plan.remark || null,
        amount: money(plan.amount), units: money(plan.units),
        status: plan.status, status_group: PLAN_GROUPS[plan.status] || "IN_PROGRESS", detail: null,
      })),
      ...mandates.map((mandate) => ({
        type: "MANDATE", id: mandate.id, at: at(mandate.created_at),
        title: `${mandate.mandate_type === "E" ? "eMandate" : "Mandate"} for autopay`,
        subtitle: mandate.remark || null, amount: money(mandate.amount), units: null,
        status: mandate.status, status_group: MANDATE_GROUPS[mandate.status] || "IN_PROGRESS", detail: null,
      })),
      ...payments.map((payment) => ({
        type: "PAYMENT", id: payment.id, at: at(payment.created_at),
        title: `Payment by ${payment.payment_mode}`, subtitle: payment.remark || null, amount: money(payment.amount), units: null,
        status: payment.status, status_group: PAYMENT_GROUPS[payment.status] || "IN_PROGRESS", detail: null,
      })),
    ]
      .filter((event) => !before || event.at < before)
      .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id);

    const page = events.slice(0, limit);
    return { events: page, next_before: events.length > limit ? page.at(-1).at : null };
  }

  return { timeline };
}

module.exports = { createActivityService };
