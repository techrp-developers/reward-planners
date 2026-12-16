const db = require("../config/database");

// Vendors may only reach variants of their own products. Other roles are
// already limited by authorizeRoles. A foreign record answers 404, the same as
// a missing one, so ids belonging to other vendors cannot be probed.
function vendorOwns(param, label, sql) {
  return async (req, res, next) => {
    if (req.user?.role !== "vendor") return next();

    try {
      const id = Number(req.params[param]);
      const vendorId = req.user.vendor_id;

      if (Number.isInteger(id) && id > 0 && vendorId) {
        const [rows] = await db.execute(sql, [id, vendorId]);
        if (rows.length) return next();
      }

      return res.status(404).json({ success: false, message: `${label} not found` });
    } catch (err) {
      return next(err);
    }
  };
}

exports.ownsProduct = vendorOwns(
  "productId",
  "Product",
  `SELECT 1 FROM eproducts WHERE product_id = ? AND vendor_id = ? LIMIT 1`,
);

exports.ownsVariant = vendorOwns(
  "variantId",
  "Variant",
  `SELECT 1
     FROM product_variants v
     INNER JOIN eproducts p ON p.product_id = v.product_id
    WHERE v.variant_id = ? AND p.vendor_id = ?
    LIMIT 1`,
);

exports.ownsVariantImage = vendorOwns(
  "imageId",
  "Image",
  `SELECT 1
     FROM product_variant_images i
     INNER JOIN product_variants v ON v.variant_id = i.variant_id
     INNER JOIN eproducts p ON p.product_id = v.product_id
    WHERE i.image_id = ? AND p.vendor_id = ?
    LIMIT 1`,
);
