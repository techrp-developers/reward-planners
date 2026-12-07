const db = require("../../../../config/database");

// Ranking and pagination happen first; display-only aggregates need only the
// products on this page. Top-rated lists already have their ranking statistics.
async function attachProductCardDetails(rows, { reviews = true } = {}) {
  if (!rows.length) return;
  const ids = [...new Set(rows.map(row => row.product_id))];
  const placeholders = ids.map(() => "?").join(",");
  const [[images], [ratings]] = await Promise.all([
    db.execute(`SELECT product_id,
      GROUP_CONCAT(
        DISTINCT CONCAT(image_id,'::',image_url,'::',sort_order,'::',updated_at)
        ORDER BY sort_order ASC, image_id ASC
      ) AS images
      FROM product_images
      WHERE product_id IN (${placeholders})
      GROUP BY product_id`, ids),
    reviews ? db.execute(`SELECT product_id, ROUND(AVG(rating), 1) AS avg_rating,
      COUNT(*) AS total_reviews
      FROM product_reviews
      WHERE product_id IN (${placeholders}) AND status = 'approved'
      GROUP BY product_id`, ids) : Promise.resolve([[]]),
  ]);
  const imageMap = new Map(images.map(row => [String(row.product_id), row.images]));
  const ratingMap = new Map(ratings.map(row => [String(row.product_id), row]));
  for (const row of rows) {
    const key = String(row.product_id);
    row.images = imageMap.get(key) ?? null;
    if (reviews) {
      const rating = ratingMap.get(key);
      row.avg_rating = rating?.avg_rating ?? 0;
      row.total_reviews = rating?.total_reviews ?? 0;
    }
  }
}

module.exports = { attachProductCardDetails };
