// Booking form engine (pure): definitions, conditional fields, applicant rules and
// document resolution. Run: node --test app/service/v1/tests/serviceBooking.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../utils/serviceBookingForm');
const { statusAfterPayment } = require('../utils/serviceOrderRequirements');
const { normaliseDocuments } = require('../models/serviceDocumentVersionModel');

const definition = {
  settings: { address_requirement: 'service_location', allow_someone_else: true },
  fields: [
    { key: 'vehicle_type', label: 'Vehicle type', input_type: 'radio', options: ['car', 'bike'], is_required: true },
    { key: 'vehicle_number', label: 'Registration number', input_type: 'text', is_required: true, validation: { format: 'vehicle_number' } },
    { key: 'has_loan', label: 'Is the vehicle on loan?', input_type: 'checkbox' },
    { key: 'financier', label: 'Financier name', input_type: 'text', visible_when: { field: 'has_loan', op: 'equals', value: 'true' }, is_required: true },
    { key: 'preferred_date', label: 'Preferred date', input_type: 'date', validation: { min_date: 'today' }, required_when: { field: 'vehicle_type', op: 'equals', value: 'car' } },
    { key: 'notes', label: 'Notes', input_type: 'textarea', variant_ids: [11] },
  ],
};

test('normaliseDefinition accepts a valid form and keeps settings', () => {
  const { definition: out, errors, warnings } = F.normaliseDefinition(definition, { variantIds: [10, 11] });
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(out.fields.length, 6);
  assert.equal(out.settings.address_requirement, 'service_location');
  assert.deepEqual(out.fields[0].options, [{ value: 'car', label: 'car' }, { value: 'bike', label: 'bike' }]);
});

test('normaliseDefinition rejects credentials, reserved keys, bad rules and foreign variants', () => {
  const { errors } = F.normaliseDefinition({ fields: [
    { key: 'bank_otp', label: 'OTP', input_type: 'text' },
    { key: 'mobile', label: 'Mobile', input_type: 'mobile' },
    { key: 'city', label: 'City', input_type: 'dropdown', options: ['A'] },
    { key: 'x_field', label: 'X', input_type: 'text', visible_when: { field: 'missing', op: 'equals', value: '1' } },
    { key: 'y_field', label: 'Y', input_type: 'text', variant_ids: [999] },
  ] }, { variantIds: [10] });
  assert.ok(errors.some(e => /passwords, OTPs/.test(e)));
  assert.ok(errors.some(e => /reserved/.test(e)));
  assert.ok(errors.some(e => /at least two options/.test(e)));
  assert.ok(errors.some(e => /not in this form/.test(e)));
  assert.ok(errors.some(e => /does not belong/.test(e)));
});

test('sensitive data is allowed with a warning', () => {
  const { errors, warnings } = F.normaliseDefinition({ fields: [{ key: 'aadhaar_number', label: 'Aadhaar number', input_type: 'text' }] });
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 1);
});

test('variant override replaces a common field with the same key', () => {
  const { definition: out } = F.normaliseDefinition({ fields: [
    { key: 'purpose', label: 'Purpose', input_type: 'text' },
    { key: 'purpose', label: 'Purpose (business)', input_type: 'dropdown', options: ['a', 'b'], variant_ids: [11] },
  ] }, { variantIds: [10, 11] });
  assert.equal(F.effectiveFields(out, 10).find(f => f.key === 'purpose').input_type, 'text');
  assert.equal(F.effectiveFields(out, 11).find(f => f.key === 'purpose').input_type, 'dropdown');
  assert.equal(F.effectiveFields(out, 11).length, 1);
});

test('conditional visibility, conditional requirement and missing mandatory fields', () => {
  const fields = F.effectiveFields(F.normaliseDefinition(definition, { variantIds: [10, 11] }).definition, 10);
  assert.equal(fields.some(f => f.key === 'notes'), false, 'variant-scoped field hidden for other variants');

  const missing = F.validateAnswers(fields, { vehicle_type: 'car' });
  assert.equal(missing.valid, false);
  assert.match(missing.errors.vehicle_number, /required/);
  assert.match(missing.errors.preferred_date, /required/, 'required_when vehicle_type = car');
  assert.equal(missing.errors.financier, undefined, 'hidden field not required');

  const bike = F.validateAnswers(fields, { vehicle_type: 'bike', vehicle_number: 'mh 12 ab 1234', financier: 'ignored' });
  assert.equal(bike.valid, true);
  assert.equal(bike.answers.vehicle_number, 'MH12AB1234');
  assert.equal(bike.answers.financier, undefined, 'hidden answers are never stored');

  const loan = F.validateAnswers(fields, { vehicle_type: 'bike', vehicle_number: 'MH12AB1234', has_loan: true });
  assert.match(loan.errors.financier, /required/);

  const past = F.validateAnswers(fields, { vehicle_type: 'car', vehicle_number: 'MH12AB1234', preferred_date: '2020-01-01' });
  assert.match(past.errors.preferred_date, /past/);
});

