const fs = require("fs/promises");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const sharp = require("sharp");
const db = require("../../../../config/database");
const { uploadToR2 } = require("../../../../utils/r2upload");
const { getPublicUrl } = require("../../../../utils/publicUrl");
const cleanRestoration = require("../verticals/cleanRestoration");

// One adapter per live vertical. Turf and Laundry register here when built.
const ADAPTERS = { [cleanRestoration.CODE]: cleanRestoration };

const fail = (field, message) => { throw Object.assign(new Error(message), { status: 400, code: "VALIDATION_ERROR", fields: { [field]: message } }); };
const notFound = (m = "Partner not found") => Object.assign(new Error(m), { status: 404, code: "NOT_FOUND" });
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

function str(body, key, max, { required = false, pattern, message, upper = false } = {}) {
  let value = body[key];
  if (value === undefined || value === null || String(value).trim() === "") {
    if (required) fail(key, "This field is required");
    return null;
  }
  if (typeof value !== "string" && typeof value !== "number") fail(key, "Must be text");
  value = String(value).trim();
  if (upper) value = value.toUpperCase();
  if (value.length > max) fail(key, `At most ${max} characters`);
  if (pattern && !pattern.test(value)) fail(key, message || "Invalid format");
  return value;
}

const PROFILE_FIELDS = {
  business_name: ["businessName", 150, { required: true }],
  legal_name: ["legalName", 150],
  contact_name: ["contactName", 150],
  phone: ["phone", 20, { pattern: /^[6-9]\d{9}$/, message: "Enter a valid 10-digit mobile number" }],
  gstin: ["gstin", 15, { upper: true, pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, message: "Enter a valid 15-character GSTIN" }],
  pan: ["pan", 10, { upper: true, pattern: /^[A-Z]{5}\d{4}[A-Z]$/, message: "Enter a valid PAN" }],
  address_line: ["addressLine", 255],
  city: ["city", 100],
  state: ["state", 100],
  pincode: ["pincode", 10, { pattern: /^\d{6}$/, message: "Enter a six-digit PIN code" }],
  bank_account_name: ["bankAccountName", 150],
  bank_account_number: ["bankAccountNumber", 30, { pattern: /^\d{6,30}$/, message: "Digits only" }],
  bank_ifsc: ["bankIfsc", 11, { upper: true, pattern: /^[A-Z]{4}0[A-Z0-9]{6}$/, message: "Enter a valid IFSC" }],
  upi_id: ["upiId", 100, { pattern: /^[\w.-]{2,}@[a-zA-Z]{2,}$/, message: "Enter a valid UPI ID" }],
};

function readProfile(body, { partial }) {
  const out = {};
  for (const [column, [key, max, opts = {}]] of Object.entries(PROFILE_FIELDS)) {
    if (partial && body[key] === undefined) continue;
    out[column] = str(body, key, max, { ...opts, required: opts.required && !partial ? true : opts.required && body[key] !== undefined });
  }
  return out;
}

function shape(row, verticals = []) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: row.user_id,
    partnerCode: row.partner_code,
    businessName: row.business_name,
    legalName: row.legal_name,
    contactName: row.contact_name,
    phone: row.phone,
    email: row.email,
    gstin: row.gstin,
    pan: row.pan,
    addressLine: row.address_line,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    logoUrl: row.logo_key ? getPublicUrl(row.logo_key) : null,
    bankAccountName: row.bank_account_name,
    bankAccountNumber: row.bank_account_number,
    bankIfsc: row.bank_ifsc,
    upiId: row.upi_id,
    status: row.status,
    createdAt: row.created_at,
    verticals,
  };
}

const PARTNER_COLUMNS = `id,user_id,partner_code,business_name,legal_name,contact_name,phone,email,gstin,pan,
  address_line,city,state,pincode,logo_key,bank_account_name,bank_account_number,bank_ifsc,upi_id,status,created_at`;

