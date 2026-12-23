-- Phase 2 review only. Dedicated MariaDB 10.4 session, strict mode. No automatic transaction decision.
-- Exact subset policy. Differences block the entire batch. Never continue after errors.
DELIMITER //
BEGIN NOT ATOMIC
DECLARE affected BIGINT DEFAULT 0;
DECLARE initial_state CHAR(64);
DECLARE EXIT HANDLER FOR SQLWARNING SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='SQL warning. Stop and discard pending changes';
IF @@in_transaction<>0 OR @@autocommit<>1 OR @@tx_isolation<>'REPEATABLE-READ' OR @@foreign_key_checks<>1 OR @@unique_checks<>1 OR @@check_constraint_checks<>1 OR @@group_concat_max_len<65536 OR @@character_set_client<>'utf8mb4' OR @@collation_connection<>'utf8mb4_general_ci' OR @@sql_mode NOT REGEXP 'STRICT_(TRANS|ALL)_TABLES' OR VERSION() NOT LIKE '10.4.%MariaDB%' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Incompatible session or transaction'; END IF;
SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
START TRANSACTION;
SELECT 'service_types' before_rows,COUNT(*) n FROM essential_clean_restoration_service_types FOR UPDATE;
SELECT 'providers' before_rows,COUNT(*) n FROM essential_clean_restoration_providers FOR UPDATE;
SELECT 'categories' before_rows,COUNT(*) n FROM essential_clean_restoration_categories FOR UPDATE;
SELECT 'category_fields' before_rows,COUNT(*) n FROM essential_clean_restoration_category_fields FOR UPDATE;
SELECT 'provider_categories' before_rows,COUNT(*) n FROM essential_clean_restoration_provider_categories FOR UPDATE;
SELECT 'service_pricing' before_rows,COUNT(*) n FROM essential_clean_restoration_service_pricing FOR UPDATE;
SELECT 'service_pricing_categories' before_rows,COUNT(*) n FROM essential_clean_restoration_service_pricing_categories FOR UPDATE;
SELECT 'service_pricing_history' before_rows,COUNT(*) n FROM essential_clean_restoration_service_pricing_history FOR UPDATE;
SELECT 'enquiries' before_rows,COUNT(*) n FROM essential_clean_restoration_enquiries FOR UPDATE;
SELECT 'enquiry_items' before_rows,COUNT(*) n FROM essential_clean_restoration_enquiry_items FOR UPDATE;
SELECT 'enquiry_activities' before_rows,COUNT(*) n FROM essential_clean_restoration_enquiry_activities FOR UPDATE;
SELECT 'enquiry_photos' before_rows,COUNT(*) n FROM essential_clean_restoration_enquiry_photos FOR UPDATE;
SELECT 'enquiry_photo_uploads' before_rows,COUNT(*) n FROM essential_clean_restoration_enquiry_photo_uploads FOR UPDATE;
SELECT 'payments' before_rows,COUNT(*) n FROM essential_clean_restoration_payments FOR UPDATE;
SELECT 'schema_migrations' before_rows,COUNT(*) n FROM essential_clean_restoration_schema_migrations FOR UPDATE;
IF EXISTS (SELECT code FROM essential_clean_restoration_service_types GROUP BY code HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Duplicate service_types'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_types WHERE NULLIF(TRIM(code),'') IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Empty key service_types'; END IF;
IF EXISTS (SELECT code FROM essential_clean_restoration_providers GROUP BY code HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Duplicate providers'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_providers WHERE NULLIF(TRIM(code),'') IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Empty key providers'; END IF;
IF EXISTS (SELECT service_type_id,code FROM essential_clean_restoration_categories GROUP BY service_type_id,code HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Duplicate categories'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_categories WHERE NULLIF(TRIM(service_type_id),'') IS NULL OR NULLIF(TRIM(code),'') IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Empty key categories'; END IF;
IF EXISTS (SELECT category_id,field_key FROM essential_clean_restoration_category_fields GROUP BY category_id,field_key HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Duplicate category_fields'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_category_fields WHERE NULLIF(TRIM(category_id),'') IS NULL OR NULLIF(TRIM(field_key),'') IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Empty key category_fields'; END IF;
IF EXISTS (SELECT provider_id,category_id FROM essential_clean_restoration_provider_categories GROUP BY provider_id,category_id HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Duplicate provider_categories'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_provider_categories WHERE NULLIF(TRIM(provider_id),'') IS NULL OR NULLIF(TRIM(category_id),'') IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Empty key provider_categories'; END IF;
IF EXISTS (SELECT provider_id,service_code FROM essential_clean_restoration_service_pricing GROUP BY provider_id,service_code HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Duplicate service_pricing'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing WHERE NULLIF(TRIM(provider_id),'') IS NULL OR NULLIF(TRIM(service_code),'') IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Empty key service_pricing'; END IF;
IF EXISTS (SELECT pricing_id,category_id FROM essential_clean_restoration_service_pricing_categories GROUP BY pricing_id,category_id HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Duplicate service_pricing_categories'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_categories WHERE NULLIF(TRIM(pricing_id),'') IS NULL OR NULLIF(TRIM(category_id),'') IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Empty key service_pricing_categories'; END IF;
IF EXISTS (SELECT pricing_id,version FROM essential_clean_restoration_service_pricing_history GROUP BY pricing_id,version HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Duplicate service_pricing_history'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_history WHERE NULLIF(TRIM(pricing_id),'') IS NULL OR NULLIF(TRIM(version),'') IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Empty key service_pricing_history'; END IF;
IF NOT ((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,table_type,engine,table_collation),256) ORDER BY table_name,table_type,engine SEPARATOR ''),256) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> '908040cc7cb5a877add74c4c2914d898483acf341e25b2ca2aa86f7d6d07af49') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Schema conflict tables'; END IF;
IF NOT ((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,ordinal_position,column_name,column_type,is_nullable,column_default,extra,character_set_name,collation_name,column_key,generation_expression),256) ORDER BY table_name,ordinal_position,column_name SEPARATOR ''),256) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> '68599e97d8236457bd18f9e5435782646c208a265ec2ceee1f9c49ba87f472f1') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Schema conflict columns'; END IF;
IF NOT ((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,index_name,seq_in_index,column_name,non_unique,sub_part,index_type,collation),256) ORDER BY table_name,index_name,seq_in_index SEPARATOR ''),256) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> '24528a4b9cfa29e2ae5095ccd37036f6730ad17364abee764a17740958f946ed') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Schema conflict statistics'; END IF;
IF NOT ((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,ordinal_position,column_name,referenced_table_name,referenced_column_name,IF(referenced_table_schema=DATABASE(),'SELF',referenced_table_schema)),256) ORDER BY table_name,constraint_name,ordinal_position SEPARATOR ''),256) FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> 'c43dbeccb5c6e30d293c69468cf33e22cfba7977d324d79139d728a8c66f94ea') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Schema conflict key_column_usage'; END IF;
IF NOT ((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,referenced_table_name,update_rule,delete_rule,match_option),256) ORDER BY table_name,constraint_name,referenced_table_name SEPARATOR ''),256) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> 'ba41ce7ac587a8f086a341b93519027331334cfa648b0c8a35b6331f03c80db7') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Schema conflict referential_constraints'; END IF;
IF NOT ((SELECT SHA2(GROUP_CONCAT(SHA2(JSON_ARRAY(table_name,constraint_name,check_clause),256) ORDER BY table_name,constraint_name,check_clause SEPARATOR ''),256) FROM information_schema.check_constraints WHERE constraint_schema=DATABASE() AND table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations')) <=> 'd726b4be7dda429be750636358f5b69d9474c99b31edfff2a7c05337ee221ef5') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Schema conflict check_constraints'; END IF;
IF EXISTS (SELECT event_object_table,trigger_name,action_timing,event_manipulation FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND event_object_table IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations') ORDER BY 1,2) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unexpected trigger'; END IF;
IF EXISTS (SELECT table_schema,table_name,referenced_table_schema,referenced_table_name,constraint_name,column_name,referenced_column_name FROM information_schema.key_column_usage WHERE referenced_table_schema=DATABASE() AND referenced_table_name IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations') AND (table_schema<>DATABASE() OR table_name NOT IN ('essential_clean_restoration_service_types','essential_clean_restoration_providers','essential_clean_restoration_categories','essential_clean_restoration_category_fields','essential_clean_restoration_provider_categories','essential_clean_restoration_service_pricing','essential_clean_restoration_service_pricing_categories','essential_clean_restoration_service_pricing_history','essential_clean_restoration_enquiries','essential_clean_restoration_enquiry_items','essential_clean_restoration_enquiry_activities','essential_clean_restoration_enquiry_photos','essential_clean_restoration_enquiry_photo_uploads','essential_clean_restoration_payments','essential_clean_restoration_schema_migrations'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='External FK requires review'; END IF;
IF NOT ((SELECT COUNT(*) FROM essential_clean_restoration_schema_migrations)=7 AND (SELECT COUNT(*) FROM essential_clean_restoration_schema_migrations WHERE BINARY migration_name IN ('20261126_00_external_services_core.sql','20261126_01_external_services_staff_followup.sql','20261126_02_external_service_providers.sql','20261127_01_external_services_presentation_and_photo_uploads.sql','20261127_02_external_services_provider_index.sql','20261218_01_clean_restoration_pricing.sql','20261218_02_clean_restoration_payments.sql'))=7) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Migration records differ'; END IF;
SET initial_state=(SELECT SHA2(GROUP_CONCAT(CONCAT_WS('|',protected_table,n,checksum_0,checksum_1,checksum_2,checksum_3) ORDER BY protected_table),256) FROM (SELECT 'enquiries' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiries
UNION ALL
SELECT 'enquiry_items' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_items
UNION ALL
SELECT 'enquiry_activities' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_activities
UNION ALL
SELECT 'enquiry_photos' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_photos
UNION ALL
SELECT 'enquiry_photo_uploads' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_photo_uploads
UNION ALL
SELECT 'payments' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_payments
UNION ALL
SELECT 'schema_migrations' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_schema_migrations) z);
SELECT 'enquiries' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiries
UNION ALL
SELECT 'enquiry_items' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_items
UNION ALL
SELECT 'enquiry_activities' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_activities
UNION ALL
SELECT 'enquiry_photos' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_photos
UNION ALL
SELECT 'enquiry_photo_uploads' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_photo_uploads
UNION ALL
SELECT 'payments' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_payments
UNION ALL
SELECT 'schema_migrations' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_schema_migrations;
SELECT v.code provider,p.service_code,p.service_name,p.price_role,p.pricing_type,p.unit,p.standard_price,p.standard_min,p.standard_max,p.rp_price_mode,p.rp_price,p.rp_min,p.rp_max,p.rp_discount_percent,p.can_redeem_reward,p.redemption_type,p.redemption_value,p.max_redemption_amount,p.remarks,p.is_active,p.is_published,p.effective_from,p.effective_to,p.version,p.published_at,SHA2(JSON_ARRAY(p.vendor_cost,p.vendor_cost_note),256) cost_digest FROM essential_clean_restoration_service_pricing p JOIN essential_clean_restoration_providers v ON v.id=p.provider_id ORDER BY 1,2;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_categories x LEFT JOIN essential_clean_restoration_service_types y ON x.service_type_id=y.id WHERE x.service_type_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_categories_type'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_category_fields x LEFT JOIN essential_clean_restoration_categories y ON x.category_id=y.id WHERE x.category_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_fields_category'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_provider_categories x LEFT JOIN essential_clean_restoration_categories y ON x.category_id=y.id WHERE x.category_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_offering_category'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_provider_categories x LEFT JOIN essential_clean_restoration_providers y ON x.provider_id=y.id WHERE x.provider_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_offering_provider'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing x LEFT JOIN essential_clean_restoration_providers y ON x.provider_id=y.id WHERE x.provider_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_pricing_provider'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_categories x LEFT JOIN essential_clean_restoration_provider_categories y ON x.provider_id=y.provider_id AND x.category_id=y.category_id WHERE x.provider_id IS NOT NULL AND x.category_id IS NOT NULL AND y.provider_id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_pricing_categories_offering'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_categories x LEFT JOIN essential_clean_restoration_service_pricing y ON x.pricing_id=y.id AND x.provider_id=y.provider_id WHERE x.pricing_id IS NOT NULL AND x.provider_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_pricing_categories_pricing'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing_history x LEFT JOIN essential_clean_restoration_service_pricing y ON x.pricing_id=y.id WHERE x.pricing_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_pricing_history_pricing'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_enquiries x LEFT JOIN essential_clean_restoration_providers y ON x.provider_id=y.id WHERE x.provider_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_enquiries_provider'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_enquiries x LEFT JOIN essential_clean_restoration_service_types y ON x.service_type_id=y.id WHERE x.service_type_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_enquiries_type'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_items x LEFT JOIN essential_clean_restoration_categories y ON x.category_id=y.id AND x.service_type_id=y.service_type_id WHERE x.category_id IS NOT NULL AND x.service_type_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_items_category_type'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_items x LEFT JOIN essential_clean_restoration_enquiries y ON x.enquiry_id=y.id AND x.service_type_id=y.service_type_id WHERE x.enquiry_id IS NOT NULL AND x.service_type_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_items_enquiry_type'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_activities x LEFT JOIN essential_clean_restoration_enquiries y ON x.enquiry_id=y.id WHERE x.enquiry_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_activities_enquiry'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_photos x LEFT JOIN essential_clean_restoration_enquiry_items y ON x.enquiry_item_id=y.id WHERE x.enquiry_item_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_photos_item'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_enquiry_photo_uploads x LEFT JOIN essential_clean_restoration_enquiry_items y ON x.claimed_item_id=y.id WHERE x.claimed_item_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_svc_photo_upload_item'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_payments x LEFT JOIN essential_clean_restoration_enquiries y ON x.enquiry_id=y.id WHERE x.enquiry_id IS NOT NULL AND y.id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Orphan fk_cr_payments_enquiry'; END IF;
IF EXISTS (SELECT 1 FROM essential_clean_restoration_service_pricing WHERE effective_from>=effective_to OR YEAR(effective_from)=0 OR YEAR(effective_to)=0) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Invalid effective period'; END IF;
IF EXISTS (SELECT a.code FROM essential_clean_restoration_service_types a LEFT JOIN (SELECT CONCAT_WS('/',s.code) AS expected_key,s.code,s.name,s.sort_order,s.is_active
FROM (
SELECT 'CLEANING' AS code,'Cleaning' AS name,1 AS sort_order,1 AS is_active
UNION ALL
SELECT 'RESTORATION','Restoration',2,1
) s) e ON a.code=e.code
WHERE e.code IS NULL OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Conflict service_types'; END IF;
IF EXISTS (SELECT a.code FROM essential_clean_restoration_providers a LEFT JOIN (SELECT CONCAT_WS('/',s.code) AS expected_key,s.code,s.name,s.is_active
FROM (
SELECT 'UNITED_SHINE' AS code,'United Shine' AS name,1 AS is_active
) s) e ON a.code=e.code
WHERE e.code IS NULL OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.is_active <=> BINARY e.is_active)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Conflict providers'; END IF;
IF EXISTS (SELECT a.service_type_id,a.code FROM essential_clean_restoration_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.type_code,s.code) AS expected_key,t.id AS service_type_id,s.code,s.name,s.image_key,s.sort_order,s.is_active,s.icon_key,s.short_description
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
WHERE e.service_type_id IS NULL OR NOT (BINARY a.service_type_id <=> BINARY e.service_type_id) OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.image_key <=> BINARY e.image_key) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.icon_key <=> BINARY e.icon_key) OR NOT (BINARY a.short_description <=> BINARY e.short_description)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Conflict categories'; END IF;
IF EXISTS (SELECT a.category_id,a.field_key FROM essential_clean_restoration_category_fields a LEFT JOIN (SELECT CONCAT_WS('/',s.type_code,s.category_code,s.field_key) AS expected_key,c.id AS category_id,s.field_key,s.label,s.input_type,s.options_json,s.is_required,s.sort_order,s.is_active,s.field_group,s.help_text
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
WHERE e.category_id IS NULL OR NOT (BINARY a.category_id <=> BINARY e.category_id) OR NOT (BINARY a.field_key <=> BINARY e.field_key) OR NOT (BINARY a.label <=> BINARY e.label) OR NOT (BINARY a.input_type <=> BINARY e.input_type) OR NOT (BINARY a.options_json <=> BINARY e.options_json) OR NOT (BINARY a.is_required <=> BINARY e.is_required) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.field_group <=> BINARY e.field_group) OR NOT (BINARY a.help_text <=> BINARY e.help_text)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Conflict category_fields'; END IF;
IF EXISTS (SELECT a.provider_id,a.category_id FROM essential_clean_restoration_provider_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.type_code,s.category_code) AS expected_key,v.id AS provider_id,c.id AS category_id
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
WHERE e.provider_id IS NULL OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.category_id <=> BINARY e.category_id)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Conflict provider_categories'; END IF;
IF EXISTS (SELECT a.provider_id,a.service_code FROM essential_clean_restoration_service_pricing a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.service_code,s.version) AS expected_key,v.id AS provider_id,s.service_code,s.service_name,s.price_role,s.pricing_type,s.unit,s.standard_price,s.standard_min,s.standard_max,s.vendor_cost,s.vendor_cost_note,s.rp_price_mode,s.rp_price,s.rp_min,s.rp_max,s.rp_discount_percent,s.can_redeem_reward,s.redemption_type,s.redemption_value,s.max_redemption_amount,s.remarks,s.is_active,s.is_published,s.effective_from,s.effective_to,s.version,s.published_at,s.created_at,s.updated_at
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
WHERE e.provider_id IS NULL OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.service_code <=> BINARY e.service_code) OR NOT (BINARY a.service_name <=> BINARY e.service_name) OR NOT (BINARY a.price_role <=> BINARY e.price_role) OR NOT (BINARY a.pricing_type <=> BINARY e.pricing_type) OR NOT (BINARY a.unit <=> BINARY e.unit) OR NOT (BINARY a.standard_price <=> BINARY e.standard_price) OR NOT (BINARY a.standard_min <=> BINARY e.standard_min) OR NOT (BINARY a.standard_max <=> BINARY e.standard_max) OR NOT (BINARY a.vendor_cost <=> BINARY e.vendor_cost) OR NOT (BINARY a.vendor_cost_note <=> BINARY e.vendor_cost_note) OR NOT (BINARY a.rp_price_mode <=> BINARY e.rp_price_mode) OR NOT (BINARY a.rp_price <=> BINARY e.rp_price) OR NOT (BINARY a.rp_min <=> BINARY e.rp_min) OR NOT (BINARY a.rp_max <=> BINARY e.rp_max) OR NOT (BINARY a.rp_discount_percent <=> BINARY e.rp_discount_percent) OR NOT (BINARY a.can_redeem_reward <=> BINARY e.can_redeem_reward) OR NOT (BINARY a.redemption_type <=> BINARY e.redemption_type) OR NOT (BINARY a.redemption_value <=> BINARY e.redemption_value) OR NOT (BINARY a.max_redemption_amount <=> BINARY e.max_redemption_amount) OR NOT (BINARY a.remarks <=> BINARY e.remarks) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.is_published <=> BINARY e.is_published) OR NOT (BINARY a.effective_from <=> BINARY e.effective_from) OR NOT (BINARY a.effective_to <=> BINARY e.effective_to) OR NOT (BINARY a.version <=> BINARY e.version) OR NOT (BINARY a.published_at <=> BINARY e.published_at)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Conflict service_pricing'; END IF;
IF EXISTS (SELECT a.pricing_id,a.category_id FROM essential_clean_restoration_service_pricing_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.type_code,s.category_code) AS expected_key,p.id AS pricing_id,v.id AS provider_id,c.id AS category_id,s.treatment_code,s.is_default,s.sort_order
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
WHERE e.pricing_id IS NULL OR NOT (BINARY a.pricing_id <=> BINARY e.pricing_id) OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.category_id <=> BINARY e.category_id) OR NOT (BINARY a.treatment_code <=> BINARY e.treatment_code) OR NOT (BINARY a.is_default <=> BINARY e.is_default) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Conflict service_pricing_categories'; END IF;
IF EXISTS (SELECT a.pricing_id,a.version FROM essential_clean_restoration_service_pricing_history a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.version) AS expected_key,p.id AS pricing_id,s.version,s.action,CONCAT(s.snap_a,v.id,s.snap_b) AS snapshot,s.changed_at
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
WHERE e.pricing_id IS NULL OR NOT (BINARY a.pricing_id <=> BINARY e.pricing_id) OR NOT (BINARY a.version <=> BINARY e.version) OR NOT (BINARY a.action <=> BINARY e.action) OR NOT (BINARY a.snapshot <=> BINARY e.snapshot) OR NOT (BINARY a.changed_at <=> BINARY e.changed_at)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Conflict service_pricing_history'; END IF;

