const express = require("express");
const { randomBytes, createHash } = require("node:crypto");
const { rateLimit } = require("express-rate-limit");

const valid = token => /^[a-f0-9]{48}$/.test(token);
const digest = token => createHash("sha256").update(token).digest();
const unavailable = res => res.status(404).json({ message: "Share unavailable" });
// Match standard ecommerce discovery. Never forward a campaign or sender pricing.
const catalog = `p.status='approved' AND p.is_visible=1 AND p.is_deleted=0
  AND p.is_searchable=1 AND COALESCE(p.created_via,'') <> 'flea_market_quick_create'`;

module.exports = function shareRouter({ db, auth }) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow" });
    next();
  });

  // Identical for every well-formed token, including expired and invented ones.
  router.get("/:token", (req, res) => {
    const { token } = req.params;
    if (!valid(token)) return unavailable(res);
    res.send(`<!doctype html><html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Reward Planners | Members only</title>
      <main><h1>Reward Planners</h1>
      <p>Sign in with your registered account to view this item. Access is limited to eligible colleagues.</p>
      <p><a href="rewardplanners://share/${token}">Open in Reward Planners</a></p>
      <p><a href="https://play.google.com/store/apps/details?id=com.rewardsplanners">Get the Android app</a></p>
      <p>After installing, return to this link and tap Open.</p></main></html>`);
  });

  router.use(auth, rateLimit({
    windowMs: 60000, limit: 60, keyGenerator: req => String(req.user.user_id),
  }));
  router.post("/", async (req, res, next) => {
    const { type, id } = req.body || {};
    if (type !== "product" || !Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ message: "Invalid destination" });
    }
    try {
      const token = randomBytes(24).toString("hex");
      const [result] = await db.execute(`
        INSERT INTO member_shares (token_hash,sender_id,company_id,target_type,target_id,expires_at)
        SELECT ?,c.user_id,cu.company_id,'product',p.product_id,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 30 DAY)
        FROM customer c JOIN company_users cu ON cu.id=c.company_user_id
        JOIN eproducts p ON p.product_id=?
        WHERE c.user_id=? AND c.status=1 AND cu.status=1 AND cu.company_id>0 AND ${catalog}`,
        [digest(token), id, req.user.user_id]);
      if (!result.affectedRows) return unavailable(res);
      res.status(201).json({ url: `https://rewardplanners.com/api/crm/v1/shares/${token}` });
    } catch (error) { next(error); }
  });

  router.post("/:token/resolve", async (req, res, next) => {
    if (!valid(req.params.token)) return unavailable(res);
    try {
      const hash = digest(req.params.token);
      const [rows] = await db.execute(`
        SELECT s.target_id FROM member_shares s
        JOIN eproducts p ON p.product_id=s.target_id
        JOIN customer c ON c.user_id=? AND c.status=1
        JOIN company_users cu ON cu.id=c.company_user_id AND cu.status=1 AND cu.company_id=s.company_id
        JOIN customer sender ON sender.user_id=s.sender_id AND sender.status=1
        JOIN company_users employee ON employee.id=sender.company_user_id
          AND employee.status=1 AND employee.company_id=s.company_id
        WHERE s.token_hash=? AND s.target_type='product' AND s.revoked_at IS NULL
          AND s.expires_at>UTC_TIMESTAMP() AND ${catalog}`, [req.user.user_id, hash]);
      if (!rows.length) return unavailable(res);
      await db.execute(`UPDATE member_shares SET open_count=open_count+1,
        last_opened_at=UTC_TIMESTAMP() WHERE token_hash=?`, [hash]);
      res.json({ type: "product", id: Number(rows[0].target_id) });
    } catch (error) { next(error); }
  });
  return router;
};
