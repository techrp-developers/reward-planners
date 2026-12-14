-- Common service content + variant-specific overrides (Service Master > Service page content).
-- Additive only: widens two section_type enums. No rows are changed, no columns or tables added.
-- Existing values keep their positions, so stored rows are unaffected.
--
-- service_sections (service level):
--   common_features, common_details, common_journey, common_when_required, common_paragraph
--   = the service's common "What's included", "How it works" and "Important information".
--   These are internal: the customer API resolves them into each variant and never lists
--   them in service_sections, so existing apps never show them twice.
-- service_variant_sections (variant level):
--   faq          = a variant's own FAQ list (replaces the service FAQ for that variant)
--   description  = a variant's own description (replaces services.description for that variant)
--
-- Rollback (only once no rows use the new values):
--   ALTER TABLE service_sections MODIFY COLUMN section_type ENUM('faq','support','info_cards','paragraph','banner','custom') NOT NULL;
--   ALTER TABLE service_variant_sections MODIFY COLUMN section_type ENUM('features','details','when_required','journey','trust_stats','paragraph') NOT NULL;

ALTER TABLE service_sections
  MODIFY COLUMN section_type ENUM('faq','support','info_cards','paragraph','banner','custom',
    'common_features','common_details','common_journey','common_when_required','common_paragraph') NOT NULL;

ALTER TABLE service_variant_sections
  MODIFY COLUMN section_type ENUM('features','details','when_required','journey','trust_stats','paragraph',
    'faq','description') NOT NULL;