async function verticalsOf(partnerId) {
  const [rows] = await db.execute(
    `SELECT v.vertical_code code,sv.name,sv.is_live isLive,v.provider_ref_id providerRefId,v.commission_percent commissionPercent,v.status,
            CASE WHEN v.vertical_code='CLEAN_RESTORATION' THEN (SELECT name FROM essential_clean_restoration_providers WHERE id=v.provider_ref_id) END providerName
       FROM service_partner_verticals v JOIN service_verticals sv ON sv.code=v.vertical_code
      WHERE v.partner_id=? ORDER BY sv.sort_order`, [partnerId]);
  return rows.map((r) => ({ ...r, providerRefId: r.providerRefId == null ? null : String(r.providerRefId), isLive: !!r.isLive, commissionPercent: Number(r.commissionPercent) }));
}

// ---------- Partner session ----------

exports.loadForUser = async (userId) => {
  const [[row]] = await db.execute(`SELECT ${PARTNER_COLUMNS} FROM service_partners WHERE user_id=?`, [userId]);
  return row || null;
};

exports.links = async (partnerId) => {
  const [rows] = await db.execute(
    `SELECT v.partner_id,v.vertical_code,v.provider_ref_id,v.commission_percent,v.status,sv.name,sv.is_live
       FROM service_partner_verticals v JOIN service_verticals sv ON sv.code=v.vertical_code
      WHERE v.partner_id=? AND v.status='ACTIVE' ORDER BY sv.sort_order`, [partnerId]);
  return rows;
};

function adapterFor(links, code) {
  const link = links.find((l) => l.vertical_code === code);
  const adapter = ADAPTERS[code];
  if (!link || !adapter || link.provider_ref_id == null) {
    throw Object.assign(new Error("This service is not enabled for your account"), { status: 403, code: "VERTICAL_NOT_ENABLED" });
  }
  return { link, adapter };
}
exports.adapterFor = adapterFor;

// Partner view: commission is internal to Reward Planners (it would reveal the customer price).
exports.me = async (partner) =>
  shape(partner, (await verticalsOf(partner.id)).map(({ commissionPercent, ...rest }) => rest));

exports.updateMe = async (partner, body) => {
  const data = readProfile(body || {}, { partial: true });
  // Payout details and legal identity are verified by Reward Planners: partners can
  // change contact and address details, not bank, GSTIN or PAN, once they are set.
  for (const locked of ["gstin", "pan", "bank_account_number", "bank_ifsc", "legal_name"]) {
    if (locked in data && partner[locked]) delete data[locked];
  }
  const keys = Object.keys(data);
  if (keys.length) {
    await db.execute(`UPDATE service_partners SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`, [...keys.map((k) => data[k]), partner.id]);
  }
  const [[row]] = await db.execute(`SELECT ${PARTNER_COLUMNS} FROM service_partners WHERE id=?`, [partner.id]);
  return shape(row, await verticalsOf(partner.id));
};

exports.saveLogo = async (partnerId, file) => {
  if (!file?.path) fail("logo", "Choose an image to upload");
  try {
    const buffer = await fs.readFile(file.path);
    let meta;
    try { meta = await sharp(buffer).metadata(); } catch { fail("logo", "Upload a valid PNG, JPEG or WebP image"); }
    if (!["png", "jpeg", "webp"].includes(meta.format)) fail("logo", "Upload a valid PNG, JPEG or WebP image");
    // A small PNG copy is kept in the database so invoices never depend on the CDN.
    const png = await sharp(buffer).resize({ width: 600, height: 240, fit: "inside", withoutEnlargement: true }).png().toBuffer();
    const key = `service-partners/logos/${partnerId}-${crypto.randomUUID()}.png`;
    await uploadToR2(png, key, "image/png");
    await db.execute("UPDATE service_partners SET logo_key=?,logo_png=? WHERE id=?", [key, png, partnerId]);
    return { logoUrl: getPublicUrl(key) };
  } finally {
    await fs.unlink(file.path).catch(() => {});
  }
};

// ---------- Dashboard, orders, earnings ----------

