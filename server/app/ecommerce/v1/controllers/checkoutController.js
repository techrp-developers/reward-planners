const CheckoutModel = require("../models/checkoutModel");
const NotificationModel = require("../../../common/models/notificationModel");
const db = require("../../../../config/database");
const {
  DELIVERY_PREFERENCES,
} = require("../../../../services/courier/courierPolicy");
const { parseCartItemIds } = require("../utils/cartSelection");

const isValidDeliveryPreference = (value) =>
  value === undefined ||
  Object.values(DELIVERY_PREFERENCES).includes(value);

class CheckoutController {
  // checkout cart Items
  async checkoutCart(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      // Fetch company
      const [rows] = await db.execute(
        `SELECT company_id FROM customer WHERE user_id = ?`,
        [userId],
      );

      if (!rows.length) {
        throw new Error("CUSTOMER_NOT_FOUND");
      }

      const companyId = rows[0].company_id;

      if (!companyId) {
        return res.status(400).json({
          success: false,
          message: "company not found",
        });
      }

      const addressId = req.body?.address_id;
      const expectedTotal = req.body?.expected_total;
      const expectedRedeemable = req.body?.expected_redeemable ?? 0;
      const useRewards = req.body?.use_rewards ?? true;

      if (!addressId) {
        return res.status(400).json({
          success: false,
          message: "Address is required",
        });
      }

      const cartItemIds = parseCartItemIds(req.body?.cart_item_ids);

      const orderId = await CheckoutModel.checkoutCart(
        userId,
        companyId,
        addressId,
        useRewards,
        expectedTotal,
        expectedRedeemable,
        req.body?.delivery_preference,
        cartItemIds,
      );

      return res.json({
        success: true,
        message: "Order placed successfully",
        order_id: orderId,
      });
    } catch (error) {
      console.error("Checkout cart error:", error);

      if (error.message === "INVALID_CART_SELECTION") {
        return res
          .status(400)
          .json({ success: false, message: "Invalid cart_item_ids" });
      }

      if (error.message === "CART_EMPTY") {
        return res
          .status(400)
          .json({ success: false, message: "Cart is empty" });
      }

      if (error.message === "OUT_OF_STOCK") {
        return res.status(400).json({
          success: false,
          message: "One or more items are out of stock",
        });
      }

      if (error.message === "PRICE_MISMATCH") {
        return res.status(400).json({
          success: false,
          message: "Incorrect expected price",
        });
      }

      if (error.message === "INSUFFICIENT_REWARDS") {
        return res.status(400).json({
          success: false,
          message: "Not enough reward coins",
        });
      }

      if (
        ["WALLET_BALANCE_CHANGED", "CHECKOUT_CHANGED", "CART_SELECTION_CHANGED", "FLASH_SALE_LIMIT_EXCEEDED"].includes(error.message)
      ) {
        return res.status(409).json({
          success: false,
          message: "Checkout changed. Please review your cart and try again.",
        });
      }

      if (error.message === "INVALID_ADDRESS") {
        return res.status(400).json({
          success: false,
          message: "Invalid address",
        });
      }

      if (error.message === "NOT_SERVICEABLE") {
        return res.status(400).json({
          success: false,
          message: "Delivery not available for this address",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Checkout failed",
      });
    }
  }

  // checkout buy now Items
  async buyNow(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      // Fetch company
      const [rows] = await db.execute(
        `SELECT company_id FROM customer WHERE user_id = ?`,
        [userId],
      );

      if (!rows.length) {
        throw new Error("CUSTOMER_NOT_FOUND");
      }

      const companyId = rows[0].company_id;

      if (!companyId) {
        return res.status(400).json({
          success: false,
          message: "company not found",
        });
      }

      const {
        product_id,
        variant_id,
        quantity = 1,
        campaign_id = null,
        content_id = null,
        address_id,
        use_rewards = true,
        expected_total,
        expected_redeemable = 0,
        delivery_preference,
      } = req.body;

      if (!address_id) {
        return res.status(400).json({
          success: false,
          message: "Address is required",
        });
      }

      if (!product_id) {
        return res.status(400).json({
          success: false,
          message: "Product is required",
        });
      }

      const orderId = await CheckoutModel.buyNow({
        userId,
        productId: product_id,
        variantId: variant_id,
        quantity,
        campaignId: campaign_id,
        contentId: content_id,
        companyId,
        addressId: address_id,
        useRewards: use_rewards,
        expectedTotal: expected_total,
        expectedRedeemable: expected_redeemable,
        deliveryPreference: delivery_preference,
      });

      // await NotificationModel.create({
      //   userId,
      //   type: "order",
      //   title: "Order placed ✅",
      //   message: "Your order is confirmed and being processed.",
      //   reference_type: "order",
      //   reference_id: orderId,
      // });

      return res.json({
        success: true,
        message: "Order placed successfully",
        order_id: orderId,
      });
    } catch (error) {
      console.error("Buy now error:", error);

      if (error.message === "OUT_OF_STOCK") {
        return res.status(400).json({
          success: false,
          message: "One or more items are out of stock",
        });
      }

      if (error.message === "INVALID_VARIANT") {
        return res.status(400).json({
          success: false,
          message: "Invalid product variant",
        });
      }

      if (error.message === "INVALID_FLASH_SALE") {
        return res.status(400).json({
          success: false,
          message: "Flash sale is no longer active or does not include this product",
        });
      }

      if (error.message === "INVALID_PROMOTIONAL_OFFER") {
        return res.status(400).json({ success: false, message: "Promotional offer is no longer active or does not include this product variant" });
      }

      if (error.message === "PRICE_MISMATCH") {
        return res.status(400).json({
          success: false,
          message: "Incorrect expected price",
        });
      }

      if (error.message === "INSUFFICIENT_REWARDS") {
        return res.status(400).json({
          success: false,
          message: "Not enough reward coins",
        });
      }

      if (
        ["WALLET_BALANCE_CHANGED", "CHECKOUT_CHANGED", "FLASH_SALE_LIMIT_EXCEEDED"].includes(error.message)
      ) {
        return res.status(409).json({
          success: false,
          message: "Price, stock, or wallet balance changed. Please try again.",
        });
      }

      if (error.message === "INVALID_ADDRESS") {
        return res.status(400).json({
          success: false,
          message: "Invalid address",
        });
      }

      if (error.message === "NOT_SERVICEABLE") {
        return res.status(400).json({
          success: false,
          message: "Delivery not available for this address",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Checkout failed",
      });
    }
  }

