-- Featured product campaigns (commit 906709d5) read and write these columns on
-- `campaigns`, but no migration shipped with that change. Without them
-- GET /v1/campaigns/home/featured fails with
--   Unknown column 'c.background_type' in 'field list'.
--
-- Additive and idempotent (MariaDB ADD COLUMN IF NOT EXISTS): environments that
-- already have the columns are left unchanged. Defaults match the model's
-- defaults (models/campaignModel.js) and validation (#RRGGBB colours,
-- background_type solid|gradient|image, cta_text 1-60 characters).
--
-- Rollback (only where this migration added them):
--   ALTER TABLE campaigns DROP COLUMN cta_text, DROP COLUMN text_color,
--     DROP COLUMN gradient_end_color, DROP COLUMN background_color,
--     DROP COLUMN background_type;

ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS background_type VARCHAR(20) NOT NULL DEFAULT 'gradient' AFTER banner_image,
  ADD COLUMN IF NOT EXISTS background_color CHAR(7) NOT NULL DEFAULT '#4B0082' AFTER background_type,
  ADD COLUMN IF NOT EXISTS gradient_end_color CHAR(7) NOT NULL DEFAULT '#6A00FF' AFTER background_color,
  ADD COLUMN IF NOT EXISTS text_color CHAR(7) NOT NULL DEFAULT '#FFFFFF' AFTER gradient_end_color,
  ADD COLUMN IF NOT EXISTS cta_text VARCHAR(60) NOT NULL DEFAULT 'Explore More' AFTER text_color;
