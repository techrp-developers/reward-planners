const { check, placements } = require("./mobileAds");
const { getPublicUrl } = require("./publicUrl");

function string(value, limit = 120) {
  check(typeof (value ?? "") === "string" && (value ?? "").length <= limit, "Invalid market text or length.");
  return (value ?? "").trim();
}
function image(value) {
  const key = string(value, 100);
  check(!key || /^public\/mobile-ads\/[a-f0-9-]{36}\.(png|jpg|webp)$/.test(key), "Use an uploaded market image.");
  return key;
}
function list(value, max) {
  check(Array.isArray(value) && value.length <= max, "Invalid selection or too many entries (max " + max + ").");
  return value;
}
const positive = (id) => Number.isSafeInteger(id) && id > 0;
function parseMarket(input, ad, channels) {
  check(
    ad.creative.format === "banner" &&
      !ad.creative.coupon &&
      !ad.creative.url &&
      !channels?.length &&
      !ad.creative.media.endsWith(".mp4"),
    "Use a standalone image banner for a flea market."
  );
  check(typeof input.theme === "string" && /^#[a-f0-9]{6}$/i.test(input.theme), "Choose a colour.");
  const events = [...new Set(list(input.events, 500))];
  check(events.every(positive), "Invalid schedules.");
  const banners = {};
  for (const place of placements) if (input.banners?.[place]) banners[place] = image(input.banners[place]);
  const sections = list(input.sections, 40).map((s) => {
    check(
      ["text", "poster", "brands", "products", "carousel", "gallery", "countdown", "button"].includes(s?.kind),
      "Unknown section."
    );
    check(!s.company || ad.companies.includes(s.company), "Check the company on each section.");
    const items = list(s.items, 100).map((item) => {
      const kind = item?.kind;
      check(
        (s.kind === "brands"
          ? ["vendor", "brand", "local"]
          : s.kind === "gallery"
          ? ["local"]
          : ["event", "product", "local"]
        ).includes(kind),
        "Invalid catalogue selection."
      );
      check(kind === "local" ? !!string(item.name) : positive(item.id), "Select an item or enter a name.");
      return {
        kind,
        id: kind === "local" ? 0 : item.id,
        name: string(item.name, 255),
        image: image(item.image),
        text: string(item.text, 1000),
        price: kind === "local" ? string(item.price, 40) : "",
        stall: string(item.stall),
        brand: string(item.brand, 255),
      };
    });
    const url = string(s.url, 2048);
    if (url) {
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        /* rejected below */
      }
      check(parsed?.protocol === "https:" && !parsed.username && !parsed.password, "Use an HTTPS link.");
    }
    return {
      kind: s.kind,
      title: string(s.title),
      text: string(s.text, 4000),
      image: image(s.image),
      company: s.company || 0,
      hidden: s.hidden === true,
      items,
      url,
    };
  });
  const result = { theme: input.theme, hero: image(input.hero), events, banners, sections };
  check(JSON.stringify(result).length < 250000, "Reduce campaign size.");
  return result;
}

async function schedules(db, companies, ids) {
  if (!companies.length || (ids && !ids.length)) return [];
  const [rows] = await db.query(
    `SELECT s.schedule_id id,s.company_id company,c.company_name name,l.name venue,
    DATE_FORMAT(s.scheduled_date,'%Y-%m-%d') day,TIME_FORMAT(s.start_time,'%H:%i') opening,TIME_FORMAT(s.end_time,'%H:%i') closing
    FROM flea_market_schedules s JOIN companies c ON c.company_id=s.company_id
    JOIN flea_market_locations l ON l.location_id=s.location_id
    WHERE s.company_id IN (?) AND s.status IN ('scheduled','in_progress')
    AND TIMESTAMP(s.scheduled_date,COALESCE(s.end_time,'23:59:59'))>DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE)
    ${ids ? "AND s.schedule_id IN (?)" : ""} ORDER BY s.scheduled_date,s.start_time`,
    ids ? [companies, ids] : [companies]
  );
  return rows;
}

