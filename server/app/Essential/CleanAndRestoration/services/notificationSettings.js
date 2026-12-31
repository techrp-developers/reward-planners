const db = require('../../../../config/database');
const catalogue = require('../models/catalogueModel');
const { normalizeIndianMobile } = require('../../../../services/whatsapp/phone');

const vertical = 'CLEAN_RESTORATION';
const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };

exports.read = async () => {
  const [[row]] = await db.execute('SELECT settings FROM essential_whatsapp_settings WHERE vertical_code=?', [vertical]);
  if (!row) return null;
  return typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings;
};

exports.options = async () => {
  const [templates] = await db.execute(
    `SELECT DISTINCT r.event_name name FROM wa_rules r JOIN wa_templates t ON t.template_key=r.template_key
     WHERE r.is_active=1 AND t.is_active=1 AND r.company_id IS NULL AND t.company_id IS NULL
       AND r.event_name=t.template_key AND t.body_values_count=5
       AND r.event_name REGEXP '^cr_provider_new_lead(_[a-z0-9_]+)?$'`);
  const [categories] = await db.execute(
    'SELECT CAST(id AS CHAR) id, name, CAST(service_type_id AS CHAR) type FROM essential_clean_restoration_categories WHERE is_active=1 ORDER BY name');
  return { providers: await catalogue.providers(), types: await catalogue.types(), categories,
    templates: templates.map(t => t.name) };
};

exports.save = async (body, user) => {
  const { admins, rules } = body || {};
  if (typeof admins !== 'string' || !Array.isArray(rules) || !rules.length || rules.length > 100)
    invalid('Provide a default rule and up to 99 overrides.');
  const numbers = admins.trim() ? admins.split(',').map(normalizeIndianMobile) : [];
  if (numbers.includes(null) || numbers.length > 2 || new Set(numbers).size !== numbers.length)
    invalid('Enter up to two distinct Indian admin numbers separated by a comma.');
  const options = await exports.options();
  const scopes = new Set();
  const validated = rules.map(rule => {
    const { provider, type, category, mode, template, phone } = rule || {};
    if (![provider, type, category, phone].every(value => typeof value === 'string') ||
        (provider && !options.providers.some(p => p.id === provider)) ||
        (type && !options.types.some(t => t.id === type)) ||
        (category && !options.categories.some(c => c.id === category && c.type === type)))
      invalid('Choose an active provider, service and matching category or leave them unrestricted.');
    const key = [provider, type, category].join('|');
    if (scopes.has(key)) invalid('Each combination can have only one rule.');
    scopes.add(key);
    if (!['auto', 'manual', 'off'].includes(mode) || !options.templates.includes(template))
      invalid('Choose an available template and delivery mode.');
    const mobile = normalizeIndianMobile(phone);
    if (!mobile && (phone || mode !== 'off')) invalid('Enter a valid 10-digit provider number.');
    return { provider, type, category, mode, template, phone: mobile || '' };
  });
  if (rules[0].provider || rules[0].type || rules[0].category) invalid('The first rule must cover all services.');
  const settings = { admins: numbers.join(','), rules: validated };
  await db.execute(
    `INSERT INTO essential_whatsapp_settings (vertical_code,settings,updated_by) VALUES (?,?,?)
     ON DUPLICATE KEY UPDATE settings=VALUES(settings), updated_by=VALUES(updated_by)`,
    [vertical, JSON.stringify(settings), user]);
  return settings;
};

// Category overrides service type. An assigned-provider match wins within the same scope.
exports.resolve = (rules, provider, type, category) => {
  let best = null, score = -1;
  for (const rule of rules) {
    if ((rule.provider && rule.provider !== String(provider)) ||
        (rule.type && rule.type !== String(type)) ||
        (rule.category && rule.category !== String(category))) continue;
    const weight = (rule.category ? 4 : 0) + (rule.type ? 2 : 0) + (rule.provider ? 1 : 0);
    if (weight > score) { best = rule; score = weight; }
  }
  return best;
};
