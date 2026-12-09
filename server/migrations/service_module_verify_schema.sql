-- Reward Planners – Service module schema verification (READ-ONLY: SELECT statements only).
-- Run on the target database after service_module_complete_upgrade.sql.
-- Every result row should show status OK. Any MISSING / MISMATCH row names the problem.

SELECT DATABASE() AS database_name, VERSION() AS server_version;

-- 1. Required tables (14 new Service tables)
SELECT e.t AS table_name, IF(t.TABLE_NAME IS NULL, 'MISSING', 'OK') AS status
FROM (SELECT 'service_booking_drafts' t UNION ALL SELECT 'service_booking_form_versions' t UNION ALL SELECT 'service_document_versions' t UNION ALL SELECT 'service_home_layout_versions' t UNION ALL SELECT 'service_import_batches' t UNION ALL SELECT 'service_master_staging' t UNION ALL SELECT 'service_order_booking_details' t UNION ALL SELECT 'service_order_document_requirements' t UNION ALL SELECT 'service_order_document_slots' t UNION ALL SELECT 'service_order_events' t UNION ALL SELECT 'service_payment_closures' t UNION ALL SELECT 'service_pricing_history' t UNION ALL SELECT 'service_support_contacts' t UNION ALL SELECT 'service_trust_claims' t) e
LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = e.t
ORDER BY status DESC, e.t;

-- 2. Required columns (316): type, nullability and character set
SELECT e.t AS table_name, e.c AS column_name, e.ty AS expected_type,
  CASE WHEN c.COLUMN_NAME IS NULL THEN 'MISSING'
       WHEN c.COLUMN_TYPE <> e.ty THEN CONCAT('MISMATCH type: ', c.COLUMN_TYPE)
       WHEN c.IS_NULLABLE <> e.nu THEN CONCAT('MISMATCH nullable: ', c.IS_NULLABLE)
       WHEN IFNULL(c.CHARACTER_SET_NAME, '') <> IFNULL(e.cs, '') THEN CONCAT('MISMATCH charset: ', c.CHARACTER_SET_NAME)
       ELSE 'OK' END AS status
