// Clean & Restoration payment flow against a local development database.
// Uses a dedicated fake user (never a real customer wallet) and a fake Razorpay client;
// every row it creates is removed afterwards. Skips when the DB or migration is missing.
// Run: node --test --test-force-exit app/Essential/CleanAndRestoration/tests/payment.db.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

process.env.RAZOR_SECRET_KEY = process.env.RAZOR_SECRET_KEY || "test_secret_for_signatures";
const notification = require("../../../common/utils/notification");
const sent = [];
notification.notifyUser = (data) => sent.push({ type: data.type, userId: data.userId, ref: data.reference_id, screen: data.screen, refType: data.reference_type });
const db = require("../../../../config/database");
const pay = require("../services/paymentService");
const enq = require("../services/enquiryService");

const USER = 990000001, OTHER = 990000002, STAFF = 1;
let orderNo = 0;
pay._setRazorpay({ orders: { create: async (o) => ({ id: `order_CRTEST${Date.now()}_${orderNo++}`, amount: o.amount }) } });
const sign = (o, p) => crypto.createHmac("sha256", process.env.RAZOR_SECRET_KEY).update(`${o}|${p}`).digest("hex");
const wallet = async (u = USER) => Number((await db.query("SELECT balance FROM customer_wallet WHERE user_id=?", [u]))[0][0]?.balance ?? 0);
const created = [];
let ready = false;

async function newEnquiry(status = "CONTACTED") {
  const [[src]] = await db.query("SELECT i.category_id,i.service_type_id,i.category_name_snapshot,e.provider_id FROM essential_clean_restoration_enquiry_items i JOIN essential_clean_restoration_enquiries e ON e.id=i.enquiry_id LIMIT 1");
  const [r] = await db.query("INSERT INTO essential_clean_restoration_enquiries (provider_id,enquiry_no,service_type_id,customer_user_id,customer_name,customer_mobile,city_area,pincode,pickup_required,status) VALUES (?,?,?,?,'Test User','9000000000','Test','400001',1,?)",
    [src.provider_id, `CRTEST-${Date.now()}-${created.length}`, src.service_type_id, USER, status]);
  const [i] = await db.query("INSERT INTO essential_clean_restoration_enquiry_items (enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json) VALUES (?,?,?,?,'Test item',1,'{}')",
    [r.insertId, src.category_id, src.service_type_id, src.category_name_snapshot]);
  created.push(r.insertId);
  return { id: r.insertId, itemId: i.insertId };
}

test.before(async () => {
  try {
    ready = await pay.schemaReady();
    const [[row]] = await db.query("SELECT COUNT(*) n FROM essential_clean_restoration_enquiry_items");
    ready = ready && row.n > 0;
  } catch { ready = false; }
  if (!ready) return;
  // Fake test customers (no login: the password is not a valid hash).
  for (const u of [USER, OTHER]) await db.query("INSERT IGNORE INTO customer (user_id,name,password) VALUES (?,'C&R payment test','!test-account-no-login')", [u]);
  for (const u of [USER, OTHER]) await db.query("INSERT INTO customer_wallet (user_id,balance) VALUES (?,500) ON DUPLICATE KEY UPDATE balance=500", [u]);
});

test.after(async () => {
  if (ready) {
    for (const id of created) {
      const [[e]] = await db.query("SELECT enquiry_no FROM essential_clean_restoration_enquiries WHERE id=?", [id]);
      if (e) await db.query("DELETE FROM wallet_transactions WHERE user_id IN (?,?) AND description=?", [USER, OTHER, `Enquiry ${e.enquiry_no}`]);
      for (const t of ["payments", "enquiry_activities", "enquiry_items"]) await db.query(`DELETE FROM essential_clean_restoration_${t} WHERE enquiry_id=?`, [id]);
      await db.query("DELETE FROM essential_clean_restoration_enquiries WHERE id=?", [id]);
    }
    await db.query("DELETE FROM customer_wallet WHERE user_id IN (?,?)", [USER, OTHER]);
    await db.query("DELETE FROM notifications WHERE user_id IN (?,?)", [USER, OTHER]);
    await db.query("DELETE FROM customer WHERE user_id IN (?,?) AND name='C&R payment test'", [USER, OTHER]);
  }
  await db.end();
});

