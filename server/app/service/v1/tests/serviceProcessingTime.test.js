const test = require('node:test');
const assert = require('node:assert/strict');
const { processingTime } = require('../utils/serviceProcessingTime');
const { createServiceMasterModel } = require('../models/serviceMasterModel');

test('processing estimates accept numbers, ranges and descriptive text', async () => {
  for (const [input, expected] of [[5,'5'], [' 2-7 days ', '2-7 days'], ['On approval','On approval'], ['',null], [null,null]]) {
    assert.equal(processingTime(input),expected);
    const fields = await createServiceMasterModel({}).serviceFields({}, { estimated_days: input });
    assert.equal(fields.estimated_days,expected);
  }
  assert.throws(()=>processingTime('a'.repeat(101)), /Estimated processing time/);
  assert.throws(()=>processingTime({days:5}), /must be text/);
});