async function payoutTotals(partnerId) {
  const [[row]] = await db.execute(
    "SELECT COALESCE(SUM(amount),0) paid, MAX(paid_at) lastPaidAt FROM service_partner_payouts WHERE partner_id=?", [partnerId]);
  return { paidOut: Number(row.paid), lastPayoutAt: row.lastPaidAt };
}

// Partner-facing dashboard: B2B figures only.
exports.partnerDashboard = async (partner, links) => {
  const d = await exports.dashboard(partner, links);
  delete d.totals.grossRevenue;
  d.verticals = d.verticals.map(({ grossRevenue, ...rest }) => rest);
  return d;
};

exports.dashboard = async (partner, links) => {
  const verticals = [];
  for (const link of links) {
    const adapter = ADAPTERS[link.vertical_code];
    if (!adapter || link.provider_ref_id == null) {
      verticals.push({ vertical: link.vertical_code, name: link.name, live: false });
      continue;
    }
    verticals.push({ ...(await adapter.summary(link)), name: link.name, live: true });
  }
  const live = verticals.filter((v) => v.live);
  const sum = (k) => round2(live.reduce((a, v) => a + Number(v[k] || 0), 0));
  const months = new Map();
  for (const v of live) for (const m of v.monthly || []) {
    const cur = months.get(m.month) || { month: m.month, net: 0, orders: 0, received: 0 };
    cur.received += m.received || 0;
    cur.net = round2(cur.net + m.net); cur.orders += m.orders;
    months.set(m.month, cur);
  }
  const payouts = await payoutTotals(partner.id);
  const netEarnings = sum("netEarnings");
  return {
    totals: {
      totalOrders: sum("totalOrders"),
      activeOrders: sum("activeOrders"),
      newToday: sum("newToday"),
      overdueFollowUps: sum("overdueFollowUps"),
      paidOrders: sum("paidOrders"),
      grossRevenue: sum("grossRevenue"),
      netEarnings,
      monthNet: sum("monthNet"),
      pendingPayments: sum("pendingPayments"),
      paidOut: payouts.paidOut,
      payoutBalance: round2(netEarnings - payouts.paidOut),
      lastPayoutAt: payouts.lastPayoutAt,
    },
    monthly: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    verticals,
  };
};

function page(q) {
  const p = q.page === undefined ? 1 : Number(q.page);
  const l = q.limit === undefined ? 20 : Number(q.limit);
  if (!Number.isSafeInteger(p) || p < 1 || p > 10000 || !Number.isSafeInteger(l) || l < 1 || l > 100) fail("pagination", "Invalid page or limit");
  return { page: p, limit: l };
}

exports.orders = async (links, q = {}) => {
  const { page: p, limit } = page(q);
  const usable = links.filter((l) => ADAPTERS[l.vertical_code] && l.provider_ref_id != null);
  if (q.vertical) {
    const { link, adapter } = adapterFor(links, q.vertical);
    const r = await adapter.list(link, q, limit, (p - 1) * limit);
    return { ...r, page: p, limit };
  }
  // Several verticals: take enough of each to fill the page, then merge by date.
  let total = 0;
  const merged = [];
  for (const link of usable) {
    const r = await ADAPTERS[link.vertical_code].list(link, q, p * limit, 0);
    total += r.total;
    merged.push(...r.orders);
  }
  merged.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return { total, orders: merged.slice((p - 1) * limit, p * limit), page: p, limit };
};

exports.earnings = async (partner, links, q = {}) => {
  const usable = links.filter((l) => ADAPTERS[l.vertical_code] && l.provider_ref_id != null && (!q.vertical || l.vertical_code === q.vertical));
  const rows = [];
  for (const link of usable) rows.push(...(await ADAPTERS[link.vertical_code].earnings(link, q)));
  rows.sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt));
  const [payouts] = await db.execute(
    `SELECT CAST(id AS CHAR) id,vertical_code vertical,amount,period_from periodFrom,period_to periodTo,reference,note,paid_at paidAt
       FROM service_partner_payouts WHERE partner_id=? ORDER BY paid_at DESC LIMIT 200`, [partner.id]);
  const totals = rows.reduce((t, r) => ({
    net: round2(t.net + r.net), orders: t.orders + 1,
  }), { net: 0, orders: 0 });
  const allTime = await payoutTotals(partner.id);
  return {
    totals,
    payouts: payouts.map((x) => ({ ...x, amount: Number(x.amount) })),
    paidOut: allTime.paidOut,
    transactions: rows,
  };
};

