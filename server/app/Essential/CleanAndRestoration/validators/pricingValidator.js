const v = require("./enquiryValidator");
const { PRICING_TYPES, PRICE_ROLES, UNITS, RP_MODES, deriveRp, toPaise } = require("../services/pricingCalculator");

const CODE = /^[A-Z][A-Z0-9_]{1,59}$/;
const MONEY = /^\d{1,8}(\.\d{1,2})?$/;
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;

const has = (body, key) => Object.prototype.hasOwnProperty.call(body, key);
const blank = (value) => value === null || value === undefined || value === "";

function money(value, field) {
  if (blank(value)) return null;
  const raw = typeof value === "number" ? String(value) : value;
  if (typeof raw !== "string" || !MONEY.test(raw.trim())) v.fail(field, "Enter a non-negative amount with at most two decimals");
  return raw.trim();
}
function percent(value, field) {
  if (blank(value)) return null;
  const raw = typeof value === "number" ? String(value) : value;
  if (typeof raw !== "string" || !PERCENT.test(raw.trim()) || Number(raw) > 100) v.fail(field, "Enter a percentage from 0 to 100");
  return raw.trim();
}
function bool(value, field) {
  if (value === true || value === 1 || value === "1") return 1;
  if (value === false || value === 0 || value === "0") return 0;
  return v.fail(field, "Must be true or false");
}
function oneOf(value, list, field) {
  if (!list.includes(value)) v.fail(field, `Must be one of ${list.join(", ")}`);
  return value;
}
function code(value, field) {
  if (typeof value !== "string" || !CODE.test(value)) v.fail(field, "Use 2–60 capital letters, digits or underscores, starting with a letter");
  return value;
}
function dateTime(value, field) {
  if (blank(value)) return null;
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(value) || !Number.isFinite(Date.parse(value))) v.fail(field, "Enter a valid date and time");
  return new Date(value).toISOString().slice(0, 19).replace("T", " ");
}
const cmp = (a, b) => (toPaise(a) > toPaise(b) ? 1 : toPaise(a) < toPaise(b) ? -1 : 0);

/**
 * Normalises a full pricing configuration (create, or existing row merged with a PATCH).
 * Returns column values for essential_clean_restoration_service_pricing. The RP price is derived server-side when
 * the authoritative input is a discount percentage, so the two can never disagree.
 */
