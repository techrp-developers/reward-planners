const test = require("node:test");
const assert = require("node:assert/strict");

const calc = require("../services/pricingCalculator");
const pricingModel = require("../models/pricingModel");
const pricing = require("../services/pricingService");
const pv = require("../validators/pricingValidator");

const cfg = (overrides = {}) => ({
  id: "1", version: 1, provider_id: "1", provider_name: "United Shine", service_code: "SHOE_CLEANING", service_name: "Shoe Cleaning",
  price_role: "BASE", pricing_type: "FIXED", unit: "PAIR", rp_price_mode: "DIRECT", standard_price: "399.00", rp_price: "300.00",
  can_redeem_reward: 1, redemption_type: "percentage", redemption_value: "12.00", max_redemption_amount: null, ...overrides,
});
const wallet = (coins) => ({ availability: "AVAILABLE", coins });
const priced = (config, coins, options) => calc.applyWallet([calc.priceLine(config, options)], wallet(coins))[0];

// ---------------------------------------------------------------- calculator
test("1-2. ₹399 standard, ₹300 RP, 12% → 36 coins, employee pays ₹264", () => {
  const line = priced(cfg(), 500);
  assert.deepEqual([line.standardPrice, line.rpPrice, line.directSavings, line.maxRedemption, line.employeePaysAtMaxRedemption, line.employeePays], [399, 300, 99, 36, 264, 264]);
});
test("Premium sneaker ₹500 RP → 60 coins, ₹440", () => {
  const line = priced(cfg({ standard_price: 599, rp_price: 500 }), 999);
  assert.deepEqual([line.maxRedemption, line.employeePays], [60, 440]);
});
test("3. zero wallet balance → no coins, pays ₹300", () => {
  const line = priced(cfg(), 0);
  assert.deepEqual([line.applicableCoins, line.employeePays, line.employeePaysAtMaxRedemption], [0, 300, 264]);
});
test("4. partial balance of 10 coins → pays ₹290", () => {
  const line = priced(cfg(), 10);
  assert.deepEqual([line.maxRedemption, line.applicableCoins, line.applicableRedemptionAmount, line.employeePays], [36, 10, 10, 290]);
});
test("5. sufficient balance uses only the maximum", () => assert.equal(priced(cfg(), 10_000).applicableCoins, 36));
test("6. disabled redemption → zero coins, pays the RP price", () => {
  const line = priced(cfg({ can_redeem_reward: 0 }), 1000);
  assert.deepEqual([line.canRedeemReward, line.redemptionValue, line.maxRedemption, line.employeePays], [false, 0, 0, 300]);
});
test("7. a configured cap limits redemption (per unit)", () => {
  assert.equal(priced(cfg({ max_redemption_amount: "20.00" }), 1000).maxRedemption, 20);
  assert.equal(priced(cfg({ max_redemption_amount: "20.00" }), 1000, { quantity: 2 }).maxRedemption, 40);
});
test("8-10. half-up rounding: ₹449→54, ₹1699→204, ₹1020→122", () => {
  assert.equal(calc.priceLine(cfg({ rp_price: 449 })).maxRedemption, 54);
  assert.equal(calc.priceLine(cfg({ rp_price: 449 })).employeePaysAtMaxRedemption, 395);
  assert.equal(calc.priceLine(cfg({ rp_price: 1699 })).maxRedemption, 204);
  assert.equal(calc.priceLine(cfg({ rp_price: 1699 })).employeePaysAtMaxRedemption, 1495);
  assert.equal(calc.priceLine(cfg({ rp_price: 1020 })).maxRedemption, 122);
});
test("discount mode derives the RP price from the percentage (₹1999 − 15% = ₹1699)", () => {
  const line = calc.priceLine(cfg({ rp_price_mode: "DISCOUNT_PERCENT", standard_price: 1999, rp_price: "1.00", rp_discount_percent: 15 }));
  assert.equal(line.rpPrice, 1699, "the stored rp_price is ignored; the percentage is authoritative");
});
test("11. multiple items share one wallet balance (50 coins, not 50 per item)", () => {
  const lines = calc.applyWallet([calc.priceLine(cfg()), calc.priceLine(cfg({ service_code: "BACKPACK_CLEANING", standard_price: 499, rp_price: 400 }))], wallet(50));
  assert.deepEqual(lines.map((line) => line.applicableCoins), [36, 14]);
  const summary = calc.summarise(lines, { walletAvailability: "AVAILABLE" });
  assert.deepEqual([summary.rpSubtotal, summary.maxRedemption, summary.applicableCoins, summary.estimatedEmployeePayable], [700, 84, 50, 650]);
  assert.equal(lines.reduce((sum, line) => sum + line.employeePays, 0), summary.estimatedEmployeePayable, "lines reconcile with the total");
});
test("12. three-seat leather sofa", () => {
  const line = priced(cfg({ pricing_type: "PER_UNIT", unit: "SEAT", standard_price: 550, rp_price: 500 }), 1000, { quantity: 1, seatCount: 3 });
  assert.deepEqual([line.units, line.standardSubtotal, line.rpSubtotal, line.maxRedemption, line.employeePays], [3, 1650, 1500, 180, 1320]);
});
test("13. range pricing: 475–1900 → 57–228 coins → 418–1672", () => {
  const line = calc.priceLine(cfg({ pricing_type: "RANGE", unit: "PIECE", standard_price: null, rp_price: null, standard_min: 500, standard_max: 2000, rp_price_mode: "DISCOUNT_PERCENT", rp_discount_percent: 5 }));
  assert.deepEqual([line.rpMin, line.rpMax, line.maxRedemptionMin, line.maxRedemptionMax, line.employeePaysAtMaxRedemptionMin, line.employeePaysAtMaxRedemptionMax], [475, 1900, 57, 228, 418, 1672]);
  const summary = calc.summarise(calc.applyWallet([line], wallet(1000)), { walletAvailability: "AVAILABLE" });
  assert.deepEqual([summary.range.estimatedEmployeePayableMin, summary.range.estimatedEmployeePayableMax], [418, 1672]);
  assert.equal(summary.rpSubtotal, null, "a range is never shown as one amount");
  assert.deepEqual([summary.range.rpSubtotalMin, summary.range.rpSubtotalMax], [475, 1900]);
});
test("14. inspection-based pricing is flagged as an estimate", () => {
  const line = calc.priceLine(cfg({ pricing_type: "QUOTE_ON_INSPECTION", rp_price: 449, standard_price: 699 }));
  assert.equal(line.requiresInspection, true);
  assert.equal(line.isEstimate, true);
  assert.match(line.displayText, /after inspection/);
});
test("15-16. pickup fee never takes coins; an unknown fee is null and the total is incomplete", () => {
  const lines = calc.applyWallet([calc.priceLine(cfg())], wallet(1000));
  const known = calc.summarise(lines, { pickupRequested: true, pickupFee: 199, walletAvailability: "AVAILABLE" });
  assert.deepEqual([known.pickupFee, known.applicableCoins, known.estimatedEmployeePayable, known.isComplete], [199, 36, 463, true]);
  const unknown = calc.summarise(lines, { pickupRequested: true, pickupFee: null, walletAvailability: "AVAILABLE" });
  assert.deepEqual([unknown.pickupFee, unknown.pickupFeeStatus, unknown.isComplete], [null, "PENDING", false]);
  assert.ok(unknown.completenessNotes.some((note) => /Pickup/.test(note)));
  const fee = calc.priceLine({ ...cfg({ price_role: "FEE", pricing_type: "FEE", unit: "ORDER", rp_price: 199, can_redeem_reward: 1 }) });
  assert.equal(fee.maxRedemption, 0);
});
test("unknown wallet: never assumes the maximum redemption", () => {
  const [line] = calc.applyWallet([calc.priceLine(cfg())], { availability: "UNAVAILABLE" });
  assert.deepEqual([line.applicableCoins, line.employeePays, line.employeePaysAtMaxRedemption, line.walletAvailability], [null, null, 264, "UNAVAILABLE"]);
});
test("unpriced service is 'Price on enquiry', never zero", () => {
  const line = calc.priceLine(null);
  assert.deepEqual([line.pricingType, line.rpPrice, line.employeePays, line.displayText], ["ENQUIRY_ONLY", null, null, "Price on enquiry"]);
  assert.equal(calc.priceLine(cfg({ rp_price: null })).pricingType, "ENQUIRY_ONLY");
});

