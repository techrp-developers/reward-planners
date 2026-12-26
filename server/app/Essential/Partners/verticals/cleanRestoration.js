// Clean & Restoration, seen from a service partner. Every call is scoped to the
// partner's own provider (essential_clean_restoration_providers.id) and reuses the
// module's existing status, bill and invoice rules.
const db = require("../../../../config/database");
const enquiries = require("../../CleanAndRestoration/services/enquiryService");
const payments = require("../../CleanAndRestoration/services/paymentService");
const v = require("../../CleanAndRestoration/validators/enquiryValidator");

const CODE = "CLEAN_RESTORATION";
const E = "essential_clean_restoration_enquiries";
const P = "essential_clean_restoration_payments";
const STATUSES = ["NEW", "CONTACTED", "FOLLOW_UP", "PAYMENT_PENDING", "PAID", "CLOSED", "CANCELLED"];
const LABELS = {
  NEW: "New",
  CONTACTED: "Contacted",
  FOLLOW_UP: "Follow-up",
  PAYMENT_PENDING: "Payment pending",
  PAID: "Paid",
  CLOSED: "Completed",
  CANCELLED: "Cancelled",
};

// The partner's own part of the job. Separate from the order status (which follows bill and payment).
const WORK_STAGES = ["ACCEPTED", "VISIT_SCHEDULED", "PICKED_UP", "IN_PROGRESS", "QUALITY_CHECK", "READY", "DELIVERED", "ON_HOLD"];
const WORK_LABELS = {
  ACCEPTED: "Accepted", VISIT_SCHEDULED: "Visit scheduled", PICKED_UP: "Picked up", IN_PROGRESS: "Work in progress",
  QUALITY_CHECK: "Quality check", READY: "Ready for delivery", DELIVERED: "Delivered / work done", ON_HOLD: "On hold",
};
const W = "service_partner_work_progress";
let workReady;
async function workTable() {
  if (workReady === undefined) {
    const [[r]] = await db.query(`SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='${W}'`);
    workReady = Number(r.n) > 0;
  }
  return workReady;
}
async function currentStages(ids) {
  if (!ids.length || !(await workTable())) return new Map();
  const [rows] = await db.query(
    `SELECT w.order_ref_id id,w.stage,w.created_at at FROM ${W} w
       JOIN (SELECT MAX(id) id FROM ${W} WHERE vertical_code=? AND order_ref_id IN (?) GROUP BY order_ref_id) m ON m.id=w.id`,
    [CODE, ids.map(Number)]);
  return new Map(rows.map((r) => [String(r.id), { stage: r.stage, label: WORK_LABELS[r.stage] || r.stage, at: r.at }]));
}

const notFound = () => Object.assign(new Error("Order not found"), { status: 404, code: "ORDER_NOT_FOUND" });
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const net = (gross, commission) => round2(Number(gross) * (1 - Number(commission) / 100));
// Partners only ever see their B2B price (what Reward Planners pays them).
// The customer (RP) price is B2B grossed up by the partner's commission and never leaves the server.
const b2b = (rp, link) => (rp == null ? null : net(rp, link.commission_percent));
const toRp = (price, link) => {
  const pct = Number(link.commission_percent);
  if (pct >= 100) throw Object.assign(new Error("Commission is not set up for this service. Contact Reward Planners."), { status: 409, code: "COMMISSION_INVALID" });
  return round2(Number(price) / (1 - pct / 100));
};

async function paymentsReady() {
  return payments.schemaReady();
}

async function own(providerId, enquiryId) {
  const id = v.id(enquiryId, "orderId");
  const [[row]] = await db.execute(`SELECT id FROM ${E} WHERE id=? AND provider_id=?`, [id, providerId]);
  if (!row) throw notFound();
  return id;
}

function filters(providerId, q = {}) {
  const where = ["e.provider_id=?"];
  const args = [providerId];
  if (q.status) {
    if (!STATUSES.includes(q.status)) v.fail("status", "Invalid status");
    where.push("e.status=?");
    args.push(q.status);
  }
  if (q.search) {
    where.push("(e.enquiry_no LIKE ? OR e.customer_mobile LIKE ? OR e.customer_name LIKE ?)");
    const s = `%${String(q.search).trim().slice(0, 60)}%`;
    args.push(s, s, s);
  }
  for (const [key, op] of [["from", ">="], ["to", "<"]]) {
    if (!q[key]) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q[key])) v.fail(key, "Use YYYY-MM-DD");
    where.push(key === "from" ? `e.created_at ${op} ?` : `e.created_at ${op} DATE_ADD(?, INTERVAL 1 DAY)`);
    args.push(q[key]);
  }
  return { clause: where.join(" AND "), args };
}

