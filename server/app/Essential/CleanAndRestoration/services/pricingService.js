// Clean and Restoration pricing: resolution, employee estimates, enquiry snapshots and
// manager configuration. Estimates only: nothing here deducts, reserves or refunds coins,
// and the wallet is read with a plain SELECT (no row is created or locked).
const M = require("../../../service/v1/utils/serviceMoney");
const calc = require("./pricingCalculator");
const model = require("../models/pricingModel");
const catalogue = require("../models/catalogueModel");
const v = require("../validators/enquiryValidator");
const pv = require("../validators/pricingValidator");

const { WALLET } = calc;
const fail = (status, code, message, extra = {}) => { const error = new Error(message); error.status = status; error.code = code; Object.assign(error, extra); throw error; };
const optionId = (row) => `${row.provider_id}:${row.service_code}`;

// ---------------------------------------------------------------- wallet
async function walletFor(userId, conn) {
  if (!userId) return { availability: WALLET.NOT_SIGNED_IN, coins: null };
  try {
    return { availability: WALLET.AVAILABLE, coins: M.coins(await model.walletBalance(userId, conn)) };
  } catch (error) {
    // Never assume the maximum redemption is available when the balance is unknown.
    console.error("[CleanAndRestoration pricing] wallet lookup failed", { code: error.code || error.message });
    return { availability: WALLET.UNAVAILABLE, coins: null };
  }
}

// ---------------------------------------------------------------- catalogue
function optionFrom(row, wallet) {
  return calc.catalogueOption(row, wallet, {
    optionId: optionId(row), providerId: row.provider_id, providerName: row.provider_name,
    treatmentCode: row.treatment_code || null, isDefault: Number(row.is_default) === 1,
  });
}

/** Category-level summary. Several options → a "from" price that names its source option. */
function categoryPricing(options) {
  const base = options.filter((option) => option.priceRole === "BASE" && option.available);
  if (!base.length) return calc.enquiryOnly();
  if (base.length === 1) return { ...base[0], selectionRequired: !base[0].isDefault, optionCount: 1 };
  const lowest = base.reduce((best, option) => ((option.rpPrice ?? option.rpMin) < (best.rpPrice ?? best.rpMin) ? option : best));
  const from = lowest.rpPrice ?? lowest.rpMin;
  return {
    ...lowest,
    isStartingFrom: true, selectionRequired: true, optionCount: base.length,
    basedOnOptionId: lowest.optionId, basedOnServiceCode: lowest.serviceCode,
    displayText: `From ₹${Number(from).toLocaleString("en-IN")} · ${base.length} service options`,
  };
}

async function optionsByCategory(categoryIds, providerId, userId) {
  const grouped = new Map(categoryIds.map((id) => [String(id), []]));
  if (!categoryIds.length || !(await model.schemaReady())) return { grouped, ready: false };
  const [rows, wallet] = await Promise.all([model.liveOptions(categoryIds.map(String), providerId), walletFor(userId)]);
  for (const row of rows) grouped.get(String(row.category_id))?.push(optionFrom(row, wallet));
  return { grouped, ready: true };
}

/** Adds `pricing` and `pricingOptions` to category rows (existing fields untouched). */
exports.attachCategoryPricing = async (categories, providerId, userId) => {
  const { grouped } = await optionsByCategory(categories.map((category) => category.id), providerId, userId);
  return categories.map((category) => {
    const options = grouped.get(String(category.id)) || [];
    return { ...category, pricing: categoryPricing(options), pricingOptions: options };
  });
};

exports.formPricing = async (categoryId, providerId, userId) => {
  const { grouped } = await optionsByCategory([String(categoryId)], providerId, userId);
  const options = grouped.get(String(categoryId)) || [];
  return { pricing: categoryPricing(options), pricingOptions: options };
};

// ---------------------------------------------------------------- estimates
/**
 * Resolves and prices items for one provider. items: [{ field, categoryId, quantity, seatCount,
 * serviceCode, addOnServiceCodes, pricingVersion }]. Prices always come from the database.
 */
