const db = require("../../../../config/database");
const CartModel = require("../models/serviceCartModel");
const ServiceOrderModel = require("../models/serviceOrderModel");
const crypto = require("crypto");
const ServiceMoney=require("../utils/serviceMoney");
const { parseCartItemIds } = require("../../../ecommerce/v1/utils/cartSelection");
const {lockCheckoutAddress,lockCheckoutVariant,lockCheckoutBundle}=require('../utils/checkoutGuards');
const { liveServiceSql } = require("../utils/serviceMasterSchema");
const { allocateRedeemedCoins } = require("../utils/serviceRewards");
const {
  getBestServiceOffer,
  serviceOfferRewards,
  getBestBundleOffer,
  splitBundleOffer,
} = require("../utils/serviceOffers");
const {
  getWalletBalance,
  reserveServiceCoins,
} = require("../../../../services/rewards/serviceWalletService");
const {
  priceStandaloneLines,
  bundleIndividualPrices,
  finalizeLines,
  pricingSummary,
  supplyStates,
  orderSnapshot,
  assertExpectedPayable,
} = require("../utils/checkoutPricing");
const { createServiceBookingModel } = require("../models/serviceBookingModel");
const { activeDocumentsSql, walletCapability } = require("../utils/serviceReadinessSchema");
const { customerRp, attachLineCatalogPricing } = require("../utils/customerCheckoutPricing");
const Booking = createServiceBookingModel(db);

// Booking details per checkout line (see docs/service-booking-flow-integration.md).
const cartLines = (items) => items.map((item) => ({ service_id: item.service_id, variant_id: item.variant_id, cart_item_id: item.id, service_name: item.service_name }));
const bookingRefs = (source) => source?.booking_refs ?? source?.booking_ref;
const publicBooking = (state) => ({
  available: state.available !== false,
  enforced: state.enforced,
  ready: state.ready,
  required_address_type: state.address_requirement,
  items: state.items,
});

function checkoutError(res, err) {
  res.status(err.status || 500).json({
    success: false,
    code: err.code,
    message: err.message,
    ...(err.code === "SERVICE_PRICE_CHANGED" ? { data: { payable: err.payable } } : {}),
    ...(err.items ? { data: { items: err.items } } : {}),
  });
}

// helper function
const CDN_BASE_URL = "https://cdn.rewardplanners.com";
function getPublicUrl(path) {
  if (!path) return null;
  return `${CDN_BASE_URL}/${path}`;
}

// cart_item_ids → null (whole cart) or a validated list; bad input is a 400
function parseCartSelection(value) {
  try {
    return parseCartItemIds(value);
  } catch {
    throw Object.assign(new Error("Invalid cart_item_ids"), { status: 400 });
  }
}

function parseSelectedItemIds(selectedItems) {
  if (!selectedItems) return [];

  const values = Array.isArray(selectedItems) ? selectedItems : [selectedItems];

  return values
    .flatMap((value) => {
      if (typeof value === "number") return [value];
      if (typeof value !== "string") return [];

      const trimmed = value.trim();

      if (!trimmed) return [];

      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed;
      } catch (err) {
        // Fall through to comma-separated parsing.
      }

      return trimmed.split(",");
    })
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0);
}

//calculate summary utility function
function calculateSummary({ bundles = [], individual_items = [] }) {
  // 1 Individual items total
  const individual_total=Number(ServiceMoney.sum(individual_items.map(item=>ServiceMoney.line(item.price,item.quantity||1))));
  const bundle_total=Number(ServiceMoney.sum(bundles.map(bundle=>bundle.bundle_total)));
  const item_total=Number(ServiceMoney.sum([individual_total,bundle_total]));

  // 4 Other fields (same as before)
  const discount = 0;
  const reward_discount = 0;
  const delivery_fee = 0;
  const handling_fee = 0;

  const total =
    item_total - discount - reward_discount + delivery_fee + handling_fee;
  const allItems = [...individual_items, ...bundles.flatMap((b) => b.items)];
  const earn_coins = allItems.reduce(
    (sum, item) => sum + Number(item.rewards?.earn_coins || 0),
    0,
  );
  const max_redeem_coins = allItems.reduce(
    (sum, item) => sum + Number(item.rewards?.max_redeem_coins || 0),
    0,
  );

  return {
    item_total,
    discount,
    reward_discount,
    delivery_fee,
    handling_fee,
    total,
    earn_coins,
    max_redeem_coins,

    //  extra clarity (optional but useful)
    breakdown: {
      individual_total,
      bundle_total,
    },
  };
}

