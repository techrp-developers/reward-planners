// How Service Master codes bind to the catalogue on the FIRST import.
// After a code is bound (service_variants.variant_code), the database is the source
// of truth and this file is no longer consulted for that code.
//
// Existing records are matched by service name + variant name/title — never by
// numeric ID — so the same mapping works on local, staging and production.
// Reviewed 2026-12-01 against the local catalogue (records with order history).

/** Sheet code -> existing variant that genuinely represents the same service. */
const EXISTING_VARIANTS = {
  IT002: { service: 'Income Tax Return Filing', variant_name: 'Plan A', title: 'Salary and / or House Rent Income' },
  IT0021: { service: 'Income Tax Return Filing', variant_name: 'Plan C', title: 'Salary + Capital Gain' },
  IT0022: { service: 'Income Tax Return Filing', variant_name: 'Plan B', title: 'Salary + Future Option Income' },
  DP001: { service: 'PAN Card Services', title: 'New PAN Card' },
  DP002: { service: 'PAN Card Services', title: 'PAN Card Correction' },
  DP003: { service: 'Passport', title: 'Consultancy For Passport Application' },
  DP005: { service: 'Domicile Certificate', title: 'Domicile Certificate' },
  DP008: { service: 'Marriage Certificate', title: 'Marriage Certificate' },
  DP009: { service: 'Two-Wheeler Driving License', title: 'Two-Wheeler Driving License' },
  DP011: { service: 'Aadhaar Update & Correction', title: 'Aadhaar Correction' },
  DP014: { service: 'Four-Wheeler Driving License', title: 'Four-Wheeler Driving License' },
  DP015: { service: 'Two & Four-Wheeler License', title: 'Two+ Four Wheeler Combined License' },
  DP016: { service: 'Rent Agreement', title: 'Rent Agreement Services' },
  DP019: { service: 'MSEB Name Change', title: 'MSEB Electricity Name Change' },
  DP020: { service: 'Property Tax Name Change', title: 'Property Tax Name Change' },
};

/**
 * New codes that become an extra variant of another code's parent service,
 * following the app's existing "service with plans" structure.
 */
const GROUPED_VARIANTS = {
  IT003: 'IT002', // ITR — Business / Profession joins the ITR plans
  DP013: 'DP003', // Passport — Tatkaal alongside Fresh / Re-issue
  DP018: 'DP005', // Domicile — By Choice alongside By Birth
  JP029: 'JP028', // Will — Non-registered alongside Registered
  JP031: 'JP030', // Power of Attorney — Non-registered alongside Registered
};

/** Parent service name for a NEW group whose first code has no existing service. */
const NEW_GROUP_NAMES = {
  JP028: 'Will Drafting & Registration',
  JP030: 'Power of Attorney',
};

/**
 * Sheet category -> existing category name (matched case-insensitively). Missing
 * entries create a new In-house category named exactly as in the sheet.
 * Existing services always keep their current category so app navigation is unchanged.
 */
const CATEGORY_ALIASES = {
  'income tax related sevices': 'Tax Filing',
  'income tax related services': 'Tax Filing',
  'individual documents & citizen services': 'Government Documents',
};

const variantMatches = (spec, row) => row.service_name === spec.service
  && (!spec.variant_name || row.variant_name === spec.variant_name)
  && (!spec.title || row.title === spec.title);

module.exports = { EXISTING_VARIANTS, GROUPED_VARIANTS, NEW_GROUP_NAMES, CATEGORY_ALIASES, variantMatches };
