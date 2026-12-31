const settings = require('./notificationSettings');
const db = require('../../../../config/database');
const { enqueueWhatsApp } = require('../../../../services/whatsapp/waEnqueueService');
const { normalizeIndianMobile } = require('../../../../services/whatsapp/phone');

const clean = value => String(value || '-').replace(/\s+/g, ' ').trim() || '-';

async function send(eventName, ctx, phone, occurrence = '') {
  try {
    const result = await enqueueWhatsApp({ eventName, ctx: {
      ...ctx, phone,
      idempotency_key: [eventName, ctx.order_id, normalizeIndianMobile(phone), occurrence].join('|'),
    } });
    if (!result.ok) console.warn('[CR WhatsApp]', eventName, ctx.order_id, result.reason);
    return result.ok;
  } catch (error) {
    console.error('[CR WhatsApp]', eventName, ctx.order_id, error.code);
  }
}

function admins(event, ctx, occurrence, recipients) {
  const configured = recipients || process.env.CR_ADMIN_WHATSAPP_NUMBERS || process.env.ADMIN_WHATSAPP_NUMBERS || '';
  const phones = [...new Set(configured.split(',').map(normalizeIndianMobile).filter(Boolean))];
  if (phones.length !== 2) console.warn('[CR WhatsApp] Expected two admins, found', phones.length);
  if (phones.length > 2) return []; // Avoid sharing leads with an ambiguous recipient list.
  return phones.map(phone => send(event, ctx, phone, occurrence));
}

async function providerLead(providerId, ctx) {
  try {
    const [partners] = await db.execute(
      `SELECT p.phone, COALESCE(NULLIF(p.contact_name,''),p.business_name) name
       FROM service_partner_verticals v JOIN service_partners p ON p.id=v.partner_id
       WHERE v.vertical_code='CLEAN_RESTORATION' AND v.provider_ref_id=?
         AND v.status='ACTIVE' AND p.status='ACTIVE' LIMIT 2`, [providerId]);
    if (partners.length !== 1) return console.warn('[CR WhatsApp] No unique active partner', providerId);
    await send('cr_provider_new_lead', { ...ctx, provider_name: clean(partners[0].name) }, partners[0].phone);
  } catch (error) {
    console.warn('[CR WhatsApp] Partner lookup failed', providerId, error.code);
  }
}


async function configuration() {
  try { return await settings.read(); }
  catch (error) {
    console.warn('[CR WhatsApp] Settings unavailable', error.code);
    // Preserve receipts, but never send a lead to an unexpected fallback on read errors.
    return error.code === 'ER_NO_SUCH_TABLE' ? null : { admins: ' ', rules: [] };
  }
}

async function routed(config, lead, mode) {
  const groups = new Map();
  for (const item of lead.items) {
    const rule = settings.resolve(config.rules, lead.providerId, lead.type, item.categoryId);
    if (!rule || rule.mode !== mode) continue;
    const key = [normalizeIndianMobile(rule.phone), rule.template].join('|');
    if (!groups.has(key)) groups.set(key, { rule, items: [] });
    groups.get(key).items.push(item);
  }
  return Promise.all([...groups.values()].map(({ rule, items }) =>
    send(rule.template, {
      order_id: lead.enquiryNo, provider_name: clean(lead.providerName || 'Service Partner'),
      service_name: clean(lead.serviceTypeName), area: clean(lead.city), items: describe(items),
    }, rule.phone, mode)));
}

function describe(items) {
  const summary = items.map(item => clean(item.itemName) + ' x' + item.quantity).join(', ');
  return summary.length > 300 ? summary.slice(0, 297) + '...' : summary;
}

exports.received = async lead => {
  const { enquiryNo, name, mobile, city, serviceTypeName, items, providerId, consent } = lead;
  const config = await configuration();
  const ctx = {
    order_id: enquiryNo, customer_name: clean(name), customer_mobile: mobile,
    area: clean(city), service_name: clean(serviceTypeName), items: describe(items),
  };
  await Promise.all([
    send('cr_enquiry_received', ctx, mobile),
    ...admins('cr_office_new_lead', ctx, '', config?.admins),
    consent && (config ? routed(config, lead, 'auto') : providerLead(providerId, ctx)),
  ]);
};

exports.manual = async id => {
  const [[lead]] = await db.execute(
    `SELECT e.enquiry_no enquiryNo, CAST(e.provider_id AS CHAR) providerId, p.name providerName,
       CAST(e.service_type_id AS CHAR) type, t.name serviceTypeName, e.city_area city
     FROM essential_clean_restoration_enquiries e
     JOIN essential_clean_restoration_providers p ON p.id=e.provider_id AND p.is_active=1
     JOIN essential_clean_restoration_service_types t ON t.id=e.service_type_id
     WHERE e.id=? AND e.partner_share_consent_at IS NOT NULL AND e.status IN ('NEW','CONTACTED','FOLLOW_UP')`, [id]);
  if (!lead) throw Object.assign(new Error('An open enquiry with sharing consent and an active provider is required.'), { status: 409 });
  [lead.items] = await db.execute(
    'SELECT CAST(category_id AS CHAR) categoryId,item_name itemName,quantity FROM essential_clean_restoration_enquiry_items WHERE enquiry_id=? ORDER BY id', [id]);
  const results = await routed(await settings.read() || { rules: [] }, lead, 'manual');
  if (!results.length) throw Object.assign(new Error('No manual notification rule matches this enquiry.'), { status: 409 });
  if (!results.every(Boolean)) throw Object.assign(new Error('Some provider alerts could not be queued. Retry to queue missing alerts.'), { status: 503 });
};

exports.followUp = async (row, date) => {
  const config = await configuration();
  await Promise.all(admins('cr_support_followup', {
    order_id: row.enquiry_no, customer_name: clean(row.customer_name),
    customer_mobile: row.customer_mobile, reason: 'Follow-up scheduled for ' + date + ' UTC',
  }, date, config?.admins));
};
