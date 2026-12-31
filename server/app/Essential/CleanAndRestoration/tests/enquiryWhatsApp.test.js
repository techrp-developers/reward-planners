const test = require('node:test');
const assert = require('node:assert/strict');
const path = require.resolve('../../../../config/database');
const queued = new Map();
require.cache[path] = { loaded: true, exports: {
  execute: async sql => sql.includes('essential_whatsapp_settings') ? [[]] : [[{ name: 'Partner', phone: '9876543213' }]],
  query: async (sql, values) => {
    if (sql.includes('FROM wa_rules')) return [[{ template_key: values[0] }]];
    if (sql.includes('FROM wa_templates')) return [[{ body_values_count: values[0] === 'cr_support_followup' ? 4 : 5 }]];
    assert.match(sql, /INSERT INTO wa_queue/);
    queued.set(values[7], [values[1], values[3], JSON.parse(values[4])]);
  },
} };
const whatsapp = require('../services/enquiryWhatsApp');

test('receipt, distinct admins, consent, provider and rescheduled follow-ups', async () => {
  process.env.CR_ADMIN_WHATSAPP_NUMBERS = '9876543211,9876543212,+919876543211';
  const lead = { enquiryNo: 'RP-1', name: 'Rahul', mobile: '9876543210', city: 'West',
    serviceTypeName: 'Cleaning', items: [{ itemName: 'Sports\nShoe', quantity: 2 }], providerId: 1 };
  await whatsapp.received(lead);
  assert.equal(queued.size, 3);
  await whatsapp.received({ ...lead, consent: true });
  const office = ['RP-1', 'Rahul', lead.mobile, 'Cleaning', 'West'];
  assert.deepEqual([...queued.values()], [
    ['cr_enquiry_received', '+919876543210', ['Rahul', 'RP-1', 'Cleaning', 'Sports Shoe x2', 'West']],
    ['cr_office_new_lead', '+919876543211', office],
    ['cr_office_new_lead', '+919876543212', office],
    ['cr_provider_new_lead', '+919876543213', ['Partner', 'RP-1', 'Cleaning', 'Sports Shoe x2', 'West']],
  ]);
  const row = { enquiry_no: 'RP-1', customer_name: 'Rahul', customer_mobile: lead.mobile };
  await whatsapp.followUp(row, '2027-01-01 12:00:00');
  await whatsapp.followUp(row, '2027-01-02 12:00:00');
  assert.equal(queued.size, 8);
  assert.deepEqual([...queued.values()][4], ['cr_support_followup', '+919876543211',
    ['RP-1', 'Rahul', lead.mobile, 'Follow-up scheduled for 2027-01-01 12:00:00 UTC']]);
});

test('rules isolate categories, honour consent and suppress disabled and manual items', async t => {
  const settings = require('../services/notificationSettings');
  const base = { provider: '', type: '', category: '', phone: '9876543213', mode: 'auto', template: 'cr_provider_new_lead' };
  const rules = [base, { ...base, type: '1', phone: '9876543214' },
    { ...base, type: '1', category: '2' },
    { ...base, type: '1', category: '3', mode: 'off' },
    { ...base, type: '1', category: '4', mode: 'manual' }];
  t.mock.method(settings, 'read', async () => ({ admins: '9876543211', rules }));
  queued.clear();
  const lead = { enquiryNo: 'RP-2', name: 'Rahul', mobile: '9876543210', city: 'West',
    serviceTypeName: 'Cleaning', type: '1', providerId: '7', providerName: 'Team',
    items: [1,2,3,4].map(categoryId => ({ categoryId, itemName: 'Item ' + categoryId, quantity: 1 })) };
  await whatsapp.received(lead);
  assert.equal(queued.size, 2);
  await whatsapp.received({ ...lead, consent: true });
  assert.deepEqual([...queued.values()].slice(2).map(([,phone,body]) => [phone, body[3]]),
    [['+919876543214', 'Item 1 x1'], ['+919876543213', 'Item 2 x1']]);
  t.mock.method(require(path), 'execute', async sql => sql.includes('partner_share_consent_at') ? [[lead]] : [lead.items]);
  await whatsapp.manual('2');
  assert.equal([...queued.values()].at(-1)[2][3], 'Item 4 x1');
  assert.equal(settings.resolve(rules, '7', '5', '1'), base);
});

test('settings reject incomplete phone numbers and duplicate scopes', async t => {
  const settings = require('../services/notificationSettings');
  const rule = { provider: '', type: '', category: '', phone: '987654321', mode: 'auto', template: 'cr_provider_new_lead' };
  t.mock.method(settings, 'options', async () => ({ templates: [rule.template] }));
  await assert.rejects(settings.save({ admins: '', rules: [rule] }), /10-digit/);
  rule.phone = '9876543210';
  await assert.rejects(settings.save({ admins: '', rules: [rule,rule] }), /one rule/);
});
