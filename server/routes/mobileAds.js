const express = require("express");
const multer = require("multer");
const { randomUUID, randomBytes } = require("node:crypto");
const db = require("../config/database");
const { getPublicUrl } = require("../utils/publicUrl");
const { unsetConsentValue } = require("../app/common/utils/notificationConsentConfig");
const { parseAd, check, available, capped, dayStart, placements } = require("../utils/mobileAds");
const market = require("../utils/marketCampaign");
const manager = express.Router();
const employee = express.Router();
const { sources, channelsFor, saveChannels, resolveChannels } = require("../utils/marketingChannels");
const cardLive = (c,now) => c.cardEnabled!==false && (c.cardStarts??0)<=now && (c.cardEnds??Infinity)>now;

function handle(fn) {
  return async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    try { res.json(await fn(req)); }
    catch (err) {
      if (err.publicStatus) return res.status(err.publicStatus).json({ message: err.message });
      next(err);
    }
  };
}

async function transaction(work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally { conn.release(); }
}

const companySql = `SELECT c.company_id,c.company_name FROM marketing_company_access m
  JOIN companies c ON c.company_id=m.company_id AND c.status=1
  WHERE m.user_id=? ORDER BY c.company_name`;
const stock = "(SELECT COUNT(*) FROM marketing_mobile_activity x WHERE x.ad_id=a.id AND x.claimed IS NOT NULL)";
function creativeOf(row) {
  const data = typeof row.creative === "string" ? JSON.parse(row.creative) : row.creative;
  return { ...data, src: getPublicUrl(data.media) || "" };
}

manager.get("/market/schedules",handle(async ({user})=>{
  const [companies]=await db.execute(companySql,[user.user_id]);
  return market.schedules(db,companies.map(c=>c.company_id));
}));
manager.get("/market/catalogue",handle(async ({user,query})=>{
  const [companies]=await db.execute(companySql,[user.user_id]);
  const ids=String(query.events||"").split(",").slice(0,500).map(Number).filter(Number.isSafeInteger);
  const events=await market.schedules(db,companies.map(c=>c.company_id),ids);
  return market.catalogue(db,query.kind,events.map(e=>e.id),null,query.search);
}));
manager.post("/market/preview",handle(async ({user,body})=>{
  const [companies]=await db.execute(companySql,[user.user_id]);
  const ad=parseAd(body,companies.map(c=>Number(c.company_id)));
  ad.creative.market=market.parseMarket(body.creative.market||{},ad,body.channels);
  check(ad.companies.includes(body.company),"Choose a target company.");
  const events=await market.schedules(db,[body.company],ad.creative.market.events);
  check(events.length,"Choose a scheduled event for this company.");
  return market.page(db,ad.creative,events,body.company);
}));
manager.get("/:id/market-report",handle(async ({user,params})=>{
  const [rows]=await db.execute(`SELECT c.company_name,ev.kind,ev.event_type,COUNT(*) total,COUNT(DISTINCT ev.user_id) people
    FROM marketing_ad_events ev JOIN marketing_mobile_ads a ON a.id=ev.ad_id
    JOIN marketing_company_access m ON m.user_id=a.owner_id AND m.company_id=ev.company_id
    JOIN companies c ON c.company_id=m.company_id WHERE a.owner_id=? AND a.id=? AND ev.kind LIKE 'market%'
    GROUP BY c.company_id,c.company_name,ev.kind,ev.event_type`,[user.user_id,params.id]);
  return rows;
}));
manager.get("/sources/:kind", handle(({user,params,query}) =>
  sources(db,params.kind,user.user_id,{search:String(query.search||"")})));
