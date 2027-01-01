const formats = ["banner","offer","brand","story","video","product","service","deal","challenge","referral","popup"];
const placements = ["home","offers","shopping","services","travel","recharge","payment_success","rewards","quiz","fitness","flea_market"];
const dayStart = now => Math.floor((now + 19800000) / 86400000) * 86400000 - 19800000;
function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { publicStatus: status });
}

function parseAd(input, allowed) {
  const { status, starts, ends, priority, claim_limit, companies, creative: data, fee, paid } = input;
  check(["draft","active","paused","archived"].includes(status), "Invalid publication status.");
  check(Number.isSafeInteger(starts) && starts > 0 && Number.isSafeInteger(ends) && ends > starts && ends < 8640000000000000,
    "Choose a valid start and end time.");
  check(Number.isInteger(priority) && priority >= 0 && priority <= 100 &&
    Number.isInteger(claim_limit) && claim_limit >= 0 && claim_limit <= 10000000, "Check priority and coupon stock.");
  check(Array.isArray(companies) && companies.length && companies.every(id => allowed.includes(id)),
    "Select only companies assigned to you.", 403);
  const money = value => typeof value === "number" && /^\d{1,10}(\.\d{1,2})?$/.test(String(value));
  check(money(fee) && money(paid) && paid <= fee, "Check the fee and amount received.");
  check(typeof input.invoice === "string" && input.invoice.length <= 100, "Invalid invoice reference.");
  check(data && formats.includes(data.format), "Choose an advertisement format.");
  check(Array.isArray(data.placements) && data.placements.length && data.placements.every(p => placements.includes(p)),
    "Choose at least one valid placement.");
  const creative = { format: data.format, placements: [...new Set(data.placements)], sponsored: data.sponsored === true,
    birthday: data.birthday === true, coupon: data.coupon === true };
  creative.campaignType = data.campaignType ?? (creative.sponsored ? "EXTERNAL_ADVERTISER" : "IN_HOUSE");
  check(["IN_HOUSE","EXTERNAL_ADVERTISER"].includes(creative.campaignType),"Invalid campaign type.");
  if (creative.campaignType === "EXTERNAL_ADVERTISER") creative.sponsored = true;
  check(typeof (data.festival ?? "")==="string" && (data.festival || "").length<=80,"Invalid festival name.");
  creative.festival = (data.festival || "").trim();
  creative.cardEnabled = data.cardEnabled !== false;
  creative.cardStarts = data.cardStarts ?? starts;
  creative.cardEnds = data.cardEnds ?? ends;
  check(Number.isSafeInteger(creative.cardStarts) && Number.isSafeInteger(creative.cardEnds) &&
    creative.cardStarts>=starts && creative.cardEnds<=ends && creative.cardEnds>creative.cardStarts,
    "Offer card dates must fit inside the campaign.");
  for (const [field, size] of Object.entries({ title: 120, brand: 90, category: 60, description: 500, terms: 1500,
    media: 2048, url: 2048, button: 32, city: 80 })) {
    const value = data[field] ?? "";
    check(typeof value === "string" && value.length <= size, "Check " + field + " (maximum " + size + " characters).");
    creative[field] = value.trim();
  }
  check(creative.title && creative.brand, "Enter a brand and headline.");
  if (creative.url && !/^rp:\/\/(product|service)-collection\/[1-9]\d{0,9}$/.test(creative.url)) {
    let url;
    try { url = new URL(creative.url); } catch { /* rejected below */ }
    check(url?.protocol === "https:" && !url.username && !url.password, "Use an HTTPS destination without credentials.");
  }
  check(!creative.media || /^public\/mobile-ads\/[a-f0-9-]{36}\.(png|webp|jpg|mp4)$/.test(creative.media), "Upload a valid creative.");
  check(data.format !== "video" || creative.media.endsWith(".mp4"), "Upload an MP4 for a video campaign.");
  check(Number.isInteger(data.cap) && data.cap >= 0 && data.cap <= 100, "Choose a daily view limit from 0 to 100.");
  creative.cap = data.format === "popup" ? 1 : data.cap;
  return { status, starts, ends, priority, claim_limit, companies: [...new Set(companies)], creative, fee, paid, invoice: input.invoice.trim() };
}

function available(row, now) {
  return row.status === "active" && row.starts <= now && row.ends > now;
}

function capped(row, now) {
  return row.creative.cap > 0 && row.last_view >= dayStart(now) && row.daily_views >= row.creative.cap;
}
module.exports = { parseAd, check, dayStart, available, capped, placements };