/** Optional address for the GST split in previews (owned by the customer; ignored otherwise). */
const addressOf = req => (/^\d+$/.test(String(req.query?.address_id || '')) ? Number(req.query.address_id) : null);

/** Place Order: coins are refused (503 SERVICE_SETTLEMENT_DISABLED) unless the wallet capability is enabled. */
async function assertRedemptionAllowed(conn, requestedCoins) {
  if (!(Math.floor(Number(requestedCoins || 0)) > 0)) return;
  const { assertServiceSettlementReady } = require("../../../../services/rewards/serviceLedger");
  await assertServiceSettlementReady(conn);
}

async function applyRedemptionPreview(userId, items, requestedCoins, summary, { addressId = null } = {}) {
  const walletBalance = await getWalletBalance(db, userId);
  // Only what the wallet can actually do is quoted: while service settlement is disabled the
  // preview never applies coins (Place Order would refuse them) and never promises earnings.
  const capability = await walletCapability(db);
  // Customer-specific RP quote (same allocation and finalisation as Place Order, on a copy).
  const rp = customerRp(items, walletBalance, capability);
  await attachLineCatalogPricing(items, db, capability);
  const requested = capability.redemption_enabled ? requestedCoins : 0;
  const redemption = allocateRedeemedCoins(items, requested, walletBalance);
  redemption.items.forEach((quoted, index) => {
    items[index].redeem_coins = quoted.redeem_coins;
    items[index].final_price = quoted.final_price;
  });
  // GST-priced lines are re-quoted with their coins (redemption lowers taxable value).
  finalizeLines(items);
  // GST split (CGST+SGST or IGST) only when the customer's address and the supplier state are known.
  const [[ownAddress]] = addressId ? await db.execute('SELECT address_id FROM customer_addresses WHERE address_id=? AND user_id=?', [addressId, userId]) : [[null]];
  const states = ownAddress ? await supplyStates(db, addressId) : null;
  const pricing = pricingSummary(items, states);
  const configuredEarn = Number(summary.earn_coins || 0), configuredRedeem = Number(summary.max_redeem_coins || 0);
  const maxRedeem = capability.redemption_enabled ? Math.min(configuredRedeem, Math.max(0, Math.floor(Number(walletBalance) || 0))) : 0;
  return {
    ...summary,
    configured_earn_coins: configuredEarn,
    configured_max_redeem_coins: configuredRedeem,
    earn_coins: capability.earning_enabled ? configuredEarn : 0,
    max_redeem_coins: capability.redemption_enabled ? configuredRedeem : 0,
    wallet_capabilities: {
      settlement_enabled: capability.settlement_enabled,
      redemption_enabled: capability.redemption_enabled,
      earning_enabled: capability.earning_enabled,
      unavailable_reason: capability.unavailable_reason,
      available_coins: Number(walletBalance) || 0,
      max_redeem_coins: maxRedeem,
      applied_redeem_coins: redemption.redeem_coins,
      earn_coins: capability.earning_enabled ? configuredEarn : 0,
    },
    rp,
    wallet_balance: walletBalance,
    requested_redeem_coins: Number(requestedCoins || 0) && !capability.redemption_enabled ? Math.max(0, Math.floor(Number(requestedCoins) || 0)) : redemption.requested_coins,
    redemption_refused_reason: Number(requestedCoins || 0) > 0 && !capability.redemption_enabled ? capability.unavailable_reason : null,
    redeem_coins: redemption.redeem_coins,
    reward_discount: redemption.redeem_coins,
    total: pricing.payable_total,
    final_payable_amount: pricing.payable_total,
    tax_breakdown: pricing.tax_breakdown,
    has_additional_fees: pricing.has_additional_fees,
    additional_fee_notices: pricing.additional_fee_notices,
    bill: { ...pricing.bill, totals: { ...pricing.bill.totals, earn_coins: capability.earning_enabled ? configuredEarn : 0 }, earning_enabled: capability.earning_enabled, redemption_enabled: capability.redemption_enabled },
  };
}

/** Assigns allocated coins, re-quotes lines and checks the customer-accepted total. */
async function finalizeCheckout(conn, items, allocations, addressId, expectedPayable) {
  items.forEach((item, index) => { item.redeem_coins = allocations[index].redeem_coins; });
  finalizeLines(items);
  assertExpectedPayable(expectedPayable, pricingSummary(items).payable_total);
  return supplyStates(conn, addressId);
}

