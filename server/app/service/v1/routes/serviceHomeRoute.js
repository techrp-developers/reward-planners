// /v1/service-manager/home/* — Home Screen Management. Mounted inside serviceManagerRoute,
// so it inherits authenticateToken + authorizeRoles('service_manager','admin'), the write
// rate limit and the error envelope. Vendor Manager CMS content is read-only here.
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const db = require('../../../../config/database');
const P = require('../utils/managerPolicy');
const { createServiceHomeModel } = require('../models/serviceHomeModel');

const home = createServiceHomeModel(db);
const router = express.Router();
const handle = fn => async (req, res, next) => { try { await fn(req, res); } catch (error) { next(error); } };
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, done) => {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) return done(P.invalid('Choose a PNG, JPEG or WebP image.'));
  done(null, true);
} });
const MEDIA = { banner: { width: 1600, height: 700, min: [800, 350] }, icon: { width: 512, height: 512, min: [96, 96] }, artwork: { width: 1400, height: 1400, min: [300, 120] } };

/** Re-encodes to WebP (strips metadata, rejects disguised files) and stores with the existing R2 uploader. */
async function storeImage(file, kind) {
  const spec = MEDIA[kind] || MEDIA.artwork;
  const sharp = require('sharp');
  const meta = await sharp(file.buffer, { limitInputPixels: 25000000 }).metadata();
  if ((meta.width || 0) < spec.min[0] || (meta.height || 0) < spec.min[1]) throw P.invalid(`Image is too small: at least ${spec.min[0]} × ${spec.min[1]} px is required.`);
  const buffer = await sharp(file.buffer, { limitInputPixels: 25000000 }).rotate().resize({ width: spec.width, height: spec.height, fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
  const path = `public/service-home/${kind}/${crypto.randomUUID()}.webp`;
  await require('../../../../utils/r2upload').uploadToR2(buffer, path, 'image/webp');
  return { path, width: meta.width, height: meta.height };
}

router.get('/config', handle(async (_req, res) => ok(res, await home.getConfig())));
router.put('/draft', handle(async (req, res) => ok(res, await home.saveDraft(req.body || {}, req.user.user_id))));
router.post('/draft/validate', handle(async (_req, res) => ok(res, await home.validateDraft())));
router.post('/draft/discard', handle(async (req, res) => ok(res, await home.discardDraft(req.body || {}, req.user.user_id))));
router.post('/publish', handle(async (req, res) => ok(res, await home.publishDraft(req.body || {}, req.user.user_id))));
router.get('/preview', handle(async (req, res) => ok(res, await home.preview(req.query.state === 'published' ? 'published' : 'draft'))));
router.get('/versions', handle(async (req, res) => ok(res, await home.versions(req.query))));
router.post('/versions/:id/restore', handle(async (req, res) => ok(res, await home.restore(P.id(req.params.id), req.body || {}, req.user.user_id))));

router.get('/banners', handle(async (req, res) => ok(res, await home.listBanners(req.query))));
router.post('/banners', upload.single('image'), handle(async (req, res) => {
  const image = req.file ? await storeImage(req.file, 'banner') : null;
  ok(res, await home.saveBanner(null, req.body, image?.path, req.user.user_id), 201);
}));
router.patch('/banners/reorder', handle(async (req, res) => ok(res, await home.reorderBanners(req.body || {}, req.user.user_id))));
router.patch('/banners/:id', upload.single('image'), handle(async (req, res) => {
  const image = req.file ? await storeImage(req.file, 'banner') : null;
  ok(res, await home.saveBanner(P.id(req.params.id), req.body, image?.path, req.user.user_id));
}));
router.post('/banners/:id/:action(publish|unpublish|archive)', handle(async (req, res) => ok(res, await home.bannerAction(P.id(req.params.id), req.params.action, req.body || {}, req.user.user_id))));

// Uploads artwork for home items (icons, card artwork). Returns the stored path; nothing is
// published until the path is saved into a draft and the layout is published.
router.post('/media', upload.single('image'), handle(async (req, res) => {
  if (!req.file) throw P.invalid('Choose an image.');
  const kind = ['icon', 'artwork', 'banner'].includes(req.body.kind) ? req.body.kind : 'artwork';
  const stored = await storeImage(req.file, kind);
  ok(res, { ...stored, url: `https://cdn.rewardplanners.com/${stored.path}` }, 201);
}));

router.get('/search/:kind(services|variants|categories|bundles|campaigns)', handle(async (req, res) => ok(res, await home.search(req.params.kind, req.query))));
router.get('/cms', handle(async (_req, res) => ok(res, await home.cmsContent())));

module.exports = router;
