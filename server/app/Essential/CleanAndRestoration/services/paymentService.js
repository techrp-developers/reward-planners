// Clean and Restoration: final bill (staff) and Razorpay payment (customer).
//
// Flow: staff save the final bill once the service is done -> PAYMENT_PENDING.
// The customer chooses how many coins to use; the server works out the amount, holds the
// coins (takes them from the wallet) and creates a Razorpay order. Verify or the webhook
// marks the attempt PAID, writes the coin debit to the wallet ledger and moves the enquiry
// to PAID. A newer attempt, a new bill or a cancellation gives held coins back.
// Amounts always come from the database, never from the client. 1 coin = Rs 1.
const crypto = require('crypto');
const db = require('../../../../config/database');
const v = require('../validators/enquiryValidator');

const MODULE = 'clean_restoration';
const { notifyUser } = require('../../../common/utils/notification');

// Push + inbox notification to the customer. Runs after commit and never fails the request.
async function notifyCustomer(enquiryId, kind, extra = {}) {
  try {
    const [[e]] = await db.execute(`SELECT customer_user_id,enquiry_no,final_amount FROM essential_clean_restoration_enquiries WHERE id=?`, [enquiryId]);
    if (!e) return;
    const text = kind === 'payment_requested'
      ? { title: 'Service complete - pay now', message: `Your Clean & Restoration service (${e.enquiry_no}) is complete. Bill ₹${Number(e.final_amount)}. Tap to pay and use your coins.` }
      : { title: 'Payment received', message: `We received your payment for ${e.enquiry_no}. Thank you!` };
    notifyUser({
      userId: e.customer_user_id, module: 'essential', type: `clean_restoration_${kind}`, icon: 'sparkles', priority: 'high',
      ...text, reference_type: 'clean_restoration_enquiry', reference_id: String(enquiryId),
      action_url: `/essential/clean-and-restoration/enquiries/${enquiryId}`, screen: 'CleanRestorationEnquiryDetail',
      idempotency_key: `clean-restoration-${kind}:${enquiryId}:${extra.key ?? ''}`,
    }, `clean restoration ${kind} notification`);
  } catch (err) {
    console.error('[CleanAndRestoration] notification failed', err.message);
  }
}
exports._notifyCustomer = notifyCustomer;
const T = {
  enquiries: 'essential_clean_restoration_enquiries',
  items: 'essential_clean_restoration_enquiry_items',
  payments: 'essential_clean_restoration_payments',
  activities: 'essential_clean_restoration_enquiry_activities',
};

let razorpayClient;
const razorpay = () => (razorpayClient ||= require('../../../service/v1/middlewares/razorpay'));
exports._setRazorpay = (client) => { razorpayClient = client; }; // tests only

const error = (status, message, code, data) => {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  if (data) e.data = data;
  return e;
};
const missing = () => error(404, 'Enquiry not found');
const paise = (value) => Math.round(Number(value || 0) * 100);
const rupees = (p) => Math.round(p) / 100;
const halfUp = (value) => Math.floor(value + 0.5);

let ready = null, checkedAt = 0;
async function schemaReady() {
  if (ready && Date.now() - checkedAt < 60000) return ready;
  const [[row]] = await db.query(
    "SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_payments'",
  );
  ready = row.n > 0; checkedAt = Date.now();
  return ready;
}
exports.schemaReady = schemaReady;
async function requireSchema() {
  if (!(await schemaReady())) throw error(503, 'Clean and Restoration payments are not available yet.', 'CLEAN_AND_RESTORATION_PAYMENTS_NOT_MIGRATED');
}

// Default coin limit for an item: the redemption % of its main service from the estimate
// snapshot, applied to the final price (half-up, as in the estimate). No snapshot -> 12%.
function defaultMaxCoins(finalPricePaise, snapshot) {
  const parsed = typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot;
  const base = parsed?.lines?.find((line) => line.priceRole === 'BASE') || null;
  if (base && !base.canRedeemReward) return 0;
  if (base && base.redemptionType !== 'percentage') return Math.min(Math.floor(finalPricePaise / 100), Number(base.maxRedemption) || 0);
  const percent = base ? Number(base.redemptionValue) : 12;
  return Math.min(Math.floor(finalPricePaise / 100), halfUp((finalPricePaise / 100) * percent / 100));
}
exports.defaultMaxCoins = defaultMaxCoins;

