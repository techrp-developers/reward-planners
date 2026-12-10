// Service Manager → Home Screen Management.
// Draft → validate → publish. Publishing is atomic: it writes the draft into the existing
// service_home_sections / service_home_section_items tables (preserving IDs; removed items
// are deactivated, never deleted) and records a numbered version. The customer API reads
// only published data. Every change is audited in service_manager_audit_logs.
const P = require('../utils/managerPolicy');
const { SECTIONS, CURRENT_APP_ORDER, DESTINATIONS, ORDER_STATUSES } = require('../utils/serviceHomeRegistry');
const R = require('../utils/serviceHomeResolver');
const homeCache = require('../utils/serviceHomeCache');

const json = value => (value == null ? null : JSON.stringify(value));
const parse = value => { if (value == null || typeof value === 'object') return value ?? null; try { return JSON.parse(value); } catch { return null; } };
const ITEM_FIELDS = ['item_type', 'service_id', 'variant_id', 'category_id', 'bundle_id', 'banner_id', 'campaign_id', 'display_name', 'subtitle', 'image_url', 'background_color', 'background_config', 'cta_text', 'is_active', 'start_at', 'end_at'];
/** See All destinations use the same live checks as banners. */
const seeAllDestination = (cat, target, now) => R.bannerDestination(cat, {
  redirect_type: { external_url: 'external', enquiry: 'service' }[target.type] || target.type,
  redirect_id: target.service_id && ['service', 'enquiry'].includes(target.type) ? target.service_id : target.variant_id || target.category_id || target.bundle_id || target.campaign_id,
  redirect_ids: JSON.stringify(target.service_ids || []), redirect_url: target.url,
}, now);
const COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function createServiceHomeModel(db) {
  async function ready() {
    const [rows] = await db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='service_home_sections' AND COLUMN_NAME='renderer_key') OR (TABLE_NAME='service_home_section_items' AND COLUMN_NAME='bundle_id') OR (TABLE_NAME='service_banners' AND COLUMN_NAME='publication_status') OR (TABLE_NAME='service_home_layout_versions' AND COLUMN_NAME='snapshot'))");
    if (Number(rows[0].n) !== 4) throw P.invalid('Home Screen Management migration 20261202_01 is required. Ask your administrator to run it.', 503);
  }
  async function transaction(work) {
    const conn = await db.getConnection();
    try { await conn.beginTransaction(); const result = await work(conn); await conn.commit(); return result; }
    catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  }
  async function audit(conn, actor, entity, id, action, reason, before, after) {
    await conn.execute(`INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json) VALUES (?,'in_house',?,?,?,?,?,?)`,
      [actor, entity, id, action, String(reason || action).slice(0, 500), json(before), json(after) ?? '{}']);
  }

  // ------------------------------------------------------------ snapshots
  /** Builds a layout snapshot from the current tables (used for seeding). */
  async function snapshotFromTables(conn = db) {
    const [sections] = await conn.query('SELECT * FROM service_home_sections ORDER BY sort_order, id');
    const [items] = await conn.query('SELECT * FROM service_home_section_items ORDER BY section_id, sort_order, id');
    return {
      sections: sections.filter(section => SECTIONS[section.section_key]).map(section => ({
        id: section.id, section_key: section.section_key, title: section.title, subtitle: section.subtitle ?? null,
        is_active: Number(section.is_active ?? 1), sort_order: Number(section.sort_order || 0),
        source_type: section.source_type || 'manual', max_items: section.max_items ?? null, show_see_all: Number(section.show_see_all || 0),
        see_all_target: parse(section.see_all_target), start_at: section.start_at ?? null, end_at: section.end_at ?? null, layout_config: parse(section.layout_config),
        items: items.filter(item => Number(item.section_id) === Number(section.id) && Number(item.is_active ?? 1) === 1).map(item => ({
          id: item.id, ...Object.fromEntries(ITEM_FIELDS.map(field => [field, field === 'background_config' ? parse(item[field]) : item[field] ?? null])),
          item_type: item.banner_id ? 'banner' : item.item_type || 'service', is_active: 1,
        })),
      })),
    };
  }
  async function published(conn = db) {
    const [[row]] = await conn.query("SELECT * FROM service_home_layout_versions WHERE state='published' ORDER BY id DESC LIMIT 1");
    return row ? { ...row, snapshot: parse(row.snapshot) } : null;
  }
  async function draftRow(conn = db, lock = false) {
    const [[row]] = await conn.query(`SELECT * FROM service_home_layout_versions WHERE state='draft' ORDER BY id DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`);
    return row ? { ...row, snapshot: parse(row.snapshot) } : null;
  }

  /**
   * Repeatable seed: creates version 1 from the live tables plus the sections the
   * current app already shows from other sources (Explore Services = active categories,
   * Popular Offers = all active bundles, CMS header/offer banners). Nothing customer-visible changes.
   */
  /**
   * What the app shows today, as a layout snapshot (read-only): the live tables plus the
   * sections the built-in app screen fills from other sources (Explore Services = active
   * categories, Popular Offers = all active bundles, CMS header/offer banners), in the
   * built-in app order. Used for the first version, so publishing it changes nothing visible.
   */
  async function baselineSnapshot(conn = db) {
    const snapshot = await snapshotFromTables(conn);
    const have = new Set(snapshot.sections.map(section => section.section_key));
    if (!have.has('explore_services')) {
      const [categories] = await conn.query('SELECT id FROM service_categories WHERE status=1 ORDER BY created_at DESC');
      snapshot.sections.push({ section_key: 'explore_services', title: 'Explore Services', is_active: 1, source_type: 'manual', show_see_all: 0,
        items: categories.map(row => ({ item_type: 'category', category_id: row.id, is_active: 1 })) });
    }
    if (!have.has('popular_offers')) snapshot.sections.push({ section_key: 'popular_offers', title: 'Popular Offers', is_active: 1, source_type: 'all_active', show_see_all: 0, items: [] });
    for (const key of ['promotional_banner', 'brand_promotional_banner', 'offers_banner']) {
      if (!have.has(key)) snapshot.sections.push({ section_key: key, title: SECTIONS[key].label, is_active: 1, source_type: 'cms', show_see_all: 0, items: [] });
    }
    snapshot.sections.sort((a, b) => CURRENT_APP_ORDER.indexOf(a.section_key) - CURRENT_APP_ORDER.indexOf(b.section_key));
    return normalise(snapshot);
  }

  async function seed(actor) {
    return transaction(async conn => {
      const existing = await published(conn);
      if (existing) return { seeded: false, version_no: existing.version_no };
      const snapshot = await baselineSnapshot(conn);
      await syncTables(conn, snapshot, actor);
      const [result] = await conn.query("INSERT INTO service_home_layout_versions (version_no,state,snapshot,note,created_by,published_by,published_at) VALUES (1,'published',?,?,?,?,NOW())",
        [json(snapshot), 'Initial layout captured from the live home configuration', actor, actor]);
      await audit(conn, actor, 'home_layout', result.insertId, 'seed', 'Initial home layout captured from live configuration', null, { version_no: 1 });
      return { seeded: true, version_no: 1 };
    });
  }

  // ------------------------------------------------------------ validation
  /** Array order is the display order for sections and items; sort_order is rewritten from it. */
  function normalise(snapshot) {
    snapshot.sections = (snapshot.sections || []).map((section, index) => ({ ...section, sort_order: index,
      items: (section.items || []).map((item, itemIndex) => ({ ...item, sort_order: itemIndex })) }));
    return snapshot;
  }

  /** Structure only (no database): types, sizes, fields allowed per renderer. */
  function checkStructure(snapshot) {
    const errors = [];
    if (!snapshot || !Array.isArray(snapshot.sections)) return ['The layout must contain a sections list.'];
    const keys = new Set();
    for (const section of snapshot.sections) {
      const def = SECTIONS[section.section_key];
      const where = `Section "${section.title || section.section_key}"`;
      if (!def) { errors.push(`${where}: "${section.section_key}" is not a supported section type.`); continue; }
      if (keys.has(section.section_key)) errors.push(`${where}: only one ${def.label} section is allowed.`);
      keys.add(section.section_key);
      if (!String(section.title || '').trim() || String(section.title).length > 255) errors.push(`${where}: title must be 1–255 characters.`);
      if (section.subtitle && String(section.subtitle).length > 255) errors.push(`${where}: subtitle is too long.`);
      if (!def.sources.includes(section.source_type || 'manual')) errors.push(`${where}: source "${section.source_type}" is not supported (use ${def.sources.join(' or ')}).`);
      if (section.max_items != null && section.max_items !== '' && (!Number.isInteger(Number(section.max_items)) || Number(section.max_items) < 1 || Number(section.max_items) > def.max_items)) errors.push(`${where}: maximum items must be 1–${def.max_items}.`);
      if (section.start_at && section.end_at && new Date(section.start_at) >= new Date(section.end_at)) errors.push(`${where}: end must be after start.`);
      if (Number(section.show_see_all) === 1 && section.see_all_target) {
        const target = section.see_all_target;
        if (!['section', ...DESTINATIONS].includes(target.type)) errors.push(`${where}: See All destination type is not supported.`);
        else if (target.type === 'section' && target.section_key && !snapshot.sections.some(other => other.section_key === target.section_key)) errors.push(`${where}: See All opens section "${target.section_key}", which is not in the layout.`);
        else if (target.type === 'external_url' && !R.allowedExternalUrl(target.url)) errors.push(`${where}: See All link must be https on an approved domain.`);
      }
      const layoutConfig = parse(section.layout_config) || {};
      if (layoutConfig.columns !== undefined && !(def.column_options || []).includes(Number(layoutConfig.columns))) errors.push(`${where}: ${def.column_options ? `supports ${def.column_options.join(' or ')} columns` : 'has no column setting'}.`);
      if (section.source_type === 'auto_ranked') {
        const config = parse(section.layout_config) || {};
        if (config.days && ![7, 30, 90].includes(Number(config.days))) errors.push(`${where}: ranking period must be 7, 30 or 90 days.`);
        if ((config.order_statuses || []).some(status => !ORDER_STATUSES.includes(status))) errors.push(`${where}: unsupported order status in ranking.`);
      }
      const targets = new Set();
      for (const [index, item] of (section.items || []).entries()) {
        const label = `${where}, item ${index + 1}`;
        if (!def.item_types.includes(item.item_type)) { errors.push(`${label}: ${item.item_type} items are not allowed here (allowed: ${def.item_types.join(', ') || 'none — content comes from the CMS'}).`); continue; }
        const ref = { banner: 'banner_id', category: 'category_id', service: 'service_id', variant: 'variant_id', bundle: 'bundle_id', campaign: 'campaign_id' }[item.item_type];
        if (!Number.isInteger(Number(item[ref])) || Number(item[ref]) < 1) errors.push(`${label}: select a ${item.item_type}.`);
        const key = `${item.item_type}:${item[ref]}`;
        if (targets.has(key)) errors.push(`${label}: this ${item.item_type} is already in the section.`);
        targets.add(key);
        if (item.background_color && !COLOR.test(item.background_color)) errors.push(`${label}: colour must be a hex value such as #E8F4FF.`);
        for (const field of ['display_name', 'subtitle']) if (item[field] && String(item[field]).length > 255) errors.push(`${label}: ${field} is too long.`);
        if (item.cta_text && String(item.cta_text).length > 60) errors.push(`${label}: CTA label is too long.`);
        if (item.image_url && !/^(public\/|https:\/\/)/.test(String(item.image_url))) errors.push(`${label}: upload the image through the dashboard.`);
        if (item.start_at && item.end_at && new Date(item.start_at) >= new Date(item.end_at)) errors.push(`${label}: end must be after start.`);
      }
    }
    return errors;
  }

  /** Destination checks against the live catalogue. Missing targets are errors; temporarily unavailable ones are warnings. */
  async function validate(snapshot, conn = db) {
    const errors = checkStructure(snapshot), warnings = [];
    if (errors.length) return { errors, warnings };
    const refs = { services: [], categories: [], bundles: [], banners: [], campaigns: [] };
    const variantIds = [];
    for (const section of snapshot.sections) for (const item of section.items || []) {
      if (item.service_id) refs.services.push(item.service_id);
      if (item.variant_id) variantIds.push(item.variant_id);
      if (item.category_id) refs.categories.push(item.category_id);
      if (item.bundle_id) refs.bundles.push(item.bundle_id);
      if (item.banner_id) refs.banners.push(item.banner_id);
      if (item.campaign_id) refs.campaigns.push(item.campaign_id);
    }
    for (const section of snapshot.sections) {
      const target = Number(section.show_see_all) === 1 ? section.see_all_target : null;
      if (!target) continue;
      if (['service', 'variant', 'enquiry'].includes(target.type) && target.service_id) refs.services.push(target.service_id);
      if (target.type === 'variant' && target.variant_id) variantIds.push(target.variant_id);
      if (target.type === 'services') refs.services.push(...(target.service_ids || []));
      if (target.type === 'service_category') refs.categories.push(target.category_id);
      if (target.type === 'bundle') refs.bundles.push(target.bundle_id);
      if (target.type === 'campaign') refs.campaigns.push(target.campaign_id);
    }
    if (variantIds.length) { const [rows] = await conn.query('SELECT id,service_id FROM service_variants WHERE id IN (?)', [variantIds.map(Number)]); refs.services.push(...rows.map(row => row.service_id)); }
    const cat = await R.loadCatalogue(conn, refs);
    const now = new Date();
    for (const section of snapshot.sections) {
      const where = `Section "${section.title}"`;
      for (const [index, item] of (section.items || []).entries()) {
        const label = `${where}, item ${index + 1}`;
        const name = item.display_name ? ` (${item.display_name})` : '';
        if (item.item_type === 'service') {
          const service = cat.services.get(Number(item.service_id));
          if (!service) errors.push(`${label}: service #${item.service_id} does not exist.`);
          else if (service.publication_status === 'archived') errors.push(`${label}: ${service.name} is archived.`);
          else if (!R.serviceLive(cat, item.service_id)) warnings.push(`${label}: ${service.name}${name} is not live (draft, inactive or hidden category); it stays hidden until published.`);
        }
        if (item.item_type === 'variant') {
          const variant = cat.variants.get(Number(item.variant_id));
          if (!variant) errors.push(`${label}: variant #${item.variant_id} does not exist.`);
          else if (item.service_id && Number(item.service_id) !== Number(variant.service_id)) errors.push(`${label}: the variant does not belong to the selected service.`);
          else if (!R.variantLive(cat, variant)) warnings.push(`${label}: ${variant.title} is not live; it stays hidden until published.`);
        }
        if (item.item_type === 'category') {
          const category = cat.categories.get(Number(item.category_id));
          if (!category) errors.push(`${label}: category #${item.category_id} does not exist.`);
          else if (Number(category.status) !== 1) warnings.push(`${label}: ${category.name} is inactive; it stays hidden.`);
          else if (category.display_type === 'direct' && !R.serviceLive(cat, category.direct_service_id)) warnings.push(`${label}: ${category.name} opens a service that is not live; it stays hidden.`);
        }
        if (item.item_type === 'bundle') {
          const bundle = cat.bundles.get(Number(item.bundle_id));
          if (!bundle) errors.push(`${label}: bundle #${item.bundle_id} does not exist.`);
          else if (Number(bundle.status) !== 1) warnings.push(`${label}: ${bundle.name} is inactive; it stays hidden.`);
        }
        if (item.item_type === 'banner') {
          const banner = cat.banners.get(Number(item.banner_id));
          if (!banner) errors.push(`${label}: banner #${item.banner_id} does not exist.`);
          else if (banner.publication_status === 'archived') errors.push(`${label}: banner "${banner.title}" is archived.`);
          else if (!R.bannerDestination(cat, banner, now)) errors.push(`${label}: banner "${banner.title}" points to an unavailable or invalid destination.`);
          else if (Number(banner.is_active) !== 1 || banner.publication_status !== 'published' || !R.inWindow(banner, now)) warnings.push(`${label}: banner "${banner.title}" is not live right now (inactive, draft or outside its schedule).`);
        }
      }
      const seeAll = Number(section.show_see_all) === 1 ? section.see_all_target : null;
      if (seeAll && seeAll.type !== 'section' && seeAll.type !== 'external_url' && !seeAllDestination(cat, seeAll, now)) errors.push(`${where}: See All points to an unavailable ${seeAll.type}.`);
      if (Number(section.is_active) === 1 && SECTIONS[section.section_key].item_types.length && !(section.items || []).length && section.source_type === 'manual') warnings.push(`${where} has no items; it will be omitted from the app.`);
    }
    // Publishing switches off any section left out of the layout, including in the legacy
    // response installed apps read by key, so a missing live section is called out.
    const inLayout = new Set(snapshot.sections.map(section => section.section_key));
    const [liveRows] = await conn.query('SELECT section_key, title FROM service_home_sections WHERE is_active=1');
    for (const row of liveRows) if (SECTIONS[row.section_key] && !inLayout.has(row.section_key)) warnings.push(`"${row.title}" (${row.section_key}) is live today but missing from this layout; publishing hides it, including in installed apps.`);
    return { errors, warnings };
  }

  // ------------------------------------------------------------ table sync (publish)
  async function syncTables(conn, snapshot, actor) {
    const [rows] = await conn.query('SELECT * FROM service_home_sections FOR UPDATE');
    const byKey = new Map(rows.map(row => [row.section_key, row]));
    for (const section of snapshot.sections) {
      const def = SECTIONS[section.section_key];
      const values = { title: section.title, subtitle: section.subtitle || null, renderer_key: def.renderer, source_type: section.source_type || 'manual',
        max_items: section.max_items || null, show_see_all: Number(section.show_see_all) ? 1 : 0, see_all_target: json(section.see_all_target),
        cms_zone: def.cms_zone || null, start_at: section.start_at || null, end_at: section.end_at || null, layout_config: json(parse(section.layout_config)),
        sort_order: section.sort_order, is_active: Number(section.is_active) ? 1 : 0, updated_by: actor };
      let sectionId;
      const existing = byKey.get(section.section_key);
      if (existing) {
        sectionId = existing.id;
        // Legacy section_type/layout_type stay as they are: installed apps rely on them.
        await conn.query(`UPDATE service_home_sections SET ${Object.keys(values).map(key => `${key}=?`).join(',')} WHERE id=?`, [...Object.values(values), sectionId]);
      } else {
        const columns = { ...values, section_key: section.section_key, section_type: def.section_type, layout_type: def.layout_type };
        const [result] = await conn.query(`INSERT INTO service_home_sections (${Object.keys(columns).join(',')}) VALUES (${Object.keys(columns).map(() => '?').join(',')})`, Object.values(columns));
        sectionId = result.insertId;
      }
      section.id = sectionId;
      const [currentItems] = await conn.query('SELECT id FROM service_home_section_items WHERE section_id=? FOR UPDATE', [sectionId]);
      const owned = new Set(currentItems.map(row => Number(row.id)));
      const kept = new Set();
      for (const item of section.items || []) {
        // Variant items also store their service so the legacy query keeps working.
        let serviceId = item.service_id || null;
        if (item.item_type === 'variant' && item.variant_id && !serviceId) { const [[v]] = await conn.query('SELECT service_id FROM service_variants WHERE id=?', [item.variant_id]); serviceId = v?.service_id || null; item.service_id = serviceId; }
        const data = { item_type: item.item_type === 'banner' ? 'service' : item.item_type, service_id: serviceId, variant_id: item.variant_id || null, category_id: item.category_id || null,
          bundle_id: item.bundle_id || null, banner_id: item.banner_id || null, campaign_id: item.campaign_id || null, display_name: item.display_name || null, subtitle: item.subtitle || null,
          image_url: item.image_url || null, background_color: item.background_color || null, background_config: json(parse(item.background_config)), cta_text: item.cta_text || null,
          is_active: Number(item.is_active ?? 1) ? 1 : 0, start_at: item.start_at || null, end_at: item.end_at || null, sort_order: item.sort_order };
        // Existing banner rows were stored with item_type 'service'; keep that so legacy readers are unaffected.
        if (item.id && owned.has(Number(item.id))) {
          await conn.query(`UPDATE service_home_section_items SET ${Object.keys(data).map(key => `${key}=?`).join(',')} WHERE id=?`, [...Object.values(data), item.id]);
          kept.add(Number(item.id));
        } else {
          const [result] = await conn.query(`INSERT INTO service_home_section_items (section_id,${Object.keys(data).join(',')}) VALUES (?,${Object.keys(data).map(() => '?').join(',')})`, [sectionId, ...Object.values(data)]);
          item.id = result.insertId; kept.add(Number(result.insertId));
        }
      }
      const removed = [...owned].filter(id => !kept.has(id));
      if (removed.length) await conn.query('UPDATE service_home_section_items SET is_active=0 WHERE id IN (?)', [removed]);
    }
    const inSnapshot = new Set(snapshot.sections.map(section => section.section_key));
    for (const row of rows) if (SECTIONS[row.section_key] && !inSnapshot.has(row.section_key) && Number(row.is_active)) await conn.query('UPDATE service_home_sections SET is_active=0, updated_by=? WHERE id=?', [actor, row.id]);
  }

  // ------------------------------------------------------------ manager operations
  async function getConfig() {
    await ready();
    const live = await published();
    const draft = await draftRow();
    // Until a first version is published the app draws its built-in home; the dashboard
    // starts from that same content instead of an empty layout.
    const baseline = live ? null : await baselineSnapshot();
    return { registry: SECTIONS, destinations: DESTINATIONS, order_statuses: ORDER_STATUSES,
      published: live && { id: live.id, version_no: live.version_no, published_at: live.published_at, snapshot: live.snapshot },
      draft: draft && { id: draft.id, based_on_version_id: draft.based_on_version_id, updated_at: draft.updated_at, token: tokenOf(draft), snapshot: draft.snapshot },
      baseline,
      labels: await labels([live?.snapshot, draft?.snapshot, baseline]) };
  }

  /** Display names and live state for every target referenced by the given snapshots. */
  async function labels(snapshots) {
    const refs = { services: [], categories: [], bundles: [], banners: [], campaigns: [] }, variantIds = [];
    for (const snapshot of snapshots.filter(Boolean)) for (const section of snapshot.sections || []) for (const item of section.items || []) {
      if (item.service_id) refs.services.push(item.service_id); if (item.variant_id) variantIds.push(item.variant_id);
      if (item.category_id) refs.categories.push(item.category_id); if (item.bundle_id) refs.bundles.push(item.bundle_id);
      if (item.banner_id) refs.banners.push(item.banner_id); if (item.campaign_id) refs.campaigns.push(item.campaign_id);
    }
    if (variantIds.length) { const [rows] = await db.query('SELECT service_id FROM service_variants WHERE id IN (?)', [variantIds.map(Number)]); refs.services.push(...rows.map(row => row.service_id)); }
    const cat = await R.loadCatalogue(db, refs);
    const now = new Date(), out = {};
    for (const [id, s] of cat.services) out[`service:${id}`] = { name: s.name, live: R.serviceLive(cat, id), image_url: R.publicUrl(s.service_image), status: s.publication_status };
    for (const [id, v] of cat.variants) out[`variant:${id}`] = { name: `${cat.services.get(Number(v.service_id))?.name || ''} — ${v.title}${v.variant_code ? ` (${v.variant_code})` : ''}`, live: R.variantLive(cat, v), image_url: R.publicUrl(v.image_url) };
    for (const [id, c] of cat.categories) out[`category:${id}`] = { name: c.name, live: Number(c.status) === 1, image_url: R.publicUrl(c.icon) };
    for (const [id, b] of cat.bundles) out[`bundle:${id}`] = { name: b.name, live: Number(b.status) === 1, image_url: R.publicUrl(b.banner_image) };
    for (const [id, b] of cat.banners) out[`banner:${id}`] = { name: b.title || `Banner #${id}`, live: Number(b.is_active) === 1 && b.publication_status === 'published' && R.inWindow(b, now) && Boolean(R.bannerDestination(cat, b, now)), image_url: R.publicUrl(b.image_url, b.updated_at) };
    for (const [id, c] of cat.campaigns) out[`campaign:${id}`] = { name: c.title, live: R.campaignLive(c, now) };
    return out;
  }
  const tokenOf = row => `${row.id}:${new Date(row.updated_at || row.created_at).getTime()}`;

  async function saveDraft(body, actor) {
    await ready();
    const snapshot = normalise(structuredClone(body.snapshot || {}));
    const errors = checkStructure(snapshot);
    if (errors.length) throw Object.assign(P.invalid(errors.join(' '), 422), { problems: errors });
    return transaction(async conn => {
      const current = await draftRow(conn, true);
      if (current && body.token !== tokenOf(current)) throw P.invalid('Another manager changed this draft. Reload before saving.', 409);
      const live = await published(conn);
      let id;
      if (current) { await conn.query('UPDATE service_home_layout_versions SET snapshot=?, updated_by=? WHERE id=?', [json(snapshot), actor, current.id]); id = current.id; }
      else { const [result] = await conn.query("INSERT INTO service_home_layout_versions (state,snapshot,based_on_version_id,created_by,updated_by) VALUES ('draft',?,?,?,?)", [json(snapshot), live?.id || null, actor, actor]); id = result.insertId; }
      await audit(conn, actor, 'home_layout', id, 'draft_save', body.reason || 'Home layout draft saved', current?.snapshot ? summary(current.snapshot) : null, summary(snapshot));
      const [[saved]] = await conn.query('SELECT * FROM service_home_layout_versions WHERE id=?', [id]);
      return { id, token: tokenOf(saved), snapshot };
    });
  }
  const summary = snapshot => ({ sections: (snapshot.sections || []).map(section => ({ key: section.section_key, active: Number(section.is_active), order: section.sort_order, items: (section.items || []).length })) });

  async function validateDraft() {
    await ready();
    const draft = await draftRow();
    if (!draft) throw P.invalid('There is no draft. The published layout is already live.', 404);
    return validate(draft.snapshot);
  }

  async function publishDraft(body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    const result = await transaction(async conn => {
      const draft = await draftRow(conn, true);
      if (!draft) throw P.invalid('There is no draft to publish.', 404);
      if (body.token && body.token !== tokenOf(draft)) throw P.invalid('The draft changed since you reviewed it. Reload and review again.', 409);
      const { errors, warnings } = await validate(draft.snapshot, conn);
      if (errors.length) throw Object.assign(P.invalid(`The layout cannot be published: ${errors.join(' ')}`, 422), { problems: errors });
      const previous = await published(conn);
      const snapshot = draft.snapshot;
      await syncTables(conn, snapshot, actor);
      const [[{ next: nextRaw }]] = await conn.query('SELECT COALESCE(MAX(version_no),0)+1 AS next FROM service_home_layout_versions');
      const next = Number(nextRaw);
      if (previous) await conn.query("UPDATE service_home_layout_versions SET state='superseded' WHERE id=?", [previous.id]);
      await conn.query("UPDATE service_home_layout_versions SET state='published', version_no=?, snapshot=?, note=?, published_by=?, published_at=NOW() WHERE id=?", [next, json(snapshot), reason, actor, draft.id]);
      await audit(conn, actor, 'home_layout', draft.id, 'publish', reason, previous ? summary(previous.snapshot) : null, { version_no: next, ...summary(snapshot), warnings });
      return { version_no: next, warnings };
    });
    homeCache.invalidate('home layout published');
    return result;
  }

  async function discardDraft(body, actor) {
    await ready();
    return transaction(async conn => {
      const draft = await draftRow(conn, true);
      if (!draft) return { discarded: false };
      await conn.query("UPDATE service_home_layout_versions SET state='discarded', updated_by=? WHERE id=?", [actor, draft.id]);
      await audit(conn, actor, 'home_layout', draft.id, 'draft_discard', body.reason || 'Draft discarded', summary(draft.snapshot), null);
      return { discarded: true };
    });
  }

  async function versions(query) {
    await ready();
    const { page, limit } = P.page(query);
    const [[count]] = await db.query("SELECT COUNT(*) AS total FROM service_home_layout_versions WHERE state IN ('published','superseded')");
    const [rows] = await db.query(`SELECT v.id,v.version_no,v.state,v.note,v.published_at,v.snapshot,u.name AS published_by_name FROM service_home_layout_versions v LEFT JOIN eusers u ON u.user_id=v.published_by
      WHERE v.state IN ('published','superseded') ORDER BY v.version_no DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`);
    return { page, limit, total: Number(count.total), rows: rows.map(row => ({ ...row, snapshot: undefined, summary: summary(parse(row.snapshot) || {}) })) };
  }

  /** Copies an old version into the draft. Publishing it re-runs current validation and pricing. */
  async function restore(versionId, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    return transaction(async conn => {
      const [[old]] = await conn.query("SELECT * FROM service_home_layout_versions WHERE id=? AND state IN ('published','superseded')", [versionId]);
      if (!old) throw P.invalid('Layout version not found.', 404);
      const current = await draftRow(conn, true);
      if (current && body.replace_draft !== true) throw P.invalid('A draft already exists. Confirm replacing it to restore this version.', 409);
      if (current) await conn.query("UPDATE service_home_layout_versions SET state='discarded' WHERE id=?", [current.id]);
      const live = await published(conn);
      const snapshot = parse(old.snapshot);
      const [result] = await conn.query("INSERT INTO service_home_layout_versions (state,snapshot,based_on_version_id,note,created_by,updated_by) VALUES ('draft',?,?,?,?,?)", [json(snapshot), live?.id || null, `Restored from version ${old.version_no}`, actor, actor]);
      await audit(conn, actor, 'home_layout', result.insertId, 'restore_to_draft', reason, null, { from_version: old.version_no });
      return { draft_id: result.insertId, from_version: old.version_no };
    });
  }

  async function preview(state = 'draft') {
    await ready();
    const row = state === 'published' ? await published() : (await draftRow()) || (await published());
    if (!row) return { sections: [], skipped: [] };
    const resolved = await R.resolveLayout(row.snapshot, { conn: db, diagnostics: true });
    const { errors, warnings } = state === 'published' ? { errors: [], warnings: [] } : await validate(row.snapshot);
    return { state: row.state, version_no: row.version_no, ...resolved, errors, warnings };
  }

  // ------------------------------------------------------------ banners
  function bannerData(body, existing = {}) {
    const data = {};
    if ('title' in body) data.title = P.text(body.title, 'Banner title', 255);
    if ('subtitle' in body) data.subtitle = P.text(body.subtitle ?? '', 'Subtitle', 255, false) || null;
    if ('cta_label' in body) data.cta_label = P.text(body.cta_label ?? '', 'CTA label', 60, false) || null;
    if ('text_in_artwork' in body) data.text_in_artwork = P.status(Number(body.text_in_artwork) ? 1 : 0);
    if ('is_active' in body) data.is_active = P.status(Number(body.is_active) ? 1 : 0);
    for (const key of ['start_at', 'end_at']) if (key in body) data[key] = body[key] ? toSqlDate(body[key], key) : null;
    const start = data.start_at ?? existing.start_at, end = data.end_at ?? existing.end_at;
    if (start && end && new Date(start) >= new Date(end)) throw P.invalid('Banner end must be after its start.');
    if ('redirect_type' in body) {
      const type = body.redirect_type;
      if (!['service', 'bundle', 'external', 'service_category', 'variant', 'services', 'campaign'].includes(type)) throw P.invalid('Choose a supported banner destination.');
      data.redirect_type = type; data.redirect_id = null; data.redirect_ids = null; data.redirect_url = null;
      if (type === 'external') {
        if (!R.allowedExternalUrl(body.redirect_url)) throw P.invalid('External links must be https:// on an approved domain (SERVICE_HOME_ALLOWED_URL_HOSTS).');
        data.redirect_url = String(body.redirect_url).slice(0, 255);
      } else if (type === 'services') {
        const list = (Array.isArray(body.redirect_ids) ? body.redirect_ids : String(body.redirect_ids || '').split(',')).map(Number).filter(n => Number.isInteger(n) && n > 0);
        if (!list.length) throw P.invalid('Select at least one service.');
        data.redirect_ids = json([...new Set(list)]);
      } else data.redirect_id = P.id(body.redirect_id);
    }
    return data;
  }
  const toSqlDate = (value, label) => { const date = new Date(value); if (Number.isNaN(date.getTime())) throw P.invalid(`${label} is not a valid date.`); return date.toISOString().slice(0, 19).replace('T', ' '); };

  async function listBanners(query) {
    await ready();
    const where = ['1=1'], args = [];
    if (query.status && ['draft', 'published', 'archived'].includes(query.status)) { where.push('b.publication_status=?'); args.push(query.status); }
    else where.push("b.publication_status<>'archived'");
    if (query.search) { where.push('b.title LIKE ?'); args.push(`%${P.text(query.search, 'Search', 100)}%`); }
    const [rows] = await db.query(`SELECT b.*, u.name AS updated_by_name,
        (SELECT COUNT(*) FROM service_home_section_items i WHERE i.banner_id=b.id AND i.is_active=1) AS placements
      FROM service_banners b LEFT JOIN eusers u ON u.user_id=b.updated_by WHERE ${where.join(' AND ')} ORDER BY b.sort_order, b.id`, args);
    const cat = await R.loadCatalogue(db, { banners: rows.map(row => row.id) });
    const now = new Date();
    return rows.map(row => ({ ...row, redirect_ids: parse(row.redirect_ids), image_public_url: R.publicUrl(row.image_url, row.updated_at),
      destination_valid: Boolean(R.bannerDestination(cat, row, now)), live: Boolean(Number(row.is_active) === 1 && row.publication_status === 'published' && R.inWindow(row, now) && R.bannerDestination(cat, row, now)) }));
  }

  async function saveBanner(id, body, imagePath, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    const result = await transaction(async conn => {
      let before = null;
      if (id) { [[before]] = await conn.query('SELECT * FROM service_banners WHERE id=? FOR UPDATE', [id]); if (!before) throw P.invalid('Banner not found.', 404); }
      const data = bannerData(body, before || {});
      if (imagePath) data.image_url = imagePath;
      if (!id && !data.image_url) throw P.invalid('Upload the banner artwork.');
      if (!id && !data.redirect_type) throw P.invalid('Choose where the banner opens.');
      data.updated_by = actor;
      if (!id) {
        data.publication_status = 'draft';
        const [[{ next }]] = await conn.query('SELECT COALESCE(MAX(sort_order),0)+1 AS next FROM service_banners');
        data.sort_order = Number(next);
        const [inserted] = await conn.query(`INSERT INTO service_banners (${Object.keys(data).join(',')}) VALUES (${Object.keys(data).map(() => '?').join(',')})`, Object.values(data));
        id = inserted.insertId;
      } else await conn.query(`UPDATE service_banners SET ${Object.keys(data).map(key => `${key}=?`).join(',')} WHERE id=?`, [...Object.values(data), id]);
      const [[after]] = await conn.query('SELECT * FROM service_banners WHERE id=?', [id]);
      // Destination must be valid before the banner can be live.
      const cat = await R.loadCatalogue(conn, { banners: [id] });
      const valid = Boolean(R.bannerDestination(cat, after, new Date()));
      if (!valid && after.publication_status === 'published') throw P.invalid('The selected destination is unavailable, so a published banner cannot point to it.', 422);
      await audit(conn, actor, 'service_banners', id, before ? 'banner_update' : 'banner_create', reason, before, after);
      return { ...after, destination_valid: valid };
    });
    homeCache.invalidate('banner saved');
    return result;
  }

  async function bannerAction(id, action, body, actor) {
    await ready();
    const reason = P.text(body.reason, 'Change reason', 500);
    const target = { publish: 'published', unpublish: 'draft', archive: 'archived' }[action];
    if (!target) throw P.invalid('Unknown banner action.');
    const result = await transaction(async conn => {
      const [[before]] = await conn.query('SELECT * FROM service_banners WHERE id=? FOR UPDATE', [id]);
      if (!before) throw P.invalid('Banner not found.', 404);
      if (target === 'published') {
        const cat = await R.loadCatalogue(conn, { banners: [id] });
        if (!R.bannerDestination(cat, before, new Date())) throw P.invalid('This banner points to an unavailable destination. Fix the destination before publishing.', 422);
      }
      await conn.query('UPDATE service_banners SET publication_status=?, is_active=?, updated_by=? WHERE id=?', [target, target === 'published' ? 1 : before.is_active, actor, id]);
      await audit(conn, actor, 'service_banners', id, `banner_${action}`, reason, { publication_status: before.publication_status }, { publication_status: target });
      return { id, publication_status: target };
    });
    homeCache.invalidate(`banner ${action}`);
    return result;
  }

  async function reorderBanners(body, actor) {
    await ready();
    const order = (body.ids || []).map(Number);
    if (!order.length || order.some(n => !Number.isInteger(n) || n < 1) || new Set(order).size !== order.length) throw P.invalid('Provide each banner once in the new order.');
    const result = await transaction(async conn => {
      const [rows] = await conn.query('SELECT id,sort_order FROM service_banners WHERE id IN (?) FOR UPDATE', [order]);
      if (rows.length !== order.length) throw P.invalid('Some banners no longer exist. Reload and try again.', 409);
      for (const [index, bannerId] of order.entries()) await conn.query('UPDATE service_banners SET sort_order=?, updated_by=? WHERE id=?', [index + 1, actor, bannerId]);
      await audit(conn, actor, 'service_banners', order[0], 'banner_reorder', body.reason || 'Banner order changed', rows, order);
      return { order };
    });
    homeCache.invalidate('banners reordered');
    return result;
  }

  // ------------------------------------------------------------ pickers & CMS
  async function search(kind, query) {
    await ready();
    const q = query.q ? `%${P.text(query.q, 'Search', 100)}%` : '%';
    const limit = Math.min(Number(query.limit) || 20, 50);
    if (kind === 'services') {
      const [rows] = await db.query(`SELECT s.id, s.name, s.service_image, s.status, s.publication_status, s.service_code, c.name AS category_name, c.status AS category_status,
          (SELECT COUNT(*) FROM service_variants v WHERE v.service_id=s.id AND v.status=1) AS active_variants
        FROM services s LEFT JOIN service_categories c ON c.id=s.category_id WHERE (s.name LIKE ? OR s.service_code LIKE ?) AND s.publication_status<>'archived' ORDER BY s.name LIMIT ${limit}`, [q, q]);
      return rows.map(row => ({ ...row, image_url: R.publicUrl(row.service_image), live: Number(row.status) === 1 && row.publication_status === 'published' && Number(row.category_status) === 1 }));
    }
    if (kind === 'variants') {
      const serviceId = P.id(query.service_id);
      const [rows] = await db.query('SELECT id, variant_code, variant_name, title, status, image_url FROM service_variants WHERE service_id=? ORDER BY id', [serviceId]);
      return rows.map(row => ({ ...row, image_url: R.publicUrl(row.image_url) }));
    }
    if (kind === 'categories') {
      const [rows] = await db.query(`SELECT id, name, icon, status, display_type, direct_service_id FROM service_categories WHERE name LIKE ? ORDER BY name LIMIT ${limit}`, [q]);
      return rows.map(row => ({ ...row, icon_url: R.publicUrl(row.icon), live: Number(row.status) === 1 }));
    }
    if (kind === 'bundles') {
      const [rows] = await db.query(`SELECT id, name, type, status, banner_image FROM service_bundles WHERE name LIKE ? ORDER BY name LIMIT ${limit}`, [q]);
      return rows.map(row => ({ ...row, image_url: R.publicUrl(row.banner_image), live: Number(row.status) === 1 }));
    }
    if (kind === 'campaigns') {
      const [rows] = await db.query(`SELECT campaign_id AS id, title AS name, campaign_type, status, start_at, end_at, module FROM campaigns WHERE title LIKE ? AND module='service' ORDER BY campaign_id DESC LIMIT ${limit}`, [q]);
      const now = new Date();
      return rows.map(row => ({ ...row, live: R.campaignLive(row, now) }));
    }
    throw P.invalid('Unknown search type.');
  }

  /** Read-only view of Vendor Manager CMS content for each service zone (ownership stays with Vendor Manager). */
  async function cmsContent() {
    await ready();
    const [entries] = await db.query(`SELECT content_id, zone, title, content_type, display_mode, is_published, start_at, end_at, priority, created_by_name, updated_at,
        (SELECT COUNT(*) FROM content_zone_entry_images i WHERE i.content_id=e.content_id AND i.is_active=1) AS images
      FROM content_zone_entries e WHERE module='service' ORDER BY zone, priority DESC, content_id DESC`);
    const controller = require('../../../../controllers/contentController');
    let resolved = {};
    await controller.getResolvedZones({ params: { module: 'service' } }, { status() { return this; }, json(body) { resolved = body?.data || {}; } });
    return { entries, resolved_content_ids: Object.fromEntries(Object.entries(resolved).map(([zone, entry]) => [zone, entry?.content_id ?? null])) };
  }

  return { ready, seed, getConfig, saveDraft, validateDraft, publishDraft, discardDraft, versions, restore, preview, listBanners, saveBanner, bannerAction, reorderBanners, search, cmsContent, snapshotFromTables, checkStructure, validate, published };
}

module.exports = { createServiceHomeModel };
