// United Shine pricing seed for Clean and Restoration. Idempotent and non-destructive:
// it only INSERTs prices that do not exist yet (by provider + service code), so running it
// again never duplicates rows or overwrites prices a manager has edited. Rows are DRAFTS.
//
//   node scripts/seed-clean-restoration-pricing.js --dry-run
//   CLEAN_RESTORATION_PRICING_SEED=1 node scripts/seed-clean-restoration-pricing.js
//   CLEAN_RESTORATION_PRICING_SEED=1 node scripts/seed-clean-restoration-pricing.js --publish-dev
//
// --publish-dev publishes the newly seeded, fully mapped rows for local testing only
// (NODE_ENV=development and a localhost database). Never use it against production.
const path = require("path");

// [code, name, role, type, unit, standard, rp, rpMode, discount%, vendorCost, vendorNote, remarks, mappings]
// mappings: [serviceTypeCode, categoryCode, treatmentCode|null, isDefault]
// RP values for discount rows are derived from the percentage (1999 − 15% = 1699).
const PRICES = [
  ["SHOE_CLEANING", "Shoe Cleaning", "BASE", "FIXED", "PAIR", 399, 300, "DIRECT", null, 300, "Workbook B2B rate", "Sports, canvas and cloth shoes: basic cleaning.", [["CLEANING", "SPORTS_SHOE", null, 0]]],
  ["PREMIUM_SNEAKER_LAUNDRY", "Premium Sneaker / Shoe Laundry", "BASE", "FIXED", "PAIR", 599, 500, "DIRECT", null, 500, "Workbook B2B rate", "Suede, pure leather, nubuck leather and premium sneakers.", [["CLEANING", "SPORTS_SHOE", null, 0]]],
  ["SHOE_RESTORATION", "Shoe Restoration", "BASE", "FIXED", "PAIR", 799, 700, "DIRECT", null, 700, "Workbook B2B rate", "Restoration scope varies by damage.", []],
  ["LEATHER_SHOE_CLEANING", "Leather Shoe Cleaning & Care", "BASE", "FIXED", "PAIR", 699, 600, "DIRECT", null, 600, "Workbook B2B rate", "Cleaning, conditioning and finishing.", [["CLEANING", "LEATHER_SHOE", null, 1]]],
  ["LEATHER_SHOE_RESTORATION", "Leather Shoe Restoration", "BASE", "QUOTE_ON_INSPECTION", "PAIR", 1999, null, "DISCOUNT_PERCENT", 15, null, "Vendor: 15% less on service cost", "Final quote depends on condition and restoration scope.", [["RESTORATION", "LEATHER_SHOE", null, 1]]],
  ["LEATHER_BAG_CARE", "Leather Bag Cleaning & Restoration", "BASE", "QUOTE_ON_INSPECTION", "PIECE", 1200, null, "DISCOUNT_PERCENT", 15, null, "Vendor: 15% less on service cost", "Material, size and condition dependent.", [["CLEANING", "BAG_AND_BACKPACK", null, 0], ["RESTORATION", "LEATHER_BAG", null, 0]]],
  ["LEATHER_HANDBAG_CARE", "Leather Handbag Cleaning & Restoration", "BASE", "QUOTE_ON_INSPECTION", "PIECE", 999, null, "DISCOUNT_PERCENT", 10, null, "Vendor: 10% less on service cost", "Material, size and condition dependent.", [["CLEANING", "BAG_AND_BACKPACK", null, 0], ["RESTORATION", "LEATHER_BAG", null, 0]]],
  ["LEATHER_ACCESSORIES_CARE", "Leather Accessories Cleaning & Restoration", "BASE", "QUOTE_ON_INSPECTION", "PIECE", 599, null, "DISCOUNT_PERCENT", 5, null, "Vendor: 5% less on service cost", "Wallets, belts, keychains, cardholders etc.", [["RESTORATION", "LEATHER_ACCESSORIES", null, 1]]],
  ["LEATHER_JACKET_CARE", "Leather Jacket Cleaning & Restoration", "BASE", "QUOTE_ON_INSPECTION", "PIECE", 1299, null, "DISCOUNT_PERCENT", 10, null, "Vendor: 10% less on service cost", "Material and condition dependent.", [["RESTORATION", "LEATHER_JACKET", null, 1]]],
  ["LEATHER_SOFA_POLISHING", "Leather Sofa Polishing & Conditioning", "BASE", "PER_UNIT", "SEAT", 550, 500, "DIRECT", null, 500, "Workbook B2B rate: ₹500 per seat", "Cleaning excluded. Repair and restoration quoted separately.", [["RESTORATION", "LEATHER_SOFA", "CONDITIONING", 0]]],
  ["LEATHER_JOB_WORK", "Leather Job Work / Repair", "BASE", "RANGE", "PIECE", [500, 2000], null, "DISCOUNT_PERCENT", 5, null, "Vendor: 5% less on service cost", "Final quote after inspection.", []],
  ["HELMET_CLEANING", "Helmet Cleaning & Sanitization", "BASE", "QUOTE_ON_INSPECTION", "PIECE", 699, 449, "DIRECT", null, 449, "Workbook B2B rate (on inspection / service scope)", "Interior and exterior care as applicable.", [["CLEANING", "HELMET", null, 1]]],
  ["TROLLEY_BAG_CLEANING", "Trolley Bag Cleaning & Restoration", "BASE", "STARTING_FROM", "PIECE", 799, 700, "DIRECT", null, 700, "Workbook B2B rate", "Size, material and condition dependent.", [["CLEANING", "TROLLEY_BAG", null, 1]]],
  ["BACKPACK_CLEANING", "Backpack Cleaning", "BASE", "STARTING_FROM", "PIECE", 499, 400, "DIRECT", null, 400, "Workbook B2B rate", "Material and condition dependent.", [["CLEANING", "BAG_AND_BACKPACK", null, 0]]],
  ["TOYS_CLEANING", "Toys Cleaning", "BASE", "STARTING_FROM", "PIECE", 499, 400, "DIRECT", null, 400, "Workbook B2B rate", "Material and construction dependent.", [["CLEANING", "TOYS", null, 1]]],
  ["ODOUR_REMOVAL", "Odour Removal Treatment", "ADD_ON", "STARTING_FROM", "ITEM", 499, 400, "DIRECT", null, 400, "Workbook B2B rate", "Depends on item and severity of odour.", ["SPORTS_SHOE", "LEATHER_SHOE", "BAG_AND_BACKPACK", "JACKET", "SOFA", "HELMET", "TROLLEY_BAG", "TOYS"].map((c) => ["CLEANING", c, "ODOUR_REMOVAL", 0])],
  ["WATER_STAIN_PROTECTION", "Water / Stain Protection", "ADD_ON", "QUOTE_ON_INSPECTION", "ITEM", 1499, null, "DISCOUNT_PERCENT", 10, null, "Vendor: 10% less on service cost", "Optional protective treatment.", []],
  ["PICKUP_DELIVERY", "Pickup & Delivery", "FEE", "FEE", "ORDER", 199, null, "DIRECT", null, null, "Workbook: NA", "Available in selected Pune/PCMC areas. Area and order value dependent.", []],
];

