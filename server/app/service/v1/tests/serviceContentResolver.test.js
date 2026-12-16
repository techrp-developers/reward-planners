// Pure resolution rules for common service content + variant overrides (no database).
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../utils/serviceContentResolver');

const common = {
  description: 'Common description',
  rows: [
    { section_type: 'features', title: null, content: ['A', 'B'] },
    { section_type: 'journey', title: 'How it works', content: [['Step', 'Text']] },
    { section_type: 'faq', title: 'FAQ', content: [{ question: 'Q', answer: 'A' }] },
  ],
};

test('no override rows: every section inherits; empty common sections are not configured', () => {
  const out = R.resolveVariant(common, []);
  assert.deepEqual(out.sources, { description: 'inherited', included: 'inherited', journey: 'inherited', important: 'not_configured', faq: 'inherited' });
  assert.equal(out.description, 'Common description');
  assert.deepEqual(out.rows.map(r => r.section_type), ['features', 'journey', 'faq']);
});

test('override rows replace that section only; a marker row keeps the section intentionally empty', () => {
  const out = R.resolveVariant(common, [
    { section_type: 'features', title: null, content: ['Own'] },
    { section_type: 'journey', title: null, content: [] },
    { section_type: 'description', title: null, content: '' },
  ]);
  assert.equal(out.sources.included, 'custom');
  assert.equal(out.sources.journey, 'custom');
  assert.equal(out.sources.description, 'custom');
  assert.equal(out.description, '', 'empty custom description does not fall back to common');
  assert.deepEqual(out.rows.find(r => r.section_type === 'features').content, ['Own']);
  assert.equal(out.rows.some(r => r.section_type === 'journey'), false, 'marker rows are never sent');
  assert.deepEqual(out.rows.find(r => r.section_type === 'faq').content, [{ question: 'Q', answer: 'A' }]);
});

test('existing data (variant rows, no common rows) resolves exactly as before', () => {
  const legacy = [{ section_type: 'features', title: null, content: ['X'] }, { section_type: 'paragraph', title: 'Note', content: ['Y'] }];
  const out = R.resolveVariant({ description: '', rows: [] }, legacy);
  assert.deepEqual(out.rows, legacy);
  assert.deepEqual(R.formatVariantSections(out.rows).paragraphs, [{ title: 'Note', content: ['Y'] }]);
});

test('common_* service sections are internal and filtered from the app payload', () => {
  const list = [{ section_type: 'faq' }, { section_type: 'common_features' }, { section_type: 'info_cards' }];
  assert.deepEqual(R.publicServiceSections(list).map(s => s.section_type), ['faq', 'info_cards']);
  assert.deepEqual(R.commonFrom({ description: 'd' }, [{ section_type: 'common_journey', title: 't', content: '[["a","b"]]' }, { section_type: 'info_cards', title: 'x', content: '[]' }]).rows,
    [{ section_type: 'journey', title: 't', content: [['a', 'b']] }]);
});
