// Pure Clean and Restoration price calculator. No database, no wallet writes.
// All arithmetic is integer paise (BigInt) through the platform's serviceMoney helpers;
// public values are rupee numbers with at most two decimals.
//
// Coin value: 1 RP coin = ₹1, the same as the shared wallet and the In-house Service module.
// Rounding: maximum redemption = ROUND_HALF_UP(RP subtotal × percentage / 100) to whole coins.
// The In-house module (serviceMoney.percentageCoins) floors instead (₹449 × 12% → 53, not 54).
// This module follows the approved rate sheet (54) and leaves the global rule unchanged.
//
// Wallet allocation across items reuses the platform's allocateRedeemedCoins: the balance is
// spent in item order, each item up to its own maximum, so it is never applied twice and
// line amounts always add up to the enquiry total.
const M = require("../../../service/v1/utils/serviceMoney");
const { allocateRedeemedCoins } = require("../../../service/v1/utils/serviceRewards");

const PRICING_TYPES = ["FIXED", "STARTING_FROM", "PER_UNIT", "RANGE", "QUOTE_ON_INSPECTION", "FEE"];
const PRICE_ROLES = ["BASE", "ADD_ON", "FEE"];
const UNITS = ["PAIR", "PIECE", "ITEM", "SEAT", "ORDER"];
const RP_MODES = ["DIRECT", "DISCOUNT_PERCENT"];
const WALLET = { AVAILABLE: "AVAILABLE", NOT_SIGNED_IN: "NOT_SIGNED_IN", UNAVAILABLE: "UNAVAILABLE" };
const UNIT_LABELS = { PAIR: ["pair", "pairs"], PIECE: ["piece", "pieces"], ITEM: ["item", "items"], SEAT: ["seat", "seats"], ORDER: ["order", "orders"] };

const divRound = (n, d) => (n * 2n + d) / (2n * d); // non-negative half-up
const toPaise = (value) => (value === null || value === undefined || value === "" ? null : M.paise(String(value)));
const rupees = (paise) => (paise === null ? null : Number(M.decimal(paise)));
const coinsOf = (paise) => paise / 100n; // whole rupees available for coins (1 coin = ₹1)

