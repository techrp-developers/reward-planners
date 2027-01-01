const { check, placements } = require("./mobileAds");
const { getContentImageUrl } = require("./contentPublicUrl");
const { getPublicUrl } = require("./publicUrl");
const { contentNavigation, campaignNavigation } = require("./contentNavigation");
const { resolveDestination } = require("../app/common/utils/notificationDestinations");

const cms = {
  navbar: "e.zone='navbar_background'",
  banner: "e.zone IN ('promotional_banner','brand_promotional_banner')",
  offer: "e.zone='offers_banner'",
  splash: "e.content_type='image' AND p.audience IN ('authenticated','all')",
};
const storefront = {
  poster: "campaign_type IN ('poster','dashboard_poster')",
  featured: "campaign_type='featured'",
  flash: "campaign_type='flash_sale'",
};
const kinds = [...Object.keys(cms),...Object.keys(storefront),"product","service","push","email"];
const communications = ["push","email"];
const parse = value => typeof value === "string" ? JSON.parse(value) : value;
const publicFields = "e.title label,e.module,e.redirect_link,e.color_value,e.text_color,e.target_type,e.target_id,e.target_ids,e.content_id";
const active = alias => `(${alias}.start_at IS NULL OR ${alias}.start_at<=NOW()) AND (${alias}.end_at IS NULL OR ${alias}.end_at>NOW())`;

// All queries expose a small common projection. Only manager-owned communications can be linked.
function sourceQuery(kind, owner) {
  check(kinds.includes(kind),"Unknown campaign channel.");
  if (Object.hasOwn(cms,kind)) {
    const splash = kind === "splash";
    return [`SELECT ${splash ? "p.id" : "e.content_id"} id,${publicFields},
      COALESCE((SELECT i.image_url FROM content_zone_entry_images i WHERE i.content_id=e.content_id
        AND i.is_active=1 ORDER BY i.sort_order,i.image_id LIMIT 1),e.image_url) asset,
      UNIX_TIMESTAMP(e.end_at)*1000 until_ms,
      (e.is_published=1 AND ${active("e")}${splash ? " AND p.is_enabled=1" : ""}) live
      ${splash ? ",p.page_key,p.slot_key,p.platform,p.frequency_rule,p.display_seconds" : ""}
      FROM content_zone_entries e ${splash ? "JOIN cms_splashscreen_placements p ON p.content_id=e.content_id" : ""}
      WHERE ${cms[kind]} ${splash ? "" : "AND NOT EXISTS (SELECT 1 FROM cms_splashscreen_placements sp WHERE sp.content_id=e.content_id)"}`, []];
  }
  if (Object.hasOwn(storefront,kind)) return [`SELECT campaign_id id,campaign_id,title label,banner_image asset,module,
    redirect_screen,redirect_type,redirect_id,redirect_ids,redirect_url,
    UNIX_TIMESTAMP(end_at)*1000 until_ms,(status='active' AND ${active("campaigns")}) live FROM campaigns WHERE ${storefront[kind]}`, []];
  if (kind === "product") return [`SELECT p.product_id id,p.product_name label,1 live,
    (SELECT image_url FROM product_images i WHERE i.product_id=p.product_id ORDER BY image_id LIMIT 1) asset
    FROM eproducts p WHERE p.status='approved' AND p.is_deleted=0 AND p.is_visible=1`,[]];
  if (kind === "service") return [`SELECT s.id,s.name label,service_image asset,1 live
    FROM services s JOIN service_categories c ON c.id=s.category_id
    WHERE s.status=1 AND c.status=1 AND s.publication_status='published'`,[]];
  if (kind === "push") return [`SELECT campaign_id id,name label,status,0 live FROM notification_campaigns
    WHERE created_by=? AND created_by_role='marketing_manager'`,[owner]];
  return [`SELECT id,name label,status,JSON_UNQUOTE(JSON_EXTRACT(content,'$.companyId')) company_id,0 live
    FROM rm_promotions WHERE owner_id=? AND JSON_UNQUOTE(JSON_EXTRACT(content,'$.senderRole'))='marketing_manager'`,[owner]];
}

async function sources(db,kind,owner,{ids,search=""}={}) {
  const [sql,args] = sourceQuery(kind,owner);
  const [rows] = await db.query(`SELECT * FROM (${sql}) src WHERE ${ids ? "id IN (?)" :
    "(label LIKE ? OR id=?)"} ORDER BY id DESC ${ids ? "" : "LIMIT 60"}`,
    [...args,...(ids ? [ids] : ["%"+search.slice(0,100)+"%",Number(search)||0])]);
  return rows.map(row => ({
    ...row, asset: row.asset ? (Object.hasOwn(cms,kind) ? getContentImageUrl(row.asset) : getPublicUrl(row.asset)) : "",
  }));
}

async function channelsFor(db, ids) {
  if (!ids.length) return [];
  const [rows] = await db.query("SELECT ad_id,kind,source_id,enabled,placement,starts,ends FROM marketing_ad_channels WHERE ad_id IN (?)",[ids]);
  return rows.map(row => ({...row,enabled:!!row.enabled}));
}