function row([code, name, role, type, unit, standard, rp, rpMode, discount, vendorCost, vendorNote, remarks, mappings]) {
  const { deriveRp, rupees } = require("../app/Essential/CleanAndRestoration/services/pricingCalculator");
  const range = Array.isArray(standard);
  const values = {
    service_code: code, service_name: name, price_role: role, pricing_type: type, unit,
    standard_price: range ? null : standard, standard_min: range ? standard[0] : null, standard_max: range ? standard[1] : null,
    vendor_cost: vendorCost, vendor_cost_note: vendorNote, rp_price_mode: rpMode, rp_discount_percent: discount,
    rp_price: rp, rp_min: null, rp_max: null,
    can_redeem_reward: role === "FEE" ? 0 : 1, redemption_type: "percentage", redemption_value: 12, remarks,
  };
  if (rpMode === "DISCOUNT_PERCENT") {
    const derived = deriveRp(values);
    values.rp_price = rupees(derived.rpPrice); values.rp_min = rupees(derived.rpMin); values.rp_max = rupees(derived.rpMax);
  }
  return { values, mappings };
}

/** Seeds through an open connection; the caller owns the transaction. Returns a report. */
async function seedPricing(conn, { publishDev = false, log = () => {} } = {}) {
  const [[provider]] = await conn.execute("SELECT id FROM essential_clean_restoration_providers WHERE code='UNITED_SHINE'");
  if (!provider) throw new Error("Provider UNITED_SHINE not found. Seed the catalogue first; this script never creates providers.");
  const report = { created: [], skipped: [], published: [], unmapped: [], missingCategories: [] };
  for (const entry of PRICES) {
    const { values, mappings } = row(entry);
    const columns = Object.keys(values);
    const [result] = await conn.execute(
      `INSERT IGNORE INTO essential_clean_restoration_service_pricing (provider_id,${columns.join(",")},is_active,is_published) VALUES (?,${columns.map(() => "?").join(",")},1,0)`,
      [provider.id, ...columns.map((column) => values[column])],
    );
    if (!result.affectedRows) { report.skipped.push(values.service_code); log(`Skipped ${values.service_code} (already configured; not overwritten).`); continue; }
    const pricingId = result.insertId;
    report.created.push(values.service_code);
    let mapped = 0;
    for (const [index, [typeCode, categoryCode, treatment, isDefault]] of mappings.entries()) {
      const [inserted] = await conn.execute(
        `INSERT IGNORE INTO essential_clean_restoration_service_pricing_categories (pricing_id,provider_id,category_id,treatment_code,is_default,sort_order)
         SELECT ?,pc.provider_id,c.id,?,?,? FROM essential_clean_restoration_categories c JOIN essential_clean_restoration_service_types t ON t.id=c.service_type_id
         JOIN essential_clean_restoration_provider_categories pc ON pc.category_id=c.id AND pc.provider_id=? WHERE t.code=? AND c.code=?
         AND (? IS NULL OR EXISTS (SELECT 1 FROM essential_clean_restoration_category_fields f WHERE f.category_id=c.id AND f.field_key='treatment' AND f.is_active=1 AND JSON_CONTAINS(f.options_json, JSON_OBJECT('code', ?))))`,
        [pricingId, treatment, isDefault, index, provider.id, typeCode, categoryCode, treatment, treatment],
      );
      if (inserted.affectedRows) mapped += 1; else report.missingCategories.push(`${values.service_code} → ${typeCode}/${categoryCode}`);
    }
    if (values.price_role !== "FEE" && !mapped) report.unmapped.push(values.service_code);
    const snapshot = { ...values, provider_id: String(provider.id), version: 1, mappings };
    await conn.execute("INSERT INTO essential_clean_restoration_service_pricing_history (pricing_id,version,action,snapshot,changed_by) VALUES (?,1,'SEED',?,NULL)", [pricingId, JSON.stringify(snapshot)]);
    const publishable = values.rp_price !== null || values.rp_min !== null;
    if (publishDev && publishable && (values.price_role === "FEE" || mapped)) {
      await conn.execute("UPDATE essential_clean_restoration_service_pricing SET is_published=1,published_at=NOW(),version=version+1 WHERE id=?", [pricingId]);
      await conn.execute("INSERT INTO essential_clean_restoration_service_pricing_history (pricing_id,version,action,snapshot,changed_by) VALUES (?,2,'PUBLISH',?,NULL)", [pricingId, JSON.stringify({ ...snapshot, version: 2, is_published: 1 })]);
      report.published.push(values.service_code);
    }
    log(`Created ${values.service_code} as ${report.published.includes(values.service_code) ? "published (dev)" : "draft"}; ${mapped} mapping(s).`);
  }
  return report;
}

