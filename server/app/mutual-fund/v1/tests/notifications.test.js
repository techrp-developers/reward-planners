/** Notifications and reminders. No database, network or push service. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { memoryRepo } = require("./helpers");
const { createNotificationService, nextDueDate, addMonths } = require("../services/notificationService");

// 11:30 in India on 18 December 2026.
const NOW = new Date("2026-12-18T06:00:00Z");
const RECENT = "2026-12-18 05:00:00";
const OLD = "2026-12-14 05:00:00";

async function setup() {
  const repo = memoryRepo();
  const sent = [];
  const service = createNotificationService({ repo, notify: (data) => { sent.push(data); }, now: () => NOW });
  await repo.insert("schemes", { scheme_code: "ALPHA-R-GR", scheme_name: "Alpha Bluechip Fund", synced_at: RECENT });
  await repo.insert("schemes", { scheme_code: "BETA-R-GR", scheme_name: "Beta Liquid Fund", synced_at: RECENT });
  return { repo, sent, service };
}

const order = (patch) => ({ user_id: 1, order_type: "PURCHASE", scheme_code: "ALPHA-R-GR", amount: "1000.00", all_units: "N", status: "SUBMITTED", payment_status: "SUCCESS", created_at: RECENT, updated_at: RECENT, ...patch });
const keys = (sent) => sent.map((data) => data.idempotency_key).sort();

test("dates: month ends are kept, and the next due date follows the plan's own schedule", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-11-30", 3), "2027-02-28");
  assert.equal(addMonths("2026-12-15", 1), "2027-01-15");
  const monthly = { frequency: "MONTHLY", start_date: "2026-01-31", installments: 12 };
  assert.equal(nextDueDate(monthly, "2026-02-01"), "2026-02-28");
  assert.equal(nextDueDate(monthly, "2026-03-01"), "2026-03-31");
  assert.equal(nextDueDate({ ...monthly, installments: 2 }, "2026-03-01"), null, "all instalments are done");
  assert.equal(nextDueDate({ ...monthly, end_date: "2026-02-15" }, "2026-03-01"), null, "past the end date");
  assert.equal(nextDueDate({ frequency: "WEEKLY", start_date: "2026-12-01", installments: 0 }, "2026-12-19"), "2026-12-22");
  assert.equal(nextDueDate({ frequency: "FORTNIGHTLY", start_date: "2026-12-01" }, "2026-12-16"), "2026-12-29");
  assert.equal(nextDueDate({ frequency: "QUARTERLY", start_date: "2026-09-19", installments: 4 }, "2026-12-19"), "2026-12-19");
  assert.equal(nextDueDate({ frequency: "DAILY", start_date: "2026-12-01" }, "2026-12-19"), null, "no daily reminders");
  assert.equal(nextDueDate({ frequency: "MONTHLY" }, "2026-12-19"), null);
});

test("every state change produces one notification with a fixed key, and old changes are ignored", async () => {
  const { repo, sent, service } = await setup();
  const id = {};
  id.purchase = await repo.insert("orders", order({ allotted_units: "4.5", allotted_amount: "1000" }));
  id.redemption = await repo.insert("orders", order({ order_type: "REDEMPTION", amount: null, allotted_units: "2", all_units: "N" }));
  id.switch = await repo.insert("orders", order({ order_type: "SWITCH", to_scheme_code: "BETA-R-GR", allotted_units: "3" }));
  id.cancelled = await repo.insert("orders", order({ status: "CANCELLED" }));
  await repo.insert("orders", order({ status: "FAILED", remark: "Client status is inactive." })); // the user saw this at once
  await repo.insert("orders", order({ allotted_units: "9", updated_at: OLD, created_at: OLD })); // too old to scan
  id.paid = await repo.insert("payments", { user_id: 1, payment_mode: "UPI", amount: "1000.00", status: "SUCCESS", created_at: RECENT, updated_at: RECENT });
  id.payFailed = await repo.insert("payments", { user_id: 1, payment_mode: "UPI", amount: "500.00", status: "FAILED", nse_ref_no: "N1", created_at: RECENT, updated_at: RECENT });
  await repo.insert("payments", { user_id: 1, payment_mode: "UPI", amount: "700.00", status: "FAILED", created_at: RECENT, updated_at: RECENT }); // never reached NSE
  id.approved = await repo.insert("mandates", { user_id: 1, mandate_type: "E", amount: "10000.00", status: "APPROVED", created_at: RECENT, updated_at: RECENT });
  id.mandateFailed = await repo.insert("mandates", { user_id: 1, mandate_type: "E", amount: "5000.00", status: "FAILED", nse_mandate_id: "M9", remark: "Bank rejected", created_at: RECENT, updated_at: RECENT });
  await repo.insert("mandates", { user_id: 1, mandate_type: "E", amount: "100.00", status: "FAILED", created_at: RECENT, updated_at: RECENT });
  id.planRegistered = await repo.insert("plans", { user_id: 1, plan_type: "SIP", scheme_code: "ALPHA-R-GR", amount: "2000.00", status: "REGISTERED", nse_reg_no: "S1", created_at: RECENT, updated_at: RECENT });
  id.planCancelled = await repo.insert("plans", { user_id: 1, plan_type: "XSIP", scheme_code: "BETA-R-GR", amount: "500.00", status: "CANCELLED", created_at: RECENT, updated_at: RECENT });
  id.planPaused = await repo.insert("plans", { user_id: 1, plan_type: "SIP", scheme_code: "BETA-R-GR", amount: "500.00", status: "PAUSED", created_at: RECENT, updated_at: RECENT });
  id.investor = await repo.insert("investors", { user_id: 1, client_code: "RP1", status: "ACTIVE", created_at: RECENT, updated_at: RECENT });
  await repo.insert("investors", { user_id: 2, client_code: "RP2", status: "REGISTERED", created_at: RECENT, updated_at: RECENT });

  const result = await service.scan();
  assert.deepEqual(keys(sent), [
    `mf:investor:${id.investor}:active`, `mf:mandate:${id.approved}:approved`, `mf:mandate:${id.mandateFailed}:failed`,
    `mf:order:${id.purchase}:allotted`, `mf:order:${id.redemption}:allotted`, `mf:order:${id.switch}:allotted`,
    `mf:order:${id.cancelled}:cancelled`, `mf:payment:${id.paid}:success`, `mf:payment:${id.payFailed}:failed`,
    `mf:plan:${id.planRegistered}:registered`, `mf:plan:${id.planCancelled}:cancelled`, `mf:plan:${id.planPaused}:paused:2026-12-18`,
  ].sort());
  assert.equal(result.sent, 12);

  const byKey = Object.fromEntries(sent.map((data) => [data.idempotency_key, data]));
  assert.equal(byKey[`mf:order:${id.purchase}:allotted`].message, "4.5 units of Alpha Bluechip Fund were allotted for ₹1,000.");
  assert.equal(byKey[`mf:order:${id.switch}:allotted`].message, "Your switch from Alpha Bluechip Fund into Beta Liquid Fund is complete.");
  assert.equal(byKey[`mf:mandate:${id.mandateFailed}:failed`].message, "Your autopay mandate was not approved: Bank rejected");
  assert.equal(byKey[`mf:payment:${id.payFailed}:failed`].message, "Your payment of ₹500 was not completed. You can try again from your orders.");
  const first = byKey[`mf:order:${id.purchase}:allotted`];
  assert.deepEqual(
    [first.userId, first.module, first.type, first.reference_type, first.reference_id, first.priority, first.screen, first.action_url],
    [1, "mutual_fund", "mf_order_allotted", "mf_order", id.purchase, "high", "MfOrderDetails", `/mutual-funds/orders/${id.purchase}`],
  );

  // Scanning again repeats the same keys: the inbox ignores keys it already holds.
  sent.length = 0;
  await service.scan();
  assert.equal(sent.length, 12);
  assert.equal(new Set(keys(sent)).size, 12);
});

test("SIP reminders go out the day before, mandate expiry two weeks ahead, and only once per key", async () => {
  const { repo, sent, service } = await setup();
  const plan = (patch) => ({ user_id: 1, plan_type: "SIP", scheme_code: "ALPHA-R-GR", amount: "2000.00", frequency: "MONTHLY", start_date: "2026-11-19", installments: 12, status: "REGISTERED", created_at: RECENT, updated_at: RECENT, ...patch });
  const due = {};
  due.monthly = await repo.insert("plans", plan({})); // due 19 December: tomorrow
  await repo.insert("plans", plan({ start_date: "2026-11-20" })); // due the day after
  due.weekly = await repo.insert("plans", plan({ plan_type: "XSIP", frequency: "WEEKLY", start_date: "2026-12-05", amount: "300.00" })); // 5, 12, 19 December
  await repo.insert("plans", plan({ frequency: "DAILY" }));
  await repo.insert("plans", plan({ status: "CANCELLED" }));
  await repo.insert("plans", plan({ installments: 1 })); // finished
  await repo.insert("plans", plan({ plan_type: "STP" })); // not a SIP
  due.mandate = await repo.insert("mandates", { user_id: 2, mandate_type: "E", amount: "10000.00", status: "APPROVED", end_date: "2026-12-25", created_at: RECENT });
  await repo.insert("mandates", { user_id: 2, mandate_type: "E", amount: "10000.00", status: "APPROVED", end_date: "2027-03-01", created_at: RECENT });
  await repo.insert("mandates", { user_id: 2, mandate_type: "E", amount: "10000.00", status: "APPROVED", end_date: "2026-12-01", created_at: RECENT });
  await repo.insert("mandates", { user_id: 2, mandate_type: "E", amount: "10000.00", status: "FAILED", end_date: "2026-12-25", created_at: RECENT });

  const result = await service.remind();
  assert.deepEqual(keys(sent), [`mf:mandate:${due.mandate}:expiring:2026-12-25`, `mf:plan:${due.monthly}:due:2026-12-19`, `mf:plan:${due.weekly}:due:2026-12-19`].sort());
  assert.equal(result.sent, 3);
  const weekly = sent.find((data) => data.idempotency_key === `mf:plan:${due.weekly}:due:2026-12-19`);
  assert.equal(weekly.message, "Your XSIP of ₹300 in Alpha Bluechip Fund is due tomorrow. Keep enough balance in your bank account.");
  assert.equal(weekly.userId, 1);
  assert.equal(sent.find((data) => data.userId === 2).message.includes("2026-12-25"), true);
});

test("a failing notifier never breaks the run and the run waits for slow sends", async () => {
  const repo = memoryRepo();
  await repo.insert("payments", { user_id: 1, payment_mode: "UPI", amount: "100.00", status: "SUCCESS", created_at: RECENT, updated_at: RECENT });
  await repo.insert("payments", { user_id: 2, payment_mode: "UPI", amount: "200.00", status: "SUCCESS", created_at: RECENT, updated_at: RECENT });
  await repo.insert("payments", { user_id: 3, payment_mode: "UPI", amount: "300.00", status: "SUCCESS", created_at: RECENT, updated_at: RECENT });

  let finished = 0;
  const quiet = console.error;
  console.error = () => {};
  try {
    const service = createNotificationService({
      repo, now: () => NOW,
      notify: (data) => {
        if (data.userId === 1) throw new Error("push service down");
        if (data.userId === 2) return Promise.reject(new Error("rejected later"));
        return new Promise((resolve) => setTimeout(() => { finished += 1; resolve(); }, 20));
      },
    });
    const result = await service.scan();
    assert.equal(result.sent, 2, "the one that threw synchronously is not counted");
    assert.equal(finished, 1, "the run did not return before the slow send finished");
  } finally { console.error = quiet; }
});