async function saveChannels(conn,owner,id,ad,channels,old) {
  const previous = old ? await channelsFor(conn,[id]) : [];
  check(Array.isArray(channels) && channels.length<=kinds.length && new Set(channels.map(c=>c?.kind)).size===channels.length,
    "Choose one source per channel.");
  for (const existing of previous.filter(c=>communications.includes(c.kind))) {
    check(channels.some(c=>c.kind===existing.kind && c.source_id===existing.source_id),
      "Disable a linked communication to keep its delivery restrictions.",409);
  }
  const values = [];
  for (const c of channels) {
    check(c && kinds.includes(c.kind) && Number.isSafeInteger(c.source_id) && c.source_id>0 &&
      typeof c.enabled==="boolean","Select a source for every channel.");
    const delivery = communications.includes(c.kind);
    check(delivery ? c.placement===c.kind : placements.includes(c.placement),"Invalid channel placement.");
    check(Number.isSafeInteger(c.starts) && Number.isSafeInteger(c.ends) && c.starts>=ad.starts &&
      c.ends<=ad.ends && c.ends>c.starts,"Channel dates must fit inside the campaign.");
    const prior = previous.find(p=>p.kind===c.kind && p.source_id===c.source_id);
    const [source] = await sources(conn,c.kind,owner,{ids:[c.source_id]});
    check(source || (prior && !c.enabled),"Source unavailable or outside your scope.",403);
    if (delivery && c.enabled) {
      check(!ad.creative.city && !ad.creative.birthday,"City and birthday filters are only available for visual channels.");
      check(prior || ["draft","scheduled"].includes(source.status),"Link communications before sending.");
      if (c.kind==="email") {
        check(ad.companies.includes(Number(source.company_id)),"Select the email campaign's company.");
        if (ad.status==="active" && source.status==="draft") {
          await conn.execute("UPDATE rm_promotions SET status='scheduled',scheduled_at=? WHERE id=? AND owner_id=? AND status='draft'",
            [c.starts,c.source_id,owner]);
        }
      }
    }
    values.push([id,c.kind,c.source_id,delivery ? c.kind+":"+c.source_id : null,c.placement,c.starts,c.ends,c.enabled]);
  }
  if (previous.length) await conn.execute("DELETE FROM marketing_ad_channels WHERE ad_id=?",[id]);
  if (values.length) {
    try {
      await conn.query("INSERT INTO marketing_ad_channels (ad_id,kind,source_id,communication_key,placement,starts,ends,enabled) VALUES ?",[values]);
    } catch (err) {
      check(err.code!=="ER_DUP_ENTRY","This communication is already linked to another campaign.",409);
      throw err;
    }
  }
}

function descriptor(channel,source) {
  const {kind,source_id,placement,ad_id} = channel;
  const navigation = source.content_id ? contentNavigation(source) : source.campaign_id ? campaignNavigation(source) : null;
  const safeNavigation = navigation?.destination==="external_url" && !/^https:\/\//i.test(navigation.url) ? null : navigation;
  const type = ["product","service"].includes(kind) ? kind :
    ["flash","featured"].includes(kind) && source.module==="product" ? "promotion" :
    ["banner","offer"].includes(kind) && source.module==="product" ? "promotional_banner" : null;
  const destination = navigation?.destination === "collection_page"
    ? { deep_link: "rp://" + navigation.module + "-collection/" + navigation.targetId }
    : type ? resolveDestination({module:kind==="service"?"service":"ecommerce",
    destinationType:type,destinationId:source_id,title:source.label}) : null;
  return { ad_id,kind,source_id,placement,title:source.label,src:source.asset,module:source.module,
    ends:Math.min(channel.ends,Number(source.until_ms)||channel.ends),destination,navigation:safeNavigation,
    ...(kind==="navbar" ? {color:source.color_value,textColor:source.text_color} : {}),
    ...(kind==="splash" ? {page:source.page_key,slot:source.slot_key,platform:source.platform,
      frequency:source.frequency_rule,seconds:source.display_seconds} : {}),
    ...(source.content_id ? {contentId:source.content_id} : {}) };
}

async function resolveChannels(db,ids,now,place,platform) {
  const channels = (await channelsFor(db,ids)).filter(c=>c.enabled && !communications.includes(c.kind) &&
    c.starts<=now && c.ends>now && (!place || c.placement===place));
  const result = [];
  for (const kind of new Set(channels.map(c=>c.kind))) {
    const group = channels.filter(c=>c.kind===kind);
    const rows = await sources(db,kind,null,{ids:group.map(c=>c.source_id)});
    for (const channel of group) {
      const source = rows.find(r=>r.id===channel.source_id);
      if (!source?.live || (source.platform && source.platform!=="all" && source.platform!==platform)) continue;
      result.push(descriptor(channel,source));
    }
  }
  return result;
}

// A linked communication still needs its normal Send/Schedule action. This gate can
// only narrow the worker's decision. A missing link preserves standalone behaviour.
async function deliveryGate(db,kind,sourceId,owner,now) {
  const [rows] = await db.execute(`SELECT a.status,a.owner_id,a.creative,ch.starts,ch.ends,ch.enabled,t.company_id
    FROM marketing_ad_channels ch JOIN marketing_mobile_ads a ON a.id=ch.ad_id
    LEFT JOIN marketing_mobile_targets t ON t.ad_id=a.id WHERE ch.communication_key=?`,[kind+":"+sourceId]);
  if (!rows.length) return null;
  const row = rows[0];
  const creative = parse(row.creative);
  const expired = !row.company_id || row.owner_id!==owner || row.status==="archived" || row.ends<=now;
  const wait = !expired && (!row.enabled || row.status!=="active" || row.starts>now || creative.city || creative.birthday);
  return {expired,wait,companies:rows.map(r=>Number(r.company_id))};
}

module.exports = {sources,channelsFor,saveChannels,resolveChannels,deliveryGate};