function money(value, field, { required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) v.fail(field, 'This field is required');
    return 0;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1000000 || Math.round(n * 100) !== n * 100) v.fail(field, 'Enter an amount between 0 and 10,00,000 with at most 2 decimals');
  return Math.round(n * 100);
}

async function addActivity(conn, enquiryId, staff, from, to, note) {
  // Customer payments have no staff user: activities record them against the billing staff.
  await conn.execute(
    `INSERT INTO ${T.activities} (enquiry_id,staff_user_id,activity_type,note,from_status,to_status) VALUES (?,?,?,?,?,?)`,
    [enquiryId, staff, from === to ? 'NOTE' : 'STATUS_CHANGE', note, from === to ? null : from, from === to ? null : to],
  );
}

// Gives back the coins held by every open attempt of this enquiry.
async function releaseOpen(conn, enquiryId, exceptId = 0) {
  const [open] = await conn.execute(`SELECT id,customer_user_id,coins_used FROM ${T.payments} WHERE enquiry_id=? AND status='CREATED' AND id<>? FOR UPDATE`, [enquiryId, exceptId]);
  for (const p of open) {
    if (p.coins_used > 0) await conn.execute('UPDATE customer_wallet SET balance=balance+? WHERE user_id=?', [p.coins_used, p.customer_user_id]);
    await conn.execute(`UPDATE ${T.payments} SET status='RELEASED',released_at=NOW() WHERE id=? AND status='CREATED'`, [p.id]);
  }
  return open.length;
}
exports.releaseOpen = releaseOpen;

// ---------- Staff: final bill ----------
exports.saveFinalBill = async (enquiryId, staff, body = {}) => {
  await requireSchema();
  const id = v.id(enquiryId, 'enquiryId');
  if (!Array.isArray(body.items) || !body.items.length) v.fail('items', 'Enter the final price for each item');
  const pickupFee = money(body.pickupFee, 'pickupFee', { required: false });
  const note = v.text(body.note, 'note', 500, false);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[enquiry]] = await conn.execute(`SELECT status,final_bill_version FROM ${T.enquiries} WHERE id=? FOR UPDATE`, [id]);
    if (!enquiry) throw missing();
    if (!['NEW', 'CONTACTED', 'FOLLOW_UP', 'PAYMENT_PENDING'].includes(enquiry.status)) throw error(409, 'The final bill can only be entered before payment.', 'BILL_LOCKED');
    const [[paid]] = await conn.execute(`SELECT id FROM ${T.payments} WHERE enquiry_id=? AND status IN ('PAID','REVIEW') LIMIT 1`, [id]);
    if (paid) throw error(409, 'This enquiry has already been paid.', 'ALREADY_PAID');
    const [items] = await conn.execute(`SELECT id,pricing_snapshot FROM ${T.items} WHERE enquiry_id=?`, [id]);
    const byId = new Map(items.map((i) => [String(i.id), i]));
    const seen = new Set();
    let total = pickupFee, coins = 0;
    const updates = body.items.map((entry, index) => {
      const item = byId.get(String(entry?.itemId));
      if (!item || seen.has(String(entry.itemId))) v.fail(`items.${index}.itemId`, 'Unknown or repeated item');
      seen.add(String(entry.itemId));
      const price = money(entry.finalPrice, `items.${index}.finalPrice`);
      let max = entry.maxCoins === undefined || entry.maxCoins === null || entry.maxCoins === '' ? defaultMaxCoins(price, item.pricing_snapshot) : Number(entry.maxCoins);
      if (!Number.isInteger(max) || max < 0 || max * 100 > price) v.fail(`items.${index}.maxCoins`, 'Coins must be a whole number no higher than the item price');
      total += price; coins += max;
      return [rupees(price), max, item.id];
    });
    if (seen.size !== items.length) v.fail('items', 'Enter the final price for every item in the enquiry');
    if (total <= 0) v.fail('items', 'The final bill must be more than ₹0');
    await releaseOpen(conn, id); // a new bill replaces any unpaid attempt
    for (const u of updates) await conn.execute(`UPDATE ${T.items} SET final_price=?,final_max_coins=? WHERE id=?`, u);
    await conn.execute(
      `UPDATE ${T.enquiries} SET status='PAYMENT_PENDING',next_follow_up_at=NULL,final_amount=?,final_pickup_fee=?,final_max_coins=?,final_bill_version=final_bill_version+1,final_bill_note=?,billed_by=?,billed_at=NOW() WHERE id=?`,
      [rupees(total), rupees(pickupFee), coins, note || null, staff, id],
    );
    await addActivity(conn, id, staff, enquiry.status, 'PAYMENT_PENDING', `Final bill ₹${rupees(total)} (up to ${coins} coins)${note ? ` - ${note}` : ''}`);
    await conn.commit();
    void notifyCustomer(id, 'payment_requested', { key: enquiry.final_bill_version + 1 });
    return { enquiryId: String(id), status: 'PAYMENT_PENDING', finalAmount: rupees(total), pickupFee: rupees(pickupFee), maxCoins: coins, billVersion: enquiry.final_bill_version + 1 };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
};