-- service_types
INSERT INTO essential_clean_restoration_service_types (code,name,sort_order,is_active)
SELECT e.code,e.name,e.sort_order,e.is_active FROM (SELECT CONCAT_WS('/',s.code) AS expected_key,s.code,s.name,s.sort_order,s.is_active
FROM (
SELECT 'CLEANING' AS code,'Cleaning' AS name,1 AS sort_order,1 AS is_active
UNION ALL
SELECT 'RESTORATION','Restoration',2,1
) s) e
LEFT JOIN essential_clean_restoration_service_types a ON a.code=e.code WHERE a.code IS NULL;
SET affected=ROW_COUNT();
SELECT 'service_types' table_label,affected inserted_rows,0 updated_rows,2-affected skipped_rows;
IF (SELECT COUNT(*) FROM essential_clean_restoration_service_types)<>2 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Count mismatch service_types'; END IF;
IF EXISTS (SELECT a.code FROM essential_clean_restoration_service_types a LEFT JOIN (SELECT CONCAT_WS('/',s.code) AS expected_key,s.code,s.name,s.sort_order,s.is_active
FROM (
SELECT 'CLEANING' AS code,'Cleaning' AS name,1 AS sort_order,1 AS is_active
UNION ALL
SELECT 'RESTORATION','Restoration',2,1
) s) e ON a.code=e.code
WHERE e.code IS NULL OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check service_types'; END IF;
IF EXISTS (SELECT code FROM essential_clean_restoration_service_types GROUP BY code HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check duplicate service_types'; END IF;

-- providers
INSERT INTO essential_clean_restoration_providers (code,name,is_active)
SELECT e.code,e.name,e.is_active FROM (SELECT CONCAT_WS('/',s.code) AS expected_key,s.code,s.name,s.is_active
FROM (
SELECT 'UNITED_SHINE' AS code,'United Shine' AS name,1 AS is_active
) s) e
LEFT JOIN essential_clean_restoration_providers a ON a.code=e.code WHERE a.code IS NULL;
SET affected=ROW_COUNT();
SELECT 'providers' table_label,affected inserted_rows,0 updated_rows,1-affected skipped_rows;
IF (SELECT COUNT(*) FROM essential_clean_restoration_providers)<>1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Count mismatch providers'; END IF;
IF EXISTS (SELECT a.code FROM essential_clean_restoration_providers a LEFT JOIN (SELECT CONCAT_WS('/',s.code) AS expected_key,s.code,s.name,s.is_active
FROM (
SELECT 'UNITED_SHINE' AS code,'United Shine' AS name,1 AS is_active
) s) e ON a.code=e.code
WHERE e.code IS NULL OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.is_active <=> BINARY e.is_active)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check providers'; END IF;
IF EXISTS (SELECT code FROM essential_clean_restoration_providers GROUP BY code HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check duplicate providers'; END IF;

-- categories
IF EXISTS (SELECT 1 FROM (SELECT CONCAT_WS('/',s.type_code,s.code) AS expected_key,t.id AS service_type_id,s.code,s.name,s.image_key,s.sort_order,s.is_active,s.icon_key,s.short_description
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
) s LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code) e WHERE e.service_type_id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unresolved categories'; END IF;
INSERT INTO essential_clean_restoration_categories (service_type_id,code,name,image_key,sort_order,is_active,icon_key,short_description)
SELECT e.service_type_id,e.code,e.name,e.image_key,e.sort_order,e.is_active,e.icon_key,e.short_description FROM (SELECT CONCAT_WS('/',s.type_code,s.code) AS expected_key,t.id AS service_type_id,s.code,s.name,s.image_key,s.sort_order,s.is_active,s.icon_key,s.short_description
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
) s LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code) e
LEFT JOIN essential_clean_restoration_categories a ON a.service_type_id=e.service_type_id AND a.code=e.code WHERE a.service_type_id IS NULL;
SET affected=ROW_COUNT();
SELECT 'categories' table_label,affected inserted_rows,0 updated_rows,13-affected skipped_rows;
IF (SELECT COUNT(*) FROM essential_clean_restoration_categories)<>13 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Count mismatch categories'; END IF;
IF EXISTS (SELECT a.service_type_id,a.code FROM essential_clean_restoration_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.type_code,s.code) AS expected_key,t.id AS service_type_id,s.code,s.name,s.image_key,s.sort_order,s.is_active,s.icon_key,s.short_description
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
WHERE e.service_type_id IS NULL OR NOT (BINARY a.service_type_id <=> BINARY e.service_type_id) OR NOT (BINARY a.code <=> BINARY e.code) OR NOT (BINARY a.name <=> BINARY e.name) OR NOT (BINARY a.image_key <=> BINARY e.image_key) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.icon_key <=> BINARY e.icon_key) OR NOT (BINARY a.short_description <=> BINARY e.short_description)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check categories'; END IF;
IF EXISTS (SELECT service_type_id,code FROM essential_clean_restoration_categories GROUP BY service_type_id,code HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check duplicate categories'; END IF;

-- category_fields
IF EXISTS (SELECT 1 FROM (SELECT CONCAT_WS('/',s.type_code,s.category_code,s.field_key) AS expected_key,c.id AS category_id,s.field_key,s.label,s.input_type,s.options_json,s.is_required,s.sort_order,s.is_active,s.field_group,s.help_text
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
) s LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e WHERE e.category_id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unresolved category_fields'; END IF;
INSERT INTO essential_clean_restoration_category_fields (category_id,field_key,label,input_type,options_json,is_required,sort_order,is_active,field_group,help_text)
SELECT e.category_id,e.field_key,e.label,e.input_type,e.options_json,e.is_required,e.sort_order,e.is_active,e.field_group,e.help_text FROM (SELECT CONCAT_WS('/',s.type_code,s.category_code,s.field_key) AS expected_key,c.id AS category_id,s.field_key,s.label,s.input_type,s.options_json,s.is_required,s.sort_order,s.is_active,s.field_group,s.help_text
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
) s LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e
LEFT JOIN essential_clean_restoration_category_fields a ON a.category_id=e.category_id AND a.field_key=e.field_key WHERE a.category_id IS NULL;
SET affected=ROW_COUNT();
SELECT 'category_fields' table_label,affected inserted_rows,0 updated_rows,39-affected skipped_rows;
IF (SELECT COUNT(*) FROM essential_clean_restoration_category_fields)<>39 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Count mismatch category_fields'; END IF;
IF EXISTS (SELECT a.category_id,a.field_key FROM essential_clean_restoration_category_fields a LEFT JOIN (SELECT CONCAT_WS('/',s.type_code,s.category_code,s.field_key) AS expected_key,c.id AS category_id,s.field_key,s.label,s.input_type,s.options_json,s.is_required,s.sort_order,s.is_active,s.field_group,s.help_text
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
WHERE e.category_id IS NULL OR NOT (BINARY a.category_id <=> BINARY e.category_id) OR NOT (BINARY a.field_key <=> BINARY e.field_key) OR NOT (BINARY a.label <=> BINARY e.label) OR NOT (BINARY a.input_type <=> BINARY e.input_type) OR NOT (BINARY a.options_json <=> BINARY e.options_json) OR NOT (BINARY a.is_required <=> BINARY e.is_required) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.field_group <=> BINARY e.field_group) OR NOT (BINARY a.help_text <=> BINARY e.help_text)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check category_fields'; END IF;
IF EXISTS (SELECT category_id,field_key FROM essential_clean_restoration_category_fields GROUP BY category_id,field_key HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check duplicate category_fields'; END IF;

-- provider_categories
IF EXISTS (SELECT 1 FROM (SELECT CONCAT_WS('/',s.provider_code,s.type_code,s.category_code) AS expected_key,v.id AS provider_id,c.id AS category_id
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
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e WHERE e.provider_id IS NULL OR e.category_id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unresolved provider_categories'; END IF;
INSERT INTO essential_clean_restoration_provider_categories (provider_id,category_id)
SELECT e.provider_id,e.category_id FROM (SELECT CONCAT_WS('/',s.provider_code,s.type_code,s.category_code) AS expected_key,v.id AS provider_id,c.id AS category_id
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
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e
LEFT JOIN essential_clean_restoration_provider_categories a ON a.provider_id=e.provider_id AND a.category_id=e.category_id WHERE a.provider_id IS NULL;
SET affected=ROW_COUNT();
SELECT 'provider_categories' table_label,affected inserted_rows,0 updated_rows,13-affected skipped_rows;
IF (SELECT COUNT(*) FROM essential_clean_restoration_provider_categories)<>13 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Count mismatch provider_categories'; END IF;
IF EXISTS (SELECT a.provider_id,a.category_id FROM essential_clean_restoration_provider_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.type_code,s.category_code) AS expected_key,v.id AS provider_id,c.id AS category_id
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
WHERE e.provider_id IS NULL OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.category_id <=> BINARY e.category_id)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check provider_categories'; END IF;
IF EXISTS (SELECT provider_id,category_id FROM essential_clean_restoration_provider_categories GROUP BY provider_id,category_id HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check duplicate provider_categories'; END IF;

-- service_pricing
IF EXISTS (SELECT 1 FROM (SELECT CONCAT_WS('/',s.provider_code,s.service_code,s.version) AS expected_key,v.id AS provider_id,s.service_code,s.service_name,s.price_role,s.pricing_type,s.unit,s.standard_price,s.standard_min,s.standard_max,s.vendor_cost,s.vendor_cost_note,s.rp_price_mode,s.rp_price,s.rp_min,s.rp_max,s.rp_discount_percent,s.can_redeem_reward,s.redemption_type,s.redemption_value,s.max_redemption_amount,s.remarks,s.is_active,s.is_published,s.effective_from,s.effective_to,s.version,s.published_at,s.created_at,s.updated_at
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
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code) e WHERE e.provider_id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unresolved service_pricing'; END IF;
INSERT INTO essential_clean_restoration_service_pricing (provider_id,service_code,service_name,price_role,pricing_type,unit,standard_price,standard_min,standard_max,vendor_cost,vendor_cost_note,rp_price_mode,rp_price,rp_min,rp_max,rp_discount_percent,can_redeem_reward,redemption_type,redemption_value,max_redemption_amount,remarks,is_active,is_published,effective_from,effective_to,version,published_at,created_at,updated_at)
SELECT e.provider_id,e.service_code,e.service_name,e.price_role,e.pricing_type,e.unit,e.standard_price,e.standard_min,e.standard_max,e.vendor_cost,e.vendor_cost_note,e.rp_price_mode,e.rp_price,e.rp_min,e.rp_max,e.rp_discount_percent,e.can_redeem_reward,e.redemption_type,e.redemption_value,e.max_redemption_amount,e.remarks,e.is_active,e.is_published,e.effective_from,e.effective_to,e.version,e.published_at,e.created_at,e.updated_at FROM (SELECT CONCAT_WS('/',s.provider_code,s.service_code,s.version) AS expected_key,v.id AS provider_id,s.service_code,s.service_name,s.price_role,s.pricing_type,s.unit,s.standard_price,s.standard_min,s.standard_max,s.vendor_cost,s.vendor_cost_note,s.rp_price_mode,s.rp_price,s.rp_min,s.rp_max,s.rp_discount_percent,s.can_redeem_reward,s.redemption_type,s.redemption_value,s.max_redemption_amount,s.remarks,s.is_active,s.is_published,s.effective_from,s.effective_to,s.version,s.published_at,s.created_at,s.updated_at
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
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code) e
LEFT JOIN essential_clean_restoration_service_pricing a ON a.provider_id=e.provider_id AND a.service_code=e.service_code WHERE a.provider_id IS NULL;
SET affected=ROW_COUNT();
SELECT 'service_pricing' table_label,affected inserted_rows,0 updated_rows,18-affected skipped_rows;
IF (SELECT COUNT(*) FROM essential_clean_restoration_service_pricing)<>18 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Count mismatch service_pricing'; END IF;
IF EXISTS (SELECT a.provider_id,a.service_code FROM essential_clean_restoration_service_pricing a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.service_code,s.version) AS expected_key,v.id AS provider_id,s.service_code,s.service_name,s.price_role,s.pricing_type,s.unit,s.standard_price,s.standard_min,s.standard_max,s.vendor_cost,s.vendor_cost_note,s.rp_price_mode,s.rp_price,s.rp_min,s.rp_max,s.rp_discount_percent,s.can_redeem_reward,s.redemption_type,s.redemption_value,s.max_redemption_amount,s.remarks,s.is_active,s.is_published,s.effective_from,s.effective_to,s.version,s.published_at,s.created_at,s.updated_at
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
WHERE e.provider_id IS NULL OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.service_code <=> BINARY e.service_code) OR NOT (BINARY a.service_name <=> BINARY e.service_name) OR NOT (BINARY a.price_role <=> BINARY e.price_role) OR NOT (BINARY a.pricing_type <=> BINARY e.pricing_type) OR NOT (BINARY a.unit <=> BINARY e.unit) OR NOT (BINARY a.standard_price <=> BINARY e.standard_price) OR NOT (BINARY a.standard_min <=> BINARY e.standard_min) OR NOT (BINARY a.standard_max <=> BINARY e.standard_max) OR NOT (BINARY a.vendor_cost <=> BINARY e.vendor_cost) OR NOT (BINARY a.vendor_cost_note <=> BINARY e.vendor_cost_note) OR NOT (BINARY a.rp_price_mode <=> BINARY e.rp_price_mode) OR NOT (BINARY a.rp_price <=> BINARY e.rp_price) OR NOT (BINARY a.rp_min <=> BINARY e.rp_min) OR NOT (BINARY a.rp_max <=> BINARY e.rp_max) OR NOT (BINARY a.rp_discount_percent <=> BINARY e.rp_discount_percent) OR NOT (BINARY a.can_redeem_reward <=> BINARY e.can_redeem_reward) OR NOT (BINARY a.redemption_type <=> BINARY e.redemption_type) OR NOT (BINARY a.redemption_value <=> BINARY e.redemption_value) OR NOT (BINARY a.max_redemption_amount <=> BINARY e.max_redemption_amount) OR NOT (BINARY a.remarks <=> BINARY e.remarks) OR NOT (BINARY a.is_active <=> BINARY e.is_active) OR NOT (BINARY a.is_published <=> BINARY e.is_published) OR NOT (BINARY a.effective_from <=> BINARY e.effective_from) OR NOT (BINARY a.effective_to <=> BINARY e.effective_to) OR NOT (BINARY a.version <=> BINARY e.version) OR NOT (BINARY a.published_at <=> BINARY e.published_at)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check service_pricing'; END IF;
IF EXISTS (SELECT provider_id,service_code FROM essential_clean_restoration_service_pricing GROUP BY provider_id,service_code HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check duplicate service_pricing'; END IF;

-- service_pricing_categories
IF EXISTS (SELECT 1 FROM (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.type_code,s.category_code) AS expected_key,p.id AS pricing_id,v.id AS provider_id,c.id AS category_id,s.treatment_code,s.is_default,s.sort_order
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
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_pricing p ON p.provider_id=v.id AND p.service_code=s.price_code LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e WHERE e.pricing_id IS NULL OR e.provider_id IS NULL OR e.category_id IS NULL OR NOT EXISTS (SELECT 1 FROM essential_clean_restoration_provider_categories o WHERE o.provider_id=e.provider_id AND o.category_id=e.category_id)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unresolved service_pricing_categories'; END IF;
INSERT INTO essential_clean_restoration_service_pricing_categories (pricing_id,provider_id,category_id,treatment_code,is_default,sort_order)
SELECT e.pricing_id,e.provider_id,e.category_id,e.treatment_code,e.is_default,e.sort_order FROM (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.type_code,s.category_code) AS expected_key,p.id AS pricing_id,v.id AS provider_id,c.id AS category_id,s.treatment_code,s.is_default,s.sort_order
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
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_pricing p ON p.provider_id=v.id AND p.service_code=s.price_code LEFT JOIN essential_clean_restoration_service_types t ON t.code=s.type_code LEFT JOIN essential_clean_restoration_categories c ON c.service_type_id=t.id AND c.code=s.category_code) e
LEFT JOIN essential_clean_restoration_service_pricing_categories a ON a.pricing_id=e.pricing_id AND a.category_id=e.category_id WHERE a.pricing_id IS NULL;
SET affected=ROW_COUNT();
SELECT 'service_pricing_categories' table_label,affected inserted_rows,0 updated_rows,32-affected skipped_rows;
IF (SELECT COUNT(*) FROM essential_clean_restoration_service_pricing_categories)<>32 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Count mismatch service_pricing_categories'; END IF;
IF EXISTS (SELECT a.pricing_id,a.category_id FROM essential_clean_restoration_service_pricing_categories a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.type_code,s.category_code) AS expected_key,p.id AS pricing_id,v.id AS provider_id,c.id AS category_id,s.treatment_code,s.is_default,s.sort_order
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
WHERE e.pricing_id IS NULL OR NOT (BINARY a.pricing_id <=> BINARY e.pricing_id) OR NOT (BINARY a.provider_id <=> BINARY e.provider_id) OR NOT (BINARY a.category_id <=> BINARY e.category_id) OR NOT (BINARY a.treatment_code <=> BINARY e.treatment_code) OR NOT (BINARY a.is_default <=> BINARY e.is_default) OR NOT (BINARY a.sort_order <=> BINARY e.sort_order)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check service_pricing_categories'; END IF;
IF EXISTS (SELECT pricing_id,category_id FROM essential_clean_restoration_service_pricing_categories GROUP BY pricing_id,category_id HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check duplicate service_pricing_categories'; END IF;

-- service_pricing_history
IF EXISTS (SELECT 1 FROM (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.version) AS expected_key,p.id AS pricing_id,s.version,s.action,CONCAT(s.snap_a,v.id,s.snap_b) AS snapshot,s.changed_at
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
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_pricing p ON p.provider_id=v.id AND p.service_code=s.price_code) e WHERE e.pricing_id IS NULL) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unresolved service_pricing_history'; END IF;
INSERT INTO essential_clean_restoration_service_pricing_history (pricing_id,version,action,snapshot,changed_at)
SELECT e.pricing_id,e.version,e.action,e.snapshot,e.changed_at FROM (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.version) AS expected_key,p.id AS pricing_id,s.version,s.action,CONCAT(s.snap_a,v.id,s.snap_b) AS snapshot,s.changed_at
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
) s LEFT JOIN essential_clean_restoration_providers v ON v.code=s.provider_code LEFT JOIN essential_clean_restoration_service_pricing p ON p.provider_id=v.id AND p.service_code=s.price_code) e
LEFT JOIN essential_clean_restoration_service_pricing_history a ON a.pricing_id=e.pricing_id AND a.version=e.version WHERE a.pricing_id IS NULL;
SET affected=ROW_COUNT();
SELECT 'service_pricing_history' table_label,affected inserted_rows,0 updated_rows,33-affected skipped_rows;
IF (SELECT COUNT(*) FROM essential_clean_restoration_service_pricing_history)<>33 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Count mismatch service_pricing_history'; END IF;
IF EXISTS (SELECT a.pricing_id,a.version FROM essential_clean_restoration_service_pricing_history a LEFT JOIN (SELECT CONCAT_WS('/',s.provider_code,s.price_code,s.version) AS expected_key,p.id AS pricing_id,s.version,s.action,CONCAT(s.snap_a,v.id,s.snap_b) AS snapshot,s.changed_at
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
WHERE e.pricing_id IS NULL OR NOT (BINARY a.pricing_id <=> BINARY e.pricing_id) OR NOT (BINARY a.version <=> BINARY e.version) OR NOT (BINARY a.action <=> BINARY e.action) OR NOT (BINARY a.snapshot <=> BINARY e.snapshot) OR NOT (BINARY a.changed_at <=> BINARY e.changed_at)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check service_pricing_history'; END IF;
IF EXISTS (SELECT pricing_id,version FROM essential_clean_restoration_service_pricing_history GROUP BY pricing_id,version HAVING COUNT(*)>1) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Post-check duplicate service_pricing_history'; END IF;
SELECT 'service_types' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_service_types
UNION ALL
SELECT 'providers' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_providers
UNION ALL
SELECT 'categories' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_categories
UNION ALL
SELECT 'category_fields' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_category_fields
UNION ALL
SELECT 'provider_categories' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_provider_categories
UNION ALL
SELECT 'service_pricing' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_service_pricing
UNION ALL
SELECT 'service_pricing_categories' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_service_pricing_categories
UNION ALL
SELECT 'service_pricing_history' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_service_pricing_history
UNION ALL
SELECT 'enquiries' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_enquiries
UNION ALL
SELECT 'enquiry_items' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_enquiry_items
UNION ALL
SELECT 'enquiry_activities' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_enquiry_activities
UNION ALL
SELECT 'enquiry_photos' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_enquiry_photos
UNION ALL
SELECT 'enquiry_photo_uploads' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_enquiry_photo_uploads
UNION ALL
SELECT 'payments' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_payments
UNION ALL
SELECT 'schema_migrations' table_label,COUNT(*) row_count_actual FROM essential_clean_restoration_schema_migrations;
SET initial_state=(SELECT SHA2(GROUP_CONCAT(CONCAT_WS('|',protected_table,n,checksum_0,checksum_1,checksum_2,checksum_3) ORDER BY protected_table),256) FROM (SELECT 'enquiries' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiries
UNION ALL
SELECT 'enquiry_items' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_items
UNION ALL
SELECT 'enquiry_activities' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_activities
UNION ALL
SELECT 'enquiry_photos' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_photos
UNION ALL
SELECT 'enquiry_photo_uploads' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_photo_uploads
UNION ALL
SELECT 'payments' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_payments
UNION ALL
SELECT 'schema_migrations' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_schema_migrations) z);
SELECT 'enquiries' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_no,service_type_id,customer_user_id,address_id,customer_name,customer_mobile,city_area,pincode,address_snapshot,pickup_required,customer_notes,status,next_follow_up_at,partner_share_consent_at,created_at,updated_at,assigned_staff_id,provider_id,pricing_summary_snapshot,final_amount,final_pickup_fee,final_max_coins,final_bill_version,final_bill_note,billed_by,billed_at,paid_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiries
UNION ALL
SELECT 'enquiry_items' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,category_id,service_type_id,category_name_snapshot,item_name,quantity,answers_json,item_notes,pricing_snapshot,final_price,final_max_coins),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_items
UNION ALL
SELECT 'enquiry_activities' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,staff_user_id,activity_type,note,from_status,to_status,created_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_activities
UNION ALL
SELECT 'enquiry_photos' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_item_id,storage_key,sort_order,created_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_photos
UNION ALL
SELECT 'enquiry_photo_uploads' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(reference_id,customer_user_id,storage_key,claimed_item_id,created_at,claimed_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_enquiry_photo_uploads
UNION ALL
SELECT 'payments' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(id,enquiry_id,customer_user_id,bill_version,method,total_amount,coins_used,payable_amount,status,razorpay_order_id,razorpay_payment_id,raw_response,created_at,paid_at,released_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_payments
UNION ALL
SELECT 'schema_migrations' protected_table,COUNT(*) n,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),1,16),16,10) AS UNSIGNED))),16,'0') AS checksum_0,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),17,16),16,10) AS UNSIGNED))),16,'0') AS checksum_1,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),33,16),16,10) AS UNSIGNED))),16,'0') AS checksum_2,LPAD(HEX(BIT_XOR(CAST(CONV(SUBSTRING(SHA2(JSON_ARRAY(migration_name,applied_at),256),49,16),16,10) AS UNSIGNED))),16,'0') AS checksum_3 FROM essential_clean_restoration_schema_migrations;
SELECT v.code provider,p.service_code,p.service_name,p.price_role,p.pricing_type,p.unit,p.standard_price,p.standard_min,p.standard_max,p.rp_price_mode,p.rp_price,p.rp_min,p.rp_max,p.rp_discount_percent,p.can_redeem_reward,p.redemption_type,p.redemption_value,p.max_redemption_amount,p.remarks,p.is_active,p.is_published,p.effective_from,p.effective_to,p.version,p.published_at,SHA2(JSON_ARRAY(p.vendor_cost,p.vendor_cost_note),256) cost_digest FROM essential_clean_restoration_service_pricing p JOIN essential_clean_restoration_providers v ON v.id=p.provider_id ORDER BY 1,2;
IF @@in_transaction<>1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Transaction lost'; END IF;
SELECT 'REVIEW PENDING' status_message,@@in_transaction transaction_open;
END//
DELIMITER ;