async function estimate({ providerId, items, pickupRequired, userId, conn }) {
  const categoryIds = [...new Set(items.map((item) => String(item.categoryId)))];
  const [rows, wallet, feeRow] = await Promise.all([
    model.liveOptions(categoryIds, providerId, conn),
    walletFor(userId, conn),
    pickupRequired ? model.liveFee(providerId, conn) : null,
  ]);
  const byCategory = new Map();
  for (const row of rows) {
    if (!byCategory.has(row.category_id)) byCategory.set(row.category_id, []);
    byCategory.get(row.category_id).push(row);
  }
  const changed = [];
  const resolved = items.map((item) => {
    const options = (byCategory.get(String(item.categoryId)) || []).filter(row =>
      !row.treatment_code || item.treatmentCodes?.includes(row.treatment_code) ||
      (!item.treatmentCodes?.length && row.price_role === "ADD_ON" && item.addOnServiceCodes?.includes(row.service_code)));
    const base = options.filter((row) => row.price_role === "BASE");
    let chosen = null, status = "PRICED", reason = null;
    if (item.serviceCode) {
      chosen = base.find((row) => row.service_code === item.serviceCode);
      if (!chosen) v.fail(`${item.field}.serviceCode`, "This service option is not available for the selected category");
    } else {
      const defaults = base.filter((row) => Number(row.is_default) === 1);
      if (base.length === 1 && defaults.length === 1) chosen = defaults[0];
      else if (base.length) { status = "PENDING_SELECTION"; reason = "SERVICE_OPTION_REQUIRED"; }
      else { status = "ENQUIRY_ONLY"; reason = "NOT_PRICED"; }
    }
    if (chosen && item.pricingVersion && Number(chosen.version) !== item.pricingVersion) changed.push(item.field);
    const addOns = (item.addOnServiceCodes || []).map((code, index) => {
      const row = options.find((candidate) => candidate.price_role === "ADD_ON" && candidate.service_code === code);
      if (!row) v.fail(`${item.field}.addOnServiceCodes.${index}`, "This add-on is not available for the selected category");
      return row;
    });
    const lines = [];
    if (chosen) {
      const line = calc.priceLine(chosen, { quantity: item.quantity, seatCount: item.seatCount });
      if (!line.available) { status = "ENQUIRY_ONLY"; reason = line.reason || "NOT_PRICED"; } else lines.push(line);
    }
    // Add-ons are charged only when the customer explicitly selected them.
    if (status === "PRICED") for (const row of addOns) lines.push(calc.priceLine(row, { quantity: item.quantity, seatCount: item.seatCount }));
    return { item, status, reason, lines };
  });

  const allLines = resolved.flatMap((entry) => entry.lines);
  const walleted = calc.applyWallet(allLines, wallet);
  let cursor = 0;
  for (const entry of resolved) { entry.lines = walleted.slice(cursor, cursor + entry.lines.length); cursor += entry.lines.length; }

  const pickupFee = feeRow ? calc.priceLine(feeRow) : null;
  const summary = calc.summarise(walleted, {
    pickupRequested: pickupRequired,
    pickupFee: pickupFee && pickupFee.available ? pickupFee.rpPrice : null,
    unpricedItems: resolved.filter((entry) => entry.status !== "PRICED").length,
    walletAvailability: wallet.availability,
  });
  const estimatedAt = new Date().toISOString();
  const itemsOut = resolved.map((entry, index) => {
    const totals = entry.status === "PRICED" ? calc.summarise(entry.lines, { walletAvailability: wallet.availability }) : null;
    return {
      index, categoryId: String(entry.item.categoryId), quantity: entry.item.quantity, seatCount: entry.item.seatCount ?? null,
      pricingAvailable: entry.status === "PRICED", pricingStatus: entry.status, reason: entry.reason,
      displayText: entry.status === "PRICED" ? entry.lines[0].displayText : entry.status === "PENDING_SELECTION" ? "Choose a service option to see the price" : "Price on enquiry",
      lines: entry.lines.map(calc.publicLine),
      totals: totals && {
        standardSubtotal: totals.standardSubtotal, rpSubtotal: totals.rpSubtotal, directSavings: totals.directSavings,
        maxRedemption: totals.maxRedemption, applicableCoins: totals.applicableCoins, applicableRedemptionAmount: totals.applicableRedemptionAmount,
        estimatedEmployeePayable: totals.estimatedEmployeePayable, employeePayableAtMaxRedemption: totals.employeePayableAtMaxRedemption, range: totals.range,
        requiresInspection: totals.requiresInspection,
      },
      currency: "INR", isEstimate: true, estimatedAt,
    };
  });
  return {
    items: itemsOut,
    summary: { ...summary, pickup: pickupRequired ? { requested: true, serviceCode: "PICKUP_DELIVERY", fee: summary.pickupFee, status: summary.pickupFeeStatus } : { requested: false }, estimatedAt },
    changedItems: changed,
  };
}