function config(input, { canEditVendorCost = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) v.fail("body", "Pricing must be an object");
  if (!canEditVendorCost && ((has(input, "vendorCost") && !blank(input.vendorCost)) || (has(input, "vendorCostNote") && !blank(input.vendorCostNote)))) {
    const error = new Error("Your role cannot view or change vendor cost.");
    error.status = 403; error.code = "VENDOR_COST_FORBIDDEN";
    throw error;
  }
  const out = {
    service_code: code(input.serviceCode, "serviceCode"),
    service_name: v.text(input.serviceName, "serviceName", 150),
    price_role: oneOf(input.priceRole ?? "BASE", PRICE_ROLES, "priceRole"),
    pricing_type: oneOf(input.pricingType, PRICING_TYPES, "pricingType"),
    unit: oneOf(input.unit, UNITS, "unit"),
    rp_price_mode: oneOf(input.rpPriceMode ?? "DIRECT", RP_MODES, "rpPriceMode"),
    can_redeem_reward: bool(input.canRedeemReward ?? true, "canRedeemReward"),
    redemption_type: oneOf(input.redemptionType ?? "percentage", ["percentage", "fixed"], "redemptionType"),
    redemption_value: null,
    max_redemption_amount: money(input.maxRedemptionAmount, "maxRedemptionAmount"),
    remarks: v.text(input.remarks ?? null, "remarks", 500, false) || null,
    is_active: bool(input.isActive ?? true, "isActive"),
    effective_from: dateTime(input.effectiveFrom, "effectiveFrom"),
    effective_to: dateTime(input.effectiveTo, "effectiveTo"),
  };
  if (canEditVendorCost) {
    out.vendor_cost = money(input.vendorCost, "vendorCost");
    out.vendor_cost_note = v.text(input.vendorCostNote ?? null, "vendorCostNote", 255, false) || null;
  }
  out.redemption_value = out.redemption_type === "percentage"
    ? percent(input.redemptionValue ?? "12", "redemptionValue") ?? "12"
    : money(input.redemptionValue ?? "0", "redemptionValue") ?? "0";

  if ((out.price_role === "FEE") !== (out.pricing_type === "FEE")) v.fail("pricingType", "Fees use price role FEE with pricing type FEE");
  if (out.service_code === "PICKUP_DELIVERY" && out.price_role !== "FEE") v.fail("priceRole", "Pickup is an order fee");
  if (out.price_role === "FEE" && out.unit !== "ORDER") v.fail("unit", "Fees are per order");
  if (out.price_role === "FEE") { out.can_redeem_reward = 0; out.rp_price_mode = "DIRECT"; } // pickup fees never take coins
  if (out.effective_from && out.effective_to && out.effective_from >= out.effective_to) v.fail("effectiveTo", "End must be after start");

  const range = out.pricing_type === "RANGE";
  const discount = out.rp_price_mode === "DISCOUNT_PERCENT";
  out.standard_price = range ? null : money(input.standardPrice, "standardPrice");
  out.standard_min = range ? money(input.standardMin, "standardMin") : null;
  out.standard_max = range ? money(input.standardMax, "standardMax") : null;
  out.rp_discount_percent = discount ? percent(input.rpDiscountPercent, "rpDiscountPercent") : null;
  if (discount) {
    if (out.rp_discount_percent === null) v.fail("rpDiscountPercent", "Enter the discount percentage");
    if (range ? out.standard_min === null || out.standard_max === null : out.standard_price === null) v.fail(range ? "standardMin" : "standardPrice", "A standard price is required for a percentage discount");
  }
  if (range && out.standard_min !== null && out.standard_max !== null && cmp(out.standard_min, out.standard_max) > 0) v.fail("standardMin", "Minimum cannot exceed maximum");
  if (discount) {
    const derived = deriveRp(out);
    const text = (paise) => (paise === null ? null : `${paise / 100n}.${String(paise % 100n).padStart(2, "0")}`);
    out.rp_price = text(derived.rpPrice); out.rp_min = text(derived.rpMin); out.rp_max = text(derived.rpMax);
  } else {
    out.rp_price = range ? null : money(input.rpPrice, "rpPrice");
    out.rp_min = range ? money(input.rpMin, "rpMin") : null;
    out.rp_max = range ? money(input.rpMax, "rpMax") : null;
  }
  if (range && out.rp_min !== null && out.rp_max !== null && cmp(out.rp_min, out.rp_max) > 0) v.fail("rpMin", "Minimum cannot exceed maximum");
  const notAbove = (rp, std, field) => { if (rp !== null && std !== null && cmp(rp, std) > 0) v.fail(field, "RP price cannot exceed the standard price"); };
  notAbove(out.rp_price, out.standard_price, "rpPrice");
  notAbove(out.rp_min, out.standard_min, "rpMin");
  notAbove(out.rp_max, out.standard_max, "rpMax");
  return out;
}

/** [{ categoryId, treatmentCode?, isDefault? }] — validated against the provider later. */
function mappings(input, priceRole) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > 50) v.fail("mappings", "Provide at most 50 category mappings");
  if (priceRole === "FEE" && input.length) v.fail("mappings", "Order fees are not mapped to categories");
  const seen = new Set();
  return input.map((mapping, index) => {
    const field = `mappings.${index}`;
    if (!mapping || typeof mapping !== "object") v.fail(field, "Invalid mapping");
    const categoryId = v.id(mapping.categoryId, `${field}.categoryId`);
    if (seen.has(categoryId)) v.fail(`${field}.categoryId`, "Category is listed twice");
    seen.add(categoryId);
    const treatmentCode = blank(mapping.treatmentCode) ? null : code(mapping.treatmentCode, `${field}.treatmentCode`);
    const isDefault = mapping.isDefault === undefined ? 0 : bool(mapping.isDefault, `${field}.isDefault`);
    if (isDefault && priceRole !== "BASE") v.fail(`${field}.isDefault`, "Only base services can be a category default");
    return { categoryId, treatmentCode, isDefault, serviceTypeId: blank(mapping.serviceTypeId) ? null : v.id(mapping.serviceTypeId, field + ".serviceTypeId") };
  });
}