// ---------- Invoice branding (used by every Clean & Restoration invoice) ----------

exports.brandingForProvider = async (verticalCode, providerRefId) => {
  if (providerRefId == null) return null;
  try {
    const [[row]] = await db.execute(
      `SELECT p.business_name businessName,p.legal_name legalName,p.gstin,p.address_line addressLine,p.city,p.state,p.pincode,p.phone,p.logo_png logoPng
         FROM service_partner_verticals v JOIN service_partners p ON p.id=v.partner_id
        WHERE v.vertical_code=? AND v.provider_ref_id=? LIMIT 1`, [verticalCode, providerRefId]);
    return row || null;
  } catch (e) {
    if (e.code === "ER_NO_SUCH_TABLE") return null; // migration not applied yet
    throw e;
  }
};

// ---------- Admin (service_manager / admin) ----------

exports.adminMeta = async () => {
  const [verticals] = await db.execute("SELECT code,name,is_live isLive FROM service_verticals ORDER BY sort_order");
  let providers = [];
  try {
    [providers] = await db.execute(
      `SELECT CAST(r.id AS CHAR) id,r.code,r.name,r.is_active isActive,
              (SELECT p.business_name FROM service_partner_verticals v JOIN service_partners p ON p.id=v.partner_id
                WHERE v.vertical_code='CLEAN_RESTORATION' AND v.provider_ref_id=r.id) linkedPartner
         FROM essential_clean_restoration_providers r ORDER BY r.name`);
  } catch (e) { if (e.code !== "ER_NO_SUCH_TABLE") throw e; }
  return { verticals: verticals.map((v) => ({ ...v, isLive: !!v.isLive })), providers: { CLEAN_RESTORATION: providers } };
};

exports.adminList = async (q = {}) => {
  const where = [];
  const args = [];
  if (q.status) { if (!["ACTIVE", "SUSPENDED"].includes(q.status)) fail("status", "Invalid status"); where.push("p.status=?"); args.push(q.status); }
  if (q.search) { where.push("(p.business_name LIKE ? OR p.partner_code LIKE ? OR p.email LIKE ? OR p.phone LIKE ?)"); const s = `%${String(q.search).trim().slice(0, 60)}%`; args.push(s, s, s, s); }
  const [rows] = await db.execute(
    `SELECT ${PARTNER_COLUMNS.replace(/(^|,)\s*/g, "$1p.")},
            (SELECT GROUP_CONCAT(sv.name ORDER BY sv.sort_order SEPARATOR ', ') FROM service_partner_verticals v
               JOIN service_verticals sv ON sv.code=v.vertical_code WHERE v.partner_id=p.id AND v.status='ACTIVE') verticalNames,
            (SELECT COALESCE(SUM(amount),0) FROM service_partner_payouts WHERE partner_id=p.id) paidOut
       FROM service_partners p ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY p.created_at DESC LIMIT 500`, args);
  const out = [];
  for (const r of rows) {
    const item = { ...shape(r), verticalNames: r.verticalNames || "", paidOut: Number(r.paidOut) };
    try {
      const t = (await exports.dashboard(r, await exports.links(r.id))).totals;
      Object.assign(item, { activeOrders: t.activeOrders, totalOrders: t.totalOrders, netEarnings: t.netEarnings, payoutBalance: t.payoutBalance, monthNet: t.monthNet });
    } catch { /* stats are best effort */ }
    out.push(item);
  }
  return out;
};