/** Provider for an estimate: the given one (must offer every category) or the single match. */
async function estimateProvider(request) {
  const categoryIds = [...new Set(request.items.map((item) => item.categoryId))];
  if (request.providerId) {
    const offered = await model.offeredCategories(request.providerId, categoryIds);
    const missing = categoryIds.filter((id) => !offered.some((row) => row.id === id && (!request.serviceTypeId || row.serviceTypeId === request.serviceTypeId)));
    if (missing.length) v.fail("providerId", "Provider does not offer all selected categories");
    return request.providerId;
  }
  const matches = await catalogue.matchingProviders(request.serviceTypeId, categoryIds);
  if (matches.length !== 1) v.fail("providerId", "Select a provider that offers all selected categories");
  return matches[0].id;
}

exports.customerEstimate = async (body, userId) => {
  const request = pv.estimateRequest(body);
  if (!(await model.schemaReady())) {
    return { currency: "INR", pricingAvailable: false, displayText: "Price on enquiry", items: request.items.map((item, index) => ({ index, categoryId: item.categoryId, pricingAvailable: false, pricingStatus: "ENQUIRY_ONLY", displayText: "Price on enquiry" })), isEstimate: true, coinsDeducted: false };
  }
  const providerId = await estimateProvider(request);
  for (const item of request.items) {
    if (!item.treatmentCodes.length) continue;
    const fields = await catalogue.fields(item.categoryId);
    const options = fields.find(f => f.fieldKey === "treatment")?.options || [];
    if (item.treatmentCodes.some(code => !options.some(option => option.code === code))) {
      v.fail(item.field + ".treatmentCodes", "Invalid treatment for this category");
    }
  }
  const result = await estimate({ providerId, items: request.items, pickupRequired: request.pickupRequired, userId });
  return { providerId: String(providerId), ...result.summary, items: result.items, changedItems: result.changedItems };
};

/**
 * Pricing for a new enquiry (uses the enquiry transaction). Returns null while the pricing
 * migration is not applied, so enquiries keep working during a staged rollout.
 * Throws 409 PRICE_CHANGED (with the updated estimate) when a client sent an outdated version.
 */
exports.enquiryPricing = async ({ providerId, items, pickupRequired, userId, conn }) => {
  if (!(await model.schemaReady(conn))) return null;
  const result = await estimate({ providerId, items, pickupRequired, userId, conn });
  if (result.changedItems.length) {
    fail(409, "PRICE_CHANGED", "Prices changed since the estimate was shown. Review the updated estimate and submit again.", {
      fields: Object.fromEntries(result.changedItems.map((field) => [`${field}.pricingVersion`, "Price has changed"])),
      data: { estimate: { ...result.summary, items: result.items } },
    });
  }
  // No wallet balance is stored: only the coins estimated for this enquiry.
  return {
    summary: { ...result.summary, snapshotVersion: 1 },
    items: result.items.map((item) => ({ ...item, snapshotVersion: 1 })),
  };
};

// ---------------------------------------------------------------- admin
const STATUS = (row) => {
  if (Number(row.is_active) !== 1) return "INACTIVE";
  if (Number(row.is_published) !== 1) return "DRAFT";
  const now = Date.now();
  if (row.effective_from && new Date(row.effective_from).getTime() > now) return "SCHEDULED";
  if (row.effective_to && new Date(row.effective_to).getTime() <= now) return "EXPIRED";
  return "PUBLISHED";
};

