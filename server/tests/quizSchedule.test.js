const { test } = require('node:test');
const assert = require('node:assert/strict');
const dbPath = require.resolve('../config/database');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
const { validate } = require('../controllers/quizScheduleController');
const { istNow, liveQuestions } = require('../app/games/v1/quizSchedule');

const question = (n) => ({ question: `Question ${n}?`, options: ['A', 'B', 'C', 'D'], correct_index: 1 });
const body = (overrides) => ({ status: 'published', start_time: '09:30', questions: [1, 2, 3, 4, 5].map(question), ...overrides });

test('quiz dates and times follow India time across the UTC day boundary', () => {
  assert.deepEqual(istNow(Date.parse('2026-11-30T18:29:59Z')), { date: '2026-11-30', time: '23:59:59' });
  assert.deepEqual(istNow(Date.parse('2026-11-30T18:30:00Z')), { date: '2026-12-01', time: '00:00:00' });
});
test('an incomplete live quiz is ignored', async () => {
  const rows = (count) => ({ execute: async () => [Array(count).fill({})] });
  assert.equal((await liveQuestions(rows(4))).length, 0);
  assert.equal((await liveQuestions(rows(5))).length, 5);
});
test('scheduling needs five questions while a draft may be partial', () => {
  assert.equal(validate(body()).startTime, '09:30:00');
  assert.match(validate(body({ questions: [question(1)] })).error, /exactly 5/);
  assert.equal(validate(body({ status: 'draft', questions: [question(1)] })).error, undefined);
});
test('rejects bad times, options and answers', () => {
  const draft = (change) => validate(body({ status: 'draft', questions: [{ ...question(1), ...change }] })).error;
  assert.ok(validate(body({ start_time: '24:00' })).error);
  assert.ok(validate(body({ status: 'live' })).error);
  assert.ok(draft({ options: ['A', 'B', 'C'] }));
  assert.ok(draft({ options: ['A', 'a ', 'C', 'D'] }));
  assert.ok(draft({ options: ['A', ' ', 'C', 'D'] }));
  assert.ok(draft({ correct_index: 4 }));
  assert.ok(draft({ correct_index: '1' }));
  assert.ok(draft({ question: '  ' }));
});
