// Customer-specific pricing for Cart and Review & Pay, computed by the same functions that
// Place Order uses (allocateRedeemedCoins + finalizeLines + pricingSummary). Nothing here is a
// separate calculation: it re-runs the checkout quote on a copy of the lines with
//   (a) no coins          -> payable before RP redemption
//   (b) the most coins this customer can actually use (eligibility x wallet balance)
// and reports the difference as the RP benefit. While the wallet capability is disabled no RP
// price is returned (rp_available=false), only the configured coin values.
const M = require('./serviceMoney');
const { allocateRedeemedCoins } = require('./serviceRewards');
const { finalizeLines, pricingSummary, buildBill } = require('./checkoutPricing');
const { priceVariants } = require('./catalogPricing');

const money = value => M.decimal(M.paise(String(Number(value || 0).toFixed(2))));

function quoteWith(items, coins, balance) {
  const copy = structuredClone(items);
  const allocation = allocateRedeemedCoins(copy, coins, balance);
  allocation.items.forEach((quoted, index) => { copy[index].redeem_coins = quoted.redeem_coins; copy[index].final_price = quoted.final_price; });
  finalizeLines(copy);
  return { payable: money(pricingSummary(copy).payable_total), coins: allocation.redeem_coins };
}

/** Summary block: what this customer pays without coins and with the maximum usable coins. */
function customerRp(items, walletBalance, capability) {
  const lines = items.filter(item => !item.unavailable);
  const configuredCoins = lines.reduce((sum, item) => sum + Number(item.rewards?.max_redeem_coins || 0), 0);
  const base = quoteWith(lines, 0, 0);
  const out = {
    payable_without_redemption: base.payable,
    wallet_coins: Number(walletBalance) || 0,
    configured_rp_redeem_coins: configuredCoins,
  };
  if (!capability.redemption_enabled || configuredCoins <= 0) {
    return { ...out, rp_available: false, rp_price: null, rp_redeem_coins: 0, rp_benefit: '0.00',
      rp_unavailable_reason: !capability.redemption_enabled ? capability.unavailable_reason : 'Reward points cannot be used for these services.' };
  }
  const best = quoteWith(lines, Math.min(configuredCoins, out.wallet_coins), out.wallet_coins);
  if (best.coins <= 0) {
    return { ...out, rp_available: false, rp_price: null, rp_redeem_coins: 0, rp_benefit: '0.00', rp_unavailable_reason: 'Not enough reward points in your wallet.' };
  }
  return { ...out, rp_available: true, rp_price: best.payable, rp_redeem_coins: best.coins,
    rp_benefit: M.decimal(M.paise(base.payable) - M.paise(best.payable)), rp_unavailable_reason: null,
    rp_limited_by_wallet: best.coins < configuredCoins };
}

/**
 * Cart bill before any coins are applied (same finalisation as Place Order, on a copy). Earn
 * coins are shown only while service earning is actually enabled, as at checkout.
 */
function customerBill(items, capability = null) {
  const copy = structuredClone(items.filter(item => !item.unavailable)).map(item => ({ ...item, redeem_coins: 0 }));
  finalizeLines(copy);
  const bill = buildBill(copy);
  const earning = Boolean(capability?.earning_enabled);
  return { ...bill, totals: { ...bill.totals, earn_coins: earning ? bill.totals.earn_coins_configured : 0 }, earning_enabled: earning, redemption_enabled: Boolean(capability?.redemption_enabled) };
}

/**
 * Attaches the catalogue customer_pricing to standalone lines (bundle lines are priced by the
 * bundle) and flags whether the line amount equals the catalogue payable.
 */
async function attachLineCatalogPricing(items, conn, wallet) {
  const standalone = items.filter(item => item && !item.bundle_id && item.variant_id);
  const prices = await priceVariants(standalone.map(item => item.variant_id), conn, { wallet });
  for (const item of standalone) {
    const pricing = prices.get(Number(item.variant_id));
    if (!pricing) continue;
    item.customer_pricing = pricing;
    item.price_matches_catalogue = pricing.payable != null && M.paise(pricing.payable) === M.paise(money(item.price));
  }
  return items;
}

module.exports = { customerRp, customerBill, attachLineCatalogPricing };