test('applicant: myself uses the account; someone else needs name, mobile and relationship', () => {
  const profile = { name: 'Account Holder', phone: '9876543210', email: 'owner@example.invalid' };
  const self = F.validateApplicant({ applicant_type: 'self', applicant: { name: 'Other Person', mobile: '9000000000' } }, { profile });
  assert.deepEqual(self.errors, {});
  assert.equal(self.applicant.name, 'Account Holder');
  assert.equal(self.applicant.mobile, '9876543210');

  const other = F.validateApplicant({ applicant_type: 'someone_else', applicant: { name: 'Family Member' } }, { profile });
  assert.ok(other.errors['applicant.mobile']);
  assert.ok(other.errors['applicant.relationship']);
  const ok = F.validateApplicant({ applicant_type: 'someone_else', applicant: { name: 'Family Member', mobile: '+91 98765 00000', relationship: 'parent' } }, { profile });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.applicant.mobile, '9876500000');

  const blocked = F.validateApplicant({ applicant_type: 'someone_else', applicant: {} }, { profile, settings: { allow_someone_else: false } });
  assert.match(blocked.errors.applicant_type, /only be booked for yourself/);
  assert.equal(F.maskApplicant(ok.applicant).mobile, '••••••0000');
});

test('resolveDocuments: variant scope, conditional rules and legacy flags', () => {
  const docs = [
    { document_key: 'pan', document_name: 'PAN', requirement_type: 'mandatory', is_mandatory: 1 },
    { document_key: 'noc', document_name: 'Bank NOC', requirement_type: 'conditional', is_mandatory: 0, condition_rule: JSON.stringify({ field: 'has_loan', op: 'equals', value: 'true' }) },
    { document_key: 'legacy', document_name: 'Legacy conditional', requirement_type: 'conditional', is_mandatory: 1, condition_note: 'If applicable' },
    { document_key: 'gst', document_name: 'GST certificate', requirement_type: 'optional', is_mandatory: 0, applies_to_variant_ids: '[11]' },
  ];
  const noLoan = F.resolveDocuments(docs, { variantId: 10, answers: { has_loan: false } });
  assert.deepEqual(noLoan.map(d => [d.document_key, d.requirement]), [['legacy', 'mandatory'], ['pan', 'mandatory']]);
  const loan = F.resolveDocuments(docs, { variantId: 11, answers: { has_loan: true } });
  assert.deepEqual(loan.map(d => d.document_key).sort(), ['gst', 'legacy', 'noc', 'pan']);
  assert.equal(loan.find(d => d.document_key === 'noc').requirement, 'mandatory');
  assert.equal(loan.find(d => d.document_key === 'gst').requirement, 'optional');
});

test('a customized variant replaces common documents while common variants still inherit them', () => {
  const docs = [
    { document_key: 'pan', document_name: 'PAN card', requirement_type: 'mandatory', is_mandatory: 1, applies_to_variant_ids: null },
    { document_key: 'business_proof', document_name: 'Business proof', requirement_type: 'mandatory', is_mandatory: 1, applies_to_variant_ids: '[12]' },
  ];
  assert.deepEqual(F.resolveDocuments(docs, { variantId: 11, answers: {}, custom_variant_ids: [12] }).map(doc => doc.document_key), ['pan']);
  assert.deepEqual(F.resolveDocuments(docs, { variantId: 12, answers: {}, custom_variant_ids: [12] }).map(doc => doc.document_key), ['business_proof']);
});

test('document definitions validate and preserve customized variant IDs', () => {
  const definition = { custom_variant_ids: [12], documents: [
    { document_key: 'pan_card', document_name: 'PAN card', requirement_type: 'mandatory', applies_to_variant_ids: null },
    { document_key: 'business_proof', document_name: 'Business proof', requirement_type: 'mandatory', applies_to_variant_ids: [12] },
  ] };
  const normalized = normaliseDocuments(definition, { variantIds: [11, 12], activeVariants: [{ id: 11, title: 'Personal' }, { id: 12, title: 'Business' }] });
  assert.deepEqual(normalized.errors, []);
  assert.deepEqual(normalized.custom_variant_ids, [12]);
  assert.deepEqual(normalized.warnings, []);
});

test('status after payment depends only on mandatory documents', () => {
  assert.equal(statusAfterPayment([]), 'payment_done');
  assert.equal(statusAfterPayment([{ requirement: 'optional' }]), 'payment_done');
  assert.equal(statusAfterPayment([{ requirement: 'mandatory' }]), 'documents_pending');
});

test('prefill only maps the signed-in customer profile', () => {
  const fields = F.normaliseDefinition({ fields: [{ key: 'contact_email', label: 'Contact email', input_type: 'email', prefill: 'email' }] }).definition.fields;
  assert.deepEqual(F.prefillValues(fields, { email: 'me@example.invalid' }), { contact_email: 'me@example.invalid' });
});

test('shared documents keep their editor mode without leaking into unselected custom variants', () => {
  const normalized = normaliseDocuments({ custom_variant_ids: [11, 12], documents: [
    { document_key: 'pan_card', document_name: 'PAN card', requirement_type: 'mandatory', applies_to_variant_ids: [11], is_common: true },
    { document_key: 'proof', document_name: 'Proof', requirement_type: 'mandatory', applies_to_variant_ids: [12] },
  ] }, { variantIds: [11, 12] });
  assert.deepEqual(normalized.errors, []);
  assert.equal(normalized.documents[0].is_common, true);
  for (const [variantId, key] of [[11, 'pan_card'], [12, 'proof']]) {
    const docs = F.resolveDocuments(normalized.documents, { variantId, custom_variant_ids: normalized.custom_variant_ids });
    assert.deepEqual(docs.map(doc => doc.document_key), [key]);
  }
});
