/**
 * Background settlement: asks NSE about everything still waiting for a result, so
 * statuses move on without the app having to call "refresh".
 *
 * Each item is settled on its own; one NSE failure never stops the rest. Run it
 * from a scheduler (npm run mf:settle, every 10-15 minutes).
 */
const OPEN = {
  investors: ["UCC_UNKNOWN", "UCC_SUBMITTING", "REGISTERED"],
  orders: ["SUBMITTING", "UNKNOWN", "SUBMITTED", "CANCELLING"],
  mandates: ["SUBMITTING", "UNKNOWN", "REGISTERED"],
  plans: ["SUBMITTING", "UNKNOWN", "REGISTERED", "PAUSED", "CANCELLING", "CANCEL_REQUESTED"],
  payments: ["UNKNOWN", "INITIATED", "AWAITING_CONFIRMATION"],
};
const DAY_MS = 24 * 3600 * 1000;

function createSettleService({ repo, onboarding, orders, mandates, plans, payments, now = () => new Date() }) {
  const recent = (row, days) => {
    const value = row.created_at;
    const created = value instanceof Date ? value : new Date(`${String(value).replace(" ", "T")}Z`);
    return Number.isNaN(created.getTime()) || now().getTime() - created.getTime() < days * DAY_MS;
  };

  async function each(table, statuses, days, task, summary) {
    const rows = await repo.findMany(table, { status: statuses }, { limit: 200 });
    for (const row of rows) {
      if (!recent(row, days)) continue;
      summary.checked += 1;
      try {
        await task(row);
      } catch (error) {
        summary.errors += 1;
        console.error(`[mf] settle ${table} #${row.id}: ${error.code || error.name}`);
      }
    }
  }

  /** Returns how many items were checked and how many could not be. */
  async function run() {
    const summary = { checked: 0, errors: 0 };
    await each("investors", OPEN.investors, 60, (row) => (
      row.status === "REGISTERED" ? onboarding.refreshStatus(row.user_id) : onboarding.reconcileUcc(row.user_id)), summary);
    await each("mandates", OPEN.mandates, 90, (row) => mandates.refresh(row.user_id, row.id), summary);
    await each("orders", OPEN.orders, 30, (row) => orders.refresh(row.user_id, row.id), summary);
    await each("plans", OPEN.plans, 400, (row) => plans.refresh(row.user_id, row.id), summary);
    // Only UPI has a status API; other modes settle through their orders above.
    await each("payments", OPEN.payments, 30, (row) => payments.get(row.user_id, row.id), summary);
    return summary;
  }

  return { run };
}

module.exports = { createSettleService };
