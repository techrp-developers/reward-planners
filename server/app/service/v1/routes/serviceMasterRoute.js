// /v1/service-manager/master/* — mounted inside serviceManagerRoute, so it inherits
// authenticateToken + authorizeRoles('service_manager','admin'), the write rate limit
// and the workspace error envelope.
const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const db = require('../../../../config/database');
const P = require('../utils/managerPolicy');
const { PRICING_COLUMNS, INFO_COLUMNS } = require('../utils/serviceMasterSheet');
const { createServiceMasterModel } = require('../models/serviceMasterModel');
const { rewardRuleCapability } = require('../utils/serviceReadinessSchema');

const master = createServiceMasterModel(db);
const booking = require('../models/serviceBookingModel').createServiceBookingModel(db);
const documents = require('../models/serviceDocumentVersionModel').createDocumentVersionModel(db);
const bulk = require('../models/serviceBulkUploadModel').createBulkUploadModel(db, { serviceMaster: master });
const router = express.Router();
const handle = fn => async (req, res, next) => { try { await fn(req, res); } catch (error) { next(error); } };
const SHEET_TYPES = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv', 'application/csv', 'text/plain', 'application/octet-stream'];
const upload = multer({
  storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, done) => {
    if (!/\.(xlsx|csv)$/i.test(file.originalname) || !SHEET_TYPES.includes(file.mimetype)) return done(P.invalid('Upload the Service Master as an .xlsx or .csv file.'));
    done(null, true);
  },
});
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

router.get('/categories', handle(async (_req, res) => ok(res, await master.categoryRows())));
router.get('/services', handle(async (req, res) => ok(res, await master.list(req.query))));
router.get('/services/:id', handle(async (req, res) => ok(res, await master.detail(P.id(req.params.id), { inHouseOnly: req.query.scope === 'in_house' }))));
router.get('/reward-capabilities', handle(async (req, res) => ok(res, await rewardRuleCapability(db, req.user.role))));
router.patch('/services/:id', handle(async (req, res) => ok(res, await master.updateService(P.id(req.params.id), req.body, req.user.user_id))));
router.put('/services/:id/enquiry-form', handle(async (req, res) => ok(res, await master.saveEnquiryForm(P.id(req.params.id), req.body, req.user.user_id))));
router.patch('/variants/:id/pricing', handle(async (req, res) => ok(res, await master.updateVariantPricing(P.id(req.params.id), req.body, req.user.user_id, req.user.role))));
router.post('/pricing/preview', handle(async (req, res) => ok(res, await master.preview(req.body || {}))));
router.post('/services/:id/publish', handle(async (req, res) => ok(res, await master.publish(P.id(req.params.id), req.body, req.user.user_id, req.user.role))));
router.post('/services/:id/unpublish', handle(async (req, res) => ok(res, await master.setPublication(P.id(req.params.id), 'draft', req.body, req.user.user_id))));
router.post('/services/:id/archive', handle(async (req, res) => ok(res, await master.setPublication(P.id(req.params.id), 'archived', req.body, req.user.user_id))));
router.post('/services/:id/discard-staged', handle(async (req, res) => ok(res, await master.discardStaging(P.id(req.params.id), req.body, req.user.user_id))));
router.get('/pricing-history', handle(async (req, res) => ok(res, await master.pricingHistory(req.query))));

// Service page content: common content once per service, inherited by every variant
// unless the variant customises a section. :section = description|included|journey|important|faq.
const content = require('../models/serviceContentModel').createServiceContentModel(db);
router.get('/services/:id/content', handle(async (req, res) => ok(res, await content.get(P.id(req.params.id)))));
router.put('/services/:id/content/:section(description|included|journey|important|faq)', handle(async (req, res) => ok(res, await content.save(P.id(req.params.id), req.params.section, req.body || {}, req.user.user_id))));
router.post('/services/:id/content/:section(description|included|journey|important|faq)/reset', handle(async (req, res) => ok(res, await content.reset(P.id(req.params.id), req.params.section, req.body || {}, req.user.user_id))));

