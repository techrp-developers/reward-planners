// Service support contacts and trust statistics (migrations 20261204_01 + 20261204_02).
//
// Support: dashboard-managed contacts with scope service > category > default. Customers see
// only APPROVED and ACTIVE contacts; nothing is invented when none is configured (the app
// hides the support card). No online/availability status is returned: there is no live
// availability source.
//
// Trust statistics: label/value with evidence. Customers see only APPROVED, unexpired claims;
// with none, the section is hidden. Unverified figures are never generated or restored.
const P = require('../utils/managerPolicy');
const { readinessSchemaReady } = require('../utils/serviceReadinessSchema');

const SCOPES = ['default', 'category', 'service'];
const json = value => (value == null ? null : JSON.stringify(value));
const conflict = (message, code, status = 409) => Object.assign(new Error(message), { status, code });

/** Indian phone numbers: mobile (+91 optional), toll-free 1800/1860, landline with STD code. */
function normalisePhone(value, label, { mobileOnly = false } = {}) {
  if (value == null || String(value).trim() === '') return null;
  const raw = String(value).replace(/[\s()-]/g, '');
  const mobile = raw.match(/^(?:\+?91|0)?([6-9]\d{9})$/);
  if (mobile) return `+91${mobile[1]}`;
  if (mobileOnly) throw P.invalid(`${label} must be a 10-digit Indian mobile number (WhatsApp).`);
  if (/^18[06]0\d{6,7}$/.test(raw)) return raw;
  if (/^0\d{9,10}$/.test(raw)) return raw;
  throw P.invalid(`${label} must be an Indian mobile, landline (with STD code) or 1800/1860 number.`);
}
function normaliseEmail(value) {
  if (value == null || String(value).trim() === '') return null;
  const email = String(value).trim().toLowerCase();
  if (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) throw P.invalid('Enter a valid support e-mail.');
  return email;
}
const optionalText = (value, label, max) => (value == null || String(value).trim() === '' ? null : P.text(value, label, max));