exports.CODE = CODE;
exports.WORK_STAGES = WORK_STAGES;
exports.LABELS = LABELS;
exports.STATUSES = STATUSES;

exports.list = async (link, q, limit, offset) => {
  const { clause, args } = filters(link.provider_ref_id, q);
  const ready = await paymentsReady();
  const [[count]] = await db.execute(`SELECT COUNT(*) total FROM ${E} e WHERE ${clause}`, args);
  const [rows] = await db.query(
    `SELECT CAST(e.id AS CHAR) id,e.enquiry_no orderNo,e.status,e.customer_name customerName,
            e.customer_mobile customerMobile,e.city_area cityArea,e.pincode,e.created_at createdAt,
            e.next_follow_up_at nextFollowUpAt,
            ${ready ? "e.final_amount" : "NULL"} finalAmount,
            ${ready ? `(SELECT COUNT(*) FROM ${P} p WHERE p.enquiry_id=e.id AND p.status='PAID')` : "0"} paidCount,
            COALESCE((SELECT GROUP_CONCAT(DISTINCT i.category_name_snapshot ORDER BY i.category_name_snapshot SEPARATOR ', ')
               FROM essential_clean_restoration_enquiry_items i WHERE i.enquiry_id=e.id),'') summary
       FROM ${E} e WHERE ${clause}
       ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`,
    [...args, limit, offset],
  );
  const work = await currentStages(rows.map((r) => r.id));
  return {
    total: Number(count.total),
    orders: rows.map((r) => ({
      work: work.get(String(r.id)) || null,
      vertical: CODE,
      id: r.id,
      orderNo: r.orderNo,
      status: r.status,
      statusLabel: LABELS[r.status] || r.status,
      customerName: r.customerName,
      customerMobile: r.customerMobile,
      location: [r.cityArea, r.pincode].filter(Boolean).join(" - "),
      summary: r.summary,
      amount: b2b(r.finalAmount, link),
      paymentState: Number(r.paidCount) > 0 ? "PAID" : r.status === "PAYMENT_PENDING" ? "PAYMENT_PENDING" : "NOT_BILLED",
      nextFollowUpAt: r.nextFollowUpAt,
      createdAt: r.createdAt,
    })),
  };
};

