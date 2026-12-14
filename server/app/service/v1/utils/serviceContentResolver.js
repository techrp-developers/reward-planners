// Common service content + per-variant overrides, resolved at read time (no copies).
//
// Section            Common (service level)                         Variant override (service_variant_sections)
// description        services.description                          'description'
// included           service_sections common_features/common_details 'features' + 'details'
// journey            service_sections common_journey                'journey'
// important          service_sections common_when_required/common_paragraph  'when_required' + 'paragraph'
// faq                service_sections 'faq'                         'faq'
// documents          service_documents (Documents tab, applies_to_variant_ids) — resolved by resolveDocuments
//
// A variant uses its own rows for a section when it has ANY row of that section's types
// ("Custom for this variant"); otherwise it inherits the common rows. A custom section
// the manager left intentionally empty is stored as one marker row whose content is []
// (or "" for description): it hides the section for that variant instead of inheriting.
// Marker rows are never sent to the app.

const SECTIONS = {
  description: ['description'],
  included: ['features', 'details'],
  journey: ['journey'],
  important: ['when_required', 'paragraph'],
  faq: ['faq'],
};
const COMMON_PREFIX = 'common_';
const commonType = type => (type === 'faq' ? 'faq' : COMMON_PREFIX + type);
const VARIANT_TYPES = Object.values(SECTIONS).flat();
const COMMON_TYPES = VARIANT_TYPES.filter(type => type !== 'description').map(commonType);

const parse = value => {
  if (value == null || typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return null; }
};
const isEmpty = content => content == null || content === '' || (Array.isArray(content) && content.length === 0);
const sectionOf = type => Object.keys(SECTIONS).find(key => SECTIONS[key].includes(type));

/**
 * Pure resolution for one variant.
 * common: { description: string, rows: [{section_type (variant type, unprefixed), title, content}] }
 * own:    [{section_type, title, content}] rows of the variant (all types, parsed content)
 * Returns { rows: effective rows (variant types, markers removed), description, sources: {section: 'inherited'|'custom'|'not_configured'} }
 */
function resolveVariant(common, own) {
  const rows = [], sources = {};
  let description = null;
  for (const [section, types] of Object.entries(SECTIONS)) {
    const mine = own.filter(row => types.includes(row.section_type));
    const custom = mine.length > 0;
    const picked = custom ? mine : common.rows.filter(row => types.includes(row.section_type));
    const visible = picked.filter(row => !isEmpty(row.content));
    if (section === 'description') {
      description = custom ? String(mine[0].content ?? '') : String(common.description ?? '');
      sources.description = custom ? 'custom' : (description.trim() ? 'inherited' : 'not_configured');
      continue;
    }
    sources[section] = custom ? 'custom' : (visible.length ? 'inherited' : 'not_configured');
    rows.push(...visible);
  }
  return { rows, description, sources };
}

/** service_sections rows (raw) -> common content in variant-type terms. */
function commonFrom(service, serviceRows) {
  return {
    description: service?.description || '',
    rows: serviceRows
      .filter(row => COMMON_TYPES.includes(row.section_type))
      .map(row => ({ section_type: row.section_type === 'faq' ? 'faq' : row.section_type.slice(COMMON_PREFIX.length), title: row.title, content: parse(row.content) })),
  };
}

/** Effective rows -> the legacy variant fields the apps already read (moved here from serviceController). */
function formatVariantSections(sections) {
  const formatted = {
    features: [],
    details: [],
    journey: [],
    when_required: [],
    trust_stats: [],
    paragraphs: [],
  };

  sections.forEach((s) => {
    switch (s.section_type) {
      case "features":
        formatted.features = s.content;
        break;

      case "details":
        formatted.details = s.content;
        break;

      case "journey":
        formatted.journey.push({
          title: s.title,
          content: s.content,
        });
        break;

      case "when_required":
        formatted.when_required.push({
          title: s.title,
          content: s.content,
        });
        break;

      case "trust_stats":
        // Unverified legacy statistics are never shown; enrichServiceDetail sets approved claims.
        break;

      case "paragraph":
        formatted.paragraphs.push({
          title: s.title,
          content: s.content,
        });
        break;
    }
  });

  return formatted;
}

const marks = list => list.map(() => '?').join(',');

/** Loads common + override rows for a service and resolves every variant. Map<variantId, resolved>. */
async function loadResolved(conn, service, variantIds) {
  const [serviceRows] = await conn.execute(
    `SELECT section_type, title, content FROM service_sections WHERE service_id=? AND status=1 AND section_type IN (${marks(COMMON_TYPES)}) ORDER BY sort_order, id`,
    [service.id, ...COMMON_TYPES]);
  const common = commonFrom(service, serviceRows);
  const ids = variantIds.map(Number).filter(Boolean);
  const [variantRows] = ids.length
    ? await conn.execute(`SELECT variant_id, section_type, title, content FROM service_variant_sections WHERE variant_id IN (${marks(ids)}) ORDER BY sort_order, id`, ids)
    : [[]];
  const out = new Map();
  for (const id of ids) {
    const own = variantRows.filter(row => Number(row.variant_id) === id).map(row => ({ section_type: row.section_type, title: row.title, content: parse(row.content) }));
    const resolved = resolveVariant(common, own);
    resolved.others = own.filter(row => !VARIANT_TYPES.includes(row.section_type)); // e.g. legacy trust_stats
    out.set(id, resolved);
  }
  return { common, resolved: out };
}

/**
 * Customer API: replaces each variant's section fields with the effective content.
 * Legacy fields (features, details, journey, when_required, paragraphs) carry the resolved
 * content, so existing Android/iOS builds show the right thing. Added fields:
 *   faqs            effective FAQ list for this variant ([] = intentionally none)
 *   description     effective description (common unless the variant customises it)
 *   content_sources { description|included|journey|important|faq: 'inherited'|'custom'|'not_configured' }
 */
async function applyResolvedContent(conn, service, variants) {
  const { resolved } = await loadResolved(conn, service, variants.map(v => v.id));
  for (const variant of variants) {
    const item = resolved.get(Number(variant.id));
    const formatted = formatVariantSections([...item.rows, ...item.others]);
    variant.features = formatted.features;
    variant.details = formatted.details;
    variant.trust_stats = formatted.trust_stats;
    variant.paragraphs = formatted.paragraphs;
    variant.when_required = formatted.when_required;
    variant.journey = formatted.journey;
    const faq = item.rows.find(row => row.section_type === 'faq');
    variant.faqs = (Array.isArray(faq?.content) ? faq.content : [])
      .map(entry => ({ question: String(entry?.question ?? ''), answer: String(entry?.answer ?? '') }))
      .filter(entry => entry.question && entry.answer);
    variant.description = item.description;
    variant.content_sources = item.sources;
    delete variant.sections;
  }
}

/** service_sections for the app: common_* rows are internal (resolved into each variant). */
const publicServiceSections = sections => (sections || []).filter(s => !String(s.section_type || '').startsWith(COMMON_PREFIX));

module.exports = { formatVariantSections, SECTIONS, COMMON_TYPES, VARIANT_TYPES, commonType, resolveVariant, commonFrom, loadResolved, applyResolvedContent, publicServiceSections, isEmpty, sectionOf, parse };