const skip = (t) => { if (!ready) { t.skip("local DB or payment migration not available"); return true; } return false; };

test("no bill: NOT_BILLED, no Pay Now; older CLOSED enquiry is not paid", async (t) => {
  if (skip(t)) return;
  const e = await newEnquiry("CLOSED");
  const [row] = await enq.listCustomer(USER, {}).then((rows) => rows.filter((r) => r.id === String(e.id)));
  assert.equal(row.paymentState, "NOT_BILLED");
  assert.equal(row.canPay, false);
  const bill = await pay.bill(e.id, USER);
  assert.equal(bill.billAvailable, false);
  assert.equal(bill.paymentState, "NOT_BILLED");
  await assert.rejects(pay.createOrder(e.id, USER, {}), { code: "PAYMENT_NOT_OPEN" });
});

test("bill saved -> PAYMENT_PENDING, Pay Now, one push routed to the enquiry", async (t) => {
  if (skip(t)) return;
  sent.length = 0;
  const e = await newEnquiry();
  const saved = await pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 449 }], pickupFee: 50 });
  assert.deepEqual([saved.finalAmount, saved.maxCoins, saved.status], [499, 54, "PAYMENT_PENDING"]);
  const detail = await enq.detail(e.id, USER);
  assert.equal(detail.paymentState, "PAYMENT_PENDING");
  assert.equal(detail.canPay, true);
  assert.equal(detail.billVersion, 1);
  assert.equal(detail.finalBill.totalAmount, 499);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(sent, [{ type: "clean_restoration_payment_requested", userId: USER, ref: String(e.id), screen: "CleanRestorationEnquiryDetail", refType: "clean_restoration_enquiry" }]);
});

test("another customer cannot see or pay the enquiry", async (t) => {
  if (skip(t)) return;
  const e = await newEnquiry();
  await pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 100 }] });
  await assert.rejects(pay.bill(e.id, OTHER), { status: 404 });
  await assert.rejects(pay.createOrder(e.id, OTHER, {}), { status: 404 });
  await assert.rejects(enq.detail(e.id, OTHER), { status: 404 });
});

test("double tap reuses the order; closing checkout keeps Pay Now; partial coins; verify + webhook idempotent", async (t) => {
  if (skip(t)) return;
  sent.length = 0;
  const e = await newEnquiry();
  await pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 449 }], pickupFee: 50 });
  const [a, b] = await Promise.all([pay.createOrder(e.id, USER, { coinsToUse: 54, billVersion: 1 }), pay.createOrder(e.id, USER, { coinsToUse: 54, billVersion: 1 })]);
  assert.equal(a.orderId, b.orderId, "double tap creates one order");
  assert.equal(a.amount, 44500);
  assert.equal(await wallet(), 446, "coins held once");
  // Customer closed / cancelled checkout: still payable, same order handed back.
  assert.equal((await pay.bill(e.id, USER)).canPay, true);
  await assert.rejects(pay.verify(e.id, USER, { razorpay_order_id: a.orderId, razorpay_payment_id: "pay_bad", razorpay_signature: "ab".repeat(32) }), { code: "PAYMENT_VERIFICATION_FAILED" });
  const paymentId = `pay_CRTEST${e.id}`;
  await pay.verify(e.id, USER, { razorpay_order_id: a.orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(a.orderId, paymentId) });
  await pay.processWebhook({ parsedBody: { event: "payment.captured", payload: { payment: { entity: { id: paymentId, order_id: a.orderId, amount: 44500, currency: "INR" } } } } });
  await pay.verify(e.id, USER, { razorpay_order_id: a.orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(a.orderId, paymentId) });
  assert.equal(await wallet(), 446, "coins deducted once");
  const [[enquiryNo]] = await db.query("SELECT enquiry_no FROM essential_clean_restoration_enquiries WHERE id=?", [e.id]);
  const [ledger] = await db.query("SELECT coins FROM wallet_transactions WHERE user_id=? AND description=?", [USER, `Enquiry ${enquiryNo.enquiry_no}`]);
  assert.deepEqual(ledger.map((l) => l.coins), [54]);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sent.filter((s) => s.type === "clean_restoration_paid").length, 1, "one paid push");
  const bill = await pay.bill(e.id, USER);
  assert.equal(bill.paymentState, "PAID");
  assert.equal(bill.canPay, false);
  assert.equal(bill.payment.paymentId, paymentId);
  await assert.rejects(pay.createOrder(e.id, USER, {}), { code: "ALREADY_PAID" });
  await assert.rejects(pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 1 }] }), { status: 409 });
  // Closing a paid enquiry keeps it paid.
  await enq.status(e.id, STAFF, { status: "CLOSED" });
  assert.equal((await enq.detail(e.id, USER)).paymentState, "PAID");
});