// ---------------------------------------------------------------- validation
test("validation: negative, RP above standard, min above max, bad percentage", () => {
  const base = { serviceCode: "X_CODE", serviceName: "X", pricingType: "FIXED", unit: "PAIR" };
  assert.throws(() => pv.config({ ...base, standardPrice: -1 }), { status: 400 });
  assert.throws(() => pv.config({ ...base, standardPrice: 300, rpPrice: 400 }), { fields: { rpPrice: "RP price cannot exceed the standard price" } });
  assert.throws(() => pv.config({ ...base, pricingType: "RANGE", standardMin: 900, standardMax: 100 }), { status: 400 });
  assert.throws(() => pv.config({ ...base, redemptionValue: 101 }), { status: 400 });
  assert.throws(() => pv.config({ ...base, maxRedemptionAmount: -5 }), { status: 400 });
  assert.throws(() => pv.config({ ...base, priceRole: "FEE" }), { status: 400 }, "a fee must use pricing type FEE");
  const fee = pv.config({ ...base, priceRole: "FEE", pricingType: "FEE", unit: "ORDER", canRedeemReward: true });
  assert.equal(fee.can_redeem_reward, 0, "pickup fees never take coins");
  assert.equal(pv.config(base).redemption_value, "12", "12% default");
});
test("22. service managers cannot set vendor cost", () => {
  assert.throws(() => pv.config({ serviceCode: "X_CODE", serviceName: "X", pricingType: "FIXED", unit: "PAIR", vendorCost: 100 }), { status: 403, code: "VENDOR_COST_FORBIDDEN" });
  assert.equal(pv.config({ serviceCode: "X_CODE", serviceName: "X", pricingType: "FIXED", unit: "PAIR", vendorCost: 100 }, { canEditVendorCost: true }).vendor_cost, "100");
});
test("quantity must be a positive whole number", () => {
  assert.throws(() => calc.priceLine(cfg(), { quantity: 0 }), { status: 400 });
  assert.throws(() => calc.priceLine(cfg(), { quantity: 1.5 }), { status: 400 });
});

