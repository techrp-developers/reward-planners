const db = require("../../../../config/database");
const CartModel = require("../models/serviceCartModel");
const { getBestServiceOffer, getBestBundleOffer } = require("../utils/serviceOffers");
const { priceStandaloneLines, bundleIndividualPrices } = require("../utils/checkoutPricing");
const { liveServiceSql } = require("../utils/serviceMasterSchema");
const { walletCapability } = require("../utils/serviceReadinessSchema");
const { getWalletBalance } = require("../../../../services/rewards/serviceWalletService");
const { customerRp, customerBill, attachLineCatalogPricing } = require("../utils/customerCheckoutPricing");

class ServiceCartController {
  async addToCart(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { service_id, variant_id } = req.body;

      if (!service_id || !variant_id) {
        return res.status(400).json({
          success: false,
          message: "service_id and variant_id required",
        });
      }

      // get variant price (only live services can be added)
      const [[variant]] = await db.execute(
        `SELECT v.price, s.name AS service_name FROM service_variants v
         JOIN services s ON s.id = v.service_id
         WHERE v.id = ? AND v.service_id = ? AND v.status = 1 AND ${await liveServiceSql(db, "s")}`,
        [variant_id, service_id],
      );

      if (!variant) {
        return res.status(404).json({
          success: false,
          message: "Variant not found",
        });
      }

      // The cart re-prices live; this records the offer in effect when added.
      const offer = await getBestServiceOffer(variant_id);
      // Fixed-price (GST) services record the customer-facing payable amount;
      // enquiry-only services are refused here.
      const line = { variant_id, service_name: variant.service_name, offer_fee: offer ? offer.price : null, price: offer ? offer.price : variant.price };
      await priceStandaloneLines([line], db);

      const cart = await CartModel.getOrCreateCart(userId);

      await CartModel.addItem(cart.id, {
        service_id,
        variant_id,
        price: line.price,
        promotional_content_id: offer ? offer.contentId : null,
      });

      // -------------------------------
      // SERVICE BUNDLE UPSELL PUSH
      // -------------------------------
      try {
        const [bundleInfo] = await db.execute(
          `
          SELECT sbi.bundle_id, sb.name AS bundle_name, sbi2.service_id AS related_service_id, s2.name AS related_service_name
          FROM service_bundle_items sbi
          JOIN service_bundles sb ON sbi.bundle_id = sb.id
          JOIN service_bundle_items sbi2 ON sbi.bundle_id = sbi2.bundle_id
          JOIN services s2 ON sbi2.service_id = s2.id
          WHERE sbi.service_id = ? AND sbi2.service_id != ?
          LIMIT 1
          `,
          [service_id, service_id]
        );

        if (bundleInfo && bundleInfo.length > 0) {
          const upsell = bundleInfo[0];
          // Check if user already has the related service in service_cart_items
          const [[alreadyInCart]] = await db.execute(
            `SELECT id FROM service_cart_items WHERE cart_id = ? AND service_id = ? LIMIT 1`,
            [cart.id, upsell.related_service_id]
          );

          if (!alreadyInCart) {
            const { notifyUser } = require("../../../common/utils/notification");
            notifyUser({
              userId,
              module: "service",
              type: "service_bundle_upsell",
              title: "Get the complete package! 📦",
              message: `Save by adding ${upsell.related_service_name} to complete your ${upsell.bundle_name} pack!`,
              icon: "gift",
              reference_type: "service_bundle",
              reference_id: String(upsell.bundle_id),
              action_url: "/services",
            }, "service bundle upsell notification");
          }
        }
      } catch (upsellErr) {
        console.error("Bundle upsell check failed:", upsellErr.message);
      }

      res.json({
        success: true,
        message: "Added to cart",
      });
    } catch (err) {
      res.status(err.status || 500).json({ success: false, code: err.code, message: err.message });
    }
  }

  // add bundle items to cart
  async addBundleToCart(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { bundleId } = req.params;
      const { selected_items } = req.body || {};

      if (!bundleId) {
        return res.status(400).json({
          success: false,
          message: "bundleId required",
        });
      }

      // get bundle
      const [[bundle]] = await db.execute(
        `SELECT type FROM service_bundles WHERE id = ?`,
        [bundleId],
      );

      if (!bundle) {
        return res.status(404).json({
          success: false,
          message: "Bundle not found",
        });
      }

      // get cart
      const cart = await CartModel.getOrCreateCart(userId);

      // remove duplicate bundle if present
      await db.execute(
        `DELETE FROM service_cart_items 
       WHERE cart_id = ? AND bundle_id = ?`,
        [cart.id, bundleId],
      );

      // get bundle items
      const [items] = await db.execute(
        `SELECT 
            bi.id,
            bi.service_id,
            bi.variant_id,
            bi.price AS bundle_price,
            bi.is_required,

            sv.price AS individual_price

          FROM service_bundle_items bi
          JOIN service_variants sv ON sv.id = bi.variant_id
            AND sv.service_id = bi.service_id

          WHERE bi.bundle_id = ?`,
        [bundleId],
      );

      if (!items.length) {
        return res.status(400).json({
          success: false,
          message: "No items found in bundle",
        });
      }

      await bundleIndividualPrices(items, db);
      const hasOptional = items.some((i) => i.is_required === 0);

      if (
        bundle.type === "custom" &&
        hasOptional &&
        (!selected_items || selected_items.length === 0)
      ) {
        return res.status(400).json({
          success: false,
          message: "Please select at least one service",
        });
      }

      const selectedSet = new Set(selected_items || []);
      const insertedItems = [];
      // The cart re-checks bundle offers live; this records the one in effect.
      const bundleOffer = await getBestBundleOffer(
        bundleId,
        items.reduce((sum, item) => sum + Number(item.bundle_price), 0),
      );

      for (let item of items) {
        //  if custom bundle → apply selection
        if (bundle.type === "custom") {
          if (item.is_required === 0 && !selectedSet.has(item.id)) {
            continue;
          }
        }

        let finalPrice =
          bundle.type === "fixed"
            ? Number(item.bundle_price)
            : Number(item.individual_price);

        // add to cart
        await CartModel.addItem(cart.id, {
          service_id: item.service_id,
          variant_id: item.variant_id,
          price: finalPrice,
          bundle_id: bundleId,
          promotional_content_id: bundleOffer ? bundleOffer.contentId : null,
        });

        insertedItems.push(item.id);
      }

      res.json({
        success: true,
        message: "Bundle added to cart",
        data: {
          added_items: insertedItems,
        },
      });
    } catch (err) {
      res.status(err.status || 500).json({
        success: false,
        code: err.code,
        message: err.message,
      });
    }
  }

  //   Get cart items for user
  async getCart(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const cart = await CartModel.getOrCreateCart(userId);

      const cartData = await CartModel.getCart(cart.id);

      const total =
        cartData.individual_items.reduce((s, i) => s + Number(i.price), 0) +
        cartData.bundles.reduce((s, b) => s + Number(b.bundle_total), 0);

      // Catalogue pricing per line and this customer's wallet eligibility (no coins applied).
      const lines = [...cartData.individual_items, ...cartData.bundles.flatMap((b) => b.items || [])];
      const capability = await walletCapability(db);
      await attachLineCatalogPricing(lines, db, capability);
      const walletBalance = await getWalletBalance(db, userId);
      const pricing = customerRp(lines, walletBalance, capability);

      res.json({
        success: true,
        data: {
          ...cartData,
          total,
          pricing,
          bill: customerBill(lines),
          wallet_capabilities: { settlement_enabled: capability.settlement_enabled, redemption_enabled: capability.redemption_enabled, earning_enabled: capability.earning_enabled, unavailable_reason: capability.unavailable_reason },
        },
      });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  }

  async removeItem(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { id } = req.params;

      const cart = await CartModel.getOrCreateCart(userId);

      if (!cart) {
        return res.status(404).json({
          success: false,
          message: "Cart not found",
        });
      }

      const removed = await CartModel.removeItem(id, cart.id);

      if (!removed) {
        return res.status(404).json({
          success: false,
          message: "Item not found in user's cart",
        });
      }

      res.json({
        success: true,
        message: "Item removed",
      });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  }

  // remove bundle item
  async removeBundle(req, res) {
    try {
      const userId = req.user?.user_id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { bundleId } = req.params;

      if (!bundleId) {
        return res.status(400).json({
          success: false,
          message: "bundleId required",
        });
      }

      const cart = await CartModel.getOrCreateCart(userId);

      await CartModel.removeBundle(cart.id, bundleId);

      res.json({
        success: true,
        message: "Bundle removed",
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async clearCart(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const cart = await CartModel.getOrCreateCart(userId);

      await CartModel.clearCart(cart.id);

      res.json({
        success: true,
        message: "Cart cleared",
      });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  }
}

module.exports = new ServiceCartController();
