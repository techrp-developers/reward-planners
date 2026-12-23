-- Read only. Use a fresh MariaDB 10.11 client. No customer payload output. Conflict checks contain commercial reference data.
-- PASS/FAIL for compatibility, REVIEW for a nonempty destination, INFO for protected counts.
-- Each unmatched schema definition appears as expected-only or server-only, in the field order below.
-- tables = table_name,table_type,engine,table_collation
-- columns = table_name,ordinal_position,column_name,column_type,is_nullable,column_default,extra,character_set_name,collation_name,column_key,generation_expression
-- statistics = table_name,index_name,seq_in_index,column_name,non_unique,sub_part,index_type,collation
-- key_column_usage = table_name,constraint_name,ordinal_position,column_name,referenced_table_name,referenced_column_name,IF(referenced_table_schema=DATABASE(),'SELF',referenced_table_schema)
-- referential_constraints = table_name,constraint_name,referenced_table_name,update_rule,delete_rule,match_option
-- check_constraints = table_name,constraint_name,check_clause
DELIMITER //
BEGIN NOT ATOMIC
DECLARE n0 BIGINT DEFAULT NULL;
DECLARE n1 BIGINT DEFAULT NULL;
DECLARE n2 BIGINT DEFAULT NULL;
DECLARE n3 BIGINT DEFAULT NULL;
DECLARE n4 BIGINT DEFAULT NULL;
DECLARE n5 BIGINT DEFAULT NULL;
DECLARE n6 BIGINT DEFAULT NULL;
DECLARE n7 BIGINT DEFAULT NULL;
DECLARE n8 BIGINT DEFAULT NULL;
DECLARE n9 BIGINT DEFAULT NULL;
DECLARE n10 BIGINT DEFAULT NULL;
DECLARE n11 BIGINT DEFAULT NULL;
DECLARE n12 BIGINT DEFAULT NULL;
DECLARE n13 BIGINT DEFAULT NULL;
DECLARE n14 BIGINT DEFAULT NULL;
DECLARE d0 INT DEFAULT NULL;
DECLARE d1 INT DEFAULT NULL;
DECLARE d2 INT DEFAULT NULL;
DECLARE d3 INT DEFAULT NULL;
DECLARE d4 INT DEFAULT NULL;
DECLARE d5 INT DEFAULT NULL;
DECLARE d6 INT DEFAULT NULL;
DECLARE d7 INT DEFAULT NULL;
DECLARE d8 INT DEFAULT NULL;
DECLARE d9 INT DEFAULT NULL;
DECLARE d10 INT DEFAULT NULL;
DECLARE d11 INT DEFAULT NULL;
DECLARE d12 INT DEFAULT NULL;
DECLARE d13 INT DEFAULT NULL;
DECLARE d14 INT DEFAULT NULL;
DECLARE d15 INT DEFAULT NULL;
DECLARE d16 INT DEFAULT NULL;
DECLARE d17 INT DEFAULT NULL;
DECLARE d18 INT DEFAULT NULL;
DECLARE d19 INT DEFAULT NULL;
DECLARE d20 INT DEFAULT NULL;
DECLARE d21 INT DEFAULT NULL;
DECLARE d22 INT DEFAULT NULL;
DECLARE d23 INT DEFAULT NULL;
DECLARE d24 INT DEFAULT NULL;
DECLARE d25 INT DEFAULT NULL;
DECLARE d26 INT DEFAULT NULL;
DECLARE d27 INT DEFAULT NULL;
DECLARE d28 INT DEFAULT NULL;
DECLARE d29 INT DEFAULT NULL;
DECLARE d30 INT DEFAULT NULL;
DECLARE d31 INT DEFAULT NULL;
DECLARE d32 INT DEFAULT NULL;
DECLARE d33 INT DEFAULT NULL;
DECLARE d34 INT DEFAULT NULL;
DECLARE d35 INT DEFAULT NULL;
DECLARE d36 INT DEFAULT NULL;
DECLARE d37 INT DEFAULT NULL;
DECLARE d38 INT DEFAULT NULL;
DECLARE d39 INT DEFAULT NULL;
DECLARE d40 INT DEFAULT NULL;
DECLARE m0 INT DEFAULT NULL;
DECLARE m1 INT DEFAULT NULL;
DECLARE m2 INT DEFAULT NULL;
DECLARE m3 INT DEFAULT NULL;
DECLARE m4 INT DEFAULT NULL;
DECLARE m5 INT DEFAULT NULL;
DECLARE m6 INT DEFAULT NULL;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_service_types') THEN SELECT COUNT(*) INTO n0 FROM essential_clean_restoration_service_types; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_providers') THEN SELECT COUNT(*) INTO n1 FROM essential_clean_restoration_providers; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_categories') THEN SELECT COUNT(*) INTO n2 FROM essential_clean_restoration_categories; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_category_fields') THEN SELECT COUNT(*) INTO n3 FROM essential_clean_restoration_category_fields; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_provider_categories') THEN SELECT COUNT(*) INTO n4 FROM essential_clean_restoration_provider_categories; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_service_pricing') THEN SELECT COUNT(*) INTO n5 FROM essential_clean_restoration_service_pricing; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_service_pricing_categories') THEN SELECT COUNT(*) INTO n6 FROM essential_clean_restoration_service_pricing_categories; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_service_pricing_history') THEN SELECT COUNT(*) INTO n7 FROM essential_clean_restoration_service_pricing_history; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiries') THEN SELECT COUNT(*) INTO n8 FROM essential_clean_restoration_enquiries; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_items') THEN SELECT COUNT(*) INTO n9 FROM essential_clean_restoration_enquiry_items; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_activities') THEN SELECT COUNT(*) INTO n10 FROM essential_clean_restoration_enquiry_activities; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_photos') THEN SELECT COUNT(*) INTO n11 FROM essential_clean_restoration_enquiry_photos; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_enquiry_photo_uploads') THEN SELECT COUNT(*) INTO n12 FROM essential_clean_restoration_enquiry_photo_uploads; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_payments') THEN SELECT COUNT(*) INTO n13 FROM essential_clean_restoration_payments; END IF;
IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_schema_migrations') THEN SELECT COUNT(*) INTO n14 FROM essential_clean_restoration_schema_migrations; END IF;
IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='essential_clean_restoration_schema_migrations' AND column_name='migration_name') THEN
SELECT COUNT(*) INTO m0 FROM essential_clean_restoration_schema_migrations WHERE BINARY migration_name='20261126_00_external_services_core.sql';
SELECT COUNT(*) INTO m1 FROM essential_clean_restoration_schema_migrations WHERE BINARY migration_name='20261126_01_external_services_staff_followup.sql';
SELECT COUNT(*) INTO m2 FROM essential_clean_restoration_schema_migrations WHERE BINARY migration_name='20261126_02_external_service_providers.sql';
SELECT COUNT(*) INTO m3 FROM essential_clean_restoration_schema_migrations WHERE BINARY migration_name='20261127_01_external_services_presentation_and_photo_uploads.sql';
SELECT COUNT(*) INTO m4 FROM essential_clean_restoration_schema_migrations WHERE BINARY migration_name='20261127_02_external_services_provider_index.sql';
SELECT COUNT(*) INTO m5 FROM essential_clean_restoration_schema_migrations WHERE BINARY migration_name='20261218_01_clean_restoration_pricing.sql';
SELECT COUNT(*) INTO m6 FROM essential_clean_restoration_schema_migrations WHERE BINARY migration_name='20261218_02_clean_restoration_payments.sql';
END IF;
IF ((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,table_type,engine,table_collation),256) ORDER BY table_name,table_type,engine SEPARATOR ''),256) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY '908040cc7cb5a877add74c4c2914d898483acf341e25b2ca2aa86f7d6d07af49') AND
((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,ordinal_position,column_name,column_type,is_nullable,column_default,extra,character_set_name,collation_name,column_key,generation_expression),256) ORDER BY table_name,ordinal_position,column_name SEPARATOR ''),256) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY '68599e97d8236457bd18f9e5435782646c208a265ec2ceee1f9c49ba87f472f1') AND
((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,index_name,seq_in_index,column_name,non_unique,sub_part,index_type,collation),256) ORDER BY table_name,index_name,seq_in_index SEPARATOR ''),256) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY '24528a4b9cfa29e2ae5095ccd37036f6730ad17364abee764a17740958f946ed') AND
((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,ordinal_position,column_name,referenced_table_name,referenced_column_name,IF(referenced_table_schema=DATABASE(),'SELF',referenced_table_schema)),256) ORDER BY table_name,constraint_name,ordinal_position SEPARATOR ''),256) FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY 'c43dbeccb5c6e30d293c69468cf33e22cfba7977d324d79139d728a8c66f94ea') AND
((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,referenced_table_name,update_rule,delete_rule,match_option),256) ORDER BY table_name,constraint_name,referenced_table_name SEPARATOR ''),256) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY 'ba41ce7ac587a8f086a341b93519027331334cfa648b0c8a35b6331f03c80db7') AND
((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,check_clause),256) ORDER BY table_name,constraint_name,check_clause SEPARATOR ''),256) FROM information_schema.check_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY 'd726b4be7dda429be750636358f5b69d9474c99b31edfff2a7c05337ee221ef5') THEN
SET d0=(EXISTS (SELECT code FROM essential_clean_restoration_service_types GROUP BY code HAVING COUNT(*)>1));
SET d1=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_types WHERE NULLIF(TRIM(code),'') IS NULL));
SET d2=(EXISTS (SELECT code FROM essential_clean_restoration_providers GROUP BY code HAVING COUNT(*)>1));
SET d3=(EXISTS (SELECT 1 FROM essential_clean_restoration_providers WHERE NULLIF(TRIM(code),'') IS NULL));
SET d4=(EXISTS (SELECT service_type_id,code FROM essential_clean_restoration_categories GROUP BY service_type_id,code HAVING COUNT(*)>1));
SET d5=(EXISTS (SELECT 1 FROM essential_clean_restoration_categories WHERE NULLIF(TRIM(service_type_id),'') IS NULL OR NULLIF(TRIM(code),'') IS NULL));
SET d6=(EXISTS (SELECT category_id,field_key FROM essential_clean_restoration_category_fields GROUP BY category_id,field_key HAVING COUNT(*)>1));
SET d7=(EXISTS (SELECT 1 FROM essential_clean_restoration_category_fields WHERE NULLIF(TRIM(category_id),'') IS NULL OR NULLIF(TRIM(field_key),'') IS NULL));
SET d8=(EXISTS (SELECT provider_id,category_id FROM essential_clean_restoration_provider_categories GROUP BY provider_id,category_id HAVING COUNT(*)>1));
SET d9=(EXISTS (SELECT 1 FROM essential_clean_restoration_provider_categories WHERE NULLIF(TRIM(provider_id),'') IS NULL OR NULLIF(TRIM(category_id),'') IS NULL));
SET d10=(EXISTS (SELECT provider_id,service_code FROM essential_clean_restoration_service_pricing GROUP BY provider_id,service_code HAVING COUNT(*)>1));
SET d11=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing WHERE NULLIF(TRIM(provider_id),'') IS NULL OR NULLIF(TRIM(service_code),'') IS NULL));
SET d12=(EXISTS (SELECT pricing_id,category_id FROM essential_clean_restoration_service_pricing_categories GROUP BY pricing_id,category_id HAVING COUNT(*)>1));
SET d13=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_categories WHERE NULLIF(TRIM(pricing_id),'') IS NULL OR NULLIF(TRIM(category_id),'') IS NULL));
SET d14=(EXISTS (SELECT pricing_id,version FROM essential_clean_restoration_service_pricing_history GROUP BY pricing_id,version HAVING COUNT(*)>1));
SET d15=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_history WHERE NULLIF(TRIM(pricing_id),'') IS NULL OR NULLIF(TRIM(version),'') IS NULL));
SET d16=(EXISTS (SELECT 1 FROM essential_clean_restoration_categories x LEFT JOIN essential_clean_restoration_service_types y ON x.service_type_id=y.id WHERE x.service_type_id IS NOT NULL AND y.id IS NULL));
SET d17=(EXISTS (SELECT 1 FROM essential_clean_restoration_category_fields x LEFT JOIN essential_clean_restoration_categories y ON x.category_id=y.id WHERE x.category_id IS NOT NULL AND y.id IS NULL));
SET d18=(EXISTS (SELECT 1 FROM essential_clean_restoration_provider_categories x LEFT JOIN essential_clean_restoration_categories y ON x.category_id=y.id WHERE x.category_id IS NOT NULL AND y.id IS NULL));
SET d19=(EXISTS (SELECT 1 FROM essential_clean_restoration_provider_categories x LEFT JOIN essential_clean_restoration_providers y ON x.provider_id=y.id WHERE x.provider_id IS NOT NULL AND y.id IS NULL));
SET d20=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing x LEFT JOIN essential_clean_restoration_providers y ON x.provider_id=y.id WHERE x.provider_id IS NOT NULL AND y.id IS NULL));
SET d21=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_categories x LEFT JOIN essential_clean_restoration_provider_categories y ON x.provider_id=y.provider_id AND x.category_id=y.category_id WHERE x.provider_id IS NOT NULL AND x.category_id IS NOT NULL AND y.provider_id IS NULL));
SET d22=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_categories x LEFT JOIN essential_clean_restoration_service_pricing y ON x.pricing_id=y.id AND x.provider_id=y.provider_id WHERE x.pricing_id IS NOT NULL AND x.provider_id IS NOT NULL AND y.id IS NULL));
SET d23=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_history x LEFT JOIN essential_clean_restoration_service_pricing y ON x.pricing_id=y.id WHERE x.pricing_id IS NOT NULL AND y.id IS NULL));
SET d24=(EXISTS (SELECT 1 FROM essential_clean_restoration_enquiries x LEFT JOIN essential_clean_restoration_providers y ON x.provider_id=y.id WHERE x.provider_id IS NOT NULL AND y.id IS NULL));
SET d25=(EXISTS (SELECT 1 FROM essential_clean_restoration_enquiries x LEFT JOIN essential_clean_restoration_service_types y ON x.service_type_id=y.id WHERE x.service_type_id IS NOT NULL AND y.id IS NULL));
SET d26=(EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_items x LEFT JOIN essential_clean_restoration_categories y ON x.category_id=y.id AND x.service_type_id=y.service_type_id WHERE x.category_id IS NOT NULL AND x.service_type_id IS NOT NULL AND y.id IS NULL));
SET d27=(EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_items x LEFT JOIN essential_clean_restoration_enquiries y ON x.enquiry_id=y.id AND x.service_type_id=y.service_type_id WHERE x.enquiry_id IS NOT NULL AND x.service_type_id IS NOT NULL AND y.id IS NULL));
SET d28=(EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_activities x LEFT JOIN essential_clean_restoration_enquiries y ON x.enquiry_id=y.id WHERE x.enquiry_id IS NOT NULL AND y.id IS NULL));
SET d29=(EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_photos x LEFT JOIN essential_clean_restoration_enquiry_items y ON x.enquiry_item_id=y.id WHERE x.enquiry_item_id IS NOT NULL AND y.id IS NULL));
SET d30=(EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_photo_uploads x LEFT JOIN essential_clean_restoration_enquiry_items y ON x.claimed_item_id=y.id WHERE x.claimed_item_id IS NOT NULL AND y.id IS NULL));
SET d31=(EXISTS (SELECT 1 FROM essential_clean_restoration_payments x LEFT JOIN essential_clean_restoration_enquiries y ON x.enquiry_id=y.id WHERE x.enquiry_id IS NOT NULL AND y.id IS NULL));
SET d32=(EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing WHERE effective_from>=effective_to OR YEAR(effective_from)=0 OR YEAR(effective_to)=0));
SET d33=(EXISTS (SELECT a.code FROM essential_clean_restoration_service_types a LEFT JOIN (SELECT CONCAT_WS('/',s.code) AS expected_key,s.code,s.name,s.sort_order,s.is_active
FROM (
SELECT 'CLEANING' AS code,'Cleaning' AS name,1 AS sort_order,1 AS is_active
UNION ALL
SELECT 'RESTORATION','Restoration',2,1
) s) e ON a.code=e.code
WHERE e.code IS NULL OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active)));
SET d34=(EXISTS (SELECT a.code FROM essential_clean_restoration_providers a LEFT JOIN (SELECT CONCAT_WS('/',s.code) AS expected_key,s.code,s.name,s.is_active
FROM (
SELECT 'UNITED_SHINE' AS code,'United Shine' AS name,1 AS is_active
) s) e ON a.code=e.code
WHERE e.code IS NULL OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.is_active <=> BINARY e.is_active)));
SET d35=(EXISTS (SELECT a.service_type_id,a.code FROM essential_clean_restoration_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.type_code,s.code) AS expected_key,t.id AS service_type_id,s.code,s.name,s.image_key,s.sort_order,s.is_active,s.icon_key,s.short_description
FROM (
SELECT 'CLEANING' AS type_code,'SPORTS_SHOE' AS code,'Sports Shoe' AS name,NULL AS image_key,1 AS sort_order,1 AS is_active,'sports-shoe' AS icon_key,'Deep clean for sneakers and running shoes' AS short_description
UNION ALL
SELECT 'CLEANING','LEATHER_SHOE','Leather Shoe',NULL,2,1,'leather-shoe','Careful cleaning for formal and casual shoes'
UNION ALL
SELECT 'CLEANING','BAG_AND_BACKPACK','Bag & Backpack',NULL,3,1,'bag','Handbags, school bags and backpacks'
UNION ALL
SELECT 'CLEANING','JACKET','Jacket',NULL,4,1,'jacket','Leather and fabric jackets'
UNION ALL
SELECT 'CLEANING','SOFA','Sofa',NULL,5,1,'sofa','Fabric and leather sofa cleaning'
UNION ALL
SELECT 'CLEANING','HELMET','Helmet',NULL,6,1,'helmet','Interior, exterior and sanitization'
UNION ALL
SELECT 'CLEANING','TROLLEY_BAG','Trolley Bag',NULL,7,1,'trolley','Interior, exterior and wheels'
UNION ALL
SELECT 'CLEANING','TOYS','Toys',NULL,8,1,'toy','Soft toys and stuffed animals'
UNION ALL
SELECT 'RESTORATION','LEATHER_SHOE','Leather Shoe',NULL,1,1,'leather-shoe','Colour recovery, polish, scratches and cracks'
UNION ALL
SELECT 'RESTORATION','LEATHER_BAG','Leather Bag',NULL,2,1,'bag','Colour fading, scratches and shape recovery'
UNION ALL
SELECT 'RESTORATION','LEATHER_ACCESSORIES','Leather Accessories',NULL,3,1,'accessory','Wallets, belts and keychains'
UNION ALL
SELECT 'RESTORATION','LEATHER_JACKET','Leather Jacket',NULL,4,1,'jacket','Cracks, colour restoration and conditioning'
UNION ALL
SELECT 'RESTORATION','LEATHER_SOFA','Leather Sofa',NULL,5,1,'sofa','Cracks, fading, scratches and conditioning'
) s LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code) e ON a.service_type_id=e.service_type_id AND a.code=e.code
WHERE e.service_type_id IS NULL OR NOT (BINARY a.service_type_id <=> BINARY e.service_type_id) OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.image_key <=> BINARY e.image_key) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.icon_key <=> BINARY e.icon_key) OR NOT (BINARY a.short_description <=> BINARY e.short_description)));
SET d36=(EXISTS (SELECT a.category_id,a.field_key FROM essential_clean_restoration_category_fields a LEFT JOIN (SELECT CONCAT_WS('/',s.type_code,s.category_code,s.field_key) AS expected_key,c.id AS category_id,s.field_key,s.label,s.input_type,s.options_json,s.is_required,s.sort_order,s.is_active,s.field_group,s.help_text
FROM (
SELECT 'CLEANING' AS type_code,'SPORTS_SHOE' AS category_code,'treatment' AS field_key,'Treatment' AS label,'MULTI_SELECT' AS input_type,'[{"code":"DEEP_CLEANING","label":"Deep Cleaning"},{"code":"STAIN_REMOVAL","label":"Stain Removal"},{"code":"ODOUR_REMOVAL","label":"Odour Removal"}]' AS options_json,1 AS is_required,1 AS sort_order,1 AS is_active,'TREATMENT' AS field_group,'Select the service needed.' AS help_text
UNION ALL
SELECT 'CLEANING','SPORTS_SHOE','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'CLEANING','SPORTS_SHOE','shoe_size','Shoe Size','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'CLEANING','LEATHER_SHOE','treatment','Treatment','MULTI_SELECT','[{"code":"DEEP_CLEANING","label":"Deep Cleaning"},{"code":"STAIN_REMOVAL","label":"Stain Removal"},{"code":"ODOUR_REMOVAL","label":"Odour Removal"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'CLEANING','LEATHER_SHOE','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'CLEANING','LEATHER_SHOE','shoe_size','Shoe Size','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'CLEANING','BAG_AND_BACKPACK','treatment','Treatment','MULTI_SELECT','[{"code":"DEEP_CLEANING","label":"Deep Cleaning"},{"code":"STAIN_REMOVAL","label":"Stain Removal"},{"code":"ODOUR_REMOVAL","label":"Odour Removal"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'CLEANING','BAG_AND_BACKPACK','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'CLEANING','BAG_AND_BACKPACK','material','Material','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'CLEANING','JACKET','treatment','Treatment','MULTI_SELECT','[{"code":"DEEP_CLEANING","label":"Deep Cleaning"},{"code":"STAIN_REMOVAL","label":"Stain Removal"},{"code":"ODOUR_REMOVAL","label":"Odour Removal"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'CLEANING','JACKET','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'CLEANING','JACKET','material','Material','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'CLEANING','SOFA','treatment','Treatment','MULTI_SELECT','[{"code":"DEEP_CLEANING","label":"Deep Cleaning"},{"code":"STAIN_REMOVAL","label":"Stain Removal"},{"code":"ODOUR_REMOVAL","label":"Odour Removal"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'CLEANING','SOFA','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'CLEANING','SOFA','seat_count','Seat Count','NUMBER',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'CLEANING','HELMET','treatment','Treatment','MULTI_SELECT','[{"code":"DEEP_CLEANING","label":"Deep Cleaning"},{"code":"STAIN_REMOVAL","label":"Stain Removal"},{"code":"ODOUR_REMOVAL","label":"Odour Removal"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'CLEANING','HELMET','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'CLEANING','HELMET','helmet_type','Helmet Type','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'CLEANING','TROLLEY_BAG','treatment','Treatment','MULTI_SELECT','[{"code":"DEEP_CLEANING","label":"Deep Cleaning"},{"code":"STAIN_REMOVAL","label":"Stain Removal"},{"code":"ODOUR_REMOVAL","label":"Odour Removal"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'CLEANING','TROLLEY_BAG','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'CLEANING','TROLLEY_BAG','material','Material','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'CLEANING','TOYS','treatment','Treatment','MULTI_SELECT','[{"code":"DEEP_CLEANING","label":"Deep Cleaning"},{"code":"STAIN_REMOVAL","label":"Stain Removal"},{"code":"ODOUR_REMOVAL","label":"Odour Removal"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'CLEANING','TOYS','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'CLEANING','TOYS','material','Material','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'RESTORATION','LEATHER_SHOE','treatment','Treatment','MULTI_SELECT','[{"code":"COLOUR_RESTORATION","label":"Colour Restoration"},{"code":"REPAIR","label":"Repair"},{"code":"CONDITIONING","label":"Conditioning"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_SHOE','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_SHOE','shoe_size','Shoe Size','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'RESTORATION','LEATHER_BAG','treatment','Treatment','MULTI_SELECT','[{"code":"COLOUR_RESTORATION","label":"Colour Restoration"},{"code":"REPAIR","label":"Repair"},{"code":"CONDITIONING","label":"Conditioning"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_BAG','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_BAG','material','Material','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'RESTORATION','LEATHER_ACCESSORIES','treatment','Treatment','MULTI_SELECT','[{"code":"COLOUR_RESTORATION","label":"Colour Restoration"},{"code":"REPAIR","label":"Repair"},{"code":"CONDITIONING","label":"Conditioning"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_ACCESSORIES','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_ACCESSORIES','material','Material','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'RESTORATION','LEATHER_JACKET','treatment','Treatment','MULTI_SELECT','[{"code":"COLOUR_RESTORATION","label":"Colour Restoration"},{"code":"REPAIR","label":"Repair"},{"code":"CONDITIONING","label":"Conditioning"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_JACKET','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_JACKET','material','Material','TEXT',NULL,0,3,1,'DETAILS','Add details about the item.'
UNION ALL
SELECT 'RESTORATION','LEATHER_SOFA','treatment','Treatment','MULTI_SELECT','[{"code":"COLOUR_RESTORATION","label":"Colour Restoration"},{"code":"REPAIR","label":"Repair"},{"code":"CONDITIONING","label":"Conditioning"}]',1,1,1,'TREATMENT','Select the service needed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_SOFA','condition','Condition','MULTI_SELECT','[{"code":"DUST","label":"Dust"},{"code":"STAINS","label":"Stains"},{"code":"FADED_COLOUR","label":"Faded Colour"},{"code":"SCRATCHES","label":"Scratches"},{"code":"CRACKS_DAMAGE","label":"Cracks Damage"},{"code":"BAD_SMELL","label":"Bad Smell"},{"code":"WATER_DAMAGE","label":"Water Damage"},{"code":"GENERAL_MAINTENANCE","label":"General Maintenance"}]',1,2,1,'CONDITION','Select all conditions you have noticed.'
UNION ALL
SELECT 'RESTORATION','LEATHER_SOFA','seat_count','Seat Count','NUMBER',NULL,0,3,1,'DETAILS','Add details about the item.'
) s LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e ON a.category_id=e.category_id AND a.field_key=e.field_key
WHERE e.category_id IS NULL OR NOT (BINARY a.category_id <=> BINARY e.category_id) OR NOT (BINARY a.field_key <=> BINARY e.field_key) OR NOT (BINARY a.label <=> BINARY e.label) OR NOT (BINARY a.input_type <=> BINARY e.input_type) OR NOT (BINARY a.options_json <=> BINARY e.options_json) OR NOT (BINARY a.is_required <=> BINARY e.is_required) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.field_group <=> BINARY e.field_group) OR NOT (BINARY a.help_text <=> BINARY e.help_text)));
SET d37=(EXISTS (SELECT a.provider_id,a.category_id FROM essential_clean_restoration_provider_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.type_code,s.category_code) AS expected_key,v.id AS provider_id,c.id AS category_id
FROM (
SELECT 'UNITED_SHINE' AS provider_code,'CLEANING' AS type_code,'SPORTS_SHOE' AS category_code
UNION ALL
SELECT 'UNITED_SHINE','CLEANING','LEATHER_SHOE'
UNION ALL
SELECT 'UNITED_SHINE','CLEANING','BAG_AND_BACKPACK'
UNION ALL
SELECT 'UNITED_SHINE','CLEANING','JACKET'
UNION ALL
SELECT 'UNITED_SHINE','CLEANING','SOFA'
UNION ALL
SELECT 'UNITED_SHINE','CLEANING','HELMET'
UNION ALL
SELECT 'UNITED_SHINE','CLEANING','TROLLEY_BAG'
UNION ALL
SELECT 'UNITED_SHINE','CLEANING','TOYS'
UNION ALL
SELECT 'UNITED_SHINE','RESTORATION','LEATHER_SHOE'
UNION ALL
SELECT 'UNITED_SHINE','RESTORATION','LEATHER_BAG'
UNION ALL
SELECT 'UNITED_SHINE','RESTORATION','LEATHER_ACCESSORIES'
UNION ALL
SELECT 'UNITED_SHINE','RESTORATION','LEATHER_JACKET'
UNION ALL
SELECT 'UNITED_SHINE','RESTORATION','LEATHER_SOFA'
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e ON a.provider_id=e.provider_id AND a.category_id=e.category_id
WHERE e.provider_id IS NULL OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.category_id <=> BINARY e.category_id)));
SET d38=(EXISTS (SELECT a.provider_id,a.service_code FROM essential_clean_restoration_service_pricing a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.service_code,s.version) AS expected_key,v.id AS provider_id,s.service_code,s.service_name,s.price_role,s.pricing_type,s.unit,s.standard_price,s.standard_min,s.standard_max,s.vendor_cost,s.vendor_cost_note,s.rp_price_mode,s.rp_price,s.rp_min,s.rp_max,s.rp_discount_percent,s.can_redeem_reward,s.redemption_type,s.redemption_value,s.max_redemption_amount,s.remarks,s.is_active,s.is_published,s.effective_from,s.effective_to,s.version,s.published_at,s.created_at,s.updated_at
FROM (
SELECT 'UNITED_SHINE' AS provider_code,'SHOE_CLEANING' AS service_code,'Shoe Cleaning' AS service_name,'BASE' AS price_role,'FIXED' AS pricing_type,'PAIR' AS unit,'399.00' AS standard_price,NULL AS standard_min,NULL AS standard_max,'300.00' AS vendor_cost,'Workbook B2B rate' AS vendor_cost_note,'DIRECT' AS rp_price_mode,'300.00' AS rp_price,NULL AS rp_min,NULL AS rp_max,NULL AS rp_discount_percent,1 AS can_redeem_reward,'percentage' AS redemption_type,'12.00' AS redemption_value,NULL AS max_redemption_amount,'Sports, canvas and cloth shoes: basic cleaning.' AS remarks,1 AS is_active,1 AS is_published,NULL AS effective_from,NULL AS effective_to,2 AS version,'2026-12-18 13:21:20' AS published_at,'2026-12-18 13:21:20' AS created_at,'2026-12-18 13:21:20' AS updated_at
UNION ALL
SELECT 'UNITED_SHINE','PREMIUM_SNEAKER_LAUNDRY','Premium Sneaker / Shoe Laundry','BASE','FIXED','PAIR','599.00',NULL,NULL,'500.00','Workbook B2B rate','DIRECT','500.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Suede, pure leather, nubuck leather and premium sneakers.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','SHOE_RESTORATION','Shoe Restoration','BASE','FIXED','PAIR','799.00',NULL,NULL,'700.00','Workbook B2B rate','DIRECT','700.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Restoration scope varies by damage.',1,0,NULL,NULL,1,NULL,'2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SHOE_CLEANING','Leather Shoe Cleaning & Care','BASE','FIXED','PAIR','699.00',NULL,NULL,'600.00','Workbook B2B rate','DIRECT','600.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Cleaning, conditioning and finishing.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SHOE_RESTORATION','Leather Shoe Restoration','BASE','QUOTE_ON_INSPECTION','PAIR','1999.00',NULL,NULL,NULL,'Vendor: 15% less on service cost','DISCOUNT_PERCENT','1699.00',NULL,NULL,'15.00',1,'percentage','12.00',NULL,'Final quote depends on condition and restoration scope.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_BAG_CARE','Leather Bag Cleaning & Restoration','BASE','QUOTE_ON_INSPECTION','PIECE','1200.00',NULL,NULL,NULL,'Vendor: 15% less on service cost','DISCOUNT_PERCENT','1020.00',NULL,NULL,'15.00',1,'percentage','12.00',NULL,'Material, size and condition dependent.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_HANDBAG_CARE','Leather Handbag Cleaning & Restoration','BASE','QUOTE_ON_INSPECTION','PIECE','999.00',NULL,NULL,NULL,'Vendor: 10% less on service cost','DISCOUNT_PERCENT','899.00',NULL,NULL,'10.00',1,'percentage','12.00',NULL,'Material, size and condition dependent.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_ACCESSORIES_CARE','Leather Accessories Cleaning & Restoration','BASE','QUOTE_ON_INSPECTION','PIECE','599.00',NULL,NULL,NULL,'Vendor: 5% less on service cost','DISCOUNT_PERCENT','569.00',NULL,NULL,'5.00',1,'percentage','12.00',NULL,'Wallets, belts, keychains, cardholders etc.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_JACKET_CARE','Leather Jacket Cleaning & Restoration','BASE','QUOTE_ON_INSPECTION','PIECE','1299.00',NULL,NULL,NULL,'Vendor: 10% less on service cost','DISCOUNT_PERCENT','1169.00',NULL,NULL,'10.00',1,'percentage','12.00',NULL,'Material and condition dependent.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SOFA_POLISHING','Leather Sofa Polishing & Conditioning','BASE','PER_UNIT','SEAT','550.00',NULL,NULL,'500.00','Workbook B2B rate: ₹500 per seat','DIRECT','500.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Cleaning excluded. Repair and restoration quoted separately.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_JOB_WORK','Leather Job Work / Repair','BASE','RANGE','PIECE',NULL,'500.00','2000.00',NULL,'Vendor: 5% less on service cost','DISCOUNT_PERCENT',NULL,'475.00','1900.00','5.00',1,'percentage','12.00',NULL,'Final quote after inspection.',1,0,NULL,NULL,1,NULL,'2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','HELMET_CLEANING','Helmet Cleaning & Sanitization','BASE','QUOTE_ON_INSPECTION','PIECE','699.00',NULL,NULL,'449.00','Workbook B2B rate (on inspection / service scope)','DIRECT','449.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Interior and exterior care as applicable.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','TROLLEY_BAG_CLEANING','Trolley Bag Cleaning & Restoration','BASE','STARTING_FROM','PIECE','799.00',NULL,NULL,'700.00','Workbook B2B rate','DIRECT','700.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Size, material and condition dependent.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','BACKPACK_CLEANING','Backpack Cleaning','BASE','STARTING_FROM','PIECE','499.00',NULL,NULL,'400.00','Workbook B2B rate','DIRECT','400.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Material and condition dependent.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','TOYS_CLEANING','Toys Cleaning','BASE','STARTING_FROM','PIECE','499.00',NULL,NULL,'400.00','Workbook B2B rate','DIRECT','400.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Material and construction dependent.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','Odour Removal Treatment','ADD_ON','STARTING_FROM','ITEM','499.00',NULL,NULL,'400.00','Workbook B2B rate','DIRECT','400.00',NULL,NULL,NULL,1,'percentage','12.00',NULL,'Depends on item and severity of odour.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','Water / Stain Protection','ADD_ON','QUOTE_ON_INSPECTION','ITEM','1499.00',NULL,NULL,NULL,'Vendor: 10% less on service cost','DISCOUNT_PERCENT','1349.00',NULL,NULL,'10.00',1,'percentage','12.00',NULL,'Optional protective treatment.',1,1,NULL,NULL,2,'2026-12-18 13:21:20','2026-12-18 13:21:20','2026-12-18 13:21:20'
UNION ALL
SELECT 'UNITED_SHINE','PICKUP_DELIVERY','Pickup & Delivery','FEE','FEE','ORDER','199.00',NULL,NULL,NULL,'Workbook: NA','DIRECT',NULL,NULL,NULL,NULL,0,'percentage','12.00',NULL,'Available in selected Pune/PCMC areas. Area and order value dependent.',1,0,NULL,NULL,1,NULL,'2026-12-18 13:21:20','2026-12-18 13:21:20'
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code) e ON a.provider_id=e.provider_id AND a.service_code=e.service_code
WHERE e.provider_id IS NULL OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.service_code <=> BINARY e.service_code) OR NOT (BINARY a.service_name <=> BINARY e.service_name) OR NOT (BINARY a.price_role <=> BINARY e.price_role) OR NOT (BINARY a.pricing_type <=> BINARY e.pricing_type) OR NOT (BINARY a.unit <=> BINARY e.unit) OR NOT (BINARY a.standard_price <=> BINARY e.standard_price) OR NOT (BINARY a.standard_min <=> BINARY e.standard_min) OR NOT (BINARY a.standard_max <=> BINARY e.standard_max) OR NOT (BINARY a.vendor_cost <=> BINARY e.vendor_cost) OR NOT (BINARY a.vendor_cost_note <=> BINARY e.vendor_cost_note) OR NOT (BINARY a.rp_price_mode <=> BINARY e.rp_price_mode) OR NOT (BINARY a.rp_price <=> BINARY e.rp_price) OR NOT (BINARY a.rp_min <=> BINARY e.rp_min) OR NOT (BINARY a.rp_max <=> BINARY e.rp_max) OR NOT (BINARY a.rp_discount_percent <=> BINARY e.rp_discount_percent) OR NOT (BINARY a.can_redeem_reward <=> BINARY e.can_redeem_reward) OR NOT (BINARY a.redemption_type <=> BINARY e.redemption_type) OR NOT (BINARY a.redemption_value <=> BINARY e.redemption_value) OR NOT (BINARY a.max_redemption_amount <=> BINARY e.max_redemption_amount) OR NOT (BINARY a.remarks <=> BINARY e.remarks) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.is_published <=> BINARY e.is_published) OR NOT (BINARY a.effective_from <=> BINARY e.effective_from) OR NOT (BINARY a.effective_to <=> BINARY e.effective_to) OR NOT (BINARY a.version <=> BINARY e.version) OR NOT (BINARY a.published_at <=> BINARY e.published_at)));
SET d39=(EXISTS (SELECT a.pricing_id,a.category_id FROM essential_clean_restoration_service_pricing_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.type_code,s.category_code) AS expected_key,p.id AS pricing_id,v.id AS provider_id,c.id AS category_id,s.treatment_code,s.is_default,s.sort_order
FROM (
SELECT 'UNITED_SHINE' AS provider_code,'SHOE_CLEANING' AS price_code,'CLEANING' AS type_code,'SPORTS_SHOE' AS category_code,NULL AS treatment_code,0 AS is_default,0 AS sort_order
UNION ALL
SELECT 'UNITED_SHINE','PREMIUM_SNEAKER_LAUNDRY','CLEANING','SPORTS_SHOE',NULL,0,0
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SHOE_CLEANING','CLEANING','LEATHER_SHOE',NULL,1,0
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SHOE_RESTORATION','RESTORATION','LEATHER_SHOE',NULL,1,0
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_BAG_CARE','CLEANING','BAG_AND_BACKPACK',NULL,0,0
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_BAG_CARE','RESTORATION','LEATHER_BAG',NULL,0,1
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_HANDBAG_CARE','CLEANING','BAG_AND_BACKPACK',NULL,0,0
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_HANDBAG_CARE','RESTORATION','LEATHER_BAG',NULL,0,1
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_ACCESSORIES_CARE','RESTORATION','LEATHER_ACCESSORIES',NULL,1,0
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_JACKET_CARE','CLEANING','JACKET',NULL,0,1
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_JACKET_CARE','RESTORATION','LEATHER_JACKET',NULL,1,0
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SOFA_POLISHING','RESTORATION','LEATHER_SOFA',NULL,0,0
UNION ALL
SELECT 'UNITED_SHINE','HELMET_CLEANING','CLEANING','HELMET',NULL,1,0
UNION ALL
SELECT 'UNITED_SHINE','TROLLEY_BAG_CLEANING','CLEANING','TROLLEY_BAG',NULL,1,0
UNION ALL
SELECT 'UNITED_SHINE','BACKPACK_CLEANING','CLEANING','BAG_AND_BACKPACK',NULL,0,0
UNION ALL
SELECT 'UNITED_SHINE','TOYS_CLEANING','CLEANING','TOYS',NULL,1,0
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','CLEANING','SPORTS_SHOE','ODOUR_REMOVAL',0,0
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','CLEANING','LEATHER_SHOE','ODOUR_REMOVAL',0,1
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','CLEANING','BAG_AND_BACKPACK','ODOUR_REMOVAL',0,2
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','CLEANING','JACKET','ODOUR_REMOVAL',0,3
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','CLEANING','SOFA','ODOUR_REMOVAL',0,4
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','CLEANING','HELMET','ODOUR_REMOVAL',0,5
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','CLEANING','TROLLEY_BAG','ODOUR_REMOVAL',0,6
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL','CLEANING','TOYS','ODOUR_REMOVAL',0,7
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','CLEANING','SPORTS_SHOE',NULL,0,0
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','CLEANING','LEATHER_SHOE',NULL,0,1
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','CLEANING','BAG_AND_BACKPACK',NULL,0,2
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','CLEANING','JACKET',NULL,0,3
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','CLEANING','SOFA',NULL,0,4
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','CLEANING','HELMET',NULL,0,5
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','CLEANING','TROLLEY_BAG',NULL,0,6
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION','CLEANING','TOYS',NULL,0,7
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_pricing p ON p.provider_id=v.id AND p.service_code=s.price_code LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e ON a.pricing_id=e.pricing_id AND a.category_id=e.category_id
WHERE e.pricing_id IS NULL OR NOT (BINARY a.pricing_id <=> BINARY e.pricing_id) OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.category_id <=> BINARY e.category_id) OR NOT (BINARY a.treatment_code <=> BINARY e.treatment_code) OR NOT (BINARY a.is_default <=> BINARY e.is_default) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order)));
SET d40=(EXISTS (SELECT a.pricing_id,a.version FROM essential_clean_restoration_service_pricing_history a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.version) AS expected_key,p.id AS pricing_id,s.version,s.action,CONCAT(s.snap_a,v.id,s.snap_b) AS snapshot,s.changed_at
FROM (
SELECT 'UNITED_SHINE' AS provider_code,'SHOE_CLEANING' AS price_code,1 AS version,'SEED' AS action,'2026-12-18 13:21:20' AS changed_at,'{"service_code":"SHOE_CLEANING","service_name":"Shoe Cleaning","price_role":"BASE","pricing_type":"FIXED","unit":"PAIR","standard_price":399,"standard_min":null,"standard_max":null,"vendor_cost":300,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":300,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Sports, canvas and cloth shoes: basic cleaning.","provider_id":"' AS snap_a,'","version":1,"mappings":[["CLEANING","SPORTS_SHOE",null,0]]}' AS snap_b
UNION ALL
SELECT 'UNITED_SHINE','SHOE_CLEANING',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"SHOE_CLEANING","service_name":"Shoe Cleaning","price_role":"BASE","pricing_type":"FIXED","unit":"PAIR","standard_price":399,"standard_min":null,"standard_max":null,"vendor_cost":300,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":300,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Sports, canvas and cloth shoes: basic cleaning.","provider_id":"','","version":2,"mappings":[["CLEANING","SPORTS_SHOE",null,0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','PREMIUM_SNEAKER_LAUNDRY',1,'SEED','2026-12-18 13:21:20','{"service_code":"PREMIUM_SNEAKER_LAUNDRY","service_name":"Premium Sneaker / Shoe Laundry","price_role":"BASE","pricing_type":"FIXED","unit":"PAIR","standard_price":599,"standard_min":null,"standard_max":null,"vendor_cost":500,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":500,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Suede, pure leather, nubuck leather and premium sneakers.","provider_id":"','","version":1,"mappings":[["CLEANING","SPORTS_SHOE",null,0]]}'
UNION ALL
SELECT 'UNITED_SHINE','PREMIUM_SNEAKER_LAUNDRY',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"PREMIUM_SNEAKER_LAUNDRY","service_name":"Premium Sneaker / Shoe Laundry","price_role":"BASE","pricing_type":"FIXED","unit":"PAIR","standard_price":599,"standard_min":null,"standard_max":null,"vendor_cost":500,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":500,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Suede, pure leather, nubuck leather and premium sneakers.","provider_id":"','","version":2,"mappings":[["CLEANING","SPORTS_SHOE",null,0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','SHOE_RESTORATION',1,'SEED','2026-12-18 13:21:20','{"service_code":"SHOE_RESTORATION","service_name":"Shoe Restoration","price_role":"BASE","pricing_type":"FIXED","unit":"PAIR","standard_price":799,"standard_min":null,"standard_max":null,"vendor_cost":700,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":700,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Restoration scope varies by damage.","provider_id":"','","version":1,"mappings":[]}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SHOE_CLEANING',1,'SEED','2026-12-18 13:21:20','{"service_code":"LEATHER_SHOE_CLEANING","service_name":"Leather Shoe Cleaning & Care","price_role":"BASE","pricing_type":"FIXED","unit":"PAIR","standard_price":699,"standard_min":null,"standard_max":null,"vendor_cost":600,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":600,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Cleaning, conditioning and finishing.","provider_id":"','","version":1,"mappings":[["CLEANING","LEATHER_SHOE",null,1]]}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SHOE_CLEANING',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"LEATHER_SHOE_CLEANING","service_name":"Leather Shoe Cleaning & Care","price_role":"BASE","pricing_type":"FIXED","unit":"PAIR","standard_price":699,"standard_min":null,"standard_max":null,"vendor_cost":600,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":600,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Cleaning, conditioning and finishing.","provider_id":"','","version":2,"mappings":[["CLEANING","LEATHER_SHOE",null,1]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SHOE_RESTORATION',1,'SEED','2026-12-18 13:21:20','{"service_code":"LEATHER_SHOE_RESTORATION","service_name":"Leather Shoe Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PAIR","standard_price":1999,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 15% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":15,"rp_price":1699,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Final quote depends on condition and restoration scope.","provider_id":"','","version":1,"mappings":[["RESTORATION","LEATHER_SHOE",null,1]]}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SHOE_RESTORATION',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"LEATHER_SHOE_RESTORATION","service_name":"Leather Shoe Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PAIR","standard_price":1999,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 15% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":15,"rp_price":1699,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Final quote depends on condition and restoration scope.","provider_id":"','","version":2,"mappings":[["RESTORATION","LEATHER_SHOE",null,1]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_BAG_CARE',1,'SEED','2026-12-18 13:21:20','{"service_code":"LEATHER_BAG_CARE","service_name":"Leather Bag Cleaning & Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":1200,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 15% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":15,"rp_price":1020,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material, size and condition dependent.","provider_id":"','","version":1,"mappings":[["CLEANING","BAG_AND_BACKPACK",null,0],["RESTORATION","LEATHER_BAG",null,0]]}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_BAG_CARE',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"LEATHER_BAG_CARE","service_name":"Leather Bag Cleaning & Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":1200,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 15% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":15,"rp_price":1020,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material, size and condition dependent.","provider_id":"','","version":2,"mappings":[["CLEANING","BAG_AND_BACKPACK",null,0],["RESTORATION","LEATHER_BAG",null,0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_HANDBAG_CARE',1,'SEED','2026-12-18 13:21:20','{"service_code":"LEATHER_HANDBAG_CARE","service_name":"Leather Handbag Cleaning & Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":999,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 10% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":10,"rp_price":899,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material, size and condition dependent.","provider_id":"','","version":1,"mappings":[["CLEANING","BAG_AND_BACKPACK",null,0],["RESTORATION","LEATHER_BAG",null,0]]}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_HANDBAG_CARE',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"LEATHER_HANDBAG_CARE","service_name":"Leather Handbag Cleaning & Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":999,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 10% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":10,"rp_price":899,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material, size and condition dependent.","provider_id":"','","version":2,"mappings":[["CLEANING","BAG_AND_BACKPACK",null,0],["RESTORATION","LEATHER_BAG",null,0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_ACCESSORIES_CARE',1,'SEED','2026-12-18 13:21:20','{"service_code":"LEATHER_ACCESSORIES_CARE","service_name":"Leather Accessories Cleaning & Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":599,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 5% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":5,"rp_price":569,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Wallets, belts, keychains, cardholders etc.","provider_id":"','","version":1,"mappings":[["RESTORATION","LEATHER_ACCESSORIES",null,1]]}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_ACCESSORIES_CARE',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"LEATHER_ACCESSORIES_CARE","service_name":"Leather Accessories Cleaning & Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":599,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 5% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":5,"rp_price":569,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Wallets, belts, keychains, cardholders etc.","provider_id":"','","version":2,"mappings":[["RESTORATION","LEATHER_ACCESSORIES",null,1]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_JACKET_CARE',1,'SEED','2026-12-18 13:21:20','{"service_code":"LEATHER_JACKET_CARE","service_name":"Leather Jacket Cleaning & Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":1299,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 10% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":10,"rp_price":1169,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material and condition dependent.","provider_id":"','","version":1,"mappings":[["RESTORATION","LEATHER_JACKET",null,1],["CLEANING","JACKET",null,0]]}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_JACKET_CARE',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"LEATHER_JACKET_CARE","service_name":"Leather Jacket Cleaning & Restoration","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":1299,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 10% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":10,"rp_price":1169,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material and condition dependent.","provider_id":"','","version":2,"mappings":[["RESTORATION","LEATHER_JACKET",null,1],["CLEANING","JACKET",null,0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SOFA_POLISHING',1,'SEED','2026-12-18 13:21:20','{"service_code":"LEATHER_SOFA_POLISHING","service_name":"Leather Sofa Polishing & Conditioning","price_role":"BASE","pricing_type":"PER_UNIT","unit":"SEAT","standard_price":550,"standard_min":null,"standard_max":null,"vendor_cost":500,"vendor_cost_note":"Workbook B2B rate: ₹500 per seat","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":500,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Cleaning excluded. Repair and restoration quoted separately.","provider_id":"','","version":1,"mappings":[["RESTORATION","LEATHER_SOFA",null,0]]}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_SOFA_POLISHING',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"LEATHER_SOFA_POLISHING","service_name":"Leather Sofa Polishing & Conditioning","price_role":"BASE","pricing_type":"PER_UNIT","unit":"SEAT","standard_price":550,"standard_min":null,"standard_max":null,"vendor_cost":500,"vendor_cost_note":"Workbook B2B rate: ₹500 per seat","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":500,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Cleaning excluded. Repair and restoration quoted separately.","provider_id":"','","version":2,"mappings":[["RESTORATION","LEATHER_SOFA",null,0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','LEATHER_JOB_WORK',1,'SEED','2026-12-18 13:21:20','{"service_code":"LEATHER_JOB_WORK","service_name":"Leather Job Work / Repair","price_role":"BASE","pricing_type":"RANGE","unit":"PIECE","standard_price":null,"standard_min":500,"standard_max":2000,"vendor_cost":null,"vendor_cost_note":"Vendor: 5% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":5,"rp_price":null,"rp_min":475,"rp_max":1900,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Final quote after inspection.","provider_id":"','","version":1,"mappings":[]}'
UNION ALL
SELECT 'UNITED_SHINE','HELMET_CLEANING',1,'SEED','2026-12-18 13:21:20','{"service_code":"HELMET_CLEANING","service_name":"Helmet Cleaning & Sanitization","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":699,"standard_min":null,"standard_max":null,"vendor_cost":449,"vendor_cost_note":"Workbook B2B rate (on inspection / service scope)","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":449,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Interior and exterior care as applicable.","provider_id":"','","version":1,"mappings":[["CLEANING","HELMET",null,1]]}'
UNION ALL
SELECT 'UNITED_SHINE','HELMET_CLEANING',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"HELMET_CLEANING","service_name":"Helmet Cleaning & Sanitization","price_role":"BASE","pricing_type":"QUOTE_ON_INSPECTION","unit":"PIECE","standard_price":699,"standard_min":null,"standard_max":null,"vendor_cost":449,"vendor_cost_note":"Workbook B2B rate (on inspection / service scope)","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":449,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Interior and exterior care as applicable.","provider_id":"','","version":2,"mappings":[["CLEANING","HELMET",null,1]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','TROLLEY_BAG_CLEANING',1,'SEED','2026-12-18 13:21:20','{"service_code":"TROLLEY_BAG_CLEANING","service_name":"Trolley Bag Cleaning & Restoration","price_role":"BASE","pricing_type":"STARTING_FROM","unit":"PIECE","standard_price":799,"standard_min":null,"standard_max":null,"vendor_cost":700,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":700,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Size, material and condition dependent.","provider_id":"','","version":1,"mappings":[["CLEANING","TROLLEY_BAG",null,1]]}'
UNION ALL
SELECT 'UNITED_SHINE','TROLLEY_BAG_CLEANING',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"TROLLEY_BAG_CLEANING","service_name":"Trolley Bag Cleaning & Restoration","price_role":"BASE","pricing_type":"STARTING_FROM","unit":"PIECE","standard_price":799,"standard_min":null,"standard_max":null,"vendor_cost":700,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":700,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Size, material and condition dependent.","provider_id":"','","version":2,"mappings":[["CLEANING","TROLLEY_BAG",null,1]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','BACKPACK_CLEANING',1,'SEED','2026-12-18 13:21:20','{"service_code":"BACKPACK_CLEANING","service_name":"Backpack Cleaning","price_role":"BASE","pricing_type":"STARTING_FROM","unit":"PIECE","standard_price":499,"standard_min":null,"standard_max":null,"vendor_cost":400,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":400,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material and condition dependent.","provider_id":"','","version":1,"mappings":[["CLEANING","BAG_AND_BACKPACK",null,0]]}'
UNION ALL
SELECT 'UNITED_SHINE','BACKPACK_CLEANING',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"BACKPACK_CLEANING","service_name":"Backpack Cleaning","price_role":"BASE","pricing_type":"STARTING_FROM","unit":"PIECE","standard_price":499,"standard_min":null,"standard_max":null,"vendor_cost":400,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":400,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material and condition dependent.","provider_id":"','","version":2,"mappings":[["CLEANING","BAG_AND_BACKPACK",null,0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','TOYS_CLEANING',1,'SEED','2026-12-18 13:21:20','{"service_code":"TOYS_CLEANING","service_name":"Toys Cleaning","price_role":"BASE","pricing_type":"STARTING_FROM","unit":"PIECE","standard_price":499,"standard_min":null,"standard_max":null,"vendor_cost":400,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":400,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material and construction dependent.","provider_id":"','","version":1,"mappings":[["CLEANING","TOYS",null,1]]}'
UNION ALL
SELECT 'UNITED_SHINE','TOYS_CLEANING',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"TOYS_CLEANING","service_name":"Toys Cleaning","price_role":"BASE","pricing_type":"STARTING_FROM","unit":"PIECE","standard_price":499,"standard_min":null,"standard_max":null,"vendor_cost":400,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":400,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Material and construction dependent.","provider_id":"','","version":2,"mappings":[["CLEANING","TOYS",null,1]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL',1,'SEED','2026-12-18 13:21:20','{"service_code":"ODOUR_REMOVAL","service_name":"Odour Removal Treatment","price_role":"ADD_ON","pricing_type":"STARTING_FROM","unit":"ITEM","standard_price":499,"standard_min":null,"standard_max":null,"vendor_cost":400,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":400,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Depends on item and severity of odour.","provider_id":"','","version":1,"mappings":[["CLEANING","SPORTS_SHOE","ODOUR_REMOVAL",0],["CLEANING","LEATHER_SHOE","ODOUR_REMOVAL",0],["CLEANING","BAG_AND_BACKPACK","ODOUR_REMOVAL",0],["CLEANING","JACKET","ODOUR_REMOVAL",0],["CLEANING","SOFA","ODOUR_REMOVAL",0],["CLEANING","HELMET","ODOUR_REMOVAL",0],["CLEANING","TROLLEY_BAG","ODOUR_REMOVAL",0],["CLEANING","TOYS","ODOUR_REMOVAL",0]]}'
UNION ALL
SELECT 'UNITED_SHINE','ODOUR_REMOVAL',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"ODOUR_REMOVAL","service_name":"Odour Removal Treatment","price_role":"ADD_ON","pricing_type":"STARTING_FROM","unit":"ITEM","standard_price":499,"standard_min":null,"standard_max":null,"vendor_cost":400,"vendor_cost_note":"Workbook B2B rate","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":400,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Depends on item and severity of odour.","provider_id":"','","version":2,"mappings":[["CLEANING","SPORTS_SHOE","ODOUR_REMOVAL",0],["CLEANING","LEATHER_SHOE","ODOUR_REMOVAL",0],["CLEANING","BAG_AND_BACKPACK","ODOUR_REMOVAL",0],["CLEANING","JACKET","ODOUR_REMOVAL",0],["CLEANING","SOFA","ODOUR_REMOVAL",0],["CLEANING","HELMET","ODOUR_REMOVAL",0],["CLEANING","TROLLEY_BAG","ODOUR_REMOVAL",0],["CLEANING","TOYS","ODOUR_REMOVAL",0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION',1,'SEED','2026-12-18 13:21:20','{"service_code":"WATER_STAIN_PROTECTION","service_name":"Water / Stain Protection","price_role":"ADD_ON","pricing_type":"QUOTE_ON_INSPECTION","unit":"ITEM","standard_price":1499,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 10% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":10,"rp_price":1349,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Optional protective treatment.","provider_id":"','","version":1,"mappings":[["CLEANING","SPORTS_SHOE",null,0],["CLEANING","LEATHER_SHOE",null,0],["CLEANING","BAG_AND_BACKPACK",null,0],["CLEANING","JACKET",null,0],["CLEANING","SOFA",null,0],["CLEANING","HELMET",null,0],["CLEANING","TROLLEY_BAG",null,0],["CLEANING","TOYS",null,0]]}'
UNION ALL
SELECT 'UNITED_SHINE','WATER_STAIN_PROTECTION',2,'PUBLISH','2026-12-18 13:21:20','{"service_code":"WATER_STAIN_PROTECTION","service_name":"Water / Stain Protection","price_role":"ADD_ON","pricing_type":"QUOTE_ON_INSPECTION","unit":"ITEM","standard_price":1499,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Vendor: 10% less on service cost","rp_price_mode":"DISCOUNT_PERCENT","rp_discount_percent":10,"rp_price":1349,"rp_min":null,"rp_max":null,"can_redeem_reward":1,"redemption_type":"percentage","redemption_value":12,"remarks":"Optional protective treatment.","provider_id":"','","version":2,"mappings":[["CLEANING","SPORTS_SHOE",null,0],["CLEANING","LEATHER_SHOE",null,0],["CLEANING","BAG_AND_BACKPACK",null,0],["CLEANING","JACKET",null,0],["CLEANING","SOFA",null,0],["CLEANING","HELMET",null,0],["CLEANING","TROLLEY_BAG",null,0],["CLEANING","TOYS",null,0]],"is_published":1}'
UNION ALL
SELECT 'UNITED_SHINE','PICKUP_DELIVERY',1,'SEED','2026-12-18 13:21:20','{"service_code":"PICKUP_DELIVERY","service_name":"Pickup & Delivery","price_role":"FEE","pricing_type":"FEE","unit":"ORDER","standard_price":199,"standard_min":null,"standard_max":null,"vendor_cost":null,"vendor_cost_note":"Workbook: NA","rp_price_mode":"DIRECT","rp_discount_percent":null,"rp_price":null,"rp_min":null,"rp_max":null,"can_redeem_reward":0,"redemption_type":"percentage","redemption_value":12,"remarks":"Available in selected Pune/PCMC areas. Area and order value dependent.","provider_id":"','","version":1,"mappings":[]}'
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_pricing p ON p.provider_id=v.id AND p.service_code=s.price_code) e ON a.pricing_id=e.pricing_id AND a.version=e.version
WHERE e.pricing_id IS NULL OR NOT (BINARY a.pricing_id <=> BINARY e.pricing_id) OR NOT (BINARY a.version <=> BINARY e.version) OR NOT (BINARY a.action <=> BINARY e.action) OR NOT (BINARY a.snapshot <=> BINARY e.snapshot) OR NOT (BINARY a.changed_at <=> BINARY e.changed_at)));
END IF;
WITH definitions AS (
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_categories", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_category_fields", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_enquiries", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_payments", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_providers", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_schema_migrations", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables' AS section_name, BINARY '["essential_clean_restoration_service_types", "BASE TABLE", "InnoDB", "utf8mb4_general_ci"]' AS definition, 1 AS copies
UNION ALL
SELECT 'tables', BINARY JSON_ARRAY(table_name,table_type,engine,table_collation), -1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 2, "service_type_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 3, "code", "varchar(60)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 4, "name", "varchar(120)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 5, "image_key", "varchar(255)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 6, "sort_order", "smallint(5) unsigned", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 7, "is_active", "tinyint(1)", "NO", "1", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 8, "icon_key", "varchar(40)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_categories", 9, "short_description", "varchar(160)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 10, "field_group", "varchar(20)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 11, "help_text", "varchar(200)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 2, "category_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 3, "field_key", "varchar(60)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 4, "label", "varchar(120)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 5, "input_type", "enum(''TEXT'',''NUMBER'',''SELECT'',''MULTI_SELECT'',''BOOLEAN'')", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 6, "options_json", "longtext", "YES", "NULL", "", "utf8mb4", "utf8mb4_bin", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 7, "is_required", "tinyint(1)", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 8, "sort_order", "smallint(5) unsigned", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_category_fields", 9, "is_active", "tinyint(1)", "NO", "1", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 10, "address_snapshot", "longtext", "YES", "NULL", "", "utf8mb4", "utf8mb4_bin", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 11, "pickup_required", "tinyint(1)", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 12, "customer_notes", "text", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 13, "status", "enum(''NEW'',''CONTACTED'',''FOLLOW_UP'',''PAYMENT_PENDING'',''PAID'',''CLOSED'',''CANCELLED'')", "NO", "''NEW''", "", "utf8mb4", "utf8mb4_general_ci", "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 14, "next_follow_up_at", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 15, "partner_share_consent_at", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 16, "created_at", "datetime", "NO", "current_timestamp()", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 17, "updated_at", "datetime", "NO", "current_timestamp()", "on update current_timestamp()", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 18, "assigned_staff_id", "int(11)", "YES", "NULL", "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 19, "provider_id", "bigint(20) unsigned", "YES", "NULL", "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 2, "enquiry_no", "varchar(40)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "UNI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 20, "pricing_summary_snapshot", "longtext", "YES", "NULL", "", "utf8mb4", "utf8mb4_bin", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 21, "final_amount", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 22, "final_pickup_fee", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 23, "final_max_coins", "int(10) unsigned", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 24, "final_bill_version", "int(10) unsigned", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 25, "final_bill_note", "varchar(500)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 26, "billed_by", "int(11)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 27, "billed_at", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 28, "paid_at", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 3, "service_type_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 4, "customer_user_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 5, "address_id", "bigint(20) unsigned", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 6, "customer_name", "varchar(150)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 7, "customer_mobile", "varchar(20)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 8, "city_area", "varchar(150)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiries", 9, "pincode", "varchar(10)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", 2, "enquiry_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", 3, "staff_user_id", "int(11)", "NO", null, "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", 4, "activity_type", "enum(''CALL'',''NOTE'',''STATUS_CHANGE'')", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", 5, "note", "text", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", 6, "from_status", "enum(''NEW'',''CONTACTED'',''FOLLOW_UP'',''PAYMENT_PENDING'',''PAID'',''CLOSED'',''CANCELLED'')", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", 7, "to_status", "enum(''NEW'',''CONTACTED'',''FOLLOW_UP'',''PAYMENT_PENDING'',''PAID'',''CLOSED'',''CANCELLED'')", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", 8, "created_at", "datetime", "NO", "current_timestamp()", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 10, "pricing_snapshot", "longtext", "YES", "NULL", "", "utf8mb4", "utf8mb4_bin", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 11, "final_price", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 12, "final_max_coins", "int(10) unsigned", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 2, "enquiry_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 3, "category_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 4, "service_type_id", "bigint(20) unsigned", "NO", null, "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 5, "category_name_snapshot", "varchar(120)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 6, "item_name", "varchar(150)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 7, "quantity", "smallint(5) unsigned", "NO", "1", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 8, "answers_json", "longtext", "NO", null, "", "utf8mb4", "utf8mb4_bin", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", 9, "item_notes", "text", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", 1, "reference_id", "char(36)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", 2, "customer_user_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", 3, "storage_key", "varchar(255)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "UNI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", 4, "claimed_item_id", "bigint(20) unsigned", "YES", "NULL", "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", 5, "created_at", "datetime", "NO", "current_timestamp()", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", 6, "claimed_at", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", 2, "enquiry_item_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", 3, "storage_key", "varchar(255)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", 4, "sort_order", "smallint(5) unsigned", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", 5, "created_at", "datetime", "NO", "current_timestamp()", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 10, "razorpay_order_id", "varchar(64)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "UNI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 11, "razorpay_payment_id", "varchar(64)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "UNI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 12, "raw_response", "longtext", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 13, "created_at", "datetime", "NO", "current_timestamp()", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 14, "paid_at", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 15, "released_at", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 2, "enquiry_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 3, "customer_user_id", "int(11)", "NO", null, "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 4, "bill_version", "int(10) unsigned", "NO", null, "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 5, "method", "enum(''RAZORPAY'',''COINS_ONLY'')", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 6, "total_amount", "decimal(10,2)", "NO", null, "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 7, "coins_used", "int(10) unsigned", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 8, "payable_amount", "decimal(10,2)", "NO", null, "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_payments", 9, "status", "enum(''CREATED'',''PAID'',''RELEASED'',''REVIEW'')", "NO", "''CREATED''", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_provider_categories", 1, "provider_id", "bigint(20) unsigned", "NO", null, "", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_provider_categories", 2, "category_id", "bigint(20) unsigned", "NO", null, "", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_providers", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_providers", 2, "code", "varchar(40)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "UNI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_providers", 3, "name", "varchar(150)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_providers", 4, "is_active", "tinyint(1)", "NO", "1", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_schema_migrations", 1, "migration_name", "varchar(255)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_schema_migrations", 2, "applied_at", "datetime", "NO", "current_timestamp()", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 10, "standard_max", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 11, "vendor_cost", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 12, "vendor_cost_note", "varchar(255)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 13, "rp_price_mode", "enum(''DIRECT'',''DISCOUNT_PERCENT'')", "NO", "''DIRECT''", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 14, "rp_price", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 15, "rp_min", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 16, "rp_max", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 17, "rp_discount_percent", "decimal(5,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 18, "can_redeem_reward", "tinyint(1)", "NO", "1", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 19, "redemption_type", "enum(''percentage'',''fixed'')", "NO", "''percentage''", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 2, "provider_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 20, "redemption_value", "decimal(10,2)", "NO", "12.00", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 21, "max_redemption_amount", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 22, "remarks", "varchar(500)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 23, "is_active", "tinyint(1)", "NO", "1", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 24, "is_published", "tinyint(1)", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 25, "effective_from", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 26, "effective_to", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 27, "version", "int(10) unsigned", "NO", "1", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 28, "published_at", "datetime", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 29, "published_by", "int(11)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 3, "service_code", "varchar(60)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 30, "created_by", "int(11)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 31, "updated_by", "int(11)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 32, "created_at", "datetime", "NO", "current_timestamp()", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 33, "updated_at", "datetime", "NO", "current_timestamp()", "on update current_timestamp()", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 4, "service_name", "varchar(150)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 5, "price_role", "enum(''BASE'',''ADD_ON'',''FEE'')", "NO", "''BASE''", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 6, "pricing_type", "enum(''FIXED'',''STARTING_FROM'',''PER_UNIT'',''RANGE'',''QUOTE_ON_INSPECTION'',''FEE'')", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 7, "unit", "enum(''PAIR'',''PIECE'',''ITEM'',''SEAT'',''ORDER'')", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 8, "standard_price", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing", 9, "standard_min", "decimal(10,2)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", 1, "pricing_id", "bigint(20) unsigned", "NO", null, "", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", 2, "provider_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", 3, "category_id", "bigint(20) unsigned", "NO", null, "", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", 4, "treatment_code", "varchar(60)", "YES", "NULL", "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", 5, "is_default", "tinyint(1)", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", 6, "sort_order", "smallint(5) unsigned", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", 2, "pricing_id", "bigint(20) unsigned", "NO", null, "", null, null, "MUL", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", 3, "version", "int(10) unsigned", "NO", null, "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", 4, "action", "enum(''CREATE'',''UPDATE'',''PUBLISH'',''UNPUBLISH'',''ACTIVATE'',''DEACTIVATE'',''SEED'')", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", 5, "snapshot", "longtext", "NO", null, "", "utf8mb4", "utf8mb4_bin", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", 6, "changed_by", "int(11)", "YES", "NULL", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", 7, "changed_at", "datetime", "NO", "current_timestamp()", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_types", 1, "id", "bigint(20) unsigned", "NO", null, "auto_increment", null, null, "PRI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_types", 2, "code", "varchar(40)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "UNI", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_types", 3, "name", "varchar(100)", "NO", null, "", "utf8mb4", "utf8mb4_general_ci", "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_types", 4, "sort_order", "smallint(5) unsigned", "NO", "0", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns' AS section_name, BINARY '["essential_clean_restoration_service_types", 5, "is_active", "tinyint(1)", "NO", "1", "", null, null, "", null]' AS definition, 1 AS copies
UNION ALL
SELECT 'columns', BINARY JSON_ARRAY(table_name,ordinal_position,column_name,column_type,is_nullable,column_default,extra,character_set_name,collation_name,column_key,generation_expression), -1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_categories", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_categories", "uq_svc_categories_id_type", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_categories", "uq_svc_categories_id_type", 2, "service_type_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_categories", "uq_svc_categories_type_code", 1, "service_type_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_categories", "uq_svc_categories_type_code", 2, "code", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_category_fields", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_category_fields", "uq_svc_fields_category_key", 1, "category_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_category_fields", "uq_svc_fields_category_key", 2, "field_key", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "fk_svc_enquiries_type", 1, "service_type_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_assigned_status", 1, "assigned_staff_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_assigned_status", 2, "status", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_customer", 1, "customer_user_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_customer", 2, "created_at", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_follow_up", 1, "status", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_follow_up", 2, "next_follow_up_at", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_provider", 1, "provider_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_provider_status_created", 1, "provider_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_provider_status_created", 2, "status", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_provider_status_created", 3, "created_at", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_status", 1, "status", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "idx_svc_enquiries_status", 2, "created_at", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "uq_svc_enquiries_id_type", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "uq_svc_enquiries_id_type", 2, "service_type_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiries", "uq_svc_enquiries_no", 1, "enquiry_no", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", "idx_svc_activities_enquiry", 1, "enquiry_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", "idx_svc_activities_enquiry", 2, "created_at", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "idx_svc_items_category", 1, "category_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "idx_svc_items_category", 2, "service_type_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "idx_svc_items_enquiry", 1, "enquiry_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "idx_svc_items_enquiry", 2, "service_type_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "PRIMARY", 1, "reference_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "fk_svc_photo_upload_item", 1, "claimed_item_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "idx_svc_photo_upload_owner", 1, "customer_user_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "idx_svc_photo_upload_owner", 2, "claimed_item_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "idx_svc_photo_upload_owner", 3, "created_at", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "storage_key", 1, "storage_key", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", "idx_svc_photos_item", 1, "enquiry_item_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", "idx_svc_photos_item", 2, "sort_order", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_payments", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_payments", "idx_cr_payments_enquiry", 1, "enquiry_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_payments", "idx_cr_payments_enquiry", 2, "status", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_payments", "uq_cr_payments_order", 1, "razorpay_order_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_payments", "uq_cr_payments_payment", 1, "razorpay_payment_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "PRIMARY", 1, "provider_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "PRIMARY", 2, "category_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "fk_svc_offering_category", 1, "category_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_providers", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_providers", "code", 1, "code", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_schema_migrations", "PRIMARY", 1, "migration_name", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "idx_svc_pricing_live", 1, "provider_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "idx_svc_pricing_live", 2, "is_active", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "idx_svc_pricing_live", 3, "is_published", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "idx_svc_pricing_live", 4, "price_role", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "uq_svc_pricing_id_provider", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "uq_svc_pricing_id_provider", 2, "provider_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "uq_svc_pricing_provider_code", 1, "provider_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "uq_svc_pricing_provider_code", 2, "service_code", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "PRIMARY", 1, "pricing_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "PRIMARY", 2, "category_id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_offering", 1, "provider_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_offering", 2, "category_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_pricing", 1, "pricing_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_pricing", 2, "provider_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "idx_svc_pricing_categories_category", 1, "category_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "idx_svc_pricing_categories_category", 2, "provider_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", "idx_svc_pricing_history", 1, "pricing_id", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", "idx_svc_pricing_history", 2, "version", 1, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_types", "PRIMARY", 1, "id", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics' AS section_name, BINARY '["essential_clean_restoration_service_types", "code", 1, "code", 0, null, "BTREE", "A"]' AS definition, 1 AS copies
UNION ALL
SELECT 'statistics', BINARY JSON_ARRAY(table_name,index_name,seq_in_index,column_name,non_unique,sub_part,index_type,collation), -1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_categories", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_categories", "fk_svc_categories_type", 1, "service_type_id", "essential_clean_restoration_service_types", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_categories", "uq_svc_categories_id_type", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_categories", "uq_svc_categories_id_type", 2, "service_type_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_categories", "uq_svc_categories_type_code", 1, "service_type_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_categories", "uq_svc_categories_type_code", 2, "code", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_category_fields", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_category_fields", "fk_svc_fields_category", 1, "category_id", "essential_clean_restoration_categories", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_category_fields", "uq_svc_fields_category_key", 1, "category_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_category_fields", "uq_svc_fields_category_key", 2, "field_key", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiries", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiries", "fk_svc_enquiries_provider", 1, "provider_id", "essential_clean_restoration_providers", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiries", "fk_svc_enquiries_type", 1, "service_type_id", "essential_clean_restoration_service_types", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiries", "uq_svc_enquiries_id_type", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiries", "uq_svc_enquiries_id_type", 2, "service_type_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiries", "uq_svc_enquiries_no", 1, "enquiry_no", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", "fk_svc_activities_enquiry", 1, "enquiry_id", "essential_clean_restoration_enquiries", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "fk_svc_items_category_type", 1, "category_id", "essential_clean_restoration_categories", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "fk_svc_items_category_type", 2, "service_type_id", "essential_clean_restoration_categories", "service_type_id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "fk_svc_items_enquiry_type", 1, "enquiry_id", "essential_clean_restoration_enquiries", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "fk_svc_items_enquiry_type", 2, "service_type_id", "essential_clean_restoration_enquiries", "service_type_id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "PRIMARY", 1, "reference_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "fk_svc_photo_upload_item", 1, "claimed_item_id", "essential_clean_restoration_enquiry_items", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "storage_key", 1, "storage_key", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", "fk_svc_photos_item", 1, "enquiry_item_id", "essential_clean_restoration_enquiry_items", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_payments", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_payments", "fk_cr_payments_enquiry", 1, "enquiry_id", "essential_clean_restoration_enquiries", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_payments", "uq_cr_payments_order", 1, "razorpay_order_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_payments", "uq_cr_payments_payment", 1, "razorpay_payment_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "PRIMARY", 1, "provider_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "PRIMARY", 2, "category_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "fk_svc_offering_category", 1, "category_id", "essential_clean_restoration_categories", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "fk_svc_offering_provider", 1, "provider_id", "essential_clean_restoration_providers", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_providers", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_providers", "code", 1, "code", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_schema_migrations", "PRIMARY", 1, "migration_name", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "fk_svc_pricing_provider", 1, "provider_id", "essential_clean_restoration_providers", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "uq_svc_pricing_id_provider", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "uq_svc_pricing_id_provider", 2, "provider_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "uq_svc_pricing_provider_code", 1, "provider_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "uq_svc_pricing_provider_code", 2, "service_code", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "PRIMARY", 1, "pricing_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "PRIMARY", 2, "category_id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_offering", 1, "provider_id", "essential_clean_restoration_provider_categories", "provider_id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_offering", 2, "category_id", "essential_clean_restoration_provider_categories", "category_id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_pricing", 1, "pricing_id", "essential_clean_restoration_service_pricing", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_pricing", 2, "provider_id", "essential_clean_restoration_service_pricing", "provider_id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", "fk_svc_pricing_history_pricing", 1, "pricing_id", "essential_clean_restoration_service_pricing", "id", "SELF"]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_types", "PRIMARY", 1, "id", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage' AS section_name, BINARY '["essential_clean_restoration_service_types", "code", 1, "code", null, null, null]' AS definition, 1 AS copies
UNION ALL
SELECT 'key_column_usage', BINARY JSON_ARRAY(table_name,constraint_name,ordinal_position,column_name,referenced_table_name,referenced_column_name,IF(referenced_table_schema=DATABASE(),'SELF',referenced_table_schema)), -1 FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_categories", "fk_svc_categories_type", "essential_clean_restoration_service_types", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_category_fields", "fk_svc_fields_category", "essential_clean_restoration_categories", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiries", "fk_svc_enquiries_provider", "essential_clean_restoration_providers", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiries", "fk_svc_enquiries_type", "essential_clean_restoration_service_types", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", "fk_svc_activities_enquiry", "essential_clean_restoration_enquiries", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "fk_svc_items_category_type", "essential_clean_restoration_categories", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "fk_svc_items_enquiry_type", "essential_clean_restoration_enquiries", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_photo_uploads", "fk_svc_photo_upload_item", "essential_clean_restoration_enquiry_items", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_photos", "fk_svc_photos_item", "essential_clean_restoration_enquiry_items", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_payments", "fk_cr_payments_enquiry", "essential_clean_restoration_enquiries", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "fk_svc_offering_category", "essential_clean_restoration_categories", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_provider_categories", "fk_svc_offering_provider", "essential_clean_restoration_providers", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "fk_svc_pricing_provider", "essential_clean_restoration_providers", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_offering", "essential_clean_restoration_provider_categories", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing_categories", "fk_svc_pricing_categories_pricing", "essential_clean_restoration_service_pricing", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", "fk_svc_pricing_history_pricing", "essential_clean_restoration_service_pricing", "RESTRICT", "RESTRICT", "NONE"]' AS definition, 1 AS copies
UNION ALL
SELECT 'referential_constraints', BINARY JSON_ARRAY(table_name,constraint_name,referenced_table_name,update_rule,delete_rule,match_option), -1 FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_category_fields", "chk_svc_category_fields_group", "`field_group` is null or `field_group` in (''TREATMENT'',''CONDITION'',''DETAILS'')"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_category_fields", "options_json", "json_valid(`options_json`)"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiries", "address_snapshot", "json_valid(`address_snapshot`)"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiries", "chk_svc_enq_followup", "`status` <> ''FOLLOW_UP'' or `next_follow_up_at` is not null"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiries", "pricing_summary_snapshot", "json_valid(`pricing_summary_snapshot`)"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_activities", "chk_svc_activity_status", "`activity_type` <> ''STATUS_CHANGE'' or `from_status` is not null and `to_status` is not null"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "answers_json", "json_valid(`answers_json`)"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "chk_svc_items_quantity", "`quantity` > 0"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_enquiry_items", "pricing_snapshot", "json_valid(`pricing_snapshot`)"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_payments", "chk_cr_payments_amounts", "`total_amount` >= 0 and `payable_amount` >= 0 and `payable_amount` + `coins_used` = `total_amount`"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "chk_svc_pricing_amounts", "(`standard_price` is null or `standard_price` >= 0) and (`standard_min` is null or `standard_min` >= 0) and (`standard_max` is null or `standard_max` >= 0) and (`vendor_cost` is null or `vendor_cost` >= 0) and (`rp_price` is null or `rp_price` >= 0) and (`rp_min` is null or `rp_min` >= 0) and (`rp_max` is null or `rp_max` >= 0) and (`max_redemption_amount` is null or `max_redemption_amount` >= 0) and `redemption_value` >= 0"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "chk_svc_pricing_fee", "`price_role` <> ''FEE'' or `pricing_type` = ''FEE'' and `can_redeem_reward` = 0"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "chk_svc_pricing_percent", "(`redemption_type` <> ''percentage'' or `redemption_value` <= 100) and (`rp_discount_percent` is null or `rp_discount_percent` >= 0 and `rp_discount_percent` <= 100)"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "chk_svc_pricing_period", "`effective_from` is null or `effective_to` is null or `effective_from` < `effective_to`"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing", "chk_svc_pricing_ranges", "(`standard_min` is null or `standard_max` is null or `standard_min` <= `standard_max`) and (`rp_min` is null or `rp_max` is null or `rp_min` <= `rp_max`)"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints' AS section_name, BINARY '["essential_clean_restoration_service_pricing_history", "snapshot", "json_valid(`snapshot`)"]' AS definition, 1 AS copies
UNION ALL
SELECT 'check_constraints', BINARY JSON_ARRAY(table_name,constraint_name,check_clause), -1 FROM information_schema.check_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')
), discrepancies AS (
SELECT section_name,definition,SUM(copies) AS balance FROM definitions GROUP BY section_name,definition HAVING SUM(copies)<>0
)
SELECT IF(COALESCE((DATABASE() <=> 'rewardpl_main'),0),'PASS','FAIL') AS verdict,'Select rewardpl_main' AS check_name,CONVERT(COALESCE(CAST(DATABASE() AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((VERSION() LIKE '10.11.%MariaDB%'),0),'PASS','FAIL') AS verdict,'MariaDB 10.11.x required' AS check_name,CONVERT(COALESCE(CAST(VERSION() AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@in_transaction=0),0),'PASS','FAIL') AS verdict,'An existing transaction is open. Use a fresh connection' AS check_name,CONVERT(COALESCE(CAST(@@in_transaction AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@autocommit=1),0),'PASS','FAIL') AS verdict,'Expected autocommit=1 before explicit transaction' AS check_name,CONVERT(COALESCE(CAST(@@autocommit AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@tx_isolation='REPEATABLE-READ'),0),'PASS','FAIL') AS verdict,'Expected REPEATABLE-READ' AS check_name,CONVERT(COALESCE(CAST(@@tx_isolation AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@foreign_key_checks=1),0),'PASS','FAIL') AS verdict,'Foreign key checks must be enabled' AS check_name,CONVERT(COALESCE(CAST(@@foreign_key_checks AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@unique_checks=1),0),'PASS','FAIL') AS verdict,'Unique checks must be enabled' AS check_name,CONVERT(COALESCE(CAST(@@unique_checks AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@check_constraint_checks=1),0),'PASS','FAIL') AS verdict,'CHECK enforcement must be enabled' AS check_name,CONVERT(COALESCE(CAST(@@check_constraint_checks AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@group_concat_max_len>=65536),0),'PASS','FAIL') AS verdict,'group_concat_max_len must be at least 65536' AS check_name,CONVERT(COALESCE(CAST(@@group_concat_max_len AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@character_set_client='utf8mb4'),0),'PASS','FAIL') AS verdict,'Client must send UTF-8 using utf8mb4' AS check_name,CONVERT(COALESCE(CAST(@@character_set_client AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@character_set_connection='utf8mb4'),0),'PASS','FAIL') AS verdict,'Connection must use utf8mb4' AS check_name,CONVERT(COALESCE(CAST(@@character_set_connection AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@collation_connection IN ('utf8mb4_unicode_ci','utf8mb4_general_ci')),0),'PASS','FAIL') AS verdict,'Connection must use utf8mb4_unicode_ci or utf8mb4_general_ci' AS check_name,CONVERT(COALESCE(CAST(@@collation_connection AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((FIND_IN_SET('STRICT_ALL_TABLES',@@sql_mode)>0 OR FIND_IN_SET('STRICT_TRANS_TABLES',@@sql_mode)>0),0),'PASS','FAIL') AS verdict,'Strict SQL mode required' AS check_name,CONVERT(COALESCE(CAST(@@sql_mode AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((@@session.tx_read_only=0),0),'PASS','FAIL') AS verdict,'Session must allow a review transaction' AS check_name,CONVERT(COALESCE(CAST(@@session.tx_read_only AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((NOT EXISTS (SELECT event_object_table,trigger_name,action_timing,event_manipulation FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND event_object_table IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations') ORDER BY 1,2)),0),'PASS','FAIL') AS verdict,'No module triggers' AS check_name,CONVERT(COALESCE(CAST(EXISTS (SELECT event_object_table,trigger_name,action_timing,event_manipulation FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND event_object_table IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations') ORDER BY 1,2) AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((NOT EXISTS (SELECT table_schema,table_name,referenced_table_schema,referenced_table_name,constraint_name,column_name,referenced_column_name FROM information_schema.key_column_usage WHERE referenced_table_schema=DATABASE() AND referenced_table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations') AND (table_schema<>DATABASE() OR table_name NOT IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')))),0),'PASS','FAIL') AS verdict,'No external incoming foreign keys' AS check_name,CONVERT(COALESCE(CAST(EXISTS (SELECT table_schema,table_name,referenced_table_schema,referenced_table_name,constraint_name,column_name,referenced_column_name FROM information_schema.key_column_usage WHERE referenced_table_schema=DATABASE() AND referenced_table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations') AND (table_schema<>DATABASE() OR table_name NOT IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations'))) AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations') AND ignored<>'NO')),0),'PASS','FAIL') AS verdict,'No ignored indexes' AS check_name,CONVERT(COALESCE(CAST((SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations') AND ignored<>'NO') AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((BINARY (SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,table_type,engine,table_collation),256) ORDER BY table_name,table_type,engine SEPARATOR ''),256) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY '908040cc7cb5a877add74c4c2914d898483acf341e25b2ca2aa86f7d6d07af49'),0),'PASS','FAIL') AS verdict,'tables fingerprint' AS check_name,CONVERT(COALESCE(CAST((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,table_type,engine,table_collation),256) ORDER BY table_name,table_type,engine SEPARATOR ''),256) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((BINARY (SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,ordinal_position,column_name,column_type,is_nullable,column_default,extra,character_set_name,collation_name,column_key,generation_expression),256) ORDER BY table_name,ordinal_position,column_name SEPARATOR ''),256) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY '68599e97d8236457bd18f9e5435782646c208a265ec2ceee1f9c49ba87f472f1'),0),'PASS','FAIL') AS verdict,'columns fingerprint' AS check_name,CONVERT(COALESCE(CAST((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,ordinal_position,column_name,column_type,is_nullable,column_default,extra,character_set_name,collation_name,column_key,generation_expression),256) ORDER BY table_name,ordinal_position,column_name SEPARATOR ''),256) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((BINARY (SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,index_name,seq_in_index,column_name,non_unique,sub_part,index_type,collation),256) ORDER BY table_name,index_name,seq_in_index SEPARATOR ''),256) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY '24528a4b9cfa29e2ae5095ccd37036f6730ad17364abee764a17740958f946ed'),0),'PASS','FAIL') AS verdict,'statistics fingerprint' AS check_name,CONVERT(COALESCE(CAST((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,index_name,seq_in_index,column_name,non_unique,sub_part,index_type,collation),256) ORDER BY table_name,index_name,seq_in_index SEPARATOR ''),256) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((BINARY (SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,ordinal_position,column_name,referenced_table_name,referenced_column_name,IF(referenced_table_schema=DATABASE(),'SELF',referenced_table_schema)),256) ORDER BY table_name,constraint_name,ordinal_position SEPARATOR ''),256) FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY 'c43dbeccb5c6e30d293c69468cf33e22cfba7977d324d79139d728a8c66f94ea'),0),'PASS','FAIL') AS verdict,'key_column_usage fingerprint' AS check_name,CONVERT(COALESCE(CAST((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,ordinal_position,column_name,referenced_table_name,referenced_column_name,IF(referenced_table_schema=DATABASE(),'SELF',referenced_table_schema)),256) ORDER BY table_name,constraint_name,ordinal_position SEPARATOR ''),256) FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((BINARY (SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,referenced_table_name,update_rule,delete_rule,match_option),256) ORDER BY table_name,constraint_name,referenced_table_name SEPARATOR ''),256) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY 'ba41ce7ac587a8f086a341b93519027331334cfa648b0c8a35b6331f03c80db7'),0),'PASS','FAIL') AS verdict,'referential_constraints fingerprint' AS check_name,CONVERT(COALESCE(CAST((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,referenced_table_name,update_rule,delete_rule,match_option),256) ORDER BY table_name,constraint_name,referenced_table_name SEPARATOR ''),256) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((BINARY (SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,check_clause),256) ORDER BY table_name,constraint_name,check_clause SEPARATOR ''),256) FROM information_schema.check_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> BINARY 'd726b4be7dda429be750636358f5b69d9474c99b31edfff2a7c05337ee221ef5'),0),'PASS','FAIL') AS verdict,'check_constraints fingerprint' AS check_name,CONVERT(COALESCE(CAST((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,check_clause),256) ORDER BY table_name,constraint_name,check_clause SEPARATOR ''),256) FROM information_schema.check_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT CASE WHEN d0 IS NULL THEN 'BLOCKED' WHEN d0 THEN 'FAIL' ELSE 'PASS' END,'Violation: Duplicate service_types',COALESCE(CAST(d0 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d1 IS NULL THEN 'BLOCKED' WHEN d1 THEN 'FAIL' ELSE 'PASS' END,'Violation: Empty key service_types',COALESCE(CAST(d1 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d2 IS NULL THEN 'BLOCKED' WHEN d2 THEN 'FAIL' ELSE 'PASS' END,'Violation: Duplicate providers',COALESCE(CAST(d2 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d3 IS NULL THEN 'BLOCKED' WHEN d3 THEN 'FAIL' ELSE 'PASS' END,'Violation: Empty key providers',COALESCE(CAST(d3 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d4 IS NULL THEN 'BLOCKED' WHEN d4 THEN 'FAIL' ELSE 'PASS' END,'Violation: Duplicate categories',COALESCE(CAST(d4 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d5 IS NULL THEN 'BLOCKED' WHEN d5 THEN 'FAIL' ELSE 'PASS' END,'Violation: Empty key categories',COALESCE(CAST(d5 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d6 IS NULL THEN 'BLOCKED' WHEN d6 THEN 'FAIL' ELSE 'PASS' END,'Violation: Duplicate category_fields',COALESCE(CAST(d6 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d7 IS NULL THEN 'BLOCKED' WHEN d7 THEN 'FAIL' ELSE 'PASS' END,'Violation: Empty key category_fields',COALESCE(CAST(d7 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d8 IS NULL THEN 'BLOCKED' WHEN d8 THEN 'FAIL' ELSE 'PASS' END,'Violation: Duplicate provider_categories',COALESCE(CAST(d8 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d9 IS NULL THEN 'BLOCKED' WHEN d9 THEN 'FAIL' ELSE 'PASS' END,'Violation: Empty key provider_categories',COALESCE(CAST(d9 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d10 IS NULL THEN 'BLOCKED' WHEN d10 THEN 'FAIL' ELSE 'PASS' END,'Violation: Duplicate service_pricing',COALESCE(CAST(d10 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d11 IS NULL THEN 'BLOCKED' WHEN d11 THEN 'FAIL' ELSE 'PASS' END,'Violation: Empty key service_pricing',COALESCE(CAST(d11 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d12 IS NULL THEN 'BLOCKED' WHEN d12 THEN 'FAIL' ELSE 'PASS' END,'Violation: Duplicate service_pricing_categories',COALESCE(CAST(d12 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d13 IS NULL THEN 'BLOCKED' WHEN d13 THEN 'FAIL' ELSE 'PASS' END,'Violation: Empty key service_pricing_categories',COALESCE(CAST(d13 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d14 IS NULL THEN 'BLOCKED' WHEN d14 THEN 'FAIL' ELSE 'PASS' END,'Violation: Duplicate service_pricing_history',COALESCE(CAST(d14 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d15 IS NULL THEN 'BLOCKED' WHEN d15 THEN 'FAIL' ELSE 'PASS' END,'Violation: Empty key service_pricing_history',COALESCE(CAST(d15 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d16 IS NULL THEN 'BLOCKED' WHEN d16 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_categories_type',COALESCE(CAST(d16 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d17 IS NULL THEN 'BLOCKED' WHEN d17 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_fields_category',COALESCE(CAST(d17 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d18 IS NULL THEN 'BLOCKED' WHEN d18 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_offering_category',COALESCE(CAST(d18 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d19 IS NULL THEN 'BLOCKED' WHEN d19 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_offering_provider',COALESCE(CAST(d19 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d20 IS NULL THEN 'BLOCKED' WHEN d20 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_pricing_provider',COALESCE(CAST(d20 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d21 IS NULL THEN 'BLOCKED' WHEN d21 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_pricing_categories_offering',COALESCE(CAST(d21 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d22 IS NULL THEN 'BLOCKED' WHEN d22 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_pricing_categories_pricing',COALESCE(CAST(d22 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d23 IS NULL THEN 'BLOCKED' WHEN d23 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_pricing_history_pricing',COALESCE(CAST(d23 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d24 IS NULL THEN 'BLOCKED' WHEN d24 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_enquiries_provider',COALESCE(CAST(d24 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d25 IS NULL THEN 'BLOCKED' WHEN d25 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_enquiries_type',COALESCE(CAST(d25 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d26 IS NULL THEN 'BLOCKED' WHEN d26 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_items_category_type',COALESCE(CAST(d26 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d27 IS NULL THEN 'BLOCKED' WHEN d27 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_items_enquiry_type',COALESCE(CAST(d27 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d28 IS NULL THEN 'BLOCKED' WHEN d28 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_activities_enquiry',COALESCE(CAST(d28 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d29 IS NULL THEN 'BLOCKED' WHEN d29 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_photos_item',COALESCE(CAST(d29 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d30 IS NULL THEN 'BLOCKED' WHEN d30 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_svc_photo_upload_item',COALESCE(CAST(d30 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d31 IS NULL THEN 'BLOCKED' WHEN d31 THEN 'FAIL' ELSE 'PASS' END,'Violation: Orphan fk_cr_payments_enquiry',COALESCE(CAST(d31 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d32 IS NULL THEN 'BLOCKED' WHEN d32 THEN 'FAIL' ELSE 'PASS' END,'Violation: Invalid effective period',COALESCE(CAST(d32 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d33 IS NULL THEN 'BLOCKED' WHEN d33 THEN 'FAIL' ELSE 'PASS' END,'Violation: Conflict service_types',COALESCE(CAST(d33 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d34 IS NULL THEN 'BLOCKED' WHEN d34 THEN 'FAIL' ELSE 'PASS' END,'Violation: Conflict providers',COALESCE(CAST(d34 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d35 IS NULL THEN 'BLOCKED' WHEN d35 THEN 'FAIL' ELSE 'PASS' END,'Violation: Conflict categories',COALESCE(CAST(d35 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d36 IS NULL THEN 'BLOCKED' WHEN d36 THEN 'FAIL' ELSE 'PASS' END,'Violation: Conflict category_fields',COALESCE(CAST(d36 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d37 IS NULL THEN 'BLOCKED' WHEN d37 THEN 'FAIL' ELSE 'PASS' END,'Violation: Conflict provider_categories',COALESCE(CAST(d37 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d38 IS NULL THEN 'BLOCKED' WHEN d38 THEN 'FAIL' ELSE 'PASS' END,'Violation: Conflict service_pricing',COALESCE(CAST(d38 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d39 IS NULL THEN 'BLOCKED' WHEN d39 THEN 'FAIL' ELSE 'PASS' END,'Violation: Conflict service_pricing_categories',COALESCE(CAST(d39 AS CHAR),'Requires matching schema')
UNION ALL
SELECT CASE WHEN d40 IS NULL THEN 'BLOCKED' WHEN d40 THEN 'FAIL' ELSE 'PASS' END,'Violation: Conflict service_pricing_history',COALESCE(CAST(d40 AS CHAR),'Requires matching schema')
UNION ALL
SELECT IF(COALESCE((n14=7),0),'PASS','FAIL') AS verdict,'Migration count must be seven' AS check_name,CONVERT(COALESCE(CAST(n14 AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((m0=1),0),'PASS','FAIL') AS verdict,'Migration 20261126_00_external_services_core.sql' AS check_name,CONVERT(COALESCE(CAST(m0 AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((m1=1),0),'PASS','FAIL') AS verdict,'Migration 20261126_01_external_services_staff_followup.sql' AS check_name,CONVERT(COALESCE(CAST(m1 AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((m2=1),0),'PASS','FAIL') AS verdict,'Migration 20261126_02_external_service_providers.sql' AS check_name,CONVERT(COALESCE(CAST(m2 AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((m3=1),0),'PASS','FAIL') AS verdict,'Migration 20261127_01_external_services_presentation_and_photo_uploads.sql' AS check_name,CONVERT(COALESCE(CAST(m3 AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((m4=1),0),'PASS','FAIL') AS verdict,'Migration 20261127_02_external_services_provider_index.sql' AS check_name,CONVERT(COALESCE(CAST(m4 AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((m5=1),0),'PASS','FAIL') AS verdict,'Migration 20261218_01_clean_restoration_pricing.sql' AS check_name,CONVERT(COALESCE(CAST(m5 AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT IF(COALESCE((m6=1),0),'PASS','FAIL') AS verdict,'Migration 20261218_02_clean_restoration_payments.sql' AS check_name,CONVERT(COALESCE(CAST(m6 AS CHAR),'NULL') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS observed
UNION ALL
SELECT CASE WHEN n0 IS NULL THEN 'FAIL' WHEN n0=0 THEN 'PASS' ELSE 'REVIEW' END,'Rows service_types',IFNULL(CAST(n0 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n1 IS NULL THEN 'FAIL' WHEN n1=0 THEN 'PASS' ELSE 'REVIEW' END,'Rows providers',IFNULL(CAST(n1 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n2 IS NULL THEN 'FAIL' WHEN n2=0 THEN 'PASS' ELSE 'REVIEW' END,'Rows categories',IFNULL(CAST(n2 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n3 IS NULL THEN 'FAIL' WHEN n3=0 THEN 'PASS' ELSE 'REVIEW' END,'Rows category_fields',IFNULL(CAST(n3 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n4 IS NULL THEN 'FAIL' WHEN n4=0 THEN 'PASS' ELSE 'REVIEW' END,'Rows provider_categories',IFNULL(CAST(n4 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n5 IS NULL THEN 'FAIL' WHEN n5=0 THEN 'PASS' ELSE 'REVIEW' END,'Rows service_pricing',IFNULL(CAST(n5 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n6 IS NULL THEN 'FAIL' WHEN n6=0 THEN 'PASS' ELSE 'REVIEW' END,'Rows service_pricing_categories',IFNULL(CAST(n6 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n7 IS NULL THEN 'FAIL' WHEN n7=0 THEN 'PASS' ELSE 'REVIEW' END,'Rows service_pricing_history',IFNULL(CAST(n7 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n8 IS NULL THEN 'FAIL' ELSE 'INFO' END,'Rows enquiries',IFNULL(CAST(n8 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n9 IS NULL THEN 'FAIL' ELSE 'INFO' END,'Rows enquiry_items',IFNULL(CAST(n9 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n10 IS NULL THEN 'FAIL' ELSE 'INFO' END,'Rows enquiry_activities',IFNULL(CAST(n10 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n11 IS NULL THEN 'FAIL' ELSE 'INFO' END,'Rows enquiry_photos',IFNULL(CAST(n11 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n12 IS NULL THEN 'FAIL' ELSE 'INFO' END,'Rows enquiry_photo_uploads',IFNULL(CAST(n12 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n13 IS NULL THEN 'FAIL' ELSE 'INFO' END,'Rows payments',IFNULL(CAST(n13 AS CHAR),'missing table')
UNION ALL
SELECT CASE WHEN n14 IS NULL THEN 'FAIL' ELSE 'INFO' END,'Rows schema_migrations',IFNULL(CAST(n14 AS CHAR),'missing table')
UNION ALL
SELECT 'FAIL',CONCAT(section_name,IF(balance>0,' expected-only',' server-only')),CONVERT(definition USING utf8mb4) COLLATE utf8mb4_unicode_ci FROM discrepancies
ORDER BY 1,2,3;
END//
DELIMITER ;