// The cheapest live banner offer replaces the full-bundle price only (fixed
// bundles, or custom bundles with every item selected). Returns the split, or null.
async function resolveBundleOffer(bundleId, bundleType, isFullBundleSelected, items, conn = db) {
  if (bundleType !== "fixed" && !isFullBundleSelected) return null;
  const prices = items.map((item) => Number(item.bundle_price));
  const bundleTotal = ServiceMoney.sum(prices);
  const offer = await getBestBundleOffer(bundleId, bundleTotal, conn);
  if (!offer) return null;
  const parts = splitBundleOffer(prices, offer.total);
  return {
    contentId: offer.contentId,
    total: offer.total,
    prices: new Map(items.map((item, index) => [Number(item.id), parts[index]])),
  };
}

class ServiceCheckoutController {
  // checkout from cart
  async addToCheckout(req, res) {
    let conn;

    try {
      const userId = req.user?.user_id;
      const addressId = req.body?.address_id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      if (!addressId) {
        return res.status(400).json({
          success: false,
          message: "Address is required",
        });
      }

      const cartItemIds = parseCartSelection(req.body?.cart_item_ids);
      const cart = await CartModel.getOrCreateCart(userId);

      // Priced inside the transaction so an offer ending mid-checkout charges
      // the normal price rather than a stale cart price.
      conn = await db.getConnection();
      await conn.beginTransaction();
      await lockCheckoutAddress(conn,addressId,userId);
      // Lock the cart before reading its items so two concurrent checkout requests
      // cannot both consume the same pre-clear snapshot.
      await conn.execute('SELECT id FROM service_cart WHERE id=? AND user_id=? FOR UPDATE',[cart.id,userId]);
      const cartData = await CartModel.getCart(cart.id, conn, cartItemIds);
      for (const bundle of cartData.bundles || []) await lockCheckoutBundle(conn,bundle.bundle_id);
      for(const item of [...(cartData.individual_items||[]),...(cartData.bundles||[]).flatMap(bundle=>bundle.items)])await lockCheckoutVariant(conn,item.service_id,item.variant_id);

      const { bundles = [], individual_items = [] } = cartData;

      if (!bundles.length && !individual_items.length) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: "Cart is empty",
        });
      }

      const createdOrders = [];
      const parentOrderId = crypto.randomUUID();
      const checkoutItems = [
        ...individual_items,
        ...bundles.flatMap((bundle) => bundle.items),
      ];
      const unavailable = checkoutItems.find((item) => item.unavailable);
      if (unavailable) {
        await conn.rollback();
        return res.status(409).json({
          success: false,
          code: "SERVICE_ENQUIRY_ONLY",
          message: `${unavailable.service_name}: ${unavailable.unavailable_reason}`,
        });
      }
      // Booking details are re-validated against the current form, variant and availability.
      const cartBookingLines = cartLines(checkoutItems);
      const bookingState = await Booking.forCheckout(conn, userId, cartBookingLines, { refs: bookingRefs(req.body) });
      Booking.assertCheckoutReady(bookingState);
      const placed = [];
      await assertRedemptionAllowed(conn, req.body?.redeem_coins);
      const walletBalance = await getWalletBalance(conn, userId, true);
      const redemption = allocateRedeemedCoins(
        checkoutItems,
        req.body?.redeem_coins,
        walletBalance,
      );
      const states = await finalizeCheckout(conn, checkoutItems, redemption.items, addressId, req.body?.expected_payable);
      let allocationIndex = 0;

      //  1. Handle individual items
      for (let item of individual_items) {
        const allocation = redemption.items[allocationIndex++];
        const order = await ServiceOrderModel.create({
          user_id: userId,
          addressId,
          service_id: item.service_id,
          variant_id: item.variant_id,
          enquiry_id: null,
          price: item.price,
          original_price: item.regular_price,
          parent_order_id: parentOrderId,
          bundle_id: null,
          promotional_content_id: item.promotional_content_id || null,
          flash_sale_campaign_id: item.flash_sale_campaign_id || null,
          status: "pending_payment",
          reward_coins_earned: Number(item.rewards?.earn_coins || 0),
          reward_coins_used: allocation.redeem_coins,
          pricing_snapshot_columns: await orderSnapshot(conn, item, states),
        }, conn);

        createdOrders.push(order);
        placed.push({ order, line: cartLines([item])[0] });
      }

      //  2. Handle bundles
      for (let bundle of bundles) {
        for (let item of bundle.items) {
          const allocation = redemption.items[allocationIndex++];
          const order = await ServiceOrderModel.create({
            user_id: userId,
            addressId,
            service_id: item.service_id,
            variant_id: item.variant_id,
            enquiry_id: null,
            price: item.price,
            original_price: item.regular_price,
            parent_order_id: parentOrderId,
            bundle_id: bundle.bundle_id,
            promotional_content_id: item.promotional_content_id || null,
            status: "pending_payment",
            reward_coins_earned: Number(item.rewards?.earn_coins || 0),
            reward_coins_used: allocation.redeem_coins,
            pricing_snapshot_columns: await orderSnapshot(conn, item, states),
          }, conn);

          createdOrders.push(order);
          placed.push({ order, line: cartLines([item])[0] });
        }
      }

      await Booking.snapshotOrders(conn, { userId, parentOrderId, placed, booking: bookingState });

      await reserveServiceCoins(conn, {
        parentOrderId,
        userId,
        coins: redemption.redeem_coins,
      });

      //3. clear cart (only the purchased lines when a selection was sent)
      if (cartItemIds) {
        await CartModel.removeItems(cart.id, checkoutItems.map((item) => item.id), conn);
      } else {
        await CartModel.clearCart(cart.id, conn);
      }

      await conn.commit();

      res.json({
        success: true,
        message: "Orders created successfully",
        data: {
          orders: createdOrders,
          parent_order_id: parentOrderId,
          final_payable_amount: pricingSummary(checkoutItems).payable_total,
          rewards: {
            earn_coins: createdOrders.reduce((sum, order) => sum + order.reward_coins_earned, 0),
            redeem_coins: redemption.redeem_coins,
            wallet_balance_after: walletBalance - redemption.redeem_coins,
          },
        },
      });
    } catch (err) {
      if (conn) {
        await conn.rollback();
      }

      console.log(err);
      checkoutError(res, err);
    } finally {
      if (conn) {
        conn.release();
      }
    }
  }

  // buy now
  async buyNow(req, res) {
    let conn;
    try {
      const userId = req.user?.user_id;
      // const userId=1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { service_id, variant_id } = req.body;
      const addressId = req.body?.address_id;

      if (!service_id || !variant_id) {
        return res.status(400).json({
          success: false,
          message: "service_id and variant_id required",
        });
      }

      if (!addressId) {
        return res.status(400).json({
          success: false,
          message: "Address is required",
        });
      }

      // get price from variant
      conn = await db.getConnection();
      await conn.beginTransaction();
      await lockCheckoutAddress(conn,addressId,userId);
      const variant=await lockCheckoutVariant(conn,service_id,variant_id);

      if (!variant) {
        return res.status(404).json({
          success: false,
          message: "Variant not found",
        });
      }

      const buyNowLine = { service_id: Number(service_id), variant_id: Number(variant_id), service_name: variant.service_name };
      const bookingState = await Booking.forCheckout(conn, userId, [buyNowLine], { refs: bookingRefs(req.body) });
      Booking.assertCheckoutReady(bookingState);
      const parentOrderId = crypto.randomUUID();
      // Resolved inside the transaction so an offer that ends mid-checkout
      // charges the normal price rather than a stale preview price.
      const offer = await getBestServiceOffer(variant_id, conn);
      const offerPrice = offer ? offer.price : null;
      const rewardItem = {
        variant_id,
        service_name: variant.service_name,
        offer_fee: offerPrice,
        price: offerPrice ?? Number(variant.price),
        regular_price: Number(variant.price),
        quantity: 1,
      };
      rewardItem.rewards = serviceOfferRewards(rewardItem.price, variant, offerPrice !== null);
      await priceStandaloneLines([rewardItem], conn);
      const rewards = rewardItem.rewards;
      await assertRedemptionAllowed(conn, req.body?.redeem_coins);
      const walletBalance = await getWalletBalance(conn, userId, true);
      const redemption = allocateRedeemedCoins(
        [rewardItem],
        req.body?.redeem_coins,
        walletBalance,
      );
      const states = await finalizeCheckout(conn, [rewardItem], redemption.items, addressId, req.body?.expected_payable);

      // create single order
      const order = await ServiceOrderModel.create({
        user_id: userId,
        addressId,
        service_id,
        variant_id,
        enquiry_id: null,
        price: rewardItem.price,
        original_price: rewardItem.regular_price,
        parent_order_id: parentOrderId,
        bundle_id: null,
        promotional_content_id: offer ? offer.contentId : null,
        flash_sale_campaign_id: offer ? offer.campaignId : null,
        status: "pending_payment",
        reward_coins_earned: rewards.earn_coins,
        reward_coins_used: redemption.redeem_coins,
        pricing_snapshot_columns: await orderSnapshot(conn, rewardItem, states),
      }, conn);
      await Booking.snapshotOrders(conn, { userId, parentOrderId, placed: [{ order, line: buyNowLine }], booking: bookingState });
      await reserveServiceCoins(conn, {
        parentOrderId,
        userId,
        coins: redemption.redeem_coins,
      });
      await conn.commit();

      res.json({
        success: true,
        message: "Order created successfully",
        data: {
          orders: [order],
          parent_order_id: parentOrderId,
          final_payable_amount: rewardItem.final_price,
          rewards: {
            earn_coins: rewards.earn_coins,
            redeem_coins: redemption.redeem_coins,
            wallet_balance_after: walletBalance - redemption.redeem_coins,
          },
        },
      });
    } catch (err) {
      if (conn) await conn.rollback();
      checkoutError(res, err);
    } finally {
      if (conn) conn.release();
    }
  }

  // buy now bundle
  async buyNowBundle(req, res) {
    let conn;

    try {
      const userId = req.user?.user_id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { bundle_id, selected_items } = req.body;
      const addressId = req.body?.address_id;

      if (!bundle_id) {
        return res.status(400).json({
          success: false,
          message: "bundle_id required",
        });
      }

      if (!addressId) {
        return res.status(400).json({
          success: false,
          message: "Address is required",
        });
      }

      // get bundle
      conn=await db.getConnection();await conn.beginTransaction();
      await lockCheckoutAddress(conn,addressId,userId);
      const bundle=await lockCheckoutBundle(conn,bundle_id);

      if (!bundle) {
        return res.status(404).json({
          success: false,
          message: "Bundle not found",
        });
      }

      // get bundle items
      const [items] = await conn.execute(
        `SELECT 
          bi.id,
          bi.service_id,
          bi.variant_id,
          bi.price AS bundle_price,
          bi.is_required,
          sv.price AS individual_price,
          sv.can_earn_reward,
          sv.earn_reward_type,
          sv.earn_reward_value,
          sv.max_earn_reward,
          sv.can_redeem_reward,
          sv.redemption_type,
          sv.redemption_value,
          sv.max_redemption_amount
        FROM service_bundle_items bi
        JOIN service_variants sv ON sv.id = bi.variant_id
          AND sv.service_id = bi.service_id
        WHERE bi.bundle_id = ?`,
        [bundle_id],
      );
      for(const item of items)await lockCheckoutVariant(conn,item.service_id,item.variant_id);
      // Bundle prices stay GST-inclusive; a fixed-price variant's partial-bundle fallback is its payable amount.
      await bundleIndividualPrices(items, conn);
      const states = await supplyStates(conn, addressId);

      if (!items.length) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: "No items found in bundle",
        });
      }

      const itemIds = new Set(items.map((i) => Number(i.id)));
      const selectedItemIds = parseSelectedItemIds(selected_items).filter((id) =>
        itemIds.has(id),
      );

      // 3 Required items
      const requiredItems = items
        .filter((i) => i.is_required === 1)
        .map((i) => Number(i.id));

      // 4 Selection set (required always included)
      const selectedSet = new Set([
        ...requiredItems,
        ...selectedItemIds,
      ]);

      // 5 validation
      const hasOptional = items.some((i) => i.is_required === 0);

      if (
        bundle.type === "custom" &&
        hasOptional &&
        selectedItemIds.length === 0
      ) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: "Please select at least one service",
        });
      }

      // 6 Detect full bundle selection
      const isFullBundleSelected = selectedSet.size === items.length;

      const parentOrderId = crypto.randomUUID();

      const createdOrders = [];
      const bundleLines = items
        .filter((item) => bundle.type !== "custom" || item.is_required !== 0 || selectedSet.has(item.id))
        .map((item) => ({ service_id: item.service_id, variant_id: item.variant_id, bundle_item_id: item.id }));
      const bookingState = await Booking.forCheckout(conn, userId, bundleLines, { refs: bookingRefs(req.body) });
      Booking.assertCheckoutReady(bookingState);
      const placed = [];

      const offer = await resolveBundleOffer(
        bundle_id, bundle.type, isFullBundleSelected, items, conn,
      );
      await assertRedemptionAllowed(conn, req.body?.redeem_coins);
      const walletBalance = await getWalletBalance(conn, userId, true);
      let redeemRemaining = Math.max(0, Math.floor(Number(req.body?.redeem_coins || 0)));
      let walletRemaining = walletBalance;
      let totalRedeemed = 0;
      const placedPrices = [];

      // 7 create orders
      for (let item of items) {
        // apply selection logic
        if (bundle.type === "custom") {
          if (item.is_required === 0 && !selectedSet.has(item.id)) {
            continue;
          }
        }

        let finalPrice;

        if (offer) {
          finalPrice = offer.prices.get(Number(item.id));
        } else if (bundle.type === "fixed") {
          finalPrice = Number(item.bundle_price);
        } else {
          finalPrice = isFullBundleSelected
            ? Number(item.bundle_price) //  apply discount
            : Number(item.individual_price); //  partial
        }

        const rewards = serviceOfferRewards(finalPrice, item, Boolean(offer));
        const redemption = allocateRedeemedCoins(
          [{ price: finalPrice, rewards }],
          redeemRemaining,
          walletRemaining,
        );
        const redeemed = redemption.redeem_coins;
        redeemRemaining -= redeemed;
        walletRemaining -= redeemed;
        totalRedeemed += redeemed;

        const order = await ServiceOrderModel.create({
          user_id: userId,
          addressId,
          service_id: item.service_id,
          variant_id: item.variant_id,
          enquiry_id: null,
          price: finalPrice,
          original_price: item.individual_price,
          parent_order_id: parentOrderId,
          bundle_id: bundle_id,
          promotional_content_id: offer ? offer.contentId : null,
          status: "pending_payment",
          reward_coins_earned: rewards.earn_coins,
          reward_coins_used: redeemed,
          pricing_snapshot_columns: await orderSnapshot(conn, finalizeLines([{ price: finalPrice, redeem_coins: redeemed }])[0], states),
        }, conn);
        placedPrices.push(finalPrice);

        createdOrders.push(order);
        placed.push({ order, line: { service_id: item.service_id, variant_id: item.variant_id, bundle_item_id: item.id } });
      }

      // Same price-change guard as cart and buy-now: payable = prices − redeemed coins.
      // One reward coin = ₹1 (service_orders.price − reward_coins_used = amount paid).
      assertExpectedPayable(req.body?.expected_payable, ServiceMoney.payable(ServiceMoney.sum(placedPrices), totalRedeemed));
      await Booking.snapshotOrders(conn, { userId, parentOrderId, placed, booking: bookingState });

      await reserveServiceCoins(conn, {
        parentOrderId,
        userId,
        coins: totalRedeemed,
      });

      await conn.commit();

      res.json({
        success: true,
        message: "Bundle order created",
        data: {
          orders: createdOrders,
          parent_order_id: parentOrderId,
          is_bundle_applied: bundle.type === "fixed" || isFullBundleSelected,
          is_offer: Boolean(offer),
          rewards: {
            earn_coins: createdOrders.reduce((sum, order) => sum + order.reward_coins_earned, 0),
            redeem_coins: totalRedeemed,
            wallet_balance_after: walletBalance - totalRedeemed,
          },
        },
      });
    } catch (err) {
      if (conn) {
        await conn.rollback();
      }

      checkoutError(res, err);
    } finally {
      if (conn) {
        conn.release();
      }
    }
  }

  // checkout preview for cart
  async getCheckoutPreview(req, res) {
    try {
      const userId = req.user?.user_id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const cartItemIds = parseCartSelection(req.query?.cart_item_ids);
      const cart = await CartModel.getOrCreateCart(userId);
      const cartData = await CartModel.getCart(cart.id, undefined, cartItemIds);

      const { bundles = [], individual_items = [] } = cartData;

      if (!bundles.length && !individual_items.length) {
        return res.status(400).json({
          success: false,
          message: "Cart is empty",
        });
      }

      let summary = calculateSummary(cartData);

      const all_items = [
        ...individual_items,
        ...bundles.flatMap((b) => b.items),
      ];
      summary = await applyRedemptionPreview(
        userId,
        all_items,
        req.query?.redeem_coins,
        summary, { addressId: addressOf(req) }
      );

      const booking = publicBooking(await Booking.forCheckout(db, userId, cartLines(all_items), { refs: bookingRefs(req.query) }));

      res.json({
        success: true,
        data: {
          type: "cart",
          bundles,
          individual_items,
          items: all_items,
          summary,
          booking,
        },
      });
    } catch (err) {
      console.log(err);
      checkoutError(res, err);
    }
  }

  async getBuyNowPreview(req, res) {
    try {
      const userId = req.user?.user_id;
      const { service_id, variant_id } = req.query;

      if (!service_id || !variant_id) {
        return res.status(400).json({
          success: false,
          message: "service_id and variant_id required",
        });
      }

      const [rows] = await db.execute(
        `
      SELECT 
        sv.id,
        sv.price,
        sv.variant_name,
        sv.title,
        sv.image_url,
        sv.can_earn_reward,
        sv.earn_reward_type,
        sv.earn_reward_value,
        sv.max_earn_reward,
        sv.can_redeem_reward,
        sv.redemption_type,
        sv.redemption_value,
        sv.max_redemption_amount,

        s.name AS service_name,

        sd.id AS document_id,
        sd.document_name,
        sd.is_mandatory

      FROM service_variants sv
      JOIN services s ON s.id = sv.service_id
      LEFT JOIN service_documents sd ON sd.service_id = s.id${await activeDocumentsSql(db, "sd")}

      WHERE sv.id = ? AND sv.service_id = ? AND sv.status = 1 AND ${await liveServiceSql(db, "s")}
      `,
        [variant_id, service_id],
      );

      if (!rows.length) {
        return res.status(404).json({
          success: false,
          message: "Variant not found",
        });
      }

      // base variant data
      const firstRow = rows[0];
      const offer = await getBestServiceOffer(variant_id);
      const offerPrice = offer ? offer.price : null;
      const price = offerPrice ?? parseFloat(firstRow.price);

      const documents = [];

      rows.forEach((row) => {
        if (row.document_id) {
          const exists = documents.find((d) => d.id === row.document_id);

          if (!exists) {
            documents.push({
              id: row.document_id,
              document_name: row.document_name,
              is_mandatory: row.is_mandatory,
            });
          }
        }
      });

      const items = [
        {
          service_id,
          variant_id,

          service_name: firstRow.service_name,
          variant_name: firstRow.variant_name,

          image_url: getPublicUrl(firstRow.image_url),
          title: firstRow.title,

          price,
          regular_price: parseFloat(firstRow.price),
          is_offer: offerPrice !== null,
          content_id: offer ? offer.contentId : null,
          quantity: 1,

          rewards: serviceOfferRewards(price, firstRow, offerPrice !== null),
          offer_fee: offerPrice,

          documents, // added here
        },
      ];
      await priceStandaloneLines(items, db);

      let summary = calculateSummary({
        bundles: [],
        individual_items: items,
      });
      summary = await applyRedemptionPreview(
        userId,
        items,
        req.query?.redeem_coins,
        summary, { addressId: addressOf(req) }
      );

      const booking = publicBooking(await Booking.forCheckout(db, userId, [{ service_id: Number(service_id), variant_id: Number(variant_id), service_name: firstRow.service_name }], { refs: bookingRefs(req.query) }));

      res.json({
        success: true,
        data: {
          type: "buy_now",
          items,
          summary,
          booking,
        },
      });
    } catch (err) {
      console.log(err);

      checkoutError(res, err);
    }
  }

  // bundle buy now preview
  async getBuyNowBundlePreview(req, res) {
    try {
      const userId = req.user?.user_id;
      const { bundle_id, selected_items } = req.query;

      if (!bundle_id) {
        return res.status(400).json({
          success: false,
          message: "bundle_id required",
        });
      }

      // 1 Get bundle
      const [[bundle]] = await db.execute(
        `SELECT id, name, type, banner_image FROM service_bundles WHERE id = ?`,
        [bundle_id],
      );

      if (!bundle) {
        return res.status(404).json({
          success: false,
          message: "Bundle not found",
        });
      }

      // 2 Get bundle items (+ both prices)
      const [items] = await db.execute(
        `SELECT 
          bi.id,
          bi.service_id,
          bi.variant_id,
          bi.price AS bundle_price,
          bi.is_required,

          s.name AS service_name,
          sv.variant_name,
          sv.title,
          sv.image_url,
          sv.price AS individual_price,
          sv.can_earn_reward,
          sv.earn_reward_type,
          sv.earn_reward_value,
          sv.max_earn_reward,
          sv.can_redeem_reward,
          sv.redemption_type,
          sv.redemption_value,
          sv.max_redemption_amount

        FROM service_bundle_items bi
        JOIN services s ON s.id = bi.service_id
        JOIN service_variants sv ON sv.id = bi.variant_id
          AND sv.service_id = bi.service_id

        WHERE bi.bundle_id = ?
        ORDER BY bi.sort_order`,
        [bundle_id],
      );

      if (!items.length) {
        return res.status(400).json({
          success: false,
          message: "No items found in bundle",
        });
      }
      await bundleIndividualPrices(items, db);

      const itemIds = new Set(items.map((i) => Number(i.id)));
      const selectedItemIds = parseSelectedItemIds(selected_items).filter((id) =>
        itemIds.has(id),
      );

      // 3 Prepare selection sets
      const requiredItems = items
        .filter((i) => i.is_required === 1)
        .map((i) => Number(i.id));

      const selectedSet = new Set([
        ...requiredItems,
        ...selectedItemIds,
      ]);

      // 4 Validate selection (only for custom bundles)
      const hasOptional = items.some((i) => i.is_required === 0);

      if (
        bundle.type === "custom" &&
        hasOptional &&
        selectedItemIds.length === 0
      ) {
        return res.status(400).json({
          success: false,
          message: "Please select at least one service",
        });
      }

      // 4 Detect full bundle selection
      const isFullBundleSelected = selectedSet.size === items.length;

      const offer = await resolveBundleOffer(
        bundle_id, bundle.type, isFullBundleSelected, items,
      );

      // 5 Build selected items
      const selectedItems = [];

      for (let item of items) {
        // apply custom selection
        if (bundle.type === "custom") {
          if (item.is_required === 0 && !selectedSet.has(item.id)) {
            continue;
          }
        }

        let finalPrice;

        if (offer) {
          finalPrice = offer.prices.get(Number(item.id));
        } else if (bundle.type === "fixed") {
          finalPrice = Number(item.bundle_price);
        } else {
          finalPrice = isFullBundleSelected
            ? Number(item.bundle_price) //  apply bundle pricing
            : Number(item.individual_price); //  partial → individual pricing
        }

        selectedItems.push({
          id: item.id,
          service_id: item.service_id,
          variant_id: item.variant_id,

          service_name: item.service_name,
          variant_name: item.variant_name,
          title: item.title,
          image_url: getPublicUrl(item.image_url),

          price: finalPrice,
          regular_bundle_price: Number(item.bundle_price),
          quantity: 1,
          rewards: serviceOfferRewards(finalPrice, item, Boolean(offer)),

          // helpful for UI
          is_required: item.is_required,
        });
      }

      // 5 Build bundle structure (same as cart)
      const bundleData = {
        bundle_id: bundle.id,
        bundle_name: bundle.name,
        bundle_image: getPublicUrl(bundle.banner_image),
        items: selectedItems,
        bundle_total: Number(ServiceMoney.sum(selectedItems.map(item=>item.price))),

        is_bundle_applied: bundle.type === "fixed" || isFullBundleSelected,
        is_offer: Boolean(offer),
        content_id: offer ? offer.contentId : null,
        regular_bundle_total: Number(ServiceMoney.sum(selectedItems.map(item=>item.regular_bundle_price))),
      };

      // 6 Summary (reuse your helper)
      let summary = calculateSummary({
        bundles: [bundleData],
        individual_items: [],
      });
      summary = await applyRedemptionPreview(
        userId,
        selectedItems,
        req.query?.redeem_coins,
        summary, { addressId: addressOf(req) }
      );

      const booking = publicBooking(await Booking.forCheckout(db, userId, selectedItems.map((item) => ({ service_id: item.service_id, variant_id: item.variant_id, bundle_item_id: item.id, service_name: item.service_name })), { refs: bookingRefs(req.query) }));

      res.json({
        success: true,
        data: {
          type: "buy_now_bundle",
          bundle: bundleData,
          summary,
          booking,
        },
      });
    } catch (err) {
      console.log(err);
      checkoutError(res, err);
    }
  }
}

module.exports = new ServiceCheckoutController();