// ---------------------------------------------------------------- service (model mocked)
function mock(rows, { balance = 100, fee = null, ready = true } = {}) {
  const calls = { wallet: 0 };
  Object.assign(pricingModel, {
    schemaReady: async () => ready,
    liveOptions: async (ids, provider) => rows.filter((row) => ids.includes(row.category_id) && (!provider || row.provider_id === String(provider))),
    liveFee: async () => fee,
    walletBalance: async () => { calls.wallet += 1; if (balance instanceof Error) throw balance; return balance; },
    offeredCategories: async (provider, ids) => ids.map((id) => ({ id })),
  });
  return calls;
}
const option = (category, overrides = {}) => ({ ...cfg(overrides), category_id: category, treatment_code: null, is_default: 0, sort_order: 0, ...overrides });

test("17. an unpriced category still estimates as enquiry-only", async () => {
  mock([]);
  const result = await pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "5", quantity: 1 }] }, 7);
  assert.equal(result.items[0].pricingStatus, "ENQUIRY_ONLY");
  assert.equal(result.isComplete, false);
  assert.equal(result.rpSubtotal, null);
});
test("18. ambiguous mapping without a selected option is pending, never the cheapest", async () => {
  mock([option("1"), option("1", { service_code: "PREMIUM_SNEAKER_LAUNDRY", id: "2", rp_price: 500, standard_price: 599 })]);
  const result = await pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "1" }] }, 7);
  assert.equal(result.items[0].pricingStatus, "PENDING_SELECTION");
  assert.equal(result.items[0].lines.length, 0);
  const chosen = await pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "1", serviceCode: "PREMIUM_SNEAKER_LAUNDRY" }] }, 7);
  assert.equal(chosen.rpSubtotal, 500);
  assert.equal(chosen.estimatedEmployeePayable, 440);
  await assert.rejects(pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "1", serviceCode: "NOT_OFFERED" }] }, 7), { status: 400 });
});
test("a single default option is used for older clients", async () => {
  mock([option("6", { service_code: "HELMET_CLEANING", rp_price: 449, standard_price: 699, pricing_type: "QUOTE_ON_INSPECTION", is_default: 1 })]);
  const result = await pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "6" }] }, 7);
  assert.deepEqual([result.items[0].pricingStatus, result.maxRedemption, result.estimatedEmployeePayable, result.requiresInspection], ["PRICED", 54, 395, true]);
});
test("19. unpublished/inactive pricing is never offered (live filter lives in SQL)", async () => {
  mock([]);
  const out = await pricing.formPricing("1", null, 7);
  assert.equal(out.pricing.pricingType, "ENQUIRY_ONLY");
  const sql = require("fs").readFileSync(require.resolve("../models/pricingModel"), "utf8");
  assert.match(sql, /p\.is_active=1 AND p\.is_published=1/);
});
test("23. customer-submitted prices, discounts and balances are ignored", async () => {
  mock([option("1", { is_default: 1 })], { balance: 10 });
  const result = await pricing.customerEstimate({ providerId: "1", walletBalance: 9999, items: [{ categoryId: "1", rpPrice: 1, redemptionValue: 100, maxRedemption: 300 }] }, 7);
  assert.deepEqual([result.rpSubtotal, result.applicableCoins, result.estimatedEmployeePayable], [300, 10, 290]);
});
test("Example estimate response for 36+ coins", async () => {
  mock([option("1", { is_default: 1 })], { balance: 36 });
  const r = await pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "1", serviceCode: "SHOE_CLEANING", quantity: 1 }], pickupRequired: false }, 7);
  assert.deepEqual(
    { s: r.standardSubtotal, rp: r.rpSubtotal, d: r.directSavings, m: r.maxRedemption, c: r.applicableCoins, f: r.pickupFee, p: r.estimatedEmployeePayable, t: r.totalEstimatedSavings, e: r.isEstimate, x: r.coinsDeducted },
    { s: 399, rp: 300, d: 99, m: 36, c: 36, f: 0, p: 264, t: 135, e: true, x: false },
  );
});
test("wallet lookup failure → UNAVAILABLE, no maximum assumed", async () => {
  const original = console.error; console.error = () => {};
  try {
    mock([option("1", { is_default: 1 })], { balance: Object.assign(new Error("down"), { code: "ECONNREFUSED" }) });
    const r = await pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "1" }] }, 7);
    assert.deepEqual([r.walletAvailability, r.applicableCoins, r.estimatedEmployeePayable, r.employeePayableAtMaxRedemption], ["UNAVAILABLE", null, null, 264]);
  } finally { console.error = original; }
});
test("signed-out catalogue shows prices but no personal coin amount", async () => {
  const calls = mock([option("1", { is_default: 1 })]);
  const [category] = await pricing.attachCategoryPricing([{ id: "1", name: "Sports Shoe" }], null, null);
  assert.equal(calls.wallet, 0);
  assert.deepEqual([category.name, category.pricing.rpPrice, category.pricing.walletAvailability, category.pricing.applicableCoins], ["Sports Shoe", 300, "NOT_SIGNED_IN", null]);
});
test("29. vendor cost never reaches customer responses", async () => {
  mock([option("1", { is_default: 1, vendor_cost: "250.00", vendor_cost_note: "secret" })]);
  const out = await pricing.formPricing("1", null, 7);
  assert.doesNotMatch(JSON.stringify(out), /vendor|250|secret/i);
  const sql = require("fs").readFileSync(require.resolve("../models/pricingModel"), "utf8");
  const customerColumns = sql.match(/const CUSTOMER_COLUMNS =\s*"([^"]+)"/)[1];
  assert.doesNotMatch(customerColumns, /vendor/);
});
test("multi-option category summary names the option it is based on", async () => {
  mock([option("3", { service_code: "BACKPACK_CLEANING", rp_price: 400, standard_price: 499 }), option("3", { service_code: "LEATHER_BAG_CARE", id: "9", rp_price: 1020, standard_price: 1200 })]);
  const out = await pricing.formPricing("3", null, 7);
  assert.deepEqual([out.pricing.isStartingFrom, out.pricing.selectionRequired, out.pricing.basedOnServiceCode, out.pricingOptions.length], [true, true, "BACKPACK_CLEANING", 2]);
});
test("add-ons are charged only when explicitly selected", async () => {
  mock([option("1", { is_default: 1 }), option("1", { service_code: "ODOUR_REMOVAL", id: "16", price_role: "ADD_ON", pricing_type: "STARTING_FROM", unit: "ITEM", standard_price: 499, rp_price: 400, treatment_code: "ODOUR_REMOVAL" })]);
  const without = await pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "1" }] }, 7);
  assert.equal(without.rpSubtotal, 300);
  const withAddOn = await pricing.customerEstimate({ providerId: "1", items: [{ categoryId: "1", addOnServiceCodes: ["ODOUR_REMOVAL"] }] }, 7);
  assert.equal(withAddOn.rpSubtotal, 700);
});
test("an outdated pricing version answers 409 PRICE_CHANGED with the new estimate", async () => {
  mock([option("1", { is_default: 1, version: 3 })]);
  await assert.rejects(
    pricing.enquiryPricing({ providerId: "1", items: [{ field: "items.0", categoryId: "1", quantity: 1, pricingVersion: 2 }], pickupRequired: false, userId: 7 }),
    (error) => error.status === 409 && error.code === "PRICE_CHANGED" && error.data.estimate.rpSubtotal === 300,
  );
});
test("pricing not migrated → enquiries are created without a snapshot", async () => {
  mock([], { ready: false });
  assert.equal(await pricing.enquiryPricing({ providerId: "1", items: [], pickupRequired: false, userId: 7 }), null);
});
test("enquiry snapshot never stores the wallet balance", async () => {
  mock([option("1", { is_default: 1 })], { balance: 7777 });
  const snap = await pricing.enquiryPricing({ providerId: "1", items: [{ field: "items.0", categoryId: "1", quantity: 1 }], pickupRequired: true, userId: 7 });
  assert.doesNotMatch(JSON.stringify(snap), /7777/);
  assert.equal(snap.summary.pickupFeeStatus, "PENDING");
  assert.equal(snap.summary.coinsDeducted, false);
});


