-- Rename only existing module tables in one statement. A destination collision aborts the rename.
SET @moves = CONCAT_WS(', ',
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_schema_migrations'), 'essential_clean_restoration_schema_migrations TO external_services_schema_migrations', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_service_types'), 'essential_clean_restoration_service_types TO svc_service_types', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_categories'), 'essential_clean_restoration_categories TO svc_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_category_fields'), 'essential_clean_restoration_category_fields TO svc_category_fields', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries'), 'essential_clean_restoration_enquiries TO svc_enquiries', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_items'), 'essential_clean_restoration_enquiry_items TO svc_enquiry_items', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_photos'), 'essential_clean_restoration_enquiry_photos TO svc_enquiry_photos', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_activities'), 'essential_clean_restoration_enquiry_activities TO svc_enquiry_activities', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_providers'), 'essential_clean_restoration_providers TO svc_external_providers', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_provider_categories'), 'essential_clean_restoration_provider_categories TO svc_provider_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_photo_uploads'), 'essential_clean_restoration_enquiry_photo_uploads TO svc_enquiry_photo_uploads', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_service_pricing'), 'essential_clean_restoration_service_pricing TO svc_service_pricing', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_service_pricing_categories'), 'essential_clean_restoration_service_pricing_categories TO svc_service_pricing_categories', NULL),
  IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_service_pricing_history'), 'essential_clean_restoration_service_pricing_history TO svc_service_pricing_history', NULL));
SET @sql = IF(@moves='', 'SELECT 1', CONCAT('RENAME TABLE ', @moves));
PREPARE clean_restoration_stmt FROM @sql;
EXECUTE clean_restoration_stmt;
DEALLOCATE PREPARE clean_restoration_stmt;