exports.adminResetPassword = async (id, password) => {
  const [[row]] = await db.execute("SELECT user_id,email FROM service_partners WHERE id=?", [id]);
  if (!row) throw notFound();
  const next = password ? String(password) : crypto.randomBytes(6).toString("base64url") + "A1!";
  if (next.length < 8 || next.length > 72) fail("password", "Password must be 8 to 72 characters");
  await db.execute("UPDATE eusers SET password=? WHERE user_id=? AND role='service_partner'", [await bcrypt.hash(next, 10), row.user_id]);
  return { email: row.email, temporaryPassword: password ? null : next };
};

exports.adminDetail = async (id) => {
  const [[row]] = await db.execute(`SELECT ${PARTNER_COLUMNS} FROM service_partners WHERE id=?`, [id]);
  if (!row) throw notFound();
  const partner = shape(row, await verticalsOf(row.id));
  const links = await exports.links(row.id);
  const dash = await exports.dashboard(row, links);
  partner.dashboard = dash.totals;
  partner.byService = dash.verticals;
  partner.monthly = dash.monthly;
  partner.recentOrders = (await exports.orders(links, { limit: 8 })).orders;
  const [payouts] = await db.execute(
    `SELECT CAST(id AS CHAR) id,vertical_code vertical,amount,period_from periodFrom,period_to periodTo,reference,note,paid_at paidAt
       FROM service_partner_payouts WHERE partner_id=? ORDER BY paid_at DESC LIMIT 200`, [row.id]);
  partner.payouts = payouts.map((x) => ({ ...x, amount: Number(x.amount) }));
  return partner;
};

function readVerticals(list) {
  if (!Array.isArray(list)) fail("verticals", "Provide a list of services");
  const seen = new Set();
  return list.map((item, i) => {
    const code = String(item?.code || "");
    if (!/^[A-Z_]{2,40}$/.test(code) || seen.has(code)) fail(`verticals.${i}.code`, "Invalid or repeated service");
    seen.add(code);
    const pct = Number(item.commissionPercent ?? 0);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) fail(`verticals.${i}.commissionPercent`, "Commission must be 0 to 100");
    const ref = item.providerRefId == null || item.providerRefId === "" ? null : String(item.providerRefId);
    if (ref !== null && !/^[1-9]\d*$/.test(ref)) fail(`verticals.${i}.providerRefId`, "Invalid provider");
    if (code === "CLEAN_RESTORATION" && ref === null) fail(`verticals.${i}.providerRefId`, "Select the Cleaning & Restoration provider");
    const status = item.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE";
    return { code, pct: round2(pct), ref, status };
  });
}

async function writeVerticals(conn, partnerId, verticals) {
  for (const v of verticals) {
    const [[exists]] = await conn.execute("SELECT code FROM service_verticals WHERE code=?", [v.code]);
    if (!exists) fail("verticals", `Unknown service ${v.code}`);
    if (v.code === "CLEAN_RESTORATION") {
      const [[p]] = await conn.execute("SELECT id FROM essential_clean_restoration_providers WHERE id=?", [v.ref]);
      if (!p) fail("verticals", "Cleaning & Restoration provider not found");
    }
    const [[taken]] = await conn.execute(
      "SELECT partner_id FROM service_partner_verticals WHERE vertical_code=? AND provider_ref_id=? AND partner_id<>?", [v.code, v.ref, partnerId]);
    if (v.ref !== null && taken) fail("verticals", "That provider is already linked to another partner");
  }
  const codes = verticals.map((v) => v.code);
  if (codes.length) {
    await conn.query("DELETE FROM service_partner_verticals WHERE partner_id=? AND vertical_code NOT IN (?)", [partnerId, codes]);
  } else {
    await conn.execute("DELETE FROM service_partner_verticals WHERE partner_id=?", [partnerId]);
  }
  for (const v of verticals) {
    await conn.execute(
      `INSERT INTO service_partner_verticals (partner_id,vertical_code,provider_ref_id,commission_percent,status) VALUES (?,?,?,?,?)
       ON DUPLICATE KEY UPDATE provider_ref_id=VALUES(provider_ref_id),commission_percent=VALUES(commission_percent),status=VALUES(status)`,
      [partnerId, v.code, v.ref, v.pct, v.status]);
  }
}