// ---------- Customer: bill ----------
async function loadBill(conn, id, user, lock = false) {
  const [[row]] = await conn.execute(
    `SELECT id,enquiry_no,status,customer_user_id,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_at,paid_at FROM ${T.enquiries} WHERE id=? AND customer_user_id=?${lock ? ' FOR UPDATE' : ''}`,
    [id, user],
  );
  return row;
}

exports.bill = async (enquiryId, user) => {
  await requireSchema();
  const id = v.id(enquiryId, 'enquiryId');
  const row = await loadBill(db, id, user);
  if (!row) throw missing();
  if (row.final_amount === null) return { enquiryId: String(id), status: row.status, billAvailable: false, canPay: false, paymentState: 'NOT_BILLED', message: 'Your bill will be shared after the service is complete.' };
  const [items] = await db.execute(`SELECT CAST(id AS CHAR) id,category_name_snapshot categoryName,item_name itemName,quantity,final_price finalPrice,final_max_coins maxCoins FROM ${T.items} WHERE enquiry_id=? ORDER BY id`, [id]);
  const [[wallet]] = await db.execute('SELECT balance FROM customer_wallet WHERE user_id=?', [user]);
  const balance = Math.max(0, Math.floor(Number(wallet?.balance || 0)));
  const [[payment]] = await db.execute(`SELECT CAST(id AS CHAR) id,coins_used coinsUsed,payable_amount payableAmount,razorpay_payment_id paymentId,paid_at paidAt,method FROM ${T.payments} WHERE enquiry_id=? AND status='PAID' ORDER BY id DESC LIMIT 1`, [id]);
  const [[held]] = await db.execute(`SELECT COALESCE(SUM(coins_used),0) coins FROM ${T.payments} WHERE enquiry_id=? AND status='CREATED'`, [id]);
  const maxCoins = Number(row.final_max_coins || 0);
  // Coins held by an open attempt of this bill are still the customer's for this bill.
  const usable = Math.min(maxCoins, balance + Number(held.coins));
  const total = paise(row.final_amount);
  return {
    enquiryId: String(id),
    enquiryNo: row.enquiry_no,
    status: row.status,
    billAvailable: true,
    canPay: row.status === 'PAYMENT_PENDING' && !payment,
    paymentState: payment ? 'PAID' : row.status === 'PAYMENT_PENDING' ? 'PAYMENT_PENDING' : 'NOT_BILLED',
    invoiceAvailable: Boolean(payment),
    billVersion: row.final_bill_version,
    currency: 'INR',
    items: items.map((i) => ({ ...i, finalPrice: Number(i.finalPrice), maxCoins: Number(i.maxCoins || 0) })),
    pickupFee: Number(row.final_pickup_fee || 0),
    totalAmount: rupees(total),
    maxCoins,
    walletBalance: balance,
    applicableCoins: usable,
    payableWithMaxCoins: rupees(total - usable * 100),
    note: row.final_bill_note,
    billedAt: row.billed_at,
    paidAt: row.paid_at,
    payment: payment ? { ...payment, payableAmount: Number(payment.payableAmount) } : null,
  };
};