// Booking Form Configuration (paid bookings; enquiry forms are separate). Draft -> publish.
router.get('/services/:id/booking-form', handle(async (req, res) => ok(res, await booking.getFormConfig(P.id(req.params.id)))));
router.put('/services/:id/booking-form/draft', handle(async (req, res) => ok(res, await booking.saveFormDraft(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.post('/services/:id/booking-form/publish', handle(async (req, res) => ok(res, await booking.publishForm(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.post('/services/:id/booking-form/discard', handle(async (req, res) => ok(res, await booking.discardFormDraft(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.get('/services/:id/booking-form/versions', handle(async (req, res) => ok(res, await booking.formVersions(P.id(req.params.id)))));
router.post('/services/:id/booking-form/versions/:versionId/restore', handle(async (req, res) => ok(res, await booking.restoreFormVersion(P.id(req.params.id), P.id(req.params.versionId), req.body || {}, req.user.user_id))));
// Document configuration: Draft -> Preview -> Approval -> Publish -> History -> Rollback (20261204_01/02).
// Publishing affects future bookings only; existing orders keep their frozen requirements.
router.get('/documents/suggestions', handle(async (req, res) => ok(res, await documents.suggestions(req.query))));
router.get('/services/:id/documents', handle(async (req, res) => ok(res, await documents.getConfig(P.id(req.params.id)))));
router.put('/services/:id/documents/draft', handle(async (req, res) => ok(res, await documents.saveDraft(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.post('/services/:id/documents/preview', handle(async (req, res) => ok(res, await documents.preview(P.id(req.params.id), req.body || {}))));
router.post('/services/:id/documents/submit', handle(async (req, res) => ok(res, await documents.submit(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.post('/services/:id/documents/approve', handle(async (req, res) => ok(res, await documents.approve(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.post('/services/:id/documents/send-back', handle(async (req, res) => ok(res, await documents.reject(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.post('/services/:id/documents/publish', handle(async (req, res) => ok(res, await documents.publish(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.post('/services/:id/documents/discard', handle(async (req, res) => ok(res, await documents.discard(P.id(req.params.id), req.body || {}, req.user.user_id))));
router.get('/services/:id/documents/versions', handle(async (req, res) => ok(res, await documents.versions(P.id(req.params.id)))));
router.post('/services/:id/documents/versions/:versionId/rollback', handle(async (req, res) => ok(res, await documents.rollback(P.id(req.params.id), P.id(req.params.versionId), req.body || {}, req.user.user_id))));
// Superseded by the workflow above once 20261204_01/02 is installed (returns 409 DOCUMENT_PUBLICATION_REQUIRED).
router.patch('/documents/:id/booking-rules', handle(async (req, res) => ok(res, await booking.updateDocumentRules(P.id(req.params.id), req.body || {}, req.user.user_id))));

// Simple bulk upload: one row per variant (Category, Service, Variant, Price/Enquiry, MRP, GST).
router.get('/bulk/template', handle(async (req, res) => {
  const file = bulk.template(req.query.format === 'csv' ? 'csv' : 'xlsx');
  res.setHeader('Content-Type', file.type);
  res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
  res.send(file.body);
}));
router.post('/bulk/upload', upload.single('file'), handle(async (req, res) => {
  if (!req.file) throw P.invalid('Choose a file to upload.');
  const categoryId = req.body.category_id ? P.id(req.body.category_id) : null;
  ok(res, await bulk.upload({ buffer: req.file.buffer, fileName: req.file.originalname, categoryId, commit: ['1', 'true'].includes(String(req.body.commit)) }, req.user.user_id), req.body.commit ? 201 : 200);
}));

router.get('/import/template', handle(async (_req, res) => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([Object.values(PRICING_COLUMNS)]), 'Service pricing');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([Object.values(INFO_COLUMNS)]), 'Service information');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['Field', 'How to fill it'],
    ['Service ID', 'Stable code such as IT002 or DP001. Used to match rows on every import.'],
    ['MRP excl. GST ₹', 'Professional fee excluding GST, or "Enquiry" for enquiry-only services.'],
    ['Reward Redemption Discount ₹', 'Maximum coins a customer may redeem (1 coin = ₹1). Whole rupees. 0 if none.'],
    ['GST Rate', 'Percentage, e.g. 18%.'],
    ['Govt. / Statutory Fees ₹', 'Amount, 0 when confirmed nil, "At Actual", or "Enquiry". Blank means unknown and is rejected.'],
    ['Follow-up Fees incl. applicable GST ₹', 'GST-inclusive amount, 0, "At Actual" or "Enquiry".'],
    ['Amount Payable ₹', 'Payable with full redemption. The import recalculates it and rejects mismatches.'],
    ['Reward Gain ₹', 'Coins earned on completion. Whole numbers only until a rounding policy is approved.'],
  ]), 'Guide');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="service-master-template.xlsx"');
  res.send(buffer);
}));
router.get('/import/batches', handle(async (req, res) => ok(res, await master.batches(req.query))));
router.post('/import/validate', upload.single('file'), handle(async (req, res) => {
  if (!req.file) throw P.invalid('Choose a file to upload.');
  ok(res, await master.validateImport({ buffer: req.file.buffer, fileName: req.file.originalname, mode: req.body.mode || 'full' }, req.user.user_id), 201);
}));
router.post('/import/:batchId/commit', handle(async (req, res) => ok(res, await master.commitImport(P.id(req.params.batchId), req.body, req.user.user_id))));
router.get('/import/:batchId/report', handle(async (req, res) => {
  const report = await master.errorReport(P.id(req.params.batchId));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${report.fileName}"`);
  res.send(report.body);
}));

module.exports = router;