exports.adminCreate = async (body = {}, adminId) => {
  const profile = readProfile(body, { partial: false });
  const email = str(body, "email", 191, { required: true, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: "Enter a valid email" }).toLowerCase();
  const password = body.password ? String(body.password) : crypto.randomBytes(6).toString("base64url") + "A1!";
  if (password.length < 8 || password.length > 72) fail("password", "Password must be 8 to 72 characters");
  const verticals = readVerticals(body.verticals || []);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[dup]] = await conn.execute("SELECT user_id FROM eusers WHERE email=?", [email]);
    if (dup) fail("email", "An account with this email already exists");
    const [u] = await conn.execute(
      "INSERT INTO eusers (name,email,password,role,phone,is_verified,created_at) VALUES (?,?,?,?,?,1,NOW())",
      [profile.contact_name || profile.business_name, email, await bcrypt.hash(password, 10), "service_partner", profile.phone]);
    const cols = Object.keys(profile);
    const [p] = await conn.execute(
      `INSERT INTO service_partners (user_id,partner_code,email,created_by,${cols.join(",")}) VALUES (?,?,?,?,${cols.map(() => "?").join(",")})`,
      [u.insertId, "TMP-" + crypto.randomUUID().slice(0, 12), email, adminId, ...cols.map((c) => profile[c])]);
    await conn.execute("UPDATE service_partners SET partner_code=? WHERE id=?", ["SP" + String(p.insertId).padStart(5, "0"), p.insertId]);
    await writeVerticals(conn, p.insertId, verticals);
    await conn.commit();
    return { id: String(p.insertId), email, temporaryPassword: body.password ? null : password };
  } catch (e) {
    await conn.rollback();
    if (e.code === "ER_DUP_ENTRY") fail("email", "An account with this email already exists");
    throw e;
  } finally {
    conn.release();
  }
};

exports.adminUpdate = async (id, body = {}) => {
  const [[row]] = await db.execute("SELECT id FROM service_partners WHERE id=?", [id]);
  if (!row) throw notFound();
  const data = readProfile(body, { partial: true });
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const keys = Object.keys(data);
    if (keys.length) await conn.execute(`UPDATE service_partners SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`, [...keys.map((k) => data[k]), id]);
    if (body.verticals !== undefined) await writeVerticals(conn, id, readVerticals(body.verticals));
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return exports.adminDetail(id);
};

exports.adminStatus = async (id, status) => {
  if (!["ACTIVE", "SUSPENDED"].includes(status)) fail("status", "Must be ACTIVE or SUSPENDED");
  const [r] = await db.execute("UPDATE service_partners SET status=? WHERE id=?", [status, id]);
  if (!r.affectedRows) throw notFound();
};

exports.adminPayout = async (id, body = {}, adminId) => {
  const [[row]] = await db.execute("SELECT id FROM service_partners WHERE id=?", [id]);
  if (!row) throw notFound();
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 99999999) fail("amount", "Enter an amount above zero");
  const date = (k) => { const x = str(body, k, 10, { pattern: /^\d{4}-\d{2}-\d{2}$/, message: "Use YYYY-MM-DD" }); return x; };
  const vertical = body.vertical ? str(body, "vertical", 40, { pattern: /^[A-Z_]+$/ }) : null;
  await db.execute(
    `INSERT INTO service_partner_payouts (partner_id,vertical_code,amount,period_from,period_to,reference,note,paid_at,created_by)
     VALUES (?,?,?,?,?,?,?,COALESCE(?,NOW()),?)`,
    [id, vertical, round2(amount), date("periodFrom"), date("periodTo"), str(body, "reference", 100), str(body, "note", 500), date("paidOn"), adminId]);
};