exports.summary = async (link) => {
  const providerId = link.provider_ref_id;
  const [byStatus] = await db.execute(`SELECT status,COUNT(*) n FROM ${E} WHERE provider_id=? GROUP BY status`, [providerId]);
  const [[today]] = await db.execute(`SELECT COUNT(*) n FROM ${E} WHERE provider_id=? AND created_at>=CURDATE()`, [providerId]);
  const [[overdue]] = await db.execute(
    `SELECT COUNT(*) n FROM ${E} WHERE provider_id=? AND status='FOLLOW_UP' AND next_follow_up_at<NOW()`, [providerId]);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of byStatus) counts[r.status] = Number(r.n);
  let gross = 0, monthGross = 0, pendingAmount = 0, paidOrders = 0;
  let monthly = [];
  if (await paymentsReady()) {
    const [[t]] = await db.execute(
      `SELECT COALESCE(SUM(p.total_amount),0) gross,COUNT(*) n,
              COALESCE(SUM(CASE WHEN p.paid_at>=DATE_FORMAT(CURDATE(),'%Y-%m-01') THEN p.total_amount END),0) month
         FROM ${P} p JOIN ${E} e ON e.id=p.enquiry_id WHERE e.provider_id=? AND p.status='PAID'`, [providerId]);
    gross = Number(t.gross); monthGross = Number(t.month); paidOrders = Number(t.n);
    const [[pend]] = await db.execute(
      `SELECT COALESCE(SUM(final_amount),0) a FROM ${E} WHERE provider_id=? AND status='PAYMENT_PENDING'`, [providerId]);
    pendingAmount = Number(pend.a);
    const [m] = await db.execute(
      `SELECT DATE_FORMAT(p.paid_at,'%Y-%m') month,SUM(p.total_amount) gross,COUNT(*) orders
         FROM ${P} p JOIN ${E} e ON e.id=p.enquiry_id
        WHERE e.provider_id=? AND p.status='PAID' AND p.paid_at>=DATE_SUB(DATE_FORMAT(CURDATE(),'%Y-%m-01'), INTERVAL 11 MONTH)
        GROUP BY month ORDER BY month`, [providerId]);
    monthly = m.map((r) => ({ month: r.month, net: net(r.gross, link.commission_percent), orders: Number(r.orders) }));
  }
  // Orders received per month (all statuses), last 12 months.
  const [rec] = await db.execute(
    `SELECT DATE_FORMAT(created_at,'%Y-%m') month,COUNT(*) n FROM ${E}
      WHERE provider_id=? AND created_at>=DATE_SUB(DATE_FORMAT(CURDATE(),'%Y-%m-01'), INTERVAL 11 MONTH)
      GROUP BY month`, [providerId]);
  const byMonth = new Map(monthly.map((m) => [m.month, m]));
  for (const r of rec) {
    const m = byMonth.get(r.month) || { month: r.month, net: 0, orders: 0 };
    m.received = Number(r.n);
    byMonth.set(r.month, m);
  }
  monthly = [...byMonth.values()].map((m) => ({ received: 0, ...m })).sort((a, b) => a.month.localeCompare(b.month));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return {
    vertical: CODE,
    counts,
    totalOrders: total,
    activeOrders: counts.NEW + counts.CONTACTED + counts.FOLLOW_UP + counts.PAYMENT_PENDING,
    newToday: Number(today.n),
    overdueFollowUps: Number(overdue.n),
    paidOrders,
    grossRevenue: round2(gross), // customer (RP) value: manager view only, stripped for partners
    netEarnings: net(gross, link.commission_percent),
    monthNet: net(monthGross, link.commission_percent),
    pendingPayments: net(pendingAmount, link.commission_percent),
    monthly,
  };
};

exports.earnings = async (link, q = {}) => {
  if (!(await paymentsReady())) return [];
  const where = ["e.provider_id=?", "p.status='PAID'"];
  const args = [link.provider_ref_id];
  for (const [key, op] of [["from", ">="], ["to", "<"]]) {
    if (!q[key]) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q[key])) v.fail(key, "Use YYYY-MM-DD");
    where.push(key === "from" ? `p.paid_at ${op} ?` : `p.paid_at ${op} DATE_ADD(?, INTERVAL 1 DAY)`);
    args.push(q[key]);
  }
  const [rows] = await db.execute(
    `SELECT CAST(e.id AS CHAR) id,e.enquiry_no orderNo,e.customer_name customerName,CAST(p.id AS CHAR) paymentId,
            p.total_amount gross,p.paid_at paidAt
       FROM ${P} p JOIN ${E} e ON e.id=p.enquiry_id WHERE ${where.join(" AND ")}
      ORDER BY p.paid_at DESC LIMIT 1000`, args);
  return rows.map((r) => ({
    vertical: CODE, id: r.id, orderNo: r.orderNo, customerName: r.customerName,
    invoiceNo: "CR-" + r.paymentId, paidAt: r.paidAt, net: b2b(r.gross, link),
  }));
};

exports.detail = async (link, orderId) => {
  const id = await own(link.provider_ref_id, orderId);
  const row = await enquiries.detail(id, null);
  delete row.assignedStaffId;
  delete row.pricingSummary; delete row.pricingDisplayText; delete row.canPay; delete row.billVersion;
  row.finalAmount = b2b(row.finalAmount, link);
  for (const item of row.items || []) delete item.pricingSnapshot;
  if (row.finalBill) {
    const fb = row.finalBill;
    row.finalBill = {
      totalAmount: b2b(fb.totalAmount, link), pickupFee: b2b(fb.pickupFee, link), note: fb.note,
      billedAt: fb.billedAt, billedBy: fb.billedBy, paidAt: fb.paidAt,
      items: (fb.items || []).map((i) => ({ itemId: i.itemId, finalPrice: b2b(i.finalPrice, link) })),
    };
  }
  // Bill activity notes carry the customer price and coin limit: hide them.
  for (const a of row.activities || []) if (/^Final bill ₹/.test(a.note || "")) a.note = "Final bill sent to customer";
  row.statusLabel = LABELS[row.status] || row.status;
  row.vertical = CODE;
  row.workStages = WORK_STAGES.map((code) => ({ code, label: WORK_LABELS[code] }));
  row.workHistory = [];
  if (await workTable()) {
    const [h] = await db.execute(
      `SELECT CAST(w.id AS CHAR) id,w.stage,w.note,w.created_at createdAt,u.name updatedBy
         FROM ${W} w LEFT JOIN eusers u ON u.user_id=w.updated_by
        WHERE w.vertical_code=? AND w.order_ref_id=? ORDER BY w.id DESC LIMIT 50`, [CODE, id]);
    row.workHistory = h.map((x) => ({ ...x, label: WORK_LABELS[x.stage] || x.stage }));
  }
  row.work = row.workHistory[0] || null;
  return row;
};