function adminView(row, mappings, canViewVendorCost) {
  const preview = calc.publicLine(calc.priceLine(row));
  const view = {
    id: row.id, providerId: row.provider_id, providerName: row.provider_name, serviceCode: row.service_code, serviceName: row.service_name,
    priceRole: row.price_role, pricingType: row.pricing_type, unit: row.unit,
    standardPrice: row.standard_price === null ? null : Number(row.standard_price),
    standardMin: row.standard_min === null ? null : Number(row.standard_min), standardMax: row.standard_max === null ? null : Number(row.standard_max),
    rpPriceMode: row.rp_price_mode, rpDiscountPercent: row.rp_discount_percent === null ? null : Number(row.rp_discount_percent),
    rpPrice: row.rp_price === null ? null : Number(row.rp_price),
    rpMin: row.rp_min === null ? null : Number(row.rp_min), rpMax: row.rp_max === null ? null : Number(row.rp_max),
    canRedeemReward: Number(row.can_redeem_reward) === 1, redemptionType: row.redemption_type, redemptionValue: Number(row.redemption_value),
    maxRedemptionAmount: row.max_redemption_amount === null ? null : Number(row.max_redemption_amount),
    remarks: row.remarks, isActive: Number(row.is_active) === 1, isPublished: Number(row.is_published) === 1, status: STATUS(row),
    effectiveFrom: row.effective_from, effectiveTo: row.effective_to, version: Number(row.version),
    publishedAt: row.published_at, createdAt: row.created_at, updatedAt: row.updated_at,
    serviceTypes: [...new Set(mappings.map((mapping) => mapping.service_type_name))],
    mappings: mappings.map((mapping) => ({
      categoryId: mapping.category_id, categoryName: mapping.category_name, categoryCode: mapping.category_code,
      serviceTypeId: mapping.service_type_id, serviceTypeName: mapping.service_type_name,
      treatmentCode: mapping.treatment_code, isDefault: Number(mapping.is_default) === 1,
    })),
    preview: {
      available: preview.available, displayText: preview.displayText, directSavings: preview.directSavings ?? null,
      maxRedemption: preview.maxRedemption ?? null, employeePaysAtMaxRedemption: preview.employeePaysAtMaxRedemption ?? null,
      maxRedemptionMin: preview.maxRedemptionMin ?? null, maxRedemptionMax: preview.maxRedemptionMax ?? null,
      employeePaysAtMaxRedemptionMin: preview.employeePaysAtMaxRedemptionMin ?? null, employeePaysAtMaxRedemptionMax: preview.employeePaysAtMaxRedemptionMax ?? null,
    },
  };
  if (canViewVendorCost) { view.vendorCost = row.vendor_cost === null ? null : Number(row.vendor_cost); view.vendorCostNote = row.vendor_cost_note; }
  return view;
}

const canViewVendorCost = (role) => role === "admin";

exports.adminList = async (query, role) => {
  const filters = pv.listQuery(query);
  const { total, rows } = await model.adminList(filters);
  const mappings = await model.mappingsFor(rows.map((row) => row.id));
  const allowed = canViewVendorCost(role);
  return {
    total,
    rows: rows.map((row) => adminView(row, mappings.filter((mapping) => mapping.pricing_id === row.id), allowed)),
    permissions: { canViewVendorCost: allowed, canEdit: true },
  };
};

exports.adminGet = async (id, role) => {
  const row = await model.adminGet(v.id(id, "pricingId"));
  if (!row) fail(404, "PRICING_NOT_FOUND", "Pricing not found");
  const allowed = canViewVendorCost(role);
  const history = (await model.history(row.id)).map((entry) => {
    const snapshot = typeof entry.snapshot === "string" ? JSON.parse(entry.snapshot) : entry.snapshot;
    if (!allowed) { delete snapshot.vendor_cost; delete snapshot.vendor_cost_note; }
    return { ...entry, snapshot };
  });
  return { ...adminView(row, await model.mappingsFor([row.id]), allowed), history, permissions: { canViewVendorCost: allowed } };
};

exports.adminCatalogue = async () => {
  const data = await model.adminCatalogue();
  return {
    ...data,
    categories: data.categories.map((category) => ({ ...category, treatments: parseTreatments(category.treatments) })),
    pricingTypes: calc.PRICING_TYPES, priceRoles: calc.PRICE_ROLES, units: calc.UNITS,
    defaultRedemption: { canRedeemReward: true, redemptionType: "percentage", redemptionValue: 12 },
  };
};

function parseTreatments(value) {
  try {
    const list = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(list) ? list.filter((entry) => entry && typeof entry.code === "string").map((entry) => ({ code: entry.code, label: entry.label || entry.code })) : [];
  } catch { return []; }
}