manager.get("/preview",handle(async ({user,query})=>{
  check(placements.includes(query.placement),"Invalid placement.");
  const now=Date.now();
  const [ads]=await db.execute("SELECT id,creative FROM marketing_mobile_ads WHERE owner_id=? AND status='active' AND starts<=? AND ends>? ORDER BY priority DESC,id DESC",[user.user_id,now,now]);
  return linkedFeed(ads.map(row=>({...row,creative:creativeOf(row)})),now,query.placement,query.platform);
}));
manager.get("/:id/results", handle(async ({user,params}) => {
  const id = Number(params.id);
  check(Number.isSafeInteger(id) && id>0,"Invalid campaign.");
  const [[owned]] = await db.execute("SELECT id FROM marketing_mobile_ads WHERE id=? AND owner_id=?",[id,user.user_id]);
  check(owned,"Campaign unavailable.",404);
  const [channels] = await db.execute(`SELECT kind,source_id,SUM(event_type='view') views,SUM(event_type='click') clicks
    FROM marketing_ad_events WHERE ad_id=? GROUP BY kind,source_id`,[id]);
  const [[push]] = await db.execute(`SELECT COUNT(CASE WHEN r.devices_accepted>0 THEN 1 END) accepted,
    COUNT(CASE WHEN r.status='failed' THEN 1 END) failed,COUNT(DISTINCT o.notification_id) opened
    FROM marketing_ad_channels ch JOIN notification_campaign_recipients r ON r.campaign_id=ch.source_id
    LEFT JOIN (SELECT DISTINCT notification_id,campaign_id FROM notification_open_events) o
    ON o.notification_id=r.notification_id AND o.campaign_id=r.campaign_id
    WHERE ch.ad_id=? AND ch.kind='push'`,[id]);
  const [[email]] = await db.execute(`SELECT COUNT(CASE WHEN r.status='sent' THEN 1 END) sent,
    COUNT(CASE WHEN r.status='failed' THEN 1 END) failed FROM marketing_ad_channels ch
    JOIN rm_promotion_recipients r ON r.promotion_id=ch.source_id WHERE ch.ad_id=? AND ch.kind='email'`,[id]);
  const [bookings] = await db.execute(`SELECT s.campaign_id,s.sponsor,s.invoice_ref,s.fee_inr,s.paid_inr
    FROM marketing_ad_channels ch JOIN marketing_sponsorships s ON s.campaign_id=ch.source_id
    WHERE ch.ad_id=? AND ch.kind IN ('poster','flash','featured')`,[id]);
  // Attribute each purchased product to its most recent eligible click before the order.
  // Never accept purchase events, order IDs or amounts from the mobile client.
  const [[orders]] = await db.execute(`SELECT COUNT(DISTINCT o.order_id) conversions
    FROM marketing_ad_events ev JOIN eorders o ON o.user_id=ev.user_id AND o.company_id=ev.company_id
    JOIN eorder_items i ON i.order_id=o.order_id AND i.product_id=ev.source_id
    WHERE ev.ad_id=? AND ev.kind='product' AND ev.event_type='click'
      AND o.paid_at IS NOT NULL AND o.status IN ('paid','processing','partially_shipped','shipped','delivered')
      AND ev.occurred BETWEEN UNIX_TIMESTAMP(o.created_at)*1000-604800000 AND UNIX_TIMESTAMP(o.created_at)*1000
      AND NOT EXISTS (SELECT 1 FROM marketing_ad_events later WHERE later.user_id=ev.user_id
        AND later.company_id=ev.company_id AND later.kind='product' AND later.source_id=ev.source_id
        AND later.event_type='click' AND later.occurred<=UNIX_TIMESTAMP(o.created_at)*1000
        AND (later.occurred>ev.occurred OR (later.occurred=ev.occurred AND later.id>ev.id)))`,[id]);
  return {channels,push,email,bookings,conversions:orders.conversions};
}));
manager.get("/:id/history", handle(async ({user,params}) => {
  const [rows] = await db.execute(`SELECT h.action,h.actor,h.revision,h.created_at,h.details FROM marketing_ad_audit h
    JOIN marketing_mobile_ads a ON a.id=h.ad_id WHERE a.owner_id=? AND a.id=? ORDER BY h.id DESC LIMIT 100`,
    [user.user_id,params.id]);
  return rows;
}));
manager.get("/", handle(async ({ user }) => {
  const [companies] = await db.execute(companySql, [user.user_id]);
  const [targets] = await db.execute(`SELECT t.ad_id,t.company_id FROM marketing_mobile_targets t
    JOIN marketing_mobile_ads a ON a.id=t.ad_id WHERE a.owner_id=?`, [user.user_id]);
  const audiences = new Map();
  for (const { ad_id, company_id } of targets) {
    if (!audiences.has(ad_id)) audiences.set(ad_id, []);
    audiences.get(ad_id).push(Number(company_id));
  }
  const [rows] = await db.execute(`SELECT a.*,
    COALESCE(SUM(x.views),0) views,COALESCE(SUM(x.clicks),0) clicks,
    COUNT(CASE WHEN x.views>0 THEN 1 END) viewers,COUNT(x.claimed) claims, COUNT(x.redeemed) redemptions
    FROM marketing_mobile_ads a LEFT JOIN marketing_mobile_activity x ON x.ad_id=a.id
    WHERE a.owner_id=? GROUP BY a.id ORDER BY a.id DESC`, [user.user_id]);
  const channels = await channelsFor(db,rows.map(row=>row.id));
  return { companies, ads: rows.map(row => ({ ...row, creative: creativeOf(row),
    channels:channels.filter(c=>c.ad_id===row.id),
    companies: audiences.get(row.id) || [],
    fee: Number(row.fee), paid: Number(row.paid), views: Number(row.views), clicks: Number(row.clicks) })) };
}));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } }).single("media");
manager.post("/media", (req, res, next) => upload(req,res,err => err
  ? res.status(400).json({ message: "Upload one image or MP4 up to 15 MB." }) : next()), handle(async req => {
  const b = req.file?.buffer;
  check(b?.length >= 12, "Select an image or video.");
  const ext = b.subarray(0,8).toString("hex") === "89504e470d0a1a0a" ? "png"
    : b.subarray(0,3).toString("hex") === "ffd8ff" ? "jpg"
    : b.toString("ascii",0,4) === "RIFF" && b.toString("ascii",8,12) === "WEBP" ? "webp"
    : b.toString("ascii",4,8) === "ftyp" && req.file.mimetype === "video/mp4" ? "mp4" : "";
  check(ext, "Use JPEG, PNG, WebP or MP4.");
  const media = "public/mobile-ads/" + randomUUID() + "." + ext;
  await require("../utils/r2upload").uploadToR2(b,media,ext === "mp4" ? "video/mp4" : "image/" + (ext === "jpg" ? "jpeg" : ext));
  return { media, src: getPublicUrl(media) };
}));