  // Get checkout cart Details
  async getCheckoutCart(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const { use_rewards = "true", address_id, delivery_preference } =
        req.query;

      if (!isValidDeliveryPreference(delivery_preference)) {
        return res.status(400).json({
          success: false,
          message: "Invalid delivery_preference",
        });
      }

      const addressId = address_id ? Number(address_id) : null;
      if (address_id && (!Number.isInteger(addressId) || addressId < 1)) {
        return res.status(400).json({
          success: false,
          message: "Valid address_id required",
        });
      }

      const cartItemIds = parseCartItemIds(req.query.cart_item_ids);

      const checkoutData = await CheckoutModel.getCheckoutCart(
        userId,
        use_rewards === "true",
        addressId,
        delivery_preference,
        cartItemIds,
      );

      return res.json({
        success: true,
        mode: "cart",
        ...checkoutData,
      });
    } catch (error) {
      console.error("Checkout cart fetch error:", error);

      if (error.message === "INVALID_CART_SELECTION") {
        return res
          .status(400)
          .json({ success: false, message: "Invalid cart_item_ids" });
      }

      if (error.message === "CART_SELECTION_CHANGED") {
        return res.status(409).json({
          success: false,
          message: "Selected items are no longer in your cart. Please review your cart.",
        });
      }

      if (error.message === "CART_EMPTY") {
        return res.status(400).json({
          success: false,
          message: "Cart is empty",
        });
      }

      if (error.message === "OUT_OF_STOCK") {
        return res.status(400).json({
          success: false,
          message: "One or more items are out of stock",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to load checkout",
      });
    }
  }

  // get checkout buy now Details
  async getBuyNowCheckout(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const {
        product_id,
        variant_id,
        qty = 1,
        use_rewards = "true",
        address_id,
        campaign_id,
        content_id,
        delivery_preference,
      } = req.query;

      if (!isValidDeliveryPreference(delivery_preference)) {
        return res.status(400).json({
          success: false,
          message: "Invalid delivery_preference",
        });
      }

      if (!product_id || !variant_id || Number(qty) < 1) {
        return res.status(400).json({
          success: false,
          message: "Valid product_id, variant_id and quantity are required",
        });
      }

      const addressId = address_id ? Number(address_id) : null;
      if (address_id && (!Number.isInteger(addressId) || addressId < 1)) {
        return res.status(400).json({
          success: false,
          message: "Valid address_id required",
        });
      }

      const checkoutData = await CheckoutModel.getBuyNowCheckout({
        productId: Number(product_id),
        variantId: Number(variant_id),
        quantity: Number(qty),
        campaignId: campaign_id ? Number(campaign_id) : null,
        contentId: content_id ? Number(content_id) : null,
        useRewards: use_rewards === "true",
        userId,
        addressId,
        deliveryPreference: delivery_preference,
      });

      return res.json({
        success: true,
        mode: "buy_now",
        ...checkoutData,
      });
    } catch (error) {
      console.error("Buy now checkout fetch error:", error);

      if (error.message === "OUT_OF_STOCK") {
        return res.status(400).json({
          success: false,
          message: "Item out of stock",
        });
      }

      if (error.message === "INVALID_VARIANT") {
        return res.status(400).json({
          success: false,
          message: "Invalid product variant",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to load checkout",
      });
    }
  }

  // Order Success
  async getOrderReceipt(req, res) {
    try {
      const userId = req.user?.user_id;
      // const userId = 1;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized user",
        });
      }

      const orderId = Number(req.params.orderId);

      const receipt = await CheckoutModel.getOrderReceipt({
        userId,
        orderId,
      });

      return res.json({
        success: true,
        receipt,
      });
    } catch (error) {
      console.error("Order receipt error:", error);

      if (error.message === "ORDER_NOT_FOUND") {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to fetch order receipt",
      });
    }
  }
}

module.exports = new CheckoutController();