/** Read-only calculator for the manager modal. No database writes, no wallet. */
exports.preview = async (body, role) => {
  const values = pv.config({ serviceCode: "PREVIEW", serviceName: "Preview", ...body, vendorCost: undefined, vendorCostNote: undefined }, { canEditVendorCost: canViewVendorCost(role) });
  const quantity = body.quantity === undefined ? 1 : body.quantity;
  const seatCount = body.seatCount ?? null;
  const line = calc.priceLine({ ...values, id: null, version: null }, { quantity, seatCount });
  return { ...calc.publicLine(line), derivedRp: { rpPrice: values.rp_price === null ? null : Number(values.rp_price), rpMin: values.rp_min === null ? null : Number(values.rp_min), rpMax: values.rp_max === null ? null : Number(values.rp_max) } };
};

async function checkMappings(conn, providerId, values, mappings, pricingId) {
  const pairs = await model.offeringPairs(conn, providerId, mappings.map((mapping) => mapping.categoryId));
  for (const [index, mapping] of mappings.entries()) {
    const pair = pairs.find((row) => row.id === mapping.categoryId);
    if (!pair || (mapping.serviceTypeId && mapping.serviceTypeId !== pair.serviceTypeId)) v.fail(`mappings.${index}.categoryId`, "This provider does not offer the category");
    if (mapping.treatmentCode && !parseTreatments(pair.treatments).some((entry) => entry.code === mapping.treatmentCode)) {
      v.fail(`mappings.${index}.treatmentCode`, "Treatment is not an option of this category");
    }
  }
  const defaults = mappings.filter((mapping) => mapping.isDefault).map((mapping) => mapping.categoryId);
  if (values.price_role === "BASE" && defaults.length) {
    const conflicts = await model.conflictingDefaults(conn, providerId, defaults, pricingId);
    if (conflicts.length) fail(409, "DEFAULT_CONFLICT", `${conflicts[0].service_name} is already the default option for one of these categories.`);
  }
}

function assertPublishable(values, mappings) {
  if (!Number(values.is_active)) v.fail("isActive", "Activate this price before publishing");
  const line = calc.priceLine({ ...values, id: null, version: null });
  if (!line.available) v.fail(values.pricing_type === "RANGE" ? "rpMin" : "rpPrice", "Set the RP price before publishing");
  if (values.price_role !== "FEE" && !mappings.length) v.fail("mappings", "Map the service to at least one category before publishing");
}

const fromRow = (row) => ({
  serviceCode: row.service_code, serviceName: row.service_name, priceRole: row.price_role, pricingType: row.pricing_type, unit: row.unit,
  standardPrice: row.standard_price, standardMin: row.standard_min, standardMax: row.standard_max, vendorCost: row.vendor_cost, vendorCostNote: row.vendor_cost_note,
  rpPriceMode: row.rp_price_mode, rpPrice: row.rp_price, rpMin: row.rp_min, rpMax: row.rp_max, rpDiscountPercent: row.rp_discount_percent,
  canRedeemReward: Number(row.can_redeem_reward) === 1, redemptionType: row.redemption_type, redemptionValue: row.redemption_value,
  maxRedemptionAmount: row.max_redemption_amount, remarks: row.remarks, isActive: Number(row.is_active) === 1,
  effectiveFrom: row.effective_from ? new Date(row.effective_from).toISOString() : null, effectiveTo: row.effective_to ? new Date(row.effective_to).toISOString() : null,
});

async function inTransaction(work) {
  const conn = await model.db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    if (error.code === "ER_DUP_ENTRY") fail(409, "DUPLICATE_PRICING", "This provider already has pricing with that service code.");
    throw error;
  } finally {
    conn.release();
  }
}

exports.create = async (body, staffId, role) => {
  const allowed = canViewVendorCost(role);
  const providerId = v.id(body?.providerId, "providerId");
  const values = pv.config(body, { canEditVendorCost: allowed });
  const mappings = pv.mappings(body.mappings, values.price_role);
  const publish = body.publish === true;
  if (publish) assertPublishable(values, mappings);
  const id = await inTransaction(async (conn) => {
    if (!(await model.providerExists(providerId, conn))) v.fail("providerId", "Provider not found");
    await checkMappings(conn, providerId, values, mappings, null);
    const pricingId = await model.insert(conn, providerId, values, staffId);
    await model.replaceMappings(conn, pricingId, providerId, mappings);
    await model.recordHistory(conn, pricingId, "CREATE", staffId);
    if (publish) {
      await model.setFlags(conn, pricingId, { is_published: 1 }, staffId);
      await model.recordHistory(conn, pricingId, "PUBLISH", staffId);
    }
    return pricingId;
  });
  return exports.adminGet(id, role);
};

