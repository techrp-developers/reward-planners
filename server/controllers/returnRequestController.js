const db = require("../config/database");
const { getPrivateFileUrl } = require("../utils/r2SignedUrl");

// Loaded on use so listing requests does not pull in couriers and payments.
const returns = () => require("../services/returns/returnService");

// Only staff roles can review across vendors; vendor access stays owner-scoped.
const reviewScope = (user, prefix = "") => {
  if (["vendor_manager", "admin"].includes(user?.role)) return { sql: "1 = 1", params: [] };
  if (user?.role === "vendor" && user.vendor_id) return { sql: `${prefix}vendor_id = ?`, params: [user.vendor_id] };
  return null;
};

const baseSelect = `SELECT r.request_id, r.request_type, r.reason, r.status, r.vendor_note,
  r.stage, r.stage_note, r.refund_amount,
  r.created_at, r.updated_at, r.video_key, oi.order_item_id, oi.quantity,
  oi.vendor_order_id, o.order_id, o.order_ref, p.product_name, r.vendor_id, v.company_name AS vendor_name
  FROM product_return_requests r
  JOIN eorder_items oi ON oi.order_item_id = r.order_item_id
  JOIN eorders o ON o.order_id = oi.order_id
  JOIN eproducts p ON p.product_id = oi.product_id
  LEFT JOIN vendors v ON v.vendor_id = r.vendor_id`;

exports.list = async (req, res) => {
  try {
    const scope = reviewScope(req.user, "r.");
    if (!scope) return res.status(403).json({ success: false, message: "Vendor or manager account required" });
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const status = req.query.status || "all";
    if (!["all", "pending", "approved", "rejected", "cancelled"].includes(status)) return res.status(400).json({ success: false, message: "Invalid status" });
    const where = `${scope.sql}${status === "all" ? "" : " AND r.status = ?"}`;
    const params = status === "all" ? scope.params : [...scope.params, status];
    const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM product_return_requests r WHERE ${where}`, params);
    const [rows] = await db.query(`${baseSelect} WHERE ${where} ORDER BY r.created_at DESC, r.request_id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
    return res.json({ success: true, total, rows: rows.map(({ video_key, ...row }) => ({ ...row, has_video: Boolean(video_key) })) });
  } catch (error) {
    console.error("Return requests list failed:", error.code, error.sqlMessage || "");
    return res.status(500).json({ success: false, message: "Unable to load return requests" });
  }
};

exports.detail = async (req, res) => {
  try {
    const scope = reviewScope(req.user, "r.");
    if (!scope) return res.status(403).json({ success: false, message: "Vendor or manager account required" });
    const [[row]] = await db.execute(`${baseSelect} WHERE r.request_id = ? AND ${scope.sql}`, [req.params.id, ...scope.params]);
    if (!row) return res.status(404).json({ success: false, message: "Request not found" });
    const { video_key, ...data } = row;
    const tracking = await returns().history(data.request_id);
    return res.json({ success: true, data: { ...data, ...tracking, video_url: video_key ? await getPrivateFileUrl(video_key) : null } });
  } catch (error) {
    console.error("Return request detail failed:", error.code);
    return res.status(500).json({ success: false, message: "Unable to load request details" });
  }
};

exports.review = async (req, res) => {
  let conn;
  try {
    const scope = reviewScope(req.user);
    if (!scope) return res.status(403).json({ success: false, message: "Vendor or manager account required" });
    const { status } = req.body;
    const note = String(req.body.note || "").trim();
    if (!["approved", "rejected"].includes(status) || note.length > 1000 || (status === "rejected" && !note)) {
      return res.status(400).json({ success: false, message: "Choose approve or reject; a rejection reason is required (maximum 1000 characters)." });
    }
    conn = await db.getConnection();
    await conn.beginTransaction();
    const [result] = await conn.execute(`UPDATE product_return_requests SET status = ?, vendor_note = ? WHERE request_id = ? AND ${scope.sql} AND status = 'pending'`, [status, note || null, req.params.id, ...scope.params]);
    if (!result.affectedRows) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: "Request unavailable or already reviewed. Refresh the list." });
    }
    const legId = status === "approved" ? await returns().startPickup(conn, Number(req.params.id)) : null;
    await conn.commit();
    if (legId) {
      returns().bookLeg(legId).catch((error) => console.error("Return pickup booking failed:", error.message));
    }
    return res.json({ success: true, message: "Request reviewed" });
  } catch (error) {
    await conn?.rollback().catch(() => {});
    console.error("Return request review failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Unable to review request" });
  } finally {
    conn?.release();
  }
};

const ACTION_STATUS = {
  RETURN_REQUEST_NOT_FOUND: 404,
  RETURN_ACTION_NOT_ALLOWED: 409,
  RETURN_BOOKING_IN_PROGRESS: 409,
  COURIER_CANCELLATION_FAILED: 409,
  COURIER_CHECK_REQUIRED: 409,
};

// `prepare` returns either a validation message or the work to run.
function action(prepare, message) {
  return async (req, res) => {
    try {
      const scope = reviewScope(req.user, "r.");
      if (!scope) return res.status(403).json({ success: false, message: "Vendor or manager account required" });
      const requestId = Number(req.params.id);
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ success: false, message: "Invalid request id" });
      const note = String(req.body?.note || "").trim().slice(0, 1000);
      const work = prepare({ requestId, scope, note, body: req.body || {}, isManager: scope.sql === "1 = 1" });
      if (typeof work === "string") return res.status(400).json({ success: false, message: work });
      await work();
      return res.json({ success: true, message });
    } catch (error) {
      const status = ACTION_STATUS[error.code];
      if (status) return res.status(status).json({ success: false, code: error.code, message: error.message });
      console.error("Return action failed:", error.message);
      return res.status(500).json({ success: false, message: "Unable to update request" });
    }
  };
}

exports.markReceived = action(
  ({ requestId, scope, note }) => () => returns().markReceived({ requestId, scope, note }),
  "Item marked as received",
);

exports.inspect = action(({ requestId, scope, note, body, isManager }) => {
  if (!["pass", "fail"].includes(body.result)) return "result must be pass or fail";
  if (body.result === "fail" && !note) return "A reason is required when inspection fails";
  if (body.restock !== undefined && typeof body.restock !== "boolean") return "restock must be true or false";
  return () => returns().inspect({ requestId, scope, note, isManager, passed: body.result === "pass", restock: body.restock });
}, "Inspection recorded");

exports.rebook = action(
  ({ requestId, scope, body }) => () => returns().rebook({ requestId, scope, courierChecked: body.courierChecked === true }),
  "Courier booking requested",
);

exports.convertToRefund = action(
  ({ requestId, scope }) => () => returns().convertToRefund({ requestId, scope }),
  "Replacement converted to a refund",
);