FROM (
  SELECT 'parent_order_documents' t, 'verification_status' c, 'enum(''pending'',''verified'',''rejected'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'parent_order_documents' t, 'verified_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'parent_order_documents' t, 'verified_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'parent_order_documents' t, 'rejection_reason' c, 'varchar(500)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'service_code' c, 'varchar(20)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'sub_category' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'hsn_sac' c, 'varchar(10)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'gst_rate' c, 'decimal(5,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'services' t, 'customer_segment' c, 'enum(''individual'',''business'',''both'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'fee_basis' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'tat_text' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'provider_type' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'provider_name' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'pricing_mode' c, 'enum(''legacy'',''fixed_price'',''enquiry_only'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'pricing_version' c, 'int(10) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'services' t, 'publication_status' c, 'enum(''draft'',''published'',''archived'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'master_meta' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_banners' t, 'redirect_type' c, 'enum(''service'',''bundle'',''external'',''service_category'',''variant'',''services'',''campaign'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_banners' t, 'redirect_ids' c, 'longtext' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_banners' t, 'cta_label' c, 'varchar(60)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_banners' t, 'start_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_banners' t, 'end_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_banners' t, 'publication_status' c, 'enum(''draft'',''published'',''archived'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_banners' t, 'text_in_artwork' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_banners' t, 'updated_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'booking_ref' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'user_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'source' c, 'enum(''buy_now'',''cart'',''bundle'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'variant_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'cart_item_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'bundle_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'bundle_item_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'form_version_id' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'applicant_type' c, 'enum(''self'',''someone_else'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'applicant_json' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'answers_json' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'validation_state' c, 'enum(''incomplete'',''valid'',''invalid'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'validation_errors' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'expires_at' c, 'datetime' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'id' c, 'int(10) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'version_no' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'state' c, 'enum(''draft'',''published'',''superseded'',''discarded'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'definition' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'based_on_version_id' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'updated_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'published_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'published_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_documents' t, 'requirement_type' c, 'enum(''mandatory'',''conditional'',''optional'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'condition_note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_documents' t, 'sort_order' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_documents' t, 'applies_to_variant_ids' c, 'longtext' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'condition_rule' c, 'longtext' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'instructions' c, 'varchar(500)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'requires_document_number' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_documents' t, 'number_label' c, 'varchar(100)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'is_active' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_documents' t, 'document_type' c, 'varchar(50)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'subject' c, 'enum(''applicant'',''order'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_document_versions' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'version_no' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'state' c, 'enum(''draft'',''published'',''superseded'',''discarded'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'definition' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'before_publish' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'updated_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'published_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'published_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'review_state' c, 'enum(''editing'',''submitted'',''approved'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'submitted_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'submitted_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'approved_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'approved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'source' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'version_no' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'state' c, 'enum(''draft'',''published'',''superseded'',''discarded'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'snapshot' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'based_on_version_id' c, 'bigint(20) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'updated_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'published_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'published_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'section_type' c, 'enum(''services'',''banners'',''mixed'',''categories'',''bundles'',''cms'')' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'subtitle' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'renderer_key' c, 'varchar(40)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'source_type' c, 'enum(''manual'',''auto_ranked'',''cms'',''all_active'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'max_items' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'show_see_all' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'see_all_target' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'cms_zone' c, 'varchar(40)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'start_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'end_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'layout_config' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'updated_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'item_type' c, 'enum(''service'',''banner'',''bundle'',''category'',''variant'',''campaign'')' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'category_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'variant_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'bundle_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'campaign_id' c, 'bigint(20)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'display_name' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'subtitle' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'image_url' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'background_color' c, 'varchar(20)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'background_config' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'cta_text' c, 'varchar(60)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'is_active' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'start_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'end_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_import_batches' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_import_batches' t, 'file_name' c, 'varchar(255)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'file_sha256' c, 'char(64)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'mode' c, 'enum(''full'',''pricing_only'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'status' c, 'enum(''validated'',''committed'',''failed'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'summary_json' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'rows_json' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_import_batches' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_import_batches' t, 'committed_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'taxable_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'gst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'cgst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'sgst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'igst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'govt_fee_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'follow_up_fee_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'supplier_gstin' c, 'varchar(15)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_invoices' t, 'customer_gstin' c, 'varchar(15)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_invoices' t, 'place_of_supply' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_invoices' t, 'tax_breakdown' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_master_staging' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'batch_id' c, 'bigint(20) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'code' c, 'varchar(20)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_master_staging' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'variant_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'payload' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_master_staging' t, 'status' c, 'enum(''pending'',''applied'',''discarded'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_master_staging' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'applied_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'applied_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'pricing_mode' c, 'enum(''legacy'',''fixed_price'',''enquiry_only'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'pricing_version' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'service_code' c, 'varchar(20)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'variant_code' c, 'varchar(20)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'professional_fee' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'effective_professional_fee' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'promo_discount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'reward_redemption_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'taxable_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'gst_rate' c, 'decimal(5,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'gst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'cgst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'sgst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'igst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'govt_fee_type' c, 'enum(''none'',''fixed'',''at_actual'',''enquiry'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'govt_fee_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'follow_up_fee_type' c, 'enum(''none'',''fixed'',''at_actual'',''enquiry'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'follow_up_fee_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'hsn_sac' c, 'varchar(10)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'final_payable_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'reward_gain_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'has_additional_fees' c, 'tinyint(1)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'pricing_snapshot' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_orders' t, 'assigned_to' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'service_order_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'parent_order_id' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'user_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'booking_ref' c, 'char(36)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'form_version_id' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'form_version_no' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'form_snapshot' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'applicant_type' c, 'enum(''self'',''someone_else'')' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'applicant_json' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'answers_json' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'document_requirements' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'applicant_ref' c, 'char(36)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'slot_id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'parent_order_id' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'service_order_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'variant_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'document_key' c, 'varchar(100)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'requirement' c, 'enum(''mandatory'',''optional'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'requirement_type' c, 'varchar(20)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'slot_ref' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'parent_order_id' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'applicant_ref' c, 'char(36)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'subject' c, 'enum(''applicant'',''order'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'document_key' c, 'varchar(100)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'document_name' c, 'varchar(255)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'requirement' c, 'enum(''mandatory'',''optional'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'is_expirable' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'requires_document_number' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'number_label' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'instructions' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'condition_note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'sort_order' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'file_path' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'uploaded' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'uploaded_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'document_number' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'expiry_date' c, 'date' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'verification_status' c, 'enum(''pending'',''verified'',''rejected'')' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'verified_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'verified_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'rejection_reason' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_events' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_events' t, 'parent_order_id' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_events' t, 'service_order_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_events' t, 'event_type' c, 'varchar(40)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_events' t, 'actor_type' c, 'enum(''customer'',''manager'',''system'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_events' t, 'actor_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_events' t, 'note' c, 'varchar(1000)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_events' t, 'metadata' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_events' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'parent_order_id' c, 'varchar(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_payment_closures' t, 'user_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'reason' c, 'enum(''expiry'',''manager_cancel'',''late_payment'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_payment_closures' t, 'state' c, 'enum(''closing'',''expired'',''paid'',''review'',''reopened'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_payment_closures' t, 'requested_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'coins_reserved' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'coins_released' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'attempts' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'reconciliation' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_payment_closures' t, 'last_error' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_payment_closures' t, 'late_payment_id' c, 'varchar(64)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_payment_closures' t, 'resolved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'variant_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'old_pricing' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_pricing_history' t, 'new_pricing' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_pricing_history' t, 'pricing_version' c, 'int(10) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'changed_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'change_reason' c, 'varchar(500)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_pricing_history' t, 'source' c, 'enum(''manager'',''import'',''publish'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_pricing_history' t, 'effective_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'scope' c, 'enum(''default'',''category'',''service'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'scope_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'heading' c, 'varchar(120)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'message' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'call_number' c, 'varchar(20)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'whatsapp_number' c, 'varchar(20)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'email' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'working_hours' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'is_active' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'updated_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'approval_status' c, 'enum(''draft'',''approved'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'approved_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'approved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'scope' c, 'enum(''default'',''category'',''service'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'scope_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'label' c, 'varchar(120)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'value' c, 'varchar(60)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'evidence' c, 'varchar(500)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'status' c, 'enum(''draft'',''approved'',''rejected'',''retired'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'approved_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'approved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'expires_at' c, 'date' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'sort_order' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'updated_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'variant_code' c, 'varchar(20)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_variants' t, 'pricing_mode' c, 'enum(''legacy'',''fixed_price'',''enquiry_only'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_variants' t, 'gst_rate' c, 'decimal(5,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'govt_fee' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'govt_fee_type' c, 'enum(''none'',''fixed'',''at_actual'',''enquiry'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_variants' t, 'govt_fee_gst_applicable' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'follow_up_fee' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'follow_up_fee_type' c, 'enum(''none'',''fixed'',''at_actual'',''enquiry'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_variants' t, 'mps_listed_price_reference' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'mps_professional_fee_reference' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'mps_govt_fee_reference' c, 'varchar(50)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_variants' t, 'pricing_input_status' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_variants' t, 'sheet_payable_reference' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'pricing_version' c, 'int(10) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'approved_mrp' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'mrp_approved_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'mrp_approved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'price_includes_gst' c, 'tinyint(1)' ty, 'NO' nu, NULL cs
) e
LEFT JOIN information_schema.COLUMNS c ON c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = e.t AND c.COLUMN_NAME = e.c
ORDER BY (status = 'OK'), e.t, e.c;

-- 3. Required indexes and unique keys
SELECT e.t AS table_name, e.i AS index_name, e.c AS expected_columns,
  CASE WHEN s.cols IS NULL THEN 'MISSING' WHEN s.cols <> e.c THEN CONCAT('MISMATCH columns: ', s.cols)
       WHEN s.nu <> e.nu THEN 'MISMATCH uniqueness' ELSE 'OK' END AS status
FROM (
  SELECT 'services' t, 'uq_services_service_code' i, 'service_code' c, 0 nu UNION ALL
  SELECT 'service_booking_drafts' t, 'idx_booking_draft_cart_item' i, 'cart_item_id' c, 1 nu UNION ALL
  SELECT 'service_booking_drafts' t, 'idx_booking_draft_user' i, 'user_id,expires_at' c, 1 nu UNION ALL
  SELECT 'service_booking_drafts' t, 'uq_booking_draft_ref' i, 'booking_ref' c, 0 nu UNION ALL
  SELECT 'service_booking_form_versions' t, 'idx_booking_form_service_state' i, 'service_id,state' c, 1 nu UNION ALL
  SELECT 'service_booking_form_versions' t, 'uq_booking_form_version' i, 'service_id,version_no' c, 0 nu UNION ALL
  SELECT 'service_document_versions' t, 'idx_service_document_versions' i, 'service_id,state' c, 1 nu UNION ALL
  SELECT 'service_home_layout_versions' t, 'fk_shlv_creator' i, 'created_by' c, 1 nu UNION ALL
  SELECT 'service_home_layout_versions' t, 'idx_shlv_state' i, 'state,id' c, 1 nu UNION ALL
  SELECT 'service_home_layout_versions' t, 'uq_shlv_version_no' i, 'version_no' c, 0 nu UNION ALL
  SELECT 'service_import_batches' t, 'fk_sib_actor' i, 'created_by' c, 1 nu UNION ALL
  SELECT 'service_import_batches' t, 'idx_sib_hash' i, 'file_sha256,mode,status' c, 1 nu UNION ALL
  SELECT 'service_master_staging' t, 'fk_sms_batch' i, 'batch_id' c, 1 nu UNION ALL
  SELECT 'service_master_staging' t, 'idx_sms_service' i, 'service_id,status' c, 1 nu UNION ALL
  SELECT 'service_master_staging' t, 'idx_sms_variant' i, 'variant_id,status' c, 1 nu UNION ALL
  SELECT 'service_order_booking_details' t, 'idx_order_booking_parent' i, 'parent_order_id' c, 1 nu UNION ALL
  SELECT 'service_order_booking_details' t, 'uq_order_booking_order' i, 'service_order_id' c, 0 nu UNION ALL
  SELECT 'service_order_document_requirements' t, 'idx_document_requirements_parent' i, 'parent_order_id' c, 1 nu UNION ALL
  SELECT 'service_order_document_requirements' t, 'idx_document_requirements_slot' i, 'slot_id' c, 1 nu UNION ALL
  SELECT 'service_order_document_requirements' t, 'uniq_order_document_requirement' i, 'service_order_id,document_key' c, 0 nu UNION ALL
  SELECT 'service_order_document_slots' t, 'idx_document_slots_parent' i, 'parent_order_id' c, 1 nu UNION ALL
  SELECT 'service_order_document_slots' t, 'uniq_document_slot_ref' i, 'slot_ref' c, 0 nu UNION ALL
  SELECT 'service_order_events' t, 'idx_order_events_parent' i, 'parent_order_id,created_at' c, 1 nu UNION ALL
  SELECT 'service_payment_closures' t, 'idx_spc_state' i, 'state,updated_at' c, 1 nu UNION ALL
  SELECT 'service_payment_closures' t, 'uq_spc_parent' i, 'parent_order_id' c, 0 nu UNION ALL
  SELECT 'service_pricing_history' t, 'fk_sph_actor' i, 'changed_by' c, 1 nu UNION ALL
  SELECT 'service_pricing_history' t, 'idx_sph_service' i, 'service_id,id' c, 1 nu UNION ALL
  SELECT 'service_pricing_history' t, 'idx_sph_variant' i, 'variant_id,id' c, 1 nu UNION ALL
  SELECT 'service_support_contacts' t, 'uniq_support_scope' i, 'scope,scope_id' c, 0 nu UNION ALL
  SELECT 'service_trust_claims' t, 'idx_trust_claims_scope' i, 'scope,scope_id,status' c, 1 nu UNION ALL
  SELECT 'service_variants' t, 'uq_service_variants_variant_code' i, 'variant_code' c, 0 nu
) e
LEFT JOIN (SELECT TABLE_NAME, INDEX_NAME, MIN(NON_UNIQUE) nu, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) cols
           FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() GROUP BY TABLE_NAME, INDEX_NAME) s
  ON s.TABLE_NAME = e.t AND s.INDEX_NAME = e.i
ORDER BY (status = 'OK'), e.t, e.i;

-- 4. Required foreign keys
SELECT e.t AS table_name, e.n AS constraint_name, e.rt AS references_table, IF(r.CONSTRAINT_NAME IS NULL, 'MISSING', 'OK') AS status
FROM (
  SELECT 'service_home_layout_versions' t, 'fk_shlv_creator' n, 'eusers' rt UNION ALL
  SELECT 'service_import_batches' t, 'fk_sib_actor' n, 'eusers' rt UNION ALL
  SELECT 'service_master_staging' t, 'fk_sms_batch' n, 'service_import_batches' rt UNION ALL
  SELECT 'service_master_staging' t, 'fk_sms_service' n, 'services' rt UNION ALL
  SELECT 'service_master_staging' t, 'fk_sms_variant' n, 'service_variants' rt UNION ALL
  SELECT 'service_pricing_history' t, 'fk_sph_actor' n, 'eusers' rt UNION ALL
  SELECT 'service_pricing_history' t, 'fk_sph_service' n, 'services' rt
) e
LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = DATABASE() AND r.TABLE_NAME = e.t AND r.CONSTRAINT_NAME = e.n
ORDER BY status DESC, e.t;

-- 5. One-line summary: problems must be 0
SELECT
  (SELECT COUNT(*) FROM (SELECT 'service_booking_drafts' t UNION ALL SELECT 'service_booking_form_versions' t UNION ALL SELECT 'service_document_versions' t UNION ALL SELECT 'service_home_layout_versions' t UNION ALL SELECT 'service_import_batches' t UNION ALL SELECT 'service_master_staging' t UNION ALL SELECT 'service_order_booking_details' t UNION ALL SELECT 'service_order_document_requirements' t UNION ALL SELECT 'service_order_document_slots' t UNION ALL SELECT 'service_order_events' t UNION ALL SELECT 'service_payment_closures' t UNION ALL SELECT 'service_pricing_history' t UNION ALL SELECT 'service_support_contacts' t UNION ALL SELECT 'service_trust_claims' t) e
     WHERE NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = e.t)) AS missing_tables,
  (SELECT COUNT(*) FROM (
  SELECT 'parent_order_documents' t, 'verification_status' c, 'enum(''pending'',''verified'',''rejected'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'parent_order_documents' t, 'verified_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'parent_order_documents' t, 'verified_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'parent_order_documents' t, 'rejection_reason' c, 'varchar(500)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'service_code' c, 'varchar(20)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'sub_category' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'hsn_sac' c, 'varchar(10)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'gst_rate' c, 'decimal(5,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'services' t, 'customer_segment' c, 'enum(''individual'',''business'',''both'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'fee_basis' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'tat_text' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'provider_type' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'provider_name' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'services' t, 'pricing_mode' c, 'enum(''legacy'',''fixed_price'',''enquiry_only'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'pricing_version' c, 'int(10) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'services' t, 'publication_status' c, 'enum(''draft'',''published'',''archived'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'services' t, 'master_meta' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_banners' t, 'redirect_type' c, 'enum(''service'',''bundle'',''external'',''service_category'',''variant'',''services'',''campaign'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_banners' t, 'redirect_ids' c, 'longtext' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_banners' t, 'cta_label' c, 'varchar(60)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_banners' t, 'start_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_banners' t, 'end_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_banners' t, 'publication_status' c, 'enum(''draft'',''published'',''archived'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_banners' t, 'text_in_artwork' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_banners' t, 'updated_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'booking_ref' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'user_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'source' c, 'enum(''buy_now'',''cart'',''bundle'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'variant_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'cart_item_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'bundle_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'bundle_item_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'form_version_id' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'applicant_type' c, 'enum(''self'',''someone_else'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'applicant_json' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'answers_json' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'validation_state' c, 'enum(''incomplete'',''valid'',''invalid'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'validation_errors' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_drafts' t, 'expires_at' c, 'datetime' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_drafts' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'id' c, 'int(10) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'version_no' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'state' c, 'enum(''draft'',''published'',''superseded'',''discarded'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'definition' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'based_on_version_id' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'updated_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'published_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_booking_form_versions' t, 'published_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_documents' t, 'requirement_type' c, 'enum(''mandatory'',''conditional'',''optional'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'condition_note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_documents' t, 'sort_order' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_documents' t, 'applies_to_variant_ids' c, 'longtext' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'condition_rule' c, 'longtext' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'instructions' c, 'varchar(500)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'requires_document_number' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_documents' t, 'number_label' c, 'varchar(100)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'is_active' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_documents' t, 'document_type' c, 'varchar(50)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_documents' t, 'subject' c, 'enum(''applicant'',''order'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_document_versions' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'version_no' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'state' c, 'enum(''draft'',''published'',''superseded'',''discarded'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'definition' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'before_publish' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'updated_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'published_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'published_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'review_state' c, 'enum(''editing'',''submitted'',''approved'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_document_versions' t, 'submitted_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'submitted_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'approved_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'approved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_document_versions' t, 'source' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'version_no' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'state' c, 'enum(''draft'',''published'',''superseded'',''discarded'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'snapshot' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'based_on_version_id' c, 'bigint(20) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'updated_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'published_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_layout_versions' t, 'published_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'section_type' c, 'enum(''services'',''banners'',''mixed'',''categories'',''bundles'',''cms'')' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'subtitle' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'renderer_key' c, 'varchar(40)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'source_type' c, 'enum(''manual'',''auto_ranked'',''cms'',''all_active'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'max_items' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'show_see_all' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'see_all_target' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'cms_zone' c, 'varchar(40)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'start_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'end_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'layout_config' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_sections' t, 'updated_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_sections' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'item_type' c, 'enum(''service'',''banner'',''bundle'',''category'',''variant'',''campaign'')' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'category_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'variant_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'bundle_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'campaign_id' c, 'bigint(20)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'display_name' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'subtitle' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'image_url' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'background_color' c, 'varchar(20)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'background_config' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'cta_text' c, 'varchar(60)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_home_section_items' t, 'is_active' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'start_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'end_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_home_section_items' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_import_batches' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_import_batches' t, 'file_name' c, 'varchar(255)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'file_sha256' c, 'char(64)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'mode' c, 'enum(''full'',''pricing_only'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'status' c, 'enum(''validated'',''committed'',''failed'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'summary_json' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'rows_json' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_import_batches' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_import_batches' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_import_batches' t, 'committed_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'taxable_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'gst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'cgst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'sgst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'igst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'govt_fee_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'follow_up_fee_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_invoices' t, 'supplier_gstin' c, 'varchar(15)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_invoices' t, 'customer_gstin' c, 'varchar(15)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_invoices' t, 'place_of_supply' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_invoices' t, 'tax_breakdown' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_master_staging' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'batch_id' c, 'bigint(20) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'code' c, 'varchar(20)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_master_staging' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'variant_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'payload' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_master_staging' t, 'status' c, 'enum(''pending'',''applied'',''discarded'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_master_staging' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'applied_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_master_staging' t, 'applied_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'pricing_mode' c, 'enum(''legacy'',''fixed_price'',''enquiry_only'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'pricing_version' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'service_code' c, 'varchar(20)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'variant_code' c, 'varchar(20)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'professional_fee' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'effective_professional_fee' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'promo_discount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'reward_redemption_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'taxable_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'gst_rate' c, 'decimal(5,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'gst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'cgst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'sgst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'igst_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'govt_fee_type' c, 'enum(''none'',''fixed'',''at_actual'',''enquiry'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'govt_fee_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'follow_up_fee_type' c, 'enum(''none'',''fixed'',''at_actual'',''enquiry'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'follow_up_fee_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'hsn_sac' c, 'varchar(10)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_orders' t, 'final_payable_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'reward_gain_amount' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'has_additional_fees' c, 'tinyint(1)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_orders' t, 'pricing_snapshot' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_orders' t, 'assigned_to' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'service_order_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'parent_order_id' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'user_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'booking_ref' c, 'char(36)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'form_version_id' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'form_version_no' c, 'int(10) unsigned' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'form_snapshot' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'applicant_type' c, 'enum(''self'',''someone_else'')' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'applicant_json' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'answers_json' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'document_requirements' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_booking_details' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_booking_details' t, 'applicant_ref' c, 'char(36)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'slot_id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'parent_order_id' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'service_order_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'variant_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'document_key' c, 'varchar(100)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'requirement' c, 'enum(''mandatory'',''optional'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'requirement_type' c, 'varchar(20)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_requirements' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'slot_ref' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'parent_order_id' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'applicant_ref' c, 'char(36)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'subject' c, 'enum(''applicant'',''order'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'document_key' c, 'varchar(100)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'document_name' c, 'varchar(255)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'requirement' c, 'enum(''mandatory'',''optional'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'is_expirable' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'requires_document_number' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'number_label' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'instructions' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'condition_note' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'sort_order' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'file_path' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'uploaded' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'uploaded_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'document_number' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'expiry_date' c, 'date' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'verification_status' c, 'enum(''pending'',''verified'',''rejected'')' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'verified_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'verified_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'rejection_reason' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_document_slots' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_document_slots' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_events' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_order_events' t, 'parent_order_id' c, 'char(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_order_events' t, 'service_order_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_events' t, 'event_type' c, 'varchar(40)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_events' t, 'actor_type' c, 'enum(''customer'',''manager'',''system'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_events' t, 'actor_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_order_events' t, 'note' c, 'varchar(1000)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_events' t, 'metadata' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_order_events' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'parent_order_id' c, 'varchar(36)' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_payment_closures' t, 'user_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'reason' c, 'enum(''expiry'',''manager_cancel'',''late_payment'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_payment_closures' t, 'state' c, 'enum(''closing'',''expired'',''paid'',''review'',''reopened'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_payment_closures' t, 'requested_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'coins_reserved' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'coins_released' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'attempts' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'reconciliation' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_payment_closures' t, 'last_error' c, 'varchar(255)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_payment_closures' t, 'late_payment_id' c, 'varchar(64)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_payment_closures' t, 'resolved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_payment_closures' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'id' c, 'bigint(20) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'service_id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'variant_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'old_pricing' c, 'longtext' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_pricing_history' t, 'new_pricing' c, 'longtext' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_pricing_history' t, 'pricing_version' c, 'int(10) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'changed_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'change_reason' c, 'varchar(500)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_pricing_history' t, 'source' c, 'enum(''manager'',''import'',''publish'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_pricing_history' t, 'effective_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_pricing_history' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'scope' c, 'enum(''default'',''category'',''service'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'scope_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'heading' c, 'varchar(120)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'message' c, 'varchar(500)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'call_number' c, 'varchar(20)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'whatsapp_number' c, 'varchar(20)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'email' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'working_hours' c, 'varchar(150)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'is_active' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'updated_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'approval_status' c, 'enum(''draft'',''approved'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_support_contacts' t, 'approved_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_support_contacts' t, 'approved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'id' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'scope' c, 'enum(''default'',''category'',''service'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'scope_id' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'label' c, 'varchar(120)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'value' c, 'varchar(60)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'evidence' c, 'varchar(500)' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'status' c, 'enum(''draft'',''approved'',''rejected'',''retired'')' ty, 'NO' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_trust_claims' t, 'approved_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'approved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'expires_at' c, 'date' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'sort_order' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'created_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'updated_by' c, 'int(11)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'created_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_trust_claims' t, 'updated_at' c, 'timestamp' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'variant_code' c, 'varchar(20)' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_variants' t, 'pricing_mode' c, 'enum(''legacy'',''fixed_price'',''enquiry_only'')' ty, 'YES' nu, 'latin1' cs UNION ALL
  SELECT 'service_variants' t, 'gst_rate' c, 'decimal(5,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'govt_fee' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'govt_fee_type' c, 'enum(''none'',''fixed'',''at_actual'',''enquiry'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_variants' t, 'govt_fee_gst_applicable' c, 'tinyint(1)' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'follow_up_fee' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'follow_up_fee_type' c, 'enum(''none'',''fixed'',''at_actual'',''enquiry'')' ty, 'NO' nu, 'latin1' cs UNION ALL
  SELECT 'service_variants' t, 'mps_listed_price_reference' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'mps_professional_fee_reference' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'mps_govt_fee_reference' c, 'varchar(50)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_variants' t, 'pricing_input_status' c, 'varchar(100)' ty, 'YES' nu, 'utf8mb4' cs UNION ALL
  SELECT 'service_variants' t, 'sheet_payable_reference' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'pricing_version' c, 'int(10) unsigned' ty, 'NO' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'updated_at' c, 'timestamp' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'approved_mrp' c, 'decimal(10,2)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'mrp_approved_by' c, 'int(11)' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'mrp_approved_at' c, 'datetime' ty, 'YES' nu, NULL cs UNION ALL
  SELECT 'service_variants' t, 'price_includes_gst' c, 'tinyint(1)' ty, 'NO' nu, NULL cs
  ) e WHERE NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS c WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = e.t AND c.COLUMN_NAME = e.c
      AND c.COLUMN_TYPE = e.ty AND c.IS_NULLABLE = e.nu AND IFNULL(c.CHARACTER_SET_NAME, '') = IFNULL(e.cs, ''))) AS missing_or_mismatched_columns,
  (SELECT COUNT(*) FROM (
  SELECT 'services' t, 'uq_services_service_code' i, 'service_code' c, 0 nu UNION ALL
  SELECT 'service_booking_drafts' t, 'idx_booking_draft_cart_item' i, 'cart_item_id' c, 1 nu UNION ALL
  SELECT 'service_booking_drafts' t, 'idx_booking_draft_user' i, 'user_id,expires_at' c, 1 nu UNION ALL
  SELECT 'service_booking_drafts' t, 'uq_booking_draft_ref' i, 'booking_ref' c, 0 nu UNION ALL
  SELECT 'service_booking_form_versions' t, 'idx_booking_form_service_state' i, 'service_id,state' c, 1 nu UNION ALL
  SELECT 'service_booking_form_versions' t, 'uq_booking_form_version' i, 'service_id,version_no' c, 0 nu UNION ALL
  SELECT 'service_document_versions' t, 'idx_service_document_versions' i, 'service_id,state' c, 1 nu UNION ALL
  SELECT 'service_home_layout_versions' t, 'fk_shlv_creator' i, 'created_by' c, 1 nu UNION ALL
  SELECT 'service_home_layout_versions' t, 'idx_shlv_state' i, 'state,id' c, 1 nu UNION ALL
  SELECT 'service_home_layout_versions' t, 'uq_shlv_version_no' i, 'version_no' c, 0 nu UNION ALL
  SELECT 'service_import_batches' t, 'fk_sib_actor' i, 'created_by' c, 1 nu UNION ALL
  SELECT 'service_import_batches' t, 'idx_sib_hash' i, 'file_sha256,mode,status' c, 1 nu UNION ALL
  SELECT 'service_master_staging' t, 'fk_sms_batch' i, 'batch_id' c, 1 nu UNION ALL
  SELECT 'service_master_staging' t, 'idx_sms_service' i, 'service_id,status' c, 1 nu UNION ALL
  SELECT 'service_master_staging' t, 'idx_sms_variant' i, 'variant_id,status' c, 1 nu UNION ALL
  SELECT 'service_order_booking_details' t, 'idx_order_booking_parent' i, 'parent_order_id' c, 1 nu UNION ALL
  SELECT 'service_order_booking_details' t, 'uq_order_booking_order' i, 'service_order_id' c, 0 nu UNION ALL
  SELECT 'service_order_document_requirements' t, 'idx_document_requirements_parent' i, 'parent_order_id' c, 1 nu UNION ALL
  SELECT 'service_order_document_requirements' t, 'idx_document_requirements_slot' i, 'slot_id' c, 1 nu UNION ALL
  SELECT 'service_order_document_requirements' t, 'uniq_order_document_requirement' i, 'service_order_id,document_key' c, 0 nu UNION ALL
  SELECT 'service_order_document_slots' t, 'idx_document_slots_parent' i, 'parent_order_id' c, 1 nu UNION ALL
  SELECT 'service_order_document_slots' t, 'uniq_document_slot_ref' i, 'slot_ref' c, 0 nu UNION ALL
  SELECT 'service_order_events' t, 'idx_order_events_parent' i, 'parent_order_id,created_at' c, 1 nu UNION ALL
  SELECT 'service_payment_closures' t, 'idx_spc_state' i, 'state,updated_at' c, 1 nu UNION ALL
  SELECT 'service_payment_closures' t, 'uq_spc_parent' i, 'parent_order_id' c, 0 nu UNION ALL
  SELECT 'service_pricing_history' t, 'fk_sph_actor' i, 'changed_by' c, 1 nu UNION ALL
  SELECT 'service_pricing_history' t, 'idx_sph_service' i, 'service_id,id' c, 1 nu UNION ALL
  SELECT 'service_pricing_history' t, 'idx_sph_variant' i, 'variant_id,id' c, 1 nu UNION ALL
  SELECT 'service_support_contacts' t, 'uniq_support_scope' i, 'scope,scope_id' c, 0 nu UNION ALL
  SELECT 'service_trust_claims' t, 'idx_trust_claims_scope' i, 'scope,scope_id,status' c, 1 nu UNION ALL
  SELECT 'service_variants' t, 'uq_service_variants_variant_code' i, 'variant_code' c, 0 nu
  ) e WHERE NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS s WHERE s.TABLE_SCHEMA = DATABASE() AND s.TABLE_NAME = e.t AND s.INDEX_NAME = e.i)) AS missing_indexes,
  (SELECT COUNT(*) FROM (
  SELECT 'service_home_layout_versions' t, 'fk_shlv_creator' n, 'eusers' rt UNION ALL
  SELECT 'service_import_batches' t, 'fk_sib_actor' n, 'eusers' rt UNION ALL
  SELECT 'service_master_staging' t, 'fk_sms_batch' n, 'service_import_batches' rt UNION ALL
  SELECT 'service_master_staging' t, 'fk_sms_service' n, 'services' rt UNION ALL
  SELECT 'service_master_staging' t, 'fk_sms_variant' n, 'service_variants' rt UNION ALL
  SELECT 'service_pricing_history' t, 'fk_sph_actor' n, 'eusers' rt UNION ALL
  SELECT 'service_pricing_history' t, 'fk_sph_service' n, 'services' rt
  ) e WHERE NOT EXISTS (SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS r WHERE r.CONSTRAINT_SCHEMA = DATABASE() AND r.TABLE_NAME = e.t AND r.CONSTRAINT_NAME = e.n)) AS missing_foreign_keys;