// Partners can use every status move the module allows (same rules as the service manager).
exports.status = async (link, orderId, user, body = {}) =>
  enquiries.status(await own(link.provider_ref_id, orderId), user, body);

// Partner updates their own work stage. Not allowed on cancelled or completed orders.
exports.work = async (link, orderId, user, body = {}) => {
  const id = await own(link.provider_ref_id, orderId);
  if (!(await workTable())) throw Object.assign(new Error("Run npm run migrate:service-partners first."), { status: 503, code: "SCHEMA_MISSING" });
  if (!WORK_STAGES.includes(body.stage)) v.fail("stage", "Choose a valid work stage");
  const note = v.text(body.note, "note", 500, false) || null;
  const [[row]] = await db.execute(`SELECT status FROM ${E} WHERE id=?`, [id]);
  if (["CANCELLED", "CLOSED"].includes(row.status)) {
    throw Object.assign(new Error("This order is closed. Work progress can no longer be changed."), { status: 409, code: "ORDER_CLOSED" });
  }
  const [cur] = [...(await currentStages([id])).values()];
  if (cur && cur.stage === body.stage && !note) v.fail("stage", "The order is already at this stage");
  await db.execute(`INSERT INTO ${W} (vertical_code,order_ref_id,partner_id,stage,note,updated_by) VALUES (?,?,?,?,?,?)`,
    [CODE, id, link.partner_id, body.stage, note, user]);
  // Mirror into the order's activity log so the service manager sees it too.
  await enquiries.activity(id, user, { activityType: "NOTE", note: `Partner work: ${WORK_LABELS[body.stage]}${note ? ` - ${note}` : ""}` });
  return { stage: body.stage, label: WORK_LABELS[body.stage] };
};

exports.activity = async (link, orderId, user, body) =>
  enquiries.activity(await own(link.provider_ref_id, orderId), user, body);

const price = (value, key) => {
  const n = Number(value);
  if (value === "" || value == null || !Number.isFinite(n) || n < 0) v.fail(key, "Enter a valid B2B price");
  return n;
};

// Partners enter B2B prices. The customer bill is B2B grossed up by commission;
// reward coin limits stay with Reward Planners (default rule).
exports.finalBill = async (link, orderId, user, body = {}) => {
  const id = await own(link.provider_ref_id, orderId);
  const items = Array.isArray(body.items)
    ? body.items.map((i, n) => ({ itemId: i?.itemId, finalPrice: toRp(price(i?.finalPrice, `items.${n}.finalPrice`), link) }))
    : body.items;
  const fee = body.pickupFee === undefined || body.pickupFee === "" ? 0 : price(body.pickupFee, "pickupFee");
  const out = await payments.saveFinalBill(id, user, { items, pickupFee: toRp(fee, link), note: body.note });
  return { orderId: out.enquiryId, status: out.status, b2bAmount: b2b(out.finalAmount, link) };
};

// B2B invoice: partner -> Reward Planners, at B2B prices. No customer price, coins or payment details.
exports.invoice = async (link, orderId, user) => {
  const bill = await payments.invoice(await own(link.provider_ref_id, orderId), user, { staff: true });
  const items = bill.items.map((i) => ({ ...i, finalPrice: b2b(i.finalPrice, link) }));
  const pickupFee = b2b(bill.pickupFee, link) || 0;
  const subtotal = round2(items.reduce((s, i) => s + i.finalPrice, 0));
  const total = round2(subtotal + pickupFee);
  return {
    ...bill, items, pickupFee, subtotal, total, paid: total, coins: 0,
    method: "B2B settlement", transactionId: null, b2b: true,
  };
};