manager.post("/", handle(({ user, body }) => transaction(async conn => {
  const owner = user.user_id;
  const [companies] = await conn.execute(companySql + " FOR UPDATE", [owner]);
  const ad = parseAd(body, companies.map(c => Number(c.company_id)));
  if (body.creative.market) {
    const config=market.parseMarket(body.creative.market,ad,body.channels);
    if(ad.status==="active"){
      const events=await market.schedules(conn,ad.companies,config.events);
      check(events.length===config.events.length && ad.companies.every(id=>events.some(e=>Number(e.company)===id)),
        "Choose a current event for each company and remove invalid schedules.");
      check(ad.creative.media,"Upload a promotional banner before publishing.");
    }
    ad.creative.market=config;
  }
  let id = body.id;
  let old;
  const fields = [ad.status, JSON.stringify(ad.creative), ad.starts, ad.ends, ad.priority, ad.claim_limit, ad.fee, ad.paid, ad.invoice];
  if (id != null) {
    check(Number.isSafeInteger(id) && id > 0, "Invalid campaign.");
    [[old]] = await conn.execute("SELECT * FROM marketing_mobile_ads WHERE id=? AND owner_id=? FOR UPDATE", [id,owner]);
    check(old, "Campaign unavailable.", 404);
    check(Boolean(creativeOf(old).market)===Boolean(ad.creative.market),"Use the matching campaign editor.");
    check(old.revision === body.revision, "Campaign changed. Reload before saving.", 409);
    const [[count]] = await conn.execute("SELECT COUNT(*) total FROM marketing_mobile_activity WHERE ad_id=? AND claimed IS NOT NULL", [id]);
    if (count.total > 0) {
      const original = creativeOf(old);
      const [targets] = await conn.execute("SELECT company_id FROM marketing_mobile_targets WHERE ad_id=?", [id]);
      check(ad.creative.coupon && ad.ends >= old.ends && ad.starts === old.starts &&
        ["brand","title","terms","description","birthday","city"].every(k => ad.creative[k] === original[k]) &&
        targets.every(t => ad.companies.includes(Number(t.company_id))) && (!ad.claim_limit || ad.claim_limit >= count.total),
        "Keep issued coupon terms, eligibility and validity intact. Create a new campaign for different terms.", 409);
    }
    await conn.execute(`UPDATE marketing_mobile_ads SET status=?,creative=?,starts=?,ends=?,priority=?,claim_limit=?,
      fee=?,paid=?,invoice=?,revision=revision+1 WHERE id=? AND owner_id=?`, [...fields,id,owner]);
    await conn.execute("DELETE FROM marketing_mobile_targets WHERE ad_id=?", [id]);
  } else {
    const [result] = await conn.execute(`INSERT INTO marketing_mobile_ads
      (status,creative,starts,ends,priority,claim_limit,fee,paid,invoice,owner_id) VALUES (?,?,?,?,?,?,?,?,?,?)`, [...fields,owner]);
    id = result.insertId;
  }
  await conn.query("INSERT INTO marketing_mobile_targets (ad_id,company_id) VALUES ?", [ad.companies.map(company => [id,company])]);
  await saveChannels(conn,owner,id,ad,body.channels ?? [],old);
  const actions = [old ? "edit" : "create"];
  if (old?.status!==ad.status && ad.status!=="draft") actions.push(ad.status==="active" ?
    (old?.status==="paused"?"resume":"publish") : ad.status==="paused"?"pause":"archive");
  const details = JSON.stringify({status:ad.status,starts:ad.starts,ends:ad.ends,companies:ad.companies,
    type:ad.creative.campaignType,festival:ad.creative.festival,channels:body.channels?.map(c=>[c.kind,c.source_id,c.enabled,c.starts,c.ends])});
  await conn.query("INSERT INTO marketing_ad_audit (ad_id,actor,action,revision,details) VALUES ?",
    [actions.map(action=>[id,owner,action,(old?.revision||0)+1,details])]);
  return { id };
})));