const thumb =
  "(SELECT image_url FROM product_images i WHERE i.product_id=p.product_id ORDER BY i.sort_order,i.image_id LIMIT 1)";
const visible = "p.status='approved' AND p.is_deleted=0 AND p.is_visible=1";
const queries = {
  product: `SELECT p.product_id id,p.product_name name,p.brand_name brand,${thumb} photo,
    (SELECT MIN(sale_price) FROM product_variants pv WHERE pv.product_id=p.product_id AND pv.is_visible=1) price
    FROM eproducts p WHERE ${visible}`,
  brand: `SELECT MIN(p.product_id) id,p.brand_name name FROM eproducts p WHERE ${visible} AND p.brand_name<>'' GROUP BY p.brand_name`,
  vendor: `SELECT DISTINCT v.vendor_id id,COALESCE(NULLIF(v.company_name,''),v.full_name) name FROM flea_market_event_vendors ev JOIN vendors v ON v.vendor_id=ev.vendor_id
    WHERE ev.schedule_id IN (?) AND ev.status='active' AND v.status='approved'`,
  event: `SELECT ep.id,ep.schedule_id schedule,pv.sku,p.product_name name,COALESCE(NULLIF(v.company_name,''),v.full_name) brand,${thumb} photo,
    COALESCE(ep.event_selling_price,fvs.allocation_price,pv.sale_price) price
    FROM flea_market_event_products ep JOIN flea_market_event_vendors ev ON ev.schedule_id=ep.schedule_id AND ev.vendor_id=ep.vendor_id
    JOIN vendors v ON v.vendor_id=ep.vendor_id JOIN flea_market_vendor_stock fvs ON fvs.pool_id=ep.pool_id
    JOIN product_variants pv ON pv.variant_id=ep.variant_id JOIN eproducts p ON p.product_id=ep.product_id
    WHERE ep.schedule_id IN (?) AND ev.status='active' AND ep.status='active' AND fvs.status='active'
    AND v.status='approved' AND p.status='approved' AND p.is_deleted=0 AND pv.is_visible=1
    AND ep.assigned_qty>ep.sold_qty+ep.released_qty AND fvs.available_qty>0`,
};
async function catalogue(db, kind, events, ids, search = "") {
  check(typeof kind === "string" && Object.hasOwn(queries, kind), "Invalid catalogue.");
  const scoped = kind === "event" || kind === "vendor";
  if ((scoped && !events.length) || (ids && !ids.length)) return [];
  const [rows] = await db.query(
    "SELECT * FROM (" +
      queries[kind] +
      ") choices WHERE " +
      (ids ? "id IN (?)" : "(name LIKE ? OR id=?) ORDER BY name LIMIT 50"),
    [
      ...(scoped ? [events] : []),
      ...(ids ? [ids] : ["%" + String(search).slice(0, 100) + "%", Number(search) || 0]),
    ]
  );
  return rows.map(({ photo, ...row }) => ({ ...row, kind, src: getPublicUrl(photo) || "" }));
}

async function page(db, creative, events, company) {
  const market = creative.market;
  const sections = market.sections.filter((s) => !s.hidden && (!s.company || s.company === Number(company)));
  const items = sections.flatMap((s) => s.items);
  const current = new Map();
  for (const kind of Object.keys(queries)) {
    const rows = await catalogue(
      db,
      kind,
      events.map((e) => e.id),
      items.filter((i) => i.kind === kind).map((i) => i.id)
    );
    for (const row of rows) current.set(kind + row.id, row);
  }
  return {
    title: creative.title,
    subtitle: creative.description,
    terms: creative.terms,
    theme: market.theme,
    hero: getPublicUrl(market.hero || creative.media),
    events,
    sections: sections.map((s) => ({
      ...s,
      src: getPublicUrl(s.image),
      items: s.items.flatMap((i) => {
        const row = current.get(i.kind + i.id);
        if (i.kind !== "local" && !row) return [];
        return [{ ...i, ...row, src: getPublicUrl(i.image) || row?.src || "" }];
      }),
    })),
  };
}
module.exports = { parseMarket, schedules, catalogue, page };