function createSupportTrustModel(db) {
  async function ready(conn = db) {
    if (!(await readinessSchemaReady(conn))) throw P.invalid('Service readiness migrations 20261204_01 and 20261204_02 are required.', 503);
  }
  async function transaction(work) {
    const conn = await db.getConnection();
    try { await conn.beginTransaction(); const out = await work(conn); await conn.commit(); return out; }
    catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  }
  const audit = (conn, actor, entity, id, action, reason, before, after) => conn.execute(
    `INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json) VALUES (?,'in_house',?,?,?,?,?,?)`,
    [actor, entity, id, action, String(reason).slice(0, 500), json(before), json(after) ?? '{}']);
  async function scopeTarget(conn, scope, scopeId) {
    if (!SCOPES.includes(scope)) throw P.invalid('Scope must be default, category or service.');
    if (scope === 'default') return null;
    const id = P.id(scopeId);
    const [[row]] = await conn.query(`SELECT id FROM ${scope === 'service' ? 'services' : 'service_categories'} WHERE id=?`, [id]);
    if (!row) throw P.invalid(`${scope === 'service' ? 'Service' : 'Category'} not found.`, 404);
    return id;
  }

  // ------------------------------------------------------------------ support (manager)
  async function listSupport() {
    await ready();
    const [rows] = await db.query(`SELECT c.*, u.name AS updated_by_name, a.name AS approved_by_name,
        CASE c.scope WHEN 'service' THEN (SELECT name FROM services WHERE id=c.scope_id) WHEN 'category' THEN (SELECT name FROM service_categories WHERE id=c.scope_id) ELSE 'All services' END AS scope_name
      FROM service_support_contacts c LEFT JOIN eusers u ON u.user_id=c.updated_by LEFT JOIN eusers a ON a.user_id=c.approved_by
      ORDER BY FIELD(c.scope,'default','category','service'), c.scope_id`);
    const [[company]] = await db.query('SELECT company_email, company_phone FROM app_settings ORDER BY id LIMIT 1').catch(() => [[null]]);
    // Shown to managers as a starting point only; never returned to customers unless saved and approved.
    return { contacts: rows, company_contact: company ? { email: company.company_email || null, phone: company.company_phone || null } : null };
  }

  /** Create or update the contact for a scope. Any change returns it to draft (needs approval). */
  async function saveSupport(body, actor) {
    await ready();
    return transaction(async conn => {
      const scope = body.scope, scopeId = await scopeTarget(conn, scope, body.scope_id);
      const data = {
        heading: P.text(body.heading, 'Heading', 120),
        message: optionalText(body.message, 'Description', 500),
        call_number: normalisePhone(body.call_number, 'Call number'),
        whatsapp_number: normalisePhone(body.whatsapp_number, 'WhatsApp number', { mobileOnly: true }),
        email: normaliseEmail(body.email),
        working_hours: optionalText(body.working_hours, 'Working hours', 150),
        is_active: body.is_active === false || body.is_active === 0 || body.is_active === '0' ? 0 : 1,
      };
      if (!data.call_number && !data.whatsapp_number && !data.email) throw P.invalid('Add at least one way to contact support (call, WhatsApp or e-mail).');
      const reason = P.text(body.reason, 'Change reason', 500);
      const [[before]] = await conn.query('SELECT * FROM service_support_contacts WHERE scope=? AND scope_id <=> ? FOR UPDATE', [scope, scopeId]);
      let id = before?.id;
      if (before) {
        await conn.query(`UPDATE service_support_contacts SET heading=?, message=?, call_number=?, whatsapp_number=?, email=?, working_hours=?, is_active=?, updated_by=?,
          approval_status='draft', approved_by=NULL, approved_at=NULL WHERE id=?`, [data.heading, data.message, data.call_number, data.whatsapp_number, data.email, data.working_hours, data.is_active, actor, id]);
      } else {
        id = (await conn.query(`INSERT INTO service_support_contacts (scope,scope_id,heading,message,call_number,whatsapp_number,email,working_hours,is_active,updated_by,approval_status)
          VALUES (?,?,?,?,?,?,?,?,?,?,'draft')`, [scope, scopeId, data.heading, data.message, data.call_number, data.whatsapp_number, data.email, data.working_hours, data.is_active, actor]))[0].insertId;
      }
      await audit(conn, actor, 'service_support_contacts', id, before ? 'updated' : 'created', reason, before || null, { scope, scope_id: scopeId, ...data, approval_status: 'draft' });
      return { id, ...data, scope, scope_id: scopeId, approval_status: 'draft' };
    });
  }

  async function approveSupport(id, body, actor, role) {
    await ready();
    return transaction(async conn => {
      const [[row]] = await conn.query('SELECT * FROM service_support_contacts WHERE id=? FOR UPDATE', [P.id(id)]);
      if (!row) throw P.invalid('Support contact not found.', 404);
      if (row.approval_status === 'approved') return { id: row.id, approval_status: 'approved' };
      if (Number(row.updated_by) === Number(actor) && role !== 'admin') throw conflict('Another Service Manager or an admin must approve this change.', 'SUPPORT_APPROVAL_SEPARATION', 403);
      await conn.query("UPDATE service_support_contacts SET approval_status='approved', approved_by=?, approved_at=NOW() WHERE id=?", [actor, row.id]);
      await audit(conn, actor, 'service_support_contacts', row.id, 'approved', P.text(body.reason || 'Approved', 'Approval note', 500), { approval_status: row.approval_status }, { approval_status: 'approved' });
      return { id: row.id, approval_status: 'approved' };
    });
  }

  /** Customer contact: approved + active, service > category > default; null when none. */
  async function effectiveSupport(conn, { serviceId = null, categoryId = null } = {}) {
    if (!(await readinessSchemaReady(conn))) return null;
    if (serviceId && !categoryId) { const [[s]] = await conn.query('SELECT category_id FROM services WHERE id=?', [serviceId]); categoryId = s?.category_id || null; }
    const [rows] = await conn.query(`SELECT scope, scope_id, heading, message, call_number, whatsapp_number, email, working_hours, approved_at
      FROM service_support_contacts WHERE is_active=1 AND approval_status='approved'
        AND ((scope='service' AND scope_id=?) OR (scope='category' AND scope_id=?) OR scope='default')`, [serviceId || 0, categoryId || 0]);
    const pick = rows.find(r => r.scope === 'service') || rows.find(r => r.scope === 'category') || rows.find(r => r.scope === 'default');
    if (!pick) return null;
    return {
      scope: pick.scope, heading: pick.heading, message: pick.message,
      call_number: pick.call_number, whatsapp_number: pick.whatsapp_number, email: pick.email, working_hours: pick.working_hours,
      channels: { call: Boolean(pick.call_number), whatsapp: Boolean(pick.whatsapp_number), email: Boolean(pick.email) },
      availability: null, // no live availability source: never show "online"
    };
  }

  // ------------------------------------------------------------------ trust claims
  async function listClaims() {
    await ready();
    const [rows] = await db.query(`SELECT t.*, a.name AS approved_by_name, u.name AS updated_by_name,
        CASE t.scope WHEN 'service' THEN (SELECT name FROM services WHERE id=t.scope_id) WHEN 'category' THEN (SELECT name FROM service_categories WHERE id=t.scope_id) ELSE 'All services' END AS scope_name
      FROM service_trust_claims t LEFT JOIN eusers a ON a.user_id=t.approved_by LEFT JOIN eusers u ON u.user_id=t.updated_by
      ORDER BY FIELD(t.status,'draft','approved','rejected','retired'), t.scope, t.scope_id, t.sort_order, t.id`);
    return rows;
  }

  /** Create/update a claim as draft. Editing an approved claim sends it back for approval. */
  async function saveClaim(id, body, actor) {
    await ready();
    return transaction(async conn => {
      const scope = body.scope || 'default', scopeId = await scopeTarget(conn, scope, body.scope_id);
      const data = {
        label: P.text(body.label, 'Metric label', 120),
        value: P.text(body.value, 'Metric value', 60),
        evidence: P.text(body.evidence, 'Evidence reference (report, data source or document)', 500),
        expires_at: body.expires_at ? String(body.expires_at).slice(0, 10) : null,
        sort_order: Number.isInteger(Number(body.sort_order)) ? Number(body.sort_order) : 0,
      };
      if (data.expires_at && !/^\d{4}-\d{2}-\d{2}$/.test(data.expires_at)) throw P.invalid('Expiry date must be YYYY-MM-DD.');
      if (/\b(100\s*%\s*(safe|secure|guarantee)|guarantee[ds]?|always|never fails?)\b/i.test(`${data.label} ${data.value}`)) throw P.invalid('Absolute guarantees cannot be published as trust statistics.');
      const reason = P.text(body.reason, 'Change reason', 500);
      let before = null;
      if (id) {
        [[before]] = await conn.query('SELECT * FROM service_trust_claims WHERE id=? FOR UPDATE', [P.id(id)]);
        if (!before) throw P.invalid('Trust statistic not found.', 404);
        await conn.query(`UPDATE service_trust_claims SET scope=?, scope_id=?, label=?, value=?, evidence=?, expires_at=?, sort_order=?, status='draft', approved_by=NULL, approved_at=NULL, updated_by=? WHERE id=?`,
          [scope, scopeId, data.label, data.value, data.evidence, data.expires_at, data.sort_order, actor, before.id]);
      } else {
        id = (await conn.query(`INSERT INTO service_trust_claims (scope,scope_id,label,value,evidence,status,expires_at,sort_order,created_by,updated_by) VALUES (?,?,?,?,?,'draft',?,?,?,?)`,
          [scope, scopeId, data.label, data.value, data.evidence, data.expires_at, data.sort_order, actor, actor]))[0].insertId;
      }
      await audit(conn, actor, 'service_trust_claims', Number(id), before ? 'updated' : 'created', reason, before, { scope, scope_id: scopeId, ...data, status: 'draft' });
      return { id: Number(id), status: 'draft' };
    });
  }

  async function reviewClaim(id, decision, body, actor, role) {
    await ready();
    if (!['approved', 'rejected', 'retired'].includes(decision)) throw P.invalid('Choose approve, reject or retire.');
    return transaction(async conn => {
      const [[row]] = await conn.query('SELECT * FROM service_trust_claims WHERE id=? FOR UPDATE', [P.id(id)]);
      if (!row) throw P.invalid('Trust statistic not found.', 404);
      if (decision === 'approved') {
        if (row.status !== 'draft') throw conflict('Only a draft can be approved.', 'TRUST_CLAIM_NOT_DRAFT');
        if (Number(row.updated_by) === Number(actor) && role !== 'admin') throw conflict('Another Service Manager or an admin must approve this statistic.', 'TRUST_APPROVAL_SEPARATION', 403);
        if (row.expires_at && new Date(`${String(row.expires_at).slice(0, 10)}T23:59:59+05:30`) < new Date()) throw P.invalid('This statistic has expired. Update it before approval.');
      }
      const reason = P.text(body.reason || (decision === 'approved' ? 'Approved' : ''), 'Reason', 500);
      await conn.query(`UPDATE service_trust_claims SET status=?, approved_by=${decision === 'approved' ? '?' : 'approved_by'}, approved_at=${decision === 'approved' ? 'NOW()' : 'approved_at'}, updated_by=? WHERE id=?`,
        decision === 'approved' ? [decision, actor, actor, row.id] : [decision, actor, row.id]);
      await audit(conn, actor, 'service_trust_claims', row.id, decision, reason, { status: row.status }, { status: decision });
      return { id: row.id, status: decision };
    });
  }

  /** Customer claims: approved and unexpired, for the service, its category and all services. */
  async function approvedClaims(conn, { serviceId = null, categoryId = null } = {}) {
    if (!(await readinessSchemaReady(conn))) return [];
    if (serviceId && !categoryId) { const [[s]] = await conn.query('SELECT category_id FROM services WHERE id=?', [serviceId]); categoryId = s?.category_id || null; }
    const [rows] = await conn.query(`SELECT id, scope, label, value FROM service_trust_claims
      WHERE status='approved' AND approved_at IS NOT NULL AND (expires_at IS NULL OR expires_at >= CURDATE())
        AND ((scope='service' AND scope_id=?) OR (scope='category' AND scope_id=?) OR scope='default')
      ORDER BY FIELD(scope,'service','category','default'), sort_order, id LIMIT 6`, [serviceId || 0, categoryId || 0]);
    return rows.map(row => ({ id: row.id, label: row.label, value: row.value, scope: row.scope }));
  }

  return { listSupport, saveSupport, approveSupport, effectiveSupport, listClaims, saveClaim, reviewClaim, approvedClaims };
}

module.exports = { createSupportTrustModel, normalisePhone };