manager.post("/redeem", handle(async ({ user, body }) => {
  const code = String(body.code || "").trim().toUpperCase();
  check(/^[A-F0-9]{16}$/.test(code), "Enter the 16-character coupon code.");
  const now = Date.now();
  const [result] = await db.execute(`UPDATE marketing_mobile_activity x
    JOIN marketing_mobile_ads a ON a.id=x.ad_id
    JOIN marketing_company_access m ON m.company_id=x.company_id AND m.user_id=a.owner_id
    JOIN customer c ON c.user_id=x.user_id AND c.company_id=x.company_id AND c.status=1 AND c.deleted_at IS NULL
    JOIN companies co ON co.company_id=x.company_id AND co.status=1
    SET x.redeemed=? WHERE x.code=? AND a.owner_id=? AND x.claimed IS NOT NULL AND x.redeemed IS NULL AND a.ends>?`,
    [now,code,user.user_id,now]);
  check(result.affectedRows === 1, "Coupon unavailable, expired or already used.", 409);
  return { success: true };
}));

// Resolve the current employee, assignment and consent on every read and mutation.
// Issued coupons remain usable until expiry even if new distribution stops.
async function findAds(conn, userId, id, now) {
  const [rows] = await conn.execute(`SELECT a.id,a.creative,a.status,a.starts,a.ends,a.claim_limit,${stock} claims,
    c.company_id,x.views,x.last_view,x.daily_views,x.saved,x.code,x.claimed,x.redeemed,
    IF(np.user_id IS NULL,?,np.marketing_enabled) consent,
    MONTH(cu.dob) birth_month,
    EXISTS(SELECT 1 FROM customer_addresses ca WHERE ca.user_id=c.user_id AND ca.is_default=1 AND ca.status=1
      AND LOWER(ca.city)=LOWER(JSON_UNQUOTE(JSON_EXTRACT(a.creative,'$.city')))) in_city
    FROM customer c JOIN companies co ON co.company_id=c.company_id AND co.status=1
    JOIN company_users cu ON cu.id=c.company_user_id AND cu.company_id=c.company_id AND cu.status=1
    JOIN marketing_mobile_targets t ON t.company_id=c.company_id
    JOIN marketing_mobile_ads a ON a.id=t.ad_id
    JOIN marketing_company_access m ON m.user_id=a.owner_id AND m.company_id=t.company_id
    JOIN eusers e ON e.user_id=m.user_id AND e.role='marketing_manager' AND e.is_verified=1
    LEFT JOIN notification_preferences np ON np.user_id=c.user_id
    LEFT JOIN marketing_mobile_activity x ON x.ad_id=a.id AND x.user_id=c.user_id AND x.company_id=c.company_id
    WHERE c.user_id=? AND c.status=1 AND c.deleted_at IS NULL AND
    ((a.status='active' AND a.starts<=? AND a.ends>?) OR x.claimed IS NOT NULL)
    ${id ? "AND a.id=?" : ""} ORDER BY a.priority DESC,a.id DESC`,
    [unsetConsentValue(),userId,now,now,...(id ? [id] : [])]);
  return rows.map(row => {
    row.creative = creativeOf(row);
    row.eligible = Boolean(row.consent && available(row,now) && (!row.creative.city || row.in_city) &&
      (!row.creative.birthday || row.birth_month === new Date(now + 19800000).getUTCMonth()+1));
    return row;
  });
}

