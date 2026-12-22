-- Stop API workers before rollback. Reversible, retains all values and enquiry snapshots.
-- The pricing readiness check returns false until the next forward migration.
RENAME TABLE
  essential_clean_restoration_service_pricing TO essential_clean_restoration_service_pricing_archive,
  essential_clean_restoration_service_pricing_categories TO essential_clean_restoration_service_pricing_categories_archive,
  essential_clean_restoration_service_pricing_history TO essential_clean_restoration_service_pricing_history_archive;
