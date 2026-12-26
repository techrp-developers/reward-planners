-- Read only. Check table existence first. NULL means the metric is not applicable.
SELECT 'service_types' AS table_label, 2 AS expected_rows, COUNT(*) AS actual_rows, COUNT(IF(is_active=1,1,NULL)) AS active_rows, NULL AS published_rows FROM essential_clean_restoration_service_types
UNION ALL
SELECT 'providers' AS table_label, 1 AS expected_rows, COUNT(*) AS actual_rows, COUNT(IF(is_active=1,1,NULL)) AS active_rows, NULL AS published_rows FROM essential_clean_restoration_providers
UNION ALL
SELECT 'categories' AS table_label, 13 AS expected_rows, COUNT(*) AS actual_rows, COUNT(IF(is_active=1,1,NULL)) AS active_rows, NULL AS published_rows FROM essential_clean_restoration_categories
UNION ALL
SELECT 'category_fields' AS table_label, 39 AS expected_rows, COUNT(*) AS actual_rows, COUNT(IF(is_active=1,1,NULL)) AS active_rows, NULL AS published_rows FROM essential_clean_restoration_category_fields
UNION ALL
SELECT 'provider_categories' AS table_label, 13 AS expected_rows, COUNT(*) AS actual_rows, NULL AS active_rows, NULL AS published_rows FROM essential_clean_restoration_provider_categories
UNION ALL
SELECT 'service_pricing' AS table_label, 18 AS expected_rows, COUNT(*) AS actual_rows, COUNT(IF(is_active=1,1,NULL)) AS active_rows, COUNT(IF(is_published=1,1,NULL)) AS published_rows FROM essential_clean_restoration_service_pricing
UNION ALL
SELECT 'service_pricing_categories' AS table_label, 32 AS expected_rows, COUNT(*) AS actual_rows, NULL AS active_rows, NULL AS published_rows FROM essential_clean_restoration_service_pricing_categories
UNION ALL
SELECT 'service_pricing_history' AS table_label, 33 AS expected_rows, COUNT(*) AS actual_rows, NULL AS active_rows, NULL AS published_rows FROM essential_clean_restoration_service_pricing_history;
