const test = require('node:test');
const assert = require('node:assert/strict');
const render = require('../services/invoicePdf');

const paid = {
  paymentId: '12345', enquiryNo: 'SAMPLE-001', customerName: 'Sample Customer',
  providerCode: 'UNITED_SHINE', providerName: 'United Shine', paidAt: '2026-12-23T05:00:00Z',
  method: 'RAZORPAY', transactionId: 'SAMPLE-PAYMENT', total: '1100.00', pickupFee: '100.00',
  coins: 120, paid: '980.00',
};
const items = [
  { categoryName: 'Sports shoes', itemName: 'Sneaker cleaning', quantity: 2, finalPrice: '650.00' },
  { categoryName: 'Bag & backpack', itemName: 'Backpack cleaning', quantity: 1, finalPrice: '350.00' },
];

test('paid invoice uses owner, final line amounts and recorded payment', async () => {
  const file = require.resolve('../../../../config/database');
  const notify = require.resolve('../../../common/utils/notification');
  let payment = paid;
  const db = {
    query: async () => [[{ n: 1 }]],
    execute: async (sql, args) => {
      if (sql.includes('category_name_snapshot')) return [items];
      assert.match(sql, /p.status='PAID'/);
      assert.match(sql, /p.bill_version=e.final_bill_version/);
      if (args.length === 2) {
        assert.match(sql, /WHERE e.id=\? AND e.customer_user_id=\?/);
        if (args[1] !== 42) return [[]];
      }
      return [[payment]];
    },
  };
  require.cache[file] = { loaded: true, exports: db };
  require.cache[notify] = { loaded: true, exports: {} };
  const { invoice } = require('../services/paymentService');
  const bill = await invoice('1', 42);
  assert.equal(bill.subtotal, 1000);
  assert.deepEqual(await invoice('1', 9, { staff: true }), bill);
  await assert.rejects(invoice('1', 9), { status: 404 });
  await assert.rejects(invoice('1', null), { status: 404 });
  payment = { ...paid, paymentId: null };
  await assert.rejects(invoice('1', 42), { code: 'INVOICE_NOT_READY' });
  payment = { ...paid, paid: '500' };
  await assert.rejects(invoice('1', 42), { code: 'INVOICE_BILL_MISMATCH' });
});

test('PDF uses the supplied partner image only for United Shine and paginates', async () => {
  const bill = { ...paid, items, subtotal: 1000 };
  const pdf = await render(bill);
  const logo = require('node:fs').readFileSync(require.resolve('../../../../templates/assets/united-shine.jpg'));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.includes(logo));
  assert.equal(pdf.toString('latin1').match(/\/Type \/Page\b/g).length, 1);
  const other = await render({ ...bill, providerCode: 'OTHER', providerName: 'Example', items: Array(20).fill(items[0]) });
  assert.ok(!other.includes(logo));
  assert.ok(other.toString('latin1').match(/\/Type \/Page\b/g).length > 1);
  if (process.env.CR_SAMPLE_PDF) require('node:fs').writeFileSync(process.env.CR_SAMPLE_PDF, pdf);
});