// Only the role-protected staff route opts out of the customer ownership filter.
exports.invoice = async (enquiryId, user, { staff = false } = {}) => {
  await requireSchema();
  const id = v.id(enquiryId, 'enquiryId');
  if (!user) throw missing();
  const [[row]] = await db.execute(
    `SELECT e.enquiry_no enquiryNo,e.customer_name customerName,e.final_pickup_fee pickupFee,
            r.code providerCode,r.name providerName,CAST(r.id AS CHAR) providerId,CAST(p.id AS CHAR) paymentId,
            p.total_amount total,p.coins_used coins,p.payable_amount paid,p.method,p.paid_at paidAt,
            p.razorpay_payment_id transactionId
       FROM ${T.enquiries} e
       LEFT JOIN essential_clean_restoration_providers r ON r.id=e.provider_id
       LEFT JOIN ${T.payments} p ON p.enquiry_id=e.id AND p.customer_user_id=e.customer_user_id
         AND p.bill_version=e.final_bill_version AND p.status='PAID'
       WHERE e.id=?${staff ? '' : ' AND e.customer_user_id=?'} ORDER BY p.id DESC LIMIT 1`,
    staff ? [id] : [id, user],
  );
  if (!row) throw missing();
  if (!row.paymentId) throw error(409, 'Invoice is available after payment.', 'INVOICE_NOT_READY');
  const [items] = await db.execute(
    `SELECT category_name_snapshot categoryName,item_name itemName,quantity,final_price finalPrice
       FROM ${T.items} WHERE enquiry_id=? ORDER BY id`, [id]);
  // final_price covers the entire item line, including its quantity.
  const subtotal = items.reduce((sum, item) => sum + paise(item.finalPrice), 0);
  if (!items.length || items.some(item => item.finalPrice == null) ||
      subtotal + paise(row.pickupFee) !== paise(row.total) ||
      paise(row.total) !== paise(row.paid) + Number(row.coins) * 100) {
    throw error(409, 'The paid amount and final bill do not match.', 'INVOICE_BILL_MISMATCH');
  }
  return { ...row, items, subtotal: rupees(subtotal) };
};

