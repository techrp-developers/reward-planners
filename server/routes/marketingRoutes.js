const router = require("express").Router();
const db = require("../config/database");
const { authenticateToken, authorizeRoles } = require("../middleware/auth");
const admin = authorizeRoles("admin");
const marketing = authorizeRoles("marketing_manager");
const handle = fn => (req, res, next) => fn(req, res).catch(next);
router.use(authenticateToken);
router.use("/mobile-ads", marketing, require("./mobileAds").manager);

router.get("/access", admin, handle(async (_req, res) => {
  const [[accounts], [companies], [access]] = await Promise.all([
    db.query("SELECT user_id,name,email,is_verified FROM eusers WHERE role='marketing_manager' ORDER BY name"),
    db.query("SELECT company_id,company_name FROM companies WHERE status=1 ORDER BY company_name"),
    db.query("SELECT user_id,company_id FROM marketing_company_access"),
  ]);
  res.json({ accounts, companies, access });
}));

router.put("/access/:id", admin, handle(async (req, res) => {
  const id = Number(req.params.id);
  const ids = req.body.companyIds;
  if (!Number.isSafeInteger(id) || !Array.isArray(ids) || ids.some(n => !Number.isSafeInteger(n) || n < 1)) {
    return res.status(400).json({ message: "Invalid account or company selection." });
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[account]] = await conn.execute("SELECT user_id FROM eusers WHERE role='marketing_manager' AND user_id=? FOR UPDATE", [id]);
    const [active] = ids.length ? await conn.query("SELECT company_id FROM companies WHERE status=1 AND company_id IN (?)", [ids]) : [[]];
    if (!account || active.length !== ids.length) {
      await conn.rollback();
      return res.status(400).json({ message: "Choose a marketing account and active companies." });
    }
    await conn.execute("DELETE FROM marketing_company_access WHERE user_id=?", [id]);
    if (ids.length) await conn.query("INSERT INTO marketing_company_access (user_id,company_id,assigned_by) VALUES ?",
      [ids.map(companyId => [id, companyId, req.user.user_id])]);
    await conn.commit();
    res.json({ success: true });
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}));

// Shared storefront campaigns, plus the signed-in manager's own communications.
router.get("/overview", marketing, handle(async (req, res) => {
  const queries = {
    channels: `SELECT a.id,CONCAT(JSON_UNQUOTE(JSON_EXTRACT(a.creative,'$.title')),' · ',ch.kind) title,
      CONCAT('channel_',ch.kind) kind,ch.placement module,IF(ch.enabled=1,a.status,'paused') status,
      ch.starts start_at,ch.ends end_at FROM marketing_ad_channels ch JOIN marketing_mobile_ads a ON a.id=ch.ad_id
      WHERE a.owner_id=?`,
    mobile: "SELECT id, JSON_UNQUOTE(JSON_EXTRACT(creative,'$.title')) title, IF(JSON_EXTRACT(creative,'$.market') IS NULL,'mobile_ad','flea_market') kind, 'mobile_dashboard' module, status, starts start_at, ends end_at FROM marketing_mobile_ads WHERE owner_id=? ORDER BY id DESC",
    festivals: `SELECT id, JSON_UNQUOTE(JSON_EXTRACT(config,'$.title')) title, IF(JSON_UNQUOTE(JSON_EXTRACT(config,'$.pageType'))='promotion','offer_page','festival_collection') kind,
      module, IF(published=1,'active','draft') status, starts start_at, ends end_at
      FROM festival_collections ORDER BY priority DESC, starts DESC, id DESC`,
    ads: "SELECT campaign_id AS id,title,campaign_type AS kind,module,status,start_at,end_at FROM campaigns ORDER BY campaign_id DESC",
    banners: `SELECT e.content_id AS id,e.title,IF(sp.content_id IS NULL,e.zone,'splash') AS kind,e.module,
      CASE WHEN e.is_published=0 THEN 'draft' WHEN sp.enabled=0 THEN 'paused' ELSE 'active' END AS status,
      e.start_at,e.end_at FROM content_zone_entries e LEFT JOIN (
        SELECT content_id,MAX(is_enabled) AS enabled FROM cms_splashscreen_placements GROUP BY content_id
      ) sp ON sp.content_id=e.content_id WHERE e.is_default=0 ORDER BY e.content_id DESC`,
    push: "SELECT campaign_id AS id,name AS title,'push' AS kind,status,COALESCE(next_run_at,scheduled_at) AS start_at FROM notification_campaigns WHERE created_by=? ORDER BY campaign_id DESC",
    email: "SELECT id,name AS title,'email' AS kind,status,scheduled_at AS start_at FROM rm_promotions WHERE owner_id=? ORDER BY id DESC",
    sponsorships: "SELECT campaign_id,sponsor,fee_inr,paid_inr,invoice_ref FROM marketing_sponsorships",
    companies: "SELECT c.company_id,c.company_name FROM marketing_company_access a JOIN companies c ON c.company_id=a.company_id WHERE a.user_id=? AND c.status=1 ORDER BY c.company_name",
  };
  const result = { unavailable: [] };
  await Promise.all(Object.entries(queries).map(async ([key, sql]) => {
    try {
      const [rows] = await db.execute(sql, sql.includes("?") ? [req.user.user_id] : []);
      result[key] = rows;
    } catch (error) {
      console.error("Marketing overview", key, error.code);
      result.unavailable.push(key);
      result[key] = [];
    }
  }));
  res.set("Cache-Control", "private, no-store").json(result);
}));

// Manual fixed-price bookings. Publication remains in the campaign editor.
router.put("/sponsorships/:id", marketing, handle(async (req, res) => {
  const id = Number(req.params.id);
  const { sponsor, fee, paid, invoice } = req.body;
  const validMoney = value => typeof value === "string" && /^\d{1,10}(\.\d{1,2})?$/.test(value);
  if (!Number.isSafeInteger(id) || id < 1 || typeof sponsor !== "string" || !sponsor.trim() || sponsor.length > 150 ||
      typeof invoice !== "string" || invoice.length > 100 || !validMoney(fee) || !validMoney(paid) || Number(paid) > Number(fee)) {
    return res.status(400).json({ message: "Check the sponsor, fee and payment amount." });
  }
  const [result] = await db.execute(`INSERT INTO marketing_sponsorships (campaign_id,sponsor,fee_inr,paid_inr,invoice_ref,updated_by)
    SELECT campaign_id,?,?,?,?,? FROM campaigns WHERE campaign_id=?
    ON DUPLICATE KEY UPDATE sponsor=VALUES(sponsor),fee_inr=VALUES(fee_inr),paid_inr=VALUES(paid_inr),
    invoice_ref=VALUES(invoice_ref),updated_by=VALUES(updated_by)`, [sponsor.trim(), fee, paid, invoice.trim(), req.user.user_id, id]);
  if (!result.affectedRows) return res.status(404).json({ message: "Campaign unavailable." });
  res.json({ success: true });
}));

module.exports = router;
