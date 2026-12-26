const test = require('node:test');
const assert = require('node:assert/strict');
const { documentStatus, refreshItemStatuses } = require('../utils/serviceDocumentSlots');

test('new requests, rejected replacements and final review have distinct statuses', () => {
  const slot = { document_key: 'requested_' + 'a'.repeat(32), uploaded: 0 };
  assert.equal(documentStatus(slot), 'new_document_requested');
  slot.uploaded = 1;
  slot.verification_status = 'rejected';
  assert.equal(documentStatus(slot), 'resubmission_required');
  slot.verification_status = 'pending';
  assert.equal(documentStatus(slot), 'submitted');
});

test('only final submission advances a reopened item with all mandatory files', async () => {
  const order = { id: 7, status: 'documents_uploaded' };
  const slot = { id: 2, uploaded: 1, verification_status: 'rejected' };
  const conn = { async query(sql) {
    if (sql.includes('FROM service_order_document_slots')) return [[slot]];
    if (sql.includes('FROM service_order_document_requirements')) return [[{ slot_id: 2, service_order_id: 7, requirement: 'mandatory' }]];
    if (sql.includes('FROM service_order_booking_details')) return [[]];
    if (sql.includes('FROM service_orders')) return [[order]];
    assert.match(sql, /^UPDATE service_orders/);
    order.status = sql.match(/SET status='([^']+)'/)[1];
  }};
  assert.deepEqual((await refreshItemStatuses(conn, 'parent')).reopened, [7]);
  assert.deepEqual((await refreshItemStatuses(conn, 'parent')).uploaded, []);
  slot.verification_status = 'pending';
  await refreshItemStatuses(conn, 'parent', { final: false });
  assert.equal(order.status, 'documents_pending');
  assert.deepEqual((await refreshItemStatuses(conn, 'parent')).uploaded, [7]);
  assert.equal(order.status, 'documents_uploaded');
});