exports.update = async (id, body, staffId, role) => {
  const pricingId = v.id(id, "pricingId");
  const allowed = canViewVendorCost(role);
  if (!Number.isSafeInteger(body?.version)) v.fail("version", "Send the version you edited");
  await inTransaction(async (conn) => {
    const row = await model.adminGet(pricingId, conn, true);
    if (!row) fail(404, "PRICING_NOT_FOUND", "Pricing not found");
    if (Number(row.version) !== body.version) fail(409, "PRICING_VERSION_CONFLICT", "Someone else changed this pricing. Reload it and review the latest values.");
    if (body.priceRole !== undefined && body.priceRole !== row.price_role && body.mappings === undefined) v.fail("mappings", "Review category mappings when changing the price role");
    if (body.serviceCode !== undefined && body.serviceCode !== row.service_code) v.fail("serviceCode", "The service code cannot be changed; create a new price instead");
    if (body.providerId !== undefined && String(body.providerId) !== row.provider_id) v.fail("providerId", "The provider cannot be changed");
    const merged = { ...fromRow(row), ...body, serviceCode: row.service_code };
    if (!allowed && (body.vendorCost != null || body.vendorCostNote != null)) fail(403, "VENDOR_COST_FORBIDDEN", "Your role cannot edit vendor cost.");
    if (!allowed) { delete merged.vendorCost; delete merged.vendorCostNote; }
    const values = pv.config(merged, { canEditVendorCost: allowed });
    const mappings = body.mappings === undefined
      ? (await model.mappingsFor([pricingId], conn)).map((mapping) => ({ categoryId: mapping.category_id, treatmentCode: mapping.treatment_code, isDefault: Number(mapping.is_default) }))
      : pv.mappings(body.mappings, values.price_role);
    const publish = body.publish === true || (values.is_active && Number(row.is_published) === 1 && body.publish !== false);
    if (publish) assertPublishable(values, mappings);
    await checkMappings(conn, row.provider_id, values, mappings, pricingId);
    await model.update(conn, pricingId, values, staffId);
    await model.replaceMappings(conn, pricingId, row.provider_id, mappings);
    await model.recordHistory(conn, pricingId, "UPDATE", staffId);
    if (body.publish === true && Number(row.is_published) !== 1) {
      await model.setFlags(conn, pricingId, { is_published: 1 }, staffId);
      await model.recordHistory(conn, pricingId, "PUBLISH", staffId);
    } else if (!publish && Number(row.is_published) === 1) {
      await model.setFlags(conn, pricingId, { is_published: 0 }, staffId);
      await model.recordHistory(conn, pricingId, "UNPUBLISH", staffId);
    }
  });
  return exports.adminGet(pricingId, role);
};

exports.setStatus = async (id, body, staffId, role) => {
  const pricingId = v.id(id, "pricingId");
  const { action, version } = pv.statusAction(body);
  await inTransaction(async (conn) => {
    const row = await model.adminGet(pricingId, conn, true);
    if (!row) fail(404, "PRICING_NOT_FOUND", "Pricing not found");
    if (Number(row.version) !== version) fail(409, "PRICING_VERSION_CONFLICT", "Someone else changed this pricing. Reload it and review the latest values.");
    if (action === "PUBLISH") {
      const mappings = (await model.mappingsFor([pricingId], conn)).map((mapping) => ({ categoryId: mapping.category_id, treatmentCode: mapping.treatment_code, isDefault: Number(mapping.is_default) }));
      if (Number(row.is_active) !== 1) fail(409, "PRICING_INACTIVE", "Activate this pricing before publishing it.");
      assertPublishable(row, mappings);
      await checkMappings(conn, row.provider_id, row, mappings, pricingId);
    }
    const flags = { PUBLISH: { is_published: 1 }, UNPUBLISH: { is_published: 0 }, ACTIVATE: { is_active: 1 }, DEACTIVATE: { is_active: 0, is_published: 0 } }[action];
    await model.setFlags(conn, pricingId, flags, staffId);
    await model.recordHistory(conn, pricingId, action, staffId);
  });
  return exports.adminGet(pricingId, role);
};

exports.walletFor = walletFor;
exports.categoryPricing = categoryPricing;