async function linkedFeed(eligible,now,place,platform) {
  const linked = await resolveChannels(db,eligible.map(r=>r.id),now,place,platform);
  return eligible.flatMap(row=>linked.filter(c=>c.ad_id===row.id).map(c=>({...c,
    sponsored:row.creative.sponsored,brand:row.creative.brand,festival:row.creative.festival,
    url:row.creative.url})));
}
employee.use(require("../app/common/middlewares/auth"));
employee.get("/:id/market",handle(async ({user,params})=>{
  const id=Number(params.id), now=Date.now();
  check(Number.isSafeInteger(id)&&id>0,"Invalid campaign.");
  const [row]=await findAds(db,user.user_id,id,now);
  check(row?.eligible && row.creative.market && cardLive(row.creative,now),"Event unavailable.",404);
  const events=await market.schedules(db,[row.company_id],row.creative.market.events);
  check(events.length,"Event unavailable.",404);
  return market.page(db,row.creative,events,row.company_id);
}));
employee.get("/", handle(async ({ user, query }) => {
  const place = query.placement || "offers";
  check(placements.includes(place), "Unknown placement.");
  const now = Date.now();
  const rows = await findAds(db,user.user_id,null,now);
  const eventIds=rows.flatMap(r=>r.eligible&&r.creative.market?r.creative.market.events:[]);
  const events=eventIds.length?await market.schedules(db,[rows[0].company_id],eventIds):[];
  const ads = [];
  const wallet = [];
  const [[today]] = await db.execute(`SELECT COUNT(*) shown FROM marketing_mobile_activity x
    JOIN marketing_mobile_ads a ON a.id=x.ad_id
    WHERE x.user_id=? AND x.last_view>=? AND JSON_UNQUOTE(JSON_EXTRACT(a.creative,'$.format'))='popup'`,
    [user.user_id,dayStart(now)]);
  let popup = Number(today.shown) > 0;
  for (const row of rows) {
    const { id, creative, ends, claimed, redeemed, code } = row;
    const item = { id,creative,ends,saved: Boolean(row.saved),soldOut: Boolean(row.claim_limit && row.claims >= row.claim_limit) };
    if (claimed && place === "offers") wallet.push({ ...item, claimed, redeemed, code });
    if (!row.eligible || !cardLive(creative,now) || !creative.placements.includes(place) || capped(row,now)) continue;
    if (creative.market) {
      if(!events.some(e=>creative.market.events.includes(e.id))) continue;
      const {market:config,...banner}=creative;
      const media=config.banners[place]||banner.media;
      item.creative={...banner,media,src:getPublicUrl(media),marketId:id};
    }
    if (creative.format === "popup") {
      if (popup) continue;
      popup = true;
    }
    ads.push({ ...item, ends:creative.cardEnds??ends, claimed, redeemed });
  }
  const eligible = rows.filter(row=>row.eligible && !capped(row,now));
  const channels = await linkedFeed(eligible,now,place,query.platform);
  return { ads, wallet, channels };
}));

