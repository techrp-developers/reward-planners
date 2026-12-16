const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { createBulkUploadModel, columnFor } = require('../models/serviceBulkUploadModel');

const categories = [{ id: 1, name: 'Tax & Compliance' }, { id: 2, name: 'Legal' }];
const fakeDb = ({ services = [], variants = [] } = {}) => ({
  query: async sql => {
    if (/FROM service_categories/.test(sql)) return [categories];
    if (/FROM services/.test(sql)) return [services];
    if (/FROM service_variants/.test(sql)) return [variants];
    throw new Error(`Unexpected query: ${sql}`);
  },
});
const model = db => createBulkUploadModel(db, { serviceMaster: {}, workspace: {} });
const xlsx = rows => XLSX.write({ SheetNames: ['Services'], Sheets: { Services: XLSX.utils.aoa_to_sheet(rows) } }, { type: 'buffer', bookType: 'xlsx' });

test('headers match the template labels and short forms', () => {
  assert.equal(columnFor('Pricing (Price / Enquiry)'), 'mode');
  assert.equal(columnFor('MRP ₹'), 'mrp');
  assert.equal(columnFor('GST rate %'), 'gst_rate');
  assert.equal(columnFor('GST type (Included / Extra)'), 'gst_type');
  assert.equal(columnFor('Add GST (Yes / No)'), 'gst');
  assert.equal(columnFor('Service ID'), 'service');
});

test('the downloaded template validates: price and enquiry examples, grouped into services', async () => {
  for (const format of ['xlsx', 'csv']) {
    const file = model(fakeDb()).template(format);
    const result = await model(fakeDb()).upload({ buffer: file.body, fileName: file.fileName, commit: false });
    assert.equal(result.committed, false);
    assert.deepEqual(result.rows.map(row => row.status), ['new_service', 'new_variant', 'new_service', 'new_service'], format);
    const [salaried, business, gstReg, enquiry] = result.rows;
    assert.deepEqual([salaried.pricing_mode, salaried.price, salaried.gst_rate, salaried.gst_included], ['fixed_price', '999.00', '18.00', false]);
    assert.equal(business.gst_included, true);
    assert.equal(gstReg.gst_rate, '0.00');
    assert.deepEqual([enquiry.pricing_mode, enquiry.price], ['enquiry_only', null]);
    assert.deepEqual(result.summary, { total: 4, new_services: 3, new_variants: 4, existing: 0, invalid: 0, enquiry: 1 });
  }
});

test('reports row errors, uses the chosen category, and skips variants that already exist', async () => {
  const db = fakeDb({ services: [{ id: 7, name: 'PAN Card', category_id: 2 }], variants: [{ service_id: 7, variant_name: 'New PAN' }] });
  const buffer = xlsx([
    ['Service name', 'Variant name', 'Pricing', 'MRP', 'Add GST', 'GST rate'],
    ['PAN Card', 'New PAN', 'Price', '199', 'No', ''],
    ['PAN Card', 'Correction', 'Price', '', 'Yes', ''],
    ['PAN Card', 'Reprint', 'Free', '50', '', ''],
    ['PAN Card', 'Lost card', 'Price', '149', 'Yes', '18'],
    ['PAN Card', 'Lost card', 'Enquiry', '', '', ''],
  ]);
  const result = await model(db).upload({ buffer, fileName: 'pan.xlsx', categoryId: 2, commit: false });
  const [existing, correction, reprint, lost, duplicate] = result.rows;
  assert.equal(existing.status, 'exists');
  assert.match(correction.errors.join(' '), /Enter the MRP/);
  assert.match(correction.errors.join(' '), /Enter the GST rate/);
  assert.match(reprint.errors.join(' '), /Price or Enquiry/);
  assert.deepEqual([lost.status, lost.service_id, lost.gst_included], ['new_variant', 7, true]);
  assert.match(duplicate.errors.join(' '), /appear twice/);
});

test('a missing category is an error unless one is chosen on the page', async () => {
  const buffer = xlsx([['Category', 'Service name', 'Variant name', 'Pricing'], ['', 'Will', 'Standard', 'Enquiry'], ['Unknown', 'Deed', 'Standard', 'Enquiry']]);
  const result = await model(fakeDb()).upload({ buffer, fileName: 'x.xlsx', commit: false });
  assert.match(result.rows[0].errors.join(' '), /choose one on the upload page/);
  assert.match(result.rows[1].errors.join(' '), /"Unknown" was not found/);
});
