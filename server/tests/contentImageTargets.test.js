const { test } = require('node:test');
const assert = require('node:assert/strict');
const entry = { content_id: 1, module: 'product', zone: 'offers_banner', content_type: 'image', is_published: 1, target_type: 'product', target_id: 99, target_ids: [99] };
const images = [
  { image_id: 10, content_id: 1, is_active: 1, image_url: 'a.png', sort_order: 0 },
  { image_id: 11, content_id: 1, is_active: 1, image_url: 'b.png', sort_order: 1 },
  { image_id: 12, content_id: 2, is_active: 1 },
  { image_id: 13, content_id: 1, is_active: 0 },
];
let productParams;
const dbPath = require.resolve('../config/database');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  async query(sql, params) {
    if (sql.includes('FROM cms_dashboard_layouts')) return [[]];
    if (sql.includes('UPDATE content_zone_entry_images')) {
      Object.assign(images.find(image => image.image_id === Number(params[4])), { target_type: params[0], target_id: params[1], target_ids: params[2] });
      return [{ affectedRows: 1 }];
    }
    if (sql.includes('FROM content_zone_entry_images')) return [sql.includes('WHERE image_id') ? images.filter(image => image.image_id === Number(params[0])) : images.filter(image => image.content_id === 1 && image.is_active)];
    if (sql.includes('FROM content_zone_entries')) return [[entry]];
    if (sql.includes('ORDER BY FIELD(p.product_id')) { productParams = params; return [[]]; }
    if (sql.includes('AS label')) return [[{ id: 20 }, { id: 21 }, { id: 22 }]];
    throw new Error('Unexpected query');
  },
} };
const model = require('../models/contentZoneModel');
const cms = require('../app/common/controller/cmsController');
const icons = require('../models/moduleIconModel');

test('images save independent selections, expose navigation, and scope offer queries', async () => {
  await model.updateImageTarget(1, 10, { target_type: 'product', target_ids: [20] });
  await model.updateImageTarget(1, 11, { target_type: 'product', target_ids: [21, 22] });
  assert.equal((await model.getImageTargetEntry(1, 10)).target_id, 20);
  assert.deepEqual(JSON.parse((await model.getImageTargetEntry(1, 11)).target_ids), [21, 22]);
  await model.getContentProducts(1, 11);
  assert.deepEqual(productParams, [1, 21, 22, 21, 22]);
  const originalResolve = model.resolveAllZones;
  const originalIcons = icons.getActiveModules;
  model.resolveAllZones = async () => ({ offers_banner: entry });
  icons.getActiveModules = async () => [];
  try {
    const res = { json(payload) { this.payload = payload; return this; }, status() { return this; } };
    await cms.getMobileContent({ query: { module: 'product' } }, res);
    const result = res.payload.data.content.product.offers_banner.images;
    assert.deepEqual(result[0].navigation, { destination: 'product_details', targetId: 20, contentId: 1, imageId: 10 });
    assert.deepEqual(result[1].navigation, { destination: 'product_offer', targetIds: [21, 22], contentId: 1, imageId: 11 });
  } finally { model.resolveAllZones = originalResolve; icons.getActiveModules = originalIcons; }
  await model.updateImageTarget(1, 10, { target_type: '' });
  assert.equal((await model.getImageTargetEntry(1, 10)).target_id, 99);
  await assert.rejects(model.updateImageTarget(1, 12, { target_type: '' }), /not found/);
  await assert.rejects(model.getImageTargetEntry(1, 12), /not found/);
  await assert.rejects(model.getImageTargetEntry(1, 13), /not found/);
  await assert.rejects(model.updateImageTarget(1, 10, { target_type: 'product', target_ids: [999] }), /no longer exists/);
});

test('mobile dashboard promotional banner exposes dashboard image dimensions', async () => {
  const originalResolve = model.resolveAllZones;
  const originalIcons = icons.getActiveModules;
  model.resolveAllZones = async () => ({
    navbar_background: { ...entry, module: 'mobile_dashboard', zone: 'navbar_background', image_url: 'header.png' },
    offers_banner: { ...entry, module: 'mobile_dashboard' },
    brand_promotional_banner: { ...entry, module: 'mobile_dashboard', zone: 'brand_promotional_banner' },
    bottom_slider: { ...entry, module: 'mobile_dashboard', zone: 'bottom_slider', image_url: 'slider.webp', cta_text: 'Explore' },
    promotional_banner: {
      ...entry,
      module: 'mobile_dashboard',
      zone: 'promotional_banner',
      content_type: 'image',
    },
  });
  icons.getActiveModules = async () => [];
  try {
    const res = { json(payload) { this.payload = payload; return this; }, status() { return this; } };
    await cms.getMobileContent({ query: { module: 'mobile_dashboard' } }, res);
    const { navbar_background: header, bottom_slider: slider } = res.payload.data.content.mobile_dashboard;
    for (const zone of ['promotional_banner', 'offers_banner', 'brand_promotional_banner']) {
      const gallery = res.payload.data.content.mobile_dashboard[zone];
      assert.equal(gallery.images.length, 2);
      assert.match(gallery.imageUrl, /a.png/);
      assert.equal(gallery.imageUrl, gallery.images[0].imageUrl);
    }
    assert.deepEqual([header.imageSpec.recommendedWidth, header.imageSpec.recommendedHeight], [1125, 270]);
    assert.deepEqual([slider.imageSpec.recommendedWidth, slider.imageSpec.recommendedHeight], [771, 168]);
    assert.equal(slider.ctaText, 'Explore');
    assert.match(slider.imageUrl, /slider.webp/);
    assert.deepEqual(res.payload.data.content.mobile_dashboard.promotional_banner.imageSpec, {
      recommendedWidth: 1513,
      recommendedHeight: 1039,
      recommendedRatio: 1513 / 1039,
      recommendedRatioLabel: '1.46:1',
      formats: ['JPG', 'PNG', 'WebP', 'GIF'],
      maxFileSize: 800 * 1024,
    });
  } finally {
    model.resolveAllZones = originalResolve;
    icons.getActiveModules = originalIcons;
  }
});

test('bottom slider is a single dashboard image', () => {
  const slider = { module: 'mobile_dashboard', zone: 'bottom_slider', title: 'Festival', content_type: 'image' };
  assert.doesNotThrow(() => model.validateEntry(slider, { hasImageFile: true }));
  assert.throws(() => model.validateEntry(slider), /image_url/);
  assert.throws(() => model.validateEntry({ ...slider, module: 'product' }, { hasImageFile: true }), /mobile dashboard/);
  assert.throws(() => model.validateEntry({ ...slider, content_type: 'color', color_value: '#FFFFFF' }), /requires an image/);
});

test("dashboard galleries support both horizontal grids without changing other modules", () => {
  for (const zone of ["offers_banner", "brand_promotional_banner", "promotional_banner"]) {
    for (const display_mode of ["carousel_2", "carousel_3"]) {
      const data = { module: "mobile_dashboard", zone, display_mode, title: "Sale", content_type: "image" };
      assert.doesNotThrow(() => model.validateEntry(data));
      assert.throws(() => model.validateEntry({ ...data, module: "service" }), /mobile dashboard/);
    }
  }
});
