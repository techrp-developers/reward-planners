const { test } = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../../../../config/database');
const modelPath = require.resolve('../models/reviewModel');
let found = true;
let calls = [];
let releases = [];
const pending = (name, result) => {
  calls.push(name);
  return new Promise(resolve => releases.push(() => resolve(result)));
};
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  async execute(sql) {
    if (sql.includes('FROM eproducts')) return [found ? [{ avg_rating: '5.0', rating_count: 1 }] : []];
    if (sql.includes('GROUP BY rating')) return pending('distribution', [[{ rating: 5, count: 1 }]]);
    return pending('gallery', [[{ media_url: 'a.png', media_type: 'image' }]]);
  },
} };
require.cache[modelPath] = { id: modelPath, filename: modelPath, loaded: true, exports: {
  getProductReviews(...args) {
    assert.deepEqual(args, ['7', 9, 'helpful', '5', 5, 5]);
    return pending('reviews', [{ review_id: 12, rating: 5 }]);
  },
  async getReviewMedia(ids) {
    assert.deepEqual(ids, [12]);
    return [{ review_id: 12, media_url: 'a.png' }];
  },
} };
const controller = require('../controllers/reviewController');
const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });

test('independent review reads start together and preserve response data', async () => {
  calls = []; releases = []; found = true;
  const res = response();
  const request = controller.getProductReviews({ params: { product_id: '7' }, query: { page: '2', sort: 'helpful', rating: '5' }, user: { user_id: 9 } }, res);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['distribution', 'gallery', 'reviews']);
  releases.forEach(release => release());
  await request;
  assert.equal(res.code, 200);
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.rating_summary.breakdown[5], { count: 1, percent: 100 });
  assert.deepEqual(res.body.pagination, { page: 2, limit: 5, total_reviews: 1 });
  assert.deepEqual(res.body.reviews, [{ review_id: 12, rating: 5, media: [{ review_id: 12, media_url: 'a.png' }] }]);
  assert.deepEqual(res.body.media_gallery, [{ media_url: 'a.png', media_type: 'image' }]);
});

test('missing product retains 404 and skips further reads', async () => {
  calls = []; found = false;
  const res = response();
  await controller.getProductReviews({ params: { product_id: '7' }, query: {} }, res);
  assert.equal(res.code, 404);
  assert.deepEqual(calls, []);
});