/** Customer estimate / enquiry item pricing fields (all optional for older clients). */
function itemSelection(item, field) {
  const serviceCode = blank(item.serviceCode) ? null : code(item.serviceCode, `${field}.serviceCode`);
  let addOnServiceCodes = [];
  if (item.addOnServiceCodes !== undefined && item.addOnServiceCodes !== null) {
    if (!Array.isArray(item.addOnServiceCodes) || item.addOnServiceCodes.length > 5) v.fail(`${field}.addOnServiceCodes`, "Provide at most 5 add-ons");
    addOnServiceCodes = item.addOnServiceCodes.map((value, index) => code(value, `${field}.addOnServiceCodes.${index}`));
    if (new Set(addOnServiceCodes).size !== addOnServiceCodes.length) v.fail(`${field}.addOnServiceCodes`, "Add-on is listed twice");
  }
  let pricingVersion = null;
  if (!blank(item.pricingVersion)) {
    if (!Number.isSafeInteger(item.pricingVersion) || item.pricingVersion < 1) v.fail(`${field}.pricingVersion`, "Must be a positive whole number");
    pricingVersion = item.pricingVersion;
  }
  return { serviceCode, addOnServiceCodes, pricingVersion };
}

function estimateRequest(body) {
  if (!body || typeof body !== "object") v.fail("body", "Invalid request");
  const providerId = blank(body.providerId) ? null : v.id(body.providerId, "providerId");
  const serviceTypeId = blank(body.serviceTypeId) ? null : v.id(body.serviceTypeId, "serviceTypeId");
  if (!providerId && !serviceTypeId) v.fail("providerId", "Provide providerId (or serviceTypeId)");
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 10) v.fail("items", "Provide between 1 and 10 items");
  if (body.pickupRequired !== undefined && typeof body.pickupRequired !== "boolean") v.fail("pickupRequired", "Must be boolean");
  const items = body.items.map((item, index) => {
    const field = `items.${index}`;
    if (!item || typeof item !== "object") v.fail(field, "Invalid item");
    const quantity = item.quantity === undefined ? 1 : item.quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) v.fail(`${field}.quantity`, "Quantity must be between 1 and 99");
    let seatCount = null;
    if (!blank(item.seatCount)) {
      if (!Number.isInteger(item.seatCount) || item.seatCount < 1 || item.seatCount > 99) v.fail(`${field}.seatCount`, "Seat count must be between 1 and 99");
      seatCount = item.seatCount;
    }
    const treatments = item.treatmentCodes ?? (item.treatmentCode == null ? [] : [item.treatmentCode]);
    if (!Array.isArray(treatments) || treatments.length > 50) v.fail(field, "Invalid treatments");
    const treatmentCodes = treatments.map(t => code(t, field + ".treatmentCodes"));
    return { field, treatmentCodes, categoryId: v.id(item.categoryId, `${field}.categoryId`), quantity, seatCount, ...itemSelection(item, field) };
  });
  return { providerId, serviceTypeId, items, pickupRequired: body.pickupRequired === true };
}

function statusAction(body) {
  const action = oneOf(body?.action, ["PUBLISH", "UNPUBLISH", "ACTIVATE", "DEACTIVATE"], "action");
  if (!Number.isSafeInteger(body.version) || body.version < 1) v.fail("version", "Send the version you reviewed");
  return { action, version: body.version };
}

function listQuery(query) {
  const [limit, offset] = v.page(query);
  const flag = (value, field) => (value === undefined || value === "" ? undefined : value === "true" ? true : value === "false" ? false : v.fail(field, "Must be true or false"));
  return {
    limit, offset,
    providerId: blank(query.providerId) ? null : v.id(query.providerId, "providerId"),
    serviceTypeId: blank(query.serviceTypeId) ? null : v.id(query.serviceTypeId, "serviceTypeId"),
    pricingType: blank(query.pricingType) ? null : oneOf(query.pricingType, PRICING_TYPES, "pricingType"),
    search: blank(query.search) ? null : v.text(query.search, "search", 100),
    active: flag(query.active, "active"),
    published: flag(query.published, "published"),
  };
}

module.exports = { config, mappings, itemSelection, estimateRequest, statusAction, listQuery, CODE };
