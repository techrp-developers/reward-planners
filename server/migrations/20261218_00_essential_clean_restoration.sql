-- Rename only existing module tables in one statement. A destination collision aborts the rename.
SET @moves = CONCAT_WS(', ',
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='external_services_schema_migrations'), 'external_services_schema_migrations TO essential_clean_restoration_schema_migrations', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_service_types'), 'svc_service_types TO essential_clean_restoration_service_types', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_categories'), 'svc_categories TO essential_clean_restoration_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_category_fields'), 'svc_category_fields TO essential_clean_restoration_category_fields', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiries'), 'svc_enquiries TO essential_clean_restoration_enquiries', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiry_items'), 'svc_enquiry_items TO essential_clean_restoration_enquiry_items', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiry_photos'), 'svc_enquiry_photos TO essential_clean_restoration_enquiry_photos', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiry_activities'), 'svc_enquiry_activities TO essential_clean_restoration_enquiry_activities', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_external_providers'), 'svc_external_providers TO essential_clean_restoration_providers', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_provider_categories'), 'svc_provider_categories TO essential_clean_restoration_provider_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_enquiry_photo_uploads'), 'svc_enquiry_photo_uploads TO essential_clean_restoration_enquiry_photo_uploads', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_service_pricing'), 'svc_service_pricing TO essential_clean_restoration_service_pricing', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_service_pricing_categories'), 'svc_service_pricing_categories TO essential_clean_restoration_service_pricing_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='svc_service_pricing_history'), 'svc_service_pricing_history TO essential_clean_restoration_service_pricing_history', NULL));
SET @sql = IF(@moves='', 'SELECT 1', CONCAT('RENAME TABLE ', @moves));
PREPARE clean_restoration_stmt FROM @sql;
EXECUTE clean_restoration_stmt;
DEALLOCATE PREPARE clean_restoration_stmt;