// ---------- Customer: create payment ----------
exports.createOrder = async (enquiryId, user, body = {}) => {
  await requireSchema();
  const id = v.id(enquiryId, 'enquiryId');
  const coins = body.coinsToUse === undefined || body.coinsToUse === null ? 0 : Number(body.coinsToUse);
  if (!Number.isInteger(coins) || coins < 0) v.fail('coinsToUse', 'Coins must be a whole number of 0 or more');
  if (body.billVersion !== undefined && !Number.isInteger(Number(body.billVersion))) v.fail('billVersion', 'Invalid bill version');
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const row = await loadBill(conn, id, user, true);
    if (!row) throw missing();
    // Paid means a PAID payment record exists; a CLOSED enquiry without one is just not open.
    const [[paidRow]] = await conn.execute(`SELECT id FROM ${T.payments} WHERE enquiry_id=? AND status='PAID' LIMIT 1`, [id]);
    if (paidRow) throw error(409, 'This enquiry has already been paid.', 'ALREADY_PAID');
    if (row.status !== 'PAYMENT_PENDING' || row.final_amount === null) throw error(409, 'Payment is not open for this enquiry.', 'PAYMENT_NOT_OPEN');
    if (body.billVersion !== undefined && Number(body.billVersion) !== row.final_bill_version) {
      throw error(409, 'Your bill was updated. Please review the new amount.', 'BILL_CHANGED', { billVersion: row.final_bill_version });
    }
    if (coins > Number(row.final_max_coins || 0)) v.fail('coinsToUse', `You can use up to ${row.final_max_coins} coins on this bill`);
    const total = paise(row.final_amount);
    const payable = total - coins * 100;

    // Same choice as an open Razorpay attempt: hand that order back instead of a new one.
    const [[open]] = await conn.execute(
      `SELECT id,razorpay_order_id,payable_amount FROM ${T.payments} WHERE enquiry_id=? AND status='CREATED' AND bill_version=? AND coins_used=? AND method='RAZORPAY' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [id, row.final_bill_version, coins],
    );
    if (open) {
      await conn.commit();
      return { paymentRequired: true, key: process.env.RAZOR_API_KEY, orderId: open.razorpay_order_id, amount: paise(open.payable_amount), currency: 'INR', coinsUsed: coins, enquiryId: String(id) };
    }
    await releaseOpen(conn, id);

    if (coins > 0) {
      await conn.execute('INSERT INTO customer_wallet (user_id,balance) VALUES (?,0) ON DUPLICATE KEY UPDATE user_id=user_id', [user]);
      const [held] = await conn.execute('UPDATE customer_wallet SET balance=balance-? WHERE user_id=? AND balance>=?', [coins, user, coins]);
      if (held.affectedRows !== 1) throw error(409, 'You do not have enough coins.', 'INSUFFICIENT_COINS');
    }

    if (payable === 0) {
      const [ins] = await conn.execute(
        `INSERT INTO ${T.payments} (enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status) VALUES (?,?,?,'COINS_ONLY',?,?,0,'CREATED')`,
        [id, user, row.final_bill_version, rupees(total), coins],
      );
      await markPaid(conn, { paymentRowId: ins.insertId, razorpayPaymentId: null, raw: null });
      await conn.commit();
      void notifyCustomer(id, 'paid');
      return { paymentRequired: false, status: 'PAID', coinsUsed: coins, amount: 0, enquiryId: String(id) };
    }

    const order = await razorpay().orders.create({
      amount: payable,
      currency: 'INR',
      receipt: `${row.enquiry_no}-${row.final_bill_version}`.slice(0, 40),
      notes: { module: MODULE, enquiry_id: String(id), bill_version: String(row.final_bill_version) },
    });
    await conn.execute(
      `INSERT INTO ${T.payments} (enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id) VALUES (?,?,?,'RAZORPAY',?,?,?,'CREATED',?)`,
      [id, user, row.final_bill_version, rupees(total), coins, rupees(payable), order.id],
    );
    await conn.commit();
    return { paymentRequired: true, key: process.env.RAZOR_API_KEY, orderId: order.id, amount: payable, currency: 'INR', coinsUsed: coins, enquiryId: String(id) };
  } catch (e) {
    await conn.rollback();
    if (e.code === 'RAZORPAY_LIVE_BLOCKED') throw error(503, e.message, e.code);
    throw e;
  } finally {
    conn.release();
  }
};

// Marks one attempt paid. Caller holds the enquiry lock inside a transaction.
async function markPaid(conn, { paymentRowId, razorpayPaymentId, raw }) {
  const [[p]] = await conn.execute(`SELECT * FROM ${T.payments} WHERE id=? FOR UPDATE`, [paymentRowId]);
  const [[enquiry]] = await conn.execute(`SELECT status,billed_by,enquiry_no FROM ${T.enquiries} WHERE id=? FOR UPDATE`, [p.enquiry_id]);
  if (p.status === 'PAID') return { alreadyPaid: true, enquiryId: p.enquiry_id };
  let coinsHeld = p.status === 'CREATED';
  // A late payment for an attempt that was replaced: accept it only if the enquiry is still
  // unpaid on the same bill and the coins can be taken again; otherwise keep it for review.
  const [[otherPaid]] = await conn.execute(`SELECT id FROM ${T.payments} WHERE enquiry_id=? AND status='PAID' AND id<>? LIMIT 1`, [p.enquiry_id, p.id]);
  const [[bill]] = await conn.execute(`SELECT final_bill_version FROM ${T.enquiries} WHERE id=?`, [p.enquiry_id]);
  const stale = otherPaid || enquiry.status !== 'PAYMENT_PENDING' || bill.final_bill_version !== p.bill_version;
  if (!coinsHeld && !stale) {
    if (p.coins_used > 0) {
      await releaseOpen(conn, p.enquiry_id, p.id);
      const [held] = await conn.execute('UPDATE customer_wallet SET balance=balance-? WHERE user_id=? AND balance>=?', [p.coins_used, p.customer_user_id, p.coins_used]);
      coinsHeld = held.affectedRows === 1;
    } else coinsHeld = true;
  }
  if (stale || !coinsHeld) {
    if (coinsHeld && p.coins_used > 0) await conn.execute('UPDATE customer_wallet SET balance=balance+? WHERE user_id=?', [p.coins_used, p.customer_user_id]);
    await conn.execute(`UPDATE ${T.payments} SET status='REVIEW',razorpay_payment_id=COALESCE(?,razorpay_payment_id),raw_response=? WHERE id=?`, [razorpayPaymentId, raw ? JSON.stringify(raw) : null, p.id]);
    console.error('[CleanAndRestoration] Payment needs review', { paymentRowId: p.id, enquiryId: p.enquiry_id });
    return { review: true, enquiryId: p.enquiry_id };
  }
  await releaseOpen(conn, p.enquiry_id, p.id); // any other open attempt
  await conn.execute(`UPDATE ${T.payments} SET status='PAID',razorpay_payment_id=?,raw_response=?,paid_at=NOW() WHERE id=?`, [razorpayPaymentId, raw ? JSON.stringify(raw) : null, p.id]);
  await conn.execute(`UPDATE ${T.enquiries} SET status='PAID',paid_at=NOW() WHERE id=?`, [p.enquiry_id]);
  if (p.coins_used > 0) {
    const [[wallet]] = await conn.execute('SELECT balance FROM customer_wallet WHERE user_id=?', [p.customer_user_id]);
    // reference_id stays NULL: wallet_transactions' unique key is shared with other modules'
    // order ids, and this payment row is already the idempotency guard.
    await conn.execute(
      `INSERT INTO wallet_transactions (user_id,title,description,transaction_type,coins,balance_after,category,reference_id,reason_code) VALUES (?,?,?,'debit',?,?,'order',NULL,'REDEEM')`,
      [p.customer_user_id, 'Coins used for Clean & Restoration', `Enquiry ${enquiry.enquiry_no}`, p.coins_used, Math.floor(Number(wallet?.balance || 0))],
    );
  }
  const method = p.method === 'COINS_ONLY' ? 'coins' : 'Razorpay';
  await addActivity(conn, p.enquiry_id, enquiry.billed_by || 0, 'PAYMENT_PENDING', 'PAID',
    `Customer paid ₹${Number(p.payable_amount)} via ${method}${p.coins_used ? ` + ${p.coins_used} coins` : ''}${razorpayPaymentId ? ` (${razorpayPaymentId})` : ''}`);
  return { paid: true, enquiryId: p.enquiry_id };
}

async function settleRazorpay({ razorpayOrderId, razorpayPaymentId, amount, raw, user }) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[p]] = await conn.execute(`SELECT id,enquiry_id,customer_user_id,payable_amount FROM ${T.payments} WHERE razorpay_order_id=?`, [razorpayOrderId]);
    if (!p || (user && Number(p.customer_user_id) !== Number(user))) throw error(404, 'Payment not found');
    if (amount !== undefined && amount !== paise(p.payable_amount)) {
      console.error('[CleanAndRestoration] Captured amount mismatch', { razorpayOrderId, expected: paise(p.payable_amount), received: amount });
      await conn.rollback();
      return { mismatch: true };
    }
    await conn.execute(`SELECT id FROM ${T.enquiries} WHERE id=? FOR UPDATE`, [p.enquiry_id]); // lock order: enquiry, then payment
    const result = await markPaid(conn, { paymentRowId: p.id, razorpayPaymentId, raw });
    await conn.commit();
    if (result.paid) void notifyCustomer(p.enquiry_id, 'paid');
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

exports.verify = async (enquiryId, user, body = {}) => {
  await requireSchema();
  const id = v.id(enquiryId, 'enquiryId');
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = body;
  if (![orderId, paymentId, signature].every((s) => typeof s === 'string' && s.length && s.length <= 128)) v.fail('razorpay_signature', 'Missing payment details');
  const expected = crypto.createHmac('sha256', process.env.RAZOR_SECRET_KEY || '').update(`${orderId}|${paymentId}`).digest('hex');
  const a = Buffer.from(expected, 'hex'), b = Buffer.from(signature, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw error(400, 'Payment verification failed', 'PAYMENT_VERIFICATION_FAILED');
  const [[owned]] = await db.execute(`SELECT enquiry_id FROM ${T.payments} WHERE razorpay_order_id=? AND customer_user_id=?`, [orderId, user]);
  if (!owned || String(owned.enquiry_id) !== String(id)) throw error(404, 'Payment not found');
  const result = await settleRazorpay({ razorpayOrderId: orderId, razorpayPaymentId: paymentId, raw: { razorpay_order_id: orderId, razorpay_payment_id: paymentId }, user });
  if (result.review) throw error(409, 'We received your payment after your bill changed. Our team will review it and contact you.', 'PAYMENT_REVIEW');
  return { status: 'PAID', enquiryId: String(id), paymentId };
};

// Razorpay webhook (signature already checked by utils/orchestratorWebhook).
exports.processWebhook = async (req) => {
  const body = req.parsedBody;
  if (body?.event !== 'payment.captured') return;
  const payment = body.payload?.payment?.entity;
  if (!payment?.order_id || payment.currency !== 'INR') return;
  if (!(await schemaReady())) return;
  await settleRazorpay({ razorpayOrderId: payment.order_id, razorpayPaymentId: payment.id, amount: Number(payment.amount), raw: body })
    .catch((e) => { if (e.status !== 404) throw e; });
};
exports.MODULE = MODULE;

// Staff view of the final bill and every payment attempt (no wallet data).
exports.adminBill = async (enquiryId) => {
  if (!(await schemaReady())) return null;
  const [[row]] = await db.execute(`SELECT final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_at,paid_at,(SELECT name FROM eusers WHERE user_id=billed_by) billedBy FROM ${T.enquiries} WHERE id=?`, [enquiryId]);
  if (!row || row.final_amount === null) return null;
  const [items] = await db.execute(`SELECT CAST(id AS CHAR) itemId,final_price finalPrice,final_max_coins maxCoins FROM ${T.items} WHERE enquiry_id=? ORDER BY id`, [enquiryId]);
  const [attempts] = await db.execute(`SELECT CAST(id AS CHAR) id,method,status,coins_used coinsUsed,payable_amount payableAmount,razorpay_order_id razorpayOrderId,razorpay_payment_id razorpayPaymentId,created_at createdAt,paid_at paidAt FROM ${T.payments} WHERE enquiry_id=? ORDER BY id DESC`, [enquiryId]);
  return {
    totalAmount: Number(row.final_amount), pickupFee: Number(row.final_pickup_fee || 0), maxCoins: Number(row.final_max_coins || 0),
    billVersion: row.final_bill_version, note: row.final_bill_note, billedAt: row.billed_at, billedBy: row.billedBy, paidAt: row.paid_at,
    items: items.map((i) => ({ ...i, finalPrice: Number(i.finalPrice), maxCoins: Number(i.maxCoins || 0) })),
    payments: attempts.map((a) => ({ ...a, payableAmount: Number(a.payableAmount) })),
  };
};

// Payment state, kept separate from the service status. PAID only when a payment row is PAID
// (a CLOSED enquiry is never treated as paid by itself); PAYMENT_PENDING only with a saved bill
// that is open for payment; otherwise NOT_BILLED.
exports.paymentStates = async (rows) => {
  const out = new Map();
  if (!rows.length || !(await schemaReady())) { for (const r of rows) out.set(String(r.id), { paymentState: 'NOT_BILLED', billVersion: null, finalAmount: null }); return out; }
  const ids = rows.map((r) => Number(r.id));
  const [found] = await db.query(
    `SELECT e.id,e.status,e.final_amount,e.final_bill_version,
       (SELECT COUNT(*) FROM ${T.payments} p WHERE p.enquiry_id=e.id AND p.status='PAID') paid
     FROM ${T.enquiries} e WHERE e.id IN (?)`, [ids]);
  for (const f of found) {
    const state = Number(f.paid) > 0 ? 'PAID' : f.final_amount !== null && f.status === 'PAYMENT_PENDING' ? 'PAYMENT_PENDING' : 'NOT_BILLED';
    out.set(String(f.id), { paymentState: state, billVersion: f.final_amount === null ? null : f.final_bill_version, finalAmount: f.final_amount === null ? null : Number(f.final_amount) });
  }
  return out;
};
