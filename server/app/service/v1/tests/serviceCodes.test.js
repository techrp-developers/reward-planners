const test = require('node:test');
const assert = require('node:assert/strict');
const { codePrefix, nextCode } = require('../utils/serviceCodes');

test('code prefix comes from the first letters of the name', () => {
  assert.equal(codePrefix('Income Tax Return'), 'IT');
  assert.equal(codePrefix('GST registration'), 'GR');
  assert.equal(codePrefix('Passport'), 'PA');
  assert.equal(codePrefix('A'), 'AX');
  assert.equal(codePrefix('  123 '), 'SV');
});

test('next code takes the next number for the prefix across services and variants', async () => {
  const conn = { query: async (sql, args) => {
    assert.deepEqual(args, ['IT%', 'IT%']);
    return [[{ code: 'IT001' }, { code: 'IT007' }, { code: 'ITX12' }, { code: null }]];
  } };
  assert.equal(await nextCode(conn, 'Income Tax'), 'IT008');
  const empty = { query: async () => [[]] };
  assert.equal(await nextCode(empty, 'Proprietorship Firm'), 'PF001');
});