async function main() {
  const inherited = { ...process.env };
  require("dotenv").config({ path: path.join(__dirname, "../.env") });
  if (process.env.NODE_ENV !== "production") require("dotenv").config({ path: path.join(__dirname, "../.env.local"), override: true });
  Object.assign(process.env, inherited);
  const dryRun = process.argv.includes("--dry-run");
  const publishDev = process.argv.includes("--publish-dev");
  const local = ["localhost", "127.0.0.1", "::1"].includes(process.env.DB_HOST);
  if (!dryRun && process.env.CLEAN_RESTORATION_PRICING_SEED !== "1") throw new Error("Set CLEAN_RESTORATION_PRICING_SEED=1 to write (or pass --dry-run).");
  if (!local || !["development", "test"].includes(process.env.NODE_ENV) || !["rewardplanners_test", "rewardplanners_fk_test"].includes(process.env.DB_NAME)) throw new Error("Use a local Reward Planners test database.");
  if (publishDev && (process.env.NODE_ENV !== "development" || !local)) throw new Error("--publish-dev is allowed only with NODE_ENV=development on a local database.");
  const mysql = require("mysql2/promise");
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME, supportBigNumbers: true, bigNumberStrings: true,
  });
  try {
    await conn.beginTransaction();
    const report = await seedPricing(conn, { publishDev, log: console.log });
    if (dryRun) { await conn.rollback(); console.log("Dry run: rolled back, nothing written."); } else { await conn.commit(); }
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  main().catch((error) => { console.error("Pricing seed failed:", error.code || error.message); process.exitCode = 1; });
}

module.exports = { PRICES, seedPricing };