test("webhook with a wrong amount is ignored", async (t) => {
  if (skip(t)) return;
  const e = await newEnquiry();
  await pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 200 }] });
  const o = await pay.createOrder(e.id, USER, {});
  await pay.processWebhook({ parsedBody: { event: "payment.captured", payload: { payment: { entity: { id: `pay_CRWRONG${e.id}`, order_id: o.orderId, amount: 100, currency: "INR" } } } } });
  assert.equal((await pay.bill(e.id, USER)).paymentState, "PAYMENT_PENDING");
});

test("bill edited before payment: old version rejected, held coins returned, new bill payable", async (t) => {
  if (skip(t)) return;
  const e = await newEnquiry();
  await pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 300 }] });
  const before = await wallet();
  await pay.createOrder(e.id, USER, { coinsToUse: 36, billVersion: 1 });
  assert.equal(await wallet(), before - 36);
  await pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 250 }] });
  assert.equal(await wallet(), before, "coins returned when the bill changes");
  await assert.rejects(pay.createOrder(e.id, USER, { coinsToUse: 0, billVersion: 1 }), { code: "BILL_CHANGED" });
  const bill = await pay.bill(e.id, USER);
  assert.deepEqual([bill.billVersion, bill.totalAmount, bill.maxCoins], [2, 250, 30]);
  const o = await pay.createOrder(e.id, USER, { coinsToUse: 30, billVersion: 2 });
  assert.equal(o.amount, 22000);
});

test("coins covering the whole bill settle without Razorpay; too many coins rejected", async (t) => {
  if (skip(t)) return;
  const e = await newEnquiry();
  await pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 20 }] });
  const bill = await pay.bill(e.id, USER);
  assert.equal(bill.maxCoins, 2);
  await assert.rejects(pay.createOrder(e.id, USER, { coinsToUse: 3 }), { status: 400 });
  // A bill where coins may cover everything (staff-set limit).
  const f = await newEnquiry();
  await pay.saveFinalBill(f.id, STAFF, { items: [{ itemId: f.itemId, finalPrice: 20, maxCoins: 20 }] });
  const before = await wallet();
  const result = await pay.createOrder(f.id, USER, { coinsToUse: 20 });
  assert.deepEqual([result.paymentRequired, result.status], [false, "PAID"]);
  assert.equal(await wallet(), before - 20);
  assert.equal((await pay.bill(f.id, USER)).paymentState, "PAID");
});

test("cancelling an unpaid bill returns held coins", async (t) => {
  if (skip(t)) return;
  const e = await newEnquiry();
  await pay.saveFinalBill(e.id, STAFF, { items: [{ itemId: e.itemId, finalPrice: 100 }] });
  const before = await wallet();
  await pay.createOrder(e.id, USER, { coinsToUse: 12 });
  await enq.status(e.id, STAFF, { status: "CANCELLED" });
  assert.equal(await wallet(), before);
  assert.equal((await pay.bill(e.id, USER)).canPay, false);
});