/** "12", "12.5", 12.25 -> basis points (1200n, 1250n, 1225n). */
function basisPoints(value) {
  const raw = String(value ?? "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(raw)) throw M.failure("Percentage must have at most two decimals.", "INVALID_PERCENTAGE", 400);
  const [whole, fraction = ""] = raw.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

/** Price after a percentage discount, rounded half-up to whole rupees (₹1999 − 15% = ₹1699). */
function discountedRupees(standardPaise, percent) {
  if (standardPaise === null) return null;
  const bp = basisPoints(percent);
  if (bp > 10000n) throw M.failure("Discount cannot exceed 100%.", "INVALID_PERCENTAGE", 400);
  return divRound(standardPaise * (10000n - bp), 10000n * 100n) * 100n;
}

/** Server-side RP values: in DISCOUNT_PERCENT mode the percentage is authoritative. */
function deriveRp(config) {
  if (config.rp_price_mode !== "DISCOUNT_PERCENT") {
    return { rpPrice: toPaise(config.rp_price), rpMin: toPaise(config.rp_min), rpMax: toPaise(config.rp_max) };
  }
  if (config.rp_discount_percent === null || config.rp_discount_percent === undefined || config.rp_discount_percent === "") return { rpPrice: null, rpMin: null, rpMax: null };
  return {
    rpPrice: discountedRupees(toPaise(config.standard_price), config.rp_discount_percent),
    rpMin: discountedRupees(toPaise(config.standard_min), config.rp_discount_percent),
    rpMax: discountedRupees(toPaise(config.standard_max), config.rp_discount_percent),
  };
}

/** Maximum redeemable coins for an RP subtotal of `units` units. */
function maxRedemptionCoins(rpSubtotal, config, units) {
  if (rpSubtotal === null || Number(config.can_redeem_reward) !== 1 || config.price_role === "FEE") return 0n;
  let coins;
  if ((config.redemption_type || "percentage") === "percentage") {
    coins = divRound(rpSubtotal * basisPoints(config.redemption_value ?? 0), 10000n * 100n);
  } else {
    coins = coinsOf(toPaise(config.redemption_value) ?? 0n) * BigInt(units); // fixed coins per unit
  }
  const cap = toPaise(config.max_redemption_amount);
  if (cap !== null) {
    const capCoins = coinsOf(cap) * BigInt(units); // the cap is per unit, so it scales with quantity
    if (coins > capCoins) coins = capCoins;
  }
  const ceiling = coinsOf(rpSubtotal); // never more than the eligible subtotal
  return coins > ceiling ? ceiling : coins;
}

const money = (amount) => `₹${Number(amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function displayText(line) {
  if (!line.available) return "Price on enquiry";
  const per = line.unit === "SEAT" || line.pricingType === "PER_UNIT" ? ` per ${UNIT_LABELS[line.unit][0]}` : "";
  if (line.pricingType === "RANGE") return `${money(line.rpMin)}–${money(line.rpMax)}${per} · final quote after inspection`;
  const amount = `${money(line.rpPrice)}${per}`;
  if (line.pricingType === "STARTING_FROM") return `From ${amount}`;
  if (line.pricingType === "QUOTE_ON_INSPECTION") return `Est. ${amount} · final quote after inspection`;
  return amount;
}

function enquiryOnly(extra = {}) {
  return {
    available: false, pricingType: "ENQUIRY_ONLY", currency: "INR",
    standardPrice: null, rpPrice: null, employeePays: null, employeePaysAtMaxRedemption: null,
    maxRedemption: null, applicableCoins: null, canRedeemReward: false,
    isEstimate: true, requiresInspection: false, displayText: "Price on enquiry", ...extra,
  };
}

/** Positive whole quantity, 1–999. */
function units(quantity, seatCount, unit) {
  const q = Number(quantity ?? 1);
  if (!Number.isSafeInteger(q) || q < 1 || q > 999) throw M.failure("Quantity must be a whole number from 1 to 999.", "INVALID_QUANTITY", 400);
  if (unit === "SEAT" && seatCount !== undefined && seatCount !== null) {
    const s = Number(seatCount);
    if (!Number.isSafeInteger(s) || s < 1 || s > 99) throw M.failure("Seat count must be a whole number from 1 to 99.", "INVALID_QUANTITY", 400);
    return q * s;
  }
  return q;
}

/**
 * One priced line (no wallet applied). config is a pricing row; quantity is the number of
 * items; seatCount multiplies SEAT-priced lines (a 3-seat sofa).
 */
function priceLine(config, { quantity = 1, seatCount = null } = {}) {
  if (!config) return enquiryOnly();
  const n = units(quantity, seatCount, config.unit);
  const N = BigInt(n);
  const rp = deriveRp(config);
  const base = {
    available: true,
    pricingId: config.id === undefined || config.id === null ? null : String(config.id),
    pricingVersion: config.version === undefined ? null : Number(config.version),
    serviceCode: config.service_code, serviceName: config.service_name,
    priceRole: config.price_role || "BASE", pricingType: config.pricing_type, unit: config.unit,
    quantity: Number(quantity ?? 1), units: n, currency: "INR",
    canRedeemReward: Number(config.can_redeem_reward) === 1 && config.price_role !== "FEE",
    redemptionType: config.redemption_type || "percentage",
    redemptionValue: Number(config.redemption_value ?? 0),
    maxRedemptionCapPerUnit: config.max_redemption_amount === null || config.max_redemption_amount === undefined ? null : Number(config.max_redemption_amount),
    requiresInspection: ["QUOTE_ON_INSPECTION", "RANGE"].includes(config.pricing_type),
    isEstimate: true,
    remarks: config.remarks || null,
  };
  if (!base.canRedeemReward) base.redemptionValue = 0;

  if (config.pricing_type === "RANGE") {
    if (rp.rpMin === null || rp.rpMax === null) return enquiryOnly({ serviceCode: config.service_code, serviceName: config.service_name, reason: "RP_RANGE_NOT_CONFIGURED" });
    const stdMin = toPaise(config.standard_min), stdMax = toPaise(config.standard_max);
    const rpMin = rp.rpMin * N, rpMax = rp.rpMax * N;
    const redMin = maxRedemptionCoins(rpMin, config, n), redMax = maxRedemptionCoins(rpMax, config, n);
    const line = {
      ...base,
      directSavingsMin: stdMin === null ? null : rupees(stdMin * N - rpMin),
      directSavingsMax: stdMax === null ? null : rupees(stdMax * N - rpMax),
      standardMin: rupees(stdMin), standardMax: rupees(stdMax), rpMin: rupees(rp.rpMin), rpMax: rupees(rp.rpMax),
      standardSubtotalMin: stdMin === null ? null : rupees(stdMin * N), standardSubtotalMax: stdMax === null ? null : rupees(stdMax * N),
      rpSubtotalMin: rupees(rpMin), rpSubtotalMax: rupees(rpMax),
      maxRedemptionMin: Number(redMin), maxRedemptionMax: Number(redMax),
      employeePaysAtMaxRedemptionMin: rupees(rpMin - redMin * 100n), employeePaysAtMaxRedemptionMax: rupees(rpMax - redMax * 100n),
      _rpSubtotal: rpMin, _rpSubtotalMax: rpMax, _allocationCap: redMin, _maxRedemptionMax: redMax,
    };
    line.displayText = displayText(line);
    return line;
  }

  if (rp.rpPrice === null) return enquiryOnly({ serviceCode: config.service_code, serviceName: config.service_name, reason: "RP_PRICE_NOT_CONFIGURED" });
  const std = toPaise(config.standard_price);
  const rpSubtotal = rp.rpPrice * N;
  const stdSubtotal = std === null ? null : std * N;
  const red = maxRedemptionCoins(rpSubtotal, config, n);
  const line = {
    ...base,
    standardPrice: rupees(std), rpPrice: rupees(rp.rpPrice),
    standardSubtotal: rupees(stdSubtotal), rpSubtotal: rupees(rpSubtotal),
    directSavings: stdSubtotal === null || stdSubtotal < rpSubtotal ? null : rupees(stdSubtotal - rpSubtotal),
    maxRedemption: Number(red),
    employeePaysAtMaxRedemption: rupees(rpSubtotal - red * 100n),
    _rpSubtotal: rpSubtotal, _allocationCap: red,
  };
  line.displayText = displayText(line);
  return line;
}

/**
 * Applies one wallet balance across lines (never per line). wallet: { availability, coins }.
 * Returns new line objects with applicableCoins / employeePays set (or null when unknown).
 */
function applyWallet(lines, wallet = { availability: WALLET.NOT_SIGNED_IN }) {
  const eligible = lines.filter((line) => line.available && line.priceRole !== "FEE");
  const known = wallet.availability === WALLET.AVAILABLE;
  let allocations = [], upper = [];
  if (known) {
    const balance = M.coins(wallet.coins || 0);
    // Each endpoint of a range has its own allocation across the entire basket.
    const allocate = high => allocateRedeemedCoins(eligible.map(line => ({
      price: M.decimal(high ? line._rpSubtotalMax ?? line._rpSubtotal : line._rpSubtotal),
      rewards: { max_redeem_coins: Number(high ? line._maxRedemptionMax ?? line._allocationCap : line._allocationCap) },
    })), balance, balance).items.map(item => item.redeem_coins);
    allocations = allocate(false);
    upper = eligible.some(line => line._rpSubtotalMax !== undefined) ? allocate(true) : allocations;
  }
  return lines.map((line) => {
    if (!line.available || line.priceRole === "FEE") return { ...line, walletAvailability: wallet.availability };
    const index = eligible.indexOf(line);
    const coins = known ? BigInt(allocations[index]) : null;
    const highCoins = known ? BigInt(upper[index]) : null;
    const next = { ...line, walletAvailability: wallet.availability, applicableCoins: coins === null ? null : Number(coins), applicableRedemptionAmount: coins === null ? null : Number(coins) };
    if (line.pricingType === "RANGE" || coins !== highCoins) {
      next.applicableCoinsMin = allocations[index] ?? null;
      next.applicableCoinsMax = upper[index] ?? null;
      next.employeePaysMin = coins === null ? null : rupees(line._rpSubtotal - coins * 100n);
      next.employeePaysMax = coins === null ? null : rupees((line._rpSubtotalMax ?? line._rpSubtotal) - highCoins * 100n);
    } else {
      next.employeePays = coins === null ? null : rupees(line._rpSubtotal - coins * 100n);
    }
    return next;
  });
}

/** Removes internal (underscore) fields before a line leaves the server. */
function publicLine(line) {
  return Object.fromEntries(Object.entries(line).filter(([key]) => !key.startsWith("_")));
}

/** Catalogue shape for one option, quantity 1 (field names as agreed with the mobile app). */
function catalogueOption(config, wallet, extra = {}) {
  const [line] = applyWallet([priceLine(config, { quantity: 1 })], wallet);
  return { ...publicLine(line), ...extra };
}

/**
 * Totals for priced lines (wallet already applied) plus the pickup fee.
 * pickup: { requested, fee: rupees|null } — fee null while it is not configured.
 */
function summarise(lines, { pickupRequested = false, pickupFee = null, unpricedItems = 0, walletAvailability }) {
  const priced = lines.filter((line) => line.available && line.priceRole !== "FEE");
  const hasRange = priced.some(l => l.applicableCoinsMin !== l.applicableCoinsMax) || priced.some((line) => line.pricingType === "RANGE");
  const sum = (pick) => priced.reduce((total, line) => total + pick(line), 0n);
  const p = (value) => (value === null || value === undefined ? null : M.paise(String(value)));
  const stdKnown = priced.every((line) => (line.pricingType === "RANGE" ? line.standardSubtotalMin !== null && line.standardSubtotalMax !== null : line.standardSubtotal !== null));
  const stdMin = stdKnown ? sum((l) => p(l.pricingType === "RANGE" ? l.standardSubtotalMin : l.standardSubtotal)) : null;
  const stdMax = stdKnown ? sum((l) => p(l.pricingType === "RANGE" ? l.standardSubtotalMax : l.standardSubtotal)) : null;
  const rpMin = sum((l) => l._rpSubtotal), rpMax = sum((l) => l._rpSubtotalMax ?? l._rpSubtotal);
  const redMin = sum((l) => l._allocationCap), redMax = sum((l) => l._maxRedemptionMax ?? l._allocationCap);
  const walletKnown = walletAvailability === WALLET.AVAILABLE && priced.length > 0;
  const coins = walletKnown ? sum((l) => BigInt(l.applicableCoins || 0)) : null;
  const pickupStatus = !pickupRequested ? "NOT_REQUESTED" : pickupFee === null ? "PENDING" : "INCLUDED";
  const fee = pickupStatus === "NOT_REQUESTED" ? 0n : pickupFee === null ? null : M.paise(String(pickupFee));
  const feeOrZero = fee ?? 0n;
  const payMin = coins === null ? null : rpMin - coins * 100n + feeOrZero;
  const upperCoins = walletKnown ? sum(l => BigInt(l.applicableCoinsMax ?? l.applicableCoins)) : null;
  const payMax = upperCoins === null ? null : rpMax - upperCoins * 100n + feeOrZero;
  const notes = [];
  if (unpricedItems) notes.push(`${unpricedItems} item(s) are priced on enquiry and are not included.`);
  if (pickupStatus === "PENDING") notes.push("Pickup & delivery fee is not confirmed yet and is not included.");
  if (hasRange) notes.push("Some services are priced as a range; the final amount is confirmed after inspection.");
  if (priced.some((l) => l.requiresInspection && l.pricingType !== "RANGE")) notes.push("Some prices are estimates; the final quote is given after inspection.");
  if (priced.length && !walletKnown) notes.push(walletAvailability === WALLET.UNAVAILABLE ? "Reward balance could not be checked; amounts after redemption are not shown." : "Sign in to see how many reward coins apply.");

  const point = (min, max) => (!priced.length || hasRange || min === null ? null : rupees(min));
  return {
    currency: "INR",
    standardSubtotal: point(stdMin, stdMax),
    rpSubtotal: point(rpMin, rpMax),
    directSavings: !priced.length || hasRange || stdMin === null ? null : rupees(stdMin - rpMin),
    maxRedemption: !priced.length || hasRange ? null : Number(redMin),
    applicableCoins: coins === null ? null : Number(coins),
    applicableRedemptionAmount: coins === null ? null : Number(coins),
    pickupFee: rupees(fee),
    pickupFeeStatus: pickupStatus,
    estimatedEmployeePayable: !priced.length || hasRange ? null : rupees(payMin),
    employeePayableAtMaxRedemption: !priced.length || hasRange ? null : rupees(rpMin - redMin * 100n + feeOrZero),
    totalEstimatedSavings: !priced.length || hasRange || stdMin === null || coins === null ? null : rupees(stdMin - rpMin + coins * 100n),
    totalPotentialSavings: !priced.length || hasRange || stdMin === null ? null : rupees(stdMin - rpMin + redMin * 100n),
    range: hasRange ? {
      applicableCoinsMin: upperCoins === null ? null : Number(coins), applicableCoinsMax: upperCoins === null ? null : Number(upperCoins),
      standardSubtotalMin: rupees(stdMin), standardSubtotalMax: rupees(stdMax),
      rpSubtotalMin: rupees(rpMin), rpSubtotalMax: rupees(rpMax),
      maxRedemptionMin: Number(redMin), maxRedemptionMax: Number(redMax),
      estimatedEmployeePayableMin: rupees(payMin), estimatedEmployeePayableMax: rupees(payMax),
    } : null,
    pricedItemCount: priced.length,
    unpricedItemCount: unpricedItems,
    requiresInspection: priced.some((l) => l.requiresInspection),
    isComplete: walletKnown && unpricedItems === 0 && pickupStatus !== "PENDING" && priced.length > 0,
    completenessNotes: notes,
    walletAvailability,
    isEstimate: true,
    coinsDeducted: false,
  };
}

module.exports = {
  PRICING_TYPES, PRICE_ROLES, UNITS, RP_MODES, WALLET,
  basisPoints, discountedRupees, deriveRp, maxRedemptionCoins, priceLine, applyWallet, publicLine,
  catalogueOption, summarise, enquiryOnly, displayText, toPaise, rupees,
};