employee.post("/:id/:action", handle(({ user, params, body={} }) => transaction(async conn => {
  const id = Number(params.id);
  const action = params.action;
  check(Number.isSafeInteger(id) && id > 0 && ["view","click","save","unsave","claim"].includes(action), "Invalid action.");
  // Serialize stock checks with claims and edits, including the first claim.
  const [[ad]] = await conn.execute("SELECT id FROM marketing_mobile_ads WHERE id=? FOR UPDATE", [id]);
  check(ad, "Offer unavailable.", 404);
  const now = Date.now();
  const [row] = await findAds(conn,user.user_id,id,now);
  check(row?.eligible, "Offer unavailable.", 404);
  if (body.kind) {
    check(["view","click"].includes(action) && placements.includes(body.placement),"Invalid channel event.");
    if(row.creative.market){
      check(row.creative.placements.includes(body.placement) && cardLive(row.creative,now),"Invalid placement.");
      const events=await market.schedules(conn,[row.company_id],row.creative.market.events);
      check(events.length,"Event unavailable.",404);
      if(body.kind==="market_"+body.placement || body.kind==="market_page"){
        check(body.source_id===id,"Invalid market.");
      } else {
        const page=await market.page(conn,row.creative,events,row.company_id);
        check(action==="click" && page.sections.some(s=>s.items.some(i=>"market_"+i.kind===body.kind && i.id===body.source_id)),"Invalid market item.");
      }
    } else {
      const linked = await resolveChannels(conn,[id],now,body.placement,body.platform);
      check(linked.some(c=>c.kind===body.kind && c.source_id===body.source_id),"Channel unavailable.",404);
    }
    const [result] = await conn.execute(`INSERT INTO marketing_ad_events
      (ad_id,user_id,company_id,kind,source_id,event_type,occurred)
      SELECT ?,?,?,?,?,?,? FROM DUAL WHERE NOT EXISTS (
        SELECT 1 FROM marketing_ad_events WHERE ad_id=? AND user_id=? AND company_id=? AND kind=? AND source_id=?
        AND event_type=? AND occurred>?)`,
      [id,user.user_id,row.company_id,body.kind,body.source_id,action,now,
       id,user.user_id,row.company_id,body.kind,body.source_id,action,now-(action==="view"?30000:1000)]);
    return {success:true,recorded:!!result.affectedRows};
  }
  check(cardLive(row.creative,now),"Card unavailable.",404);
  const keys = [id,user.user_id,row.company_id];
  await conn.execute(`INSERT INTO marketing_mobile_activity (ad_id,user_id,company_id) VALUES (?,?,?)
    ON DUPLICATE KEY UPDATE ad_id=ad_id`, keys);
  const update = (set, values = []) => conn.execute("UPDATE marketing_mobile_activity SET " + set +
    " WHERE ad_id=? AND user_id=? AND company_id=?", [...values,...keys]);
  if (action === "claim") {
    check(row.creative.coupon, "This promotion has no coupon.");
    if (row.code) return { code: row.code };
    check(!row.claim_limit || row.claims < row.claim_limit, "All coupons have been claimed.", 409);
    const code = randomBytes(8).toString("hex").toUpperCase();
    await update("code=?,claimed=?", [code,now]);
    return { code };
  }
  if (action === "view") {
    if (!capped(row,now) && now - (row.last_view || 0) >= 30000)
      await update("views=views+1,daily_views=IF(last_view>=?,daily_views+1,1),last_view=?", [dayStart(now),now]);
  } else if (action === "click") await update("clicks=clicks+1");
  else await update("saved=?", [action === "save" ? 1 : 0]);
  return { success: true };
})));

module.exports = { manager, employee };