test("26. a repeat seed leaves edited pricing and its mapping history untouched", async () => {
  const { seedPricing } = require("../../../../scripts/seed-clean-restoration-pricing");
  const prices = new Map();
  const connection = { execute: async (sql, params) => {
    if (sql.startsWith("SELECT id FROM")) return [[{ id: 7 }]];
    if (sql.includes("service_pricing (provider_id")) {
      const code = params[1];
      if (prices.has(code)) return [{ affectedRows: 0 }];
      prices.set(code, params[2]);
      return [{ affectedRows: 1, insertId: prices.size }];
    }
    assert.match(sql, /^INSERT/);
    return [{ affectedRows: 1 }];
  }};
  const first = await seedPricing(connection);
  assert.equal(first.created.length, 18);
  assert.deepEqual(first.published, []);
  prices.set("SHOE_CLEANING", "Manager edit");
  const second = await seedPricing(connection);
  assert.equal(second.skipped.length, 18);
  assert.equal(prices.get("SHOE_CLEANING"), "Manager edit");
});

test("mixed ranges allocate the wallet independently at each endpoint", () => {
  const lines = calc.applyWallet([
    calc.priceLine(cfg({pricing_type:"RANGE", standard_min:500, standard_max:2000, rp_min:475, rp_max:1900})),
    calc.priceLine(cfg()),
  ], wallet(80));
  const {range} = calc.summarise(lines, {walletAvailability:"AVAILABLE"});
  assert.deepEqual([range.estimatedEmployeePayableMin,range.estimatedEmployeePayableMax], [695,2120]);
  assert.equal(lines[0].employeePaysMax + lines[1].employeePaysMax,2120);
});

test("a default among multiple services does not silently select the customer's service", async () => {
  mock([option("1", {is_default:1}),option("1", {service_code:"OTHER_SERVICE"})]);
  const result = await pricing.customerEstimate({providerId:"1",items:[{categoryId:"1"}]},7);
  assert.equal(result.items[0].pricingStatus,"PENDING_SELECTION");
});

test("treatments constrain service selection without charging implicit add-ons", async () => {
  mock([option("1", {treatment_code:"CONDITIONING"})]);
  const input = {providerId:"1",userId:7,items:[{categoryId:"1",quantity:1,serviceCode:"SHOE_CLEANING",treatmentCodes:["REPAIR"]}]};
  await assert.rejects(pricing.enquiryPricing(input),{status:400});
  input.items[0].treatmentCodes = ["CONDITIONING"];
  assert.equal((await pricing.enquiryPricing(input)).summary.rpSubtotal,300);
});
