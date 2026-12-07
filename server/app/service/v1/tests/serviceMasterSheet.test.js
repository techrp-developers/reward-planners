const test = require('node:test');
const assert = require('node:assert/strict');
const { rows } = require('./fixtures/service-master-pricing.json');
const { parseAmount, parsePercent, parseFaq, parseDocuments, normaliseWorkbook } = require('../utils/serviceMasterSheet');

const { records, fileErrors } = normaliseWorkbook({ pricing: rows, information: null }, 'pricing_only');
const byCode = new Map(records.map(record => [record.code, record]));

test('all 38 Service Master rows parse without errors', () => {
  assert.deepEqual(fileErrors, []);
  assert.equal(records.length, 38);
  assert.deepEqual(records.filter(record => record.errors.length).map(record => [record.code, record.errors]), []);
});

test('series counts: IT 4, JP 9, FP 5, DP 20; 7 enquiry-only', () => {
  const count = prefix => records.filter(record => record.code.startsWith(prefix)).length;
  assert.deepEqual([count('IT'), count('JP'), count('FP'), count('DP')], [4, 9, 5, 20]);
  assert.deepEqual(records.filter(record => record.pricing.pricing_mode === 'enquiry_only').map(record => record.code).sort(),
    ['FP002', 'FP013', 'FP014', 'FP015', 'JP021', 'JP025', 'JP026']);
});

test('every fixed-price row reproduces the sheet Amount Payable through the pricing engine', () => {
  for (const record of records.filter(item => item.pricing.pricing_mode === 'fixed_price')) {
    assert.equal(record.check.with_max, record.pricing.sheet_payable, record.code);
  }
});

test('spec checkpoints', () => {
  const expected = { IT002: '708.00', IT0021: '2124.00', DP001: '250.60', DP009: '2997.10', DP011: '252.00', DP013: '6180.00', JP028: '14160.00' };
  for (const [code, payable] of Object.entries(expected)) assert.equal(byCode.get(code).check.with_max, payable, code);
  assert.equal(byCode.get('IT002').check.without, '1062.00');
});

test('At Actual and fixed fees are classified, not zeroed', () => {
  assert.equal(byCode.get('JP028').pricing.govt_fee_type, 'at_actual');
  assert.equal(byCode.get('JP028').pricing.govt_fee, null);
  assert.equal(byCode.get('DP001').pricing.govt_fee_type, 'fixed');
  assert.equal(byCode.get('IT002').pricing.govt_fee_type, 'none');
  assert.equal(byCode.get('IT002').pricing.govt_fee, '0.00');
});

test('fractional reward gains are flagged (DP009, DP012)', () => {
  assert.deepEqual(records.filter(record => record.warnings.some(w => /fractional/.test(w))).map(record => record.code), ['DP009', 'DP012']);
});

test('amount parsing distinguishes blank, zero, enquiry, at actual and invalid', () => {
  assert.equal(parseAmount('').kind, 'blank');
  assert.deepEqual(parseAmount('0.00'), { kind: 'amount', raw: '0.00', value: '0.00', zero: true });
  assert.equal(parseAmount('2,500.00').value, '2500.00');
  assert.equal(parseAmount('₹ 1,385').value, '1385.00');
  assert.equal(parseAmount('Enquiry').kind, 'enquiry');
  assert.equal(parseAmount('At Actual').kind, 'at_actual');
  assert.equal(parseAmount('approx 500').kind, 'invalid');
  assert.equal(parsePercent('18.0%'), '18.00');
  assert.equal(parsePercent('0.18'), '18.00');
});

test('validation catches duplicates, mismatched payable and bad redemption', () => {
  const bad = [
    { ...rows[0], 'Amount Payable ₹': '700.00' },
    { ...rows[0] },
    { ...rows[1], 'Reward Redemption Discount ₹': '9,999.00' },
    { ...rows[2], 'Govt. / Statutory Fees ₹': '' },
  ];
  const { records: result } = normaliseWorkbook({ pricing: bad, information: null }, 'pricing_only');
  assert.ok(result[0].errors.some(e => /mismatch/.test(e)));
  assert.ok(result[1].errors.some(e => /appears 2 times/.test(e)));
  assert.ok(result[2].errors.some(e => /cannot exceed MRP/.test(e)));
  assert.ok(result[3].errors.some(e => /blank means unknown/.test(e)));
});

test('conditional documents keep their condition; FAQs split into Q/A', () => {
  const docs = parseDocuments('PAN; Form 16, if salaried', 'Capital gains statements');
  assert.deepEqual(docs.map(doc => [doc.document_name, doc.requirement_type, doc.condition_note]), [
    ['PAN', 'mandatory', null], ['Form 16', 'conditional', 'if salaried'], ['Capital gains statements', 'conditional', "Required when applicable to the customer's case"],
  ]);
  assert.deepEqual(parseFaq('FAQ\n\nQ1. Who can apply?\nAnyone.\n\nQ2. How long?\nA2. Two days.'), [
    { question: 'Who can apply?', answer: 'Anyone.' }, { question: 'How long?', answer: 'Two days.' },
  ]);
});
