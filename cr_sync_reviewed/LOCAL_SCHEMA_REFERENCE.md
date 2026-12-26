# Local schema reference

Definition excerpts only. No data rows are included. Auto-increment counters belong to the local snapshot and are excluded from matching.

## essential_clean_restoration_categories

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_categories` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `service_type_id` bigint(20) unsigned NOT NULL,
  `code` varchar(60) NOT NULL,
  `name` varchar(120) NOT NULL,
  `image_key` varchar(255) DEFAULT NULL,
  `sort_order` smallint(5) unsigned NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `icon_key` varchar(40) DEFAULT NULL,
  `short_description` varchar(160) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_svc_categories_type_code` (`service_type_id`,`code`),
  UNIQUE KEY `uq_svc_categories_id_type` (`id`,`service_type_id`),
  CONSTRAINT `fk_svc_categories_type` FOREIGN KEY (`service_type_id`) REFERENCES `essential_clean_restoration_service_types` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=14 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_category_fields

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_category_fields` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `category_id` bigint(20) unsigned NOT NULL,
  `field_key` varchar(60) NOT NULL,
  `label` varchar(120) NOT NULL,
  `input_type` enum('TEXT','NUMBER','SELECT','MULTI_SELECT','BOOLEAN') NOT NULL,
  `options_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`options_json`)),
  `is_required` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` smallint(5) unsigned NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `field_group` varchar(20) DEFAULT NULL,
  `help_text` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_svc_fields_category_key` (`category_id`,`field_key`),
  CONSTRAINT `fk_svc_fields_category` FOREIGN KEY (`category_id`) REFERENCES `essential_clean_restoration_categories` (`id`),
  CONSTRAINT `chk_svc_category_fields_group` CHECK (`field_group` is null or `field_group` in ('TREATMENT','CONDITION','DETAILS'))
) ENGINE=InnoDB AUTO_INCREMENT=40 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_enquiries

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_enquiries` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `enquiry_no` varchar(40) NOT NULL,
  `service_type_id` bigint(20) unsigned NOT NULL,
  `customer_user_id` bigint(20) unsigned NOT NULL,
  `address_id` bigint(20) unsigned DEFAULT NULL,
  `customer_name` varchar(150) NOT NULL,
  `customer_mobile` varchar(20) NOT NULL,
  `city_area` varchar(150) NOT NULL,
  `pincode` varchar(10) NOT NULL,
  `address_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`address_snapshot`)),
  `pickup_required` tinyint(1) NOT NULL DEFAULT 0,
  `customer_notes` text DEFAULT NULL,
  `status` enum('NEW','CONTACTED','FOLLOW_UP','PAYMENT_PENDING','PAID','CLOSED','CANCELLED') NOT NULL DEFAULT 'NEW',
  `next_follow_up_at` datetime DEFAULT NULL,
  `partner_share_consent_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `assigned_staff_id` int(11) DEFAULT NULL,
  `provider_id` bigint(20) unsigned DEFAULT NULL,
  `pricing_summary_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`pricing_summary_snapshot`)),
  `final_amount` decimal(10,2) DEFAULT NULL,
  `final_pickup_fee` decimal(10,2) DEFAULT NULL,
  `final_max_coins` int(10) unsigned DEFAULT NULL,
  `final_bill_version` int(10) unsigned NOT NULL DEFAULT 0,
  `final_bill_note` varchar(500) DEFAULT NULL,
  `billed_by` int(11) DEFAULT NULL,
  `billed_at` datetime DEFAULT NULL,
  `paid_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_svc_enquiries_no` (`enquiry_no`),
  UNIQUE KEY `uq_svc_enquiries_id_type` (`id`,`service_type_id`),
  KEY `idx_svc_enquiries_customer` (`customer_user_id`,`created_at`),
  KEY `idx_svc_enquiries_status` (`status`,`created_at`),
  KEY `idx_svc_enquiries_follow_up` (`status`,`next_follow_up_at`),
  KEY `fk_svc_enquiries_type` (`service_type_id`),
  KEY `idx_svc_enquiries_assigned_status` (`assigned_staff_id`,`status`),
  KEY `idx_svc_enquiries_provider` (`provider_id`),
  KEY `idx_svc_enquiries_provider_status_created` (`provider_id`,`status`,`created_at`),
  CONSTRAINT `fk_svc_enquiries_provider` FOREIGN KEY (`provider_id`) REFERENCES `essential_clean_restoration_providers` (`id`),
  CONSTRAINT `fk_svc_enquiries_type` FOREIGN KEY (`service_type_id`) REFERENCES `essential_clean_restoration_service_types` (`id`),
  CONSTRAINT `chk_svc_enq_followup` CHECK (`status` <> 'FOLLOW_UP' or `next_follow_up_at` is not null)
) ENGINE=InnoDB AUTO_INCREMENT=59 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_enquiry_activities

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_enquiry_activities` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `enquiry_id` bigint(20) unsigned NOT NULL,
  `staff_user_id` int(11) NOT NULL,
  `activity_type` enum('CALL','NOTE','STATUS_CHANGE') NOT NULL,
  `note` text DEFAULT NULL,
  `from_status` enum('NEW','CONTACTED','FOLLOW_UP','PAYMENT_PENDING','PAID','CLOSED','CANCELLED') DEFAULT NULL,
  `to_status` enum('NEW','CONTACTED','FOLLOW_UP','PAYMENT_PENDING','PAID','CLOSED','CANCELLED') DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_svc_activities_enquiry` (`enquiry_id`,`created_at`),
  CONSTRAINT `fk_svc_activities_enquiry` FOREIGN KEY (`enquiry_id`) REFERENCES `essential_clean_restoration_enquiries` (`id`),
  CONSTRAINT `chk_svc_activity_status` CHECK (`activity_type` <> 'STATUS_CHANGE' or `from_status` is not null and `to_status` is not null)
) ENGINE=InnoDB AUTO_INCREMENT=104 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_enquiry_items

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_enquiry_items` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `enquiry_id` bigint(20) unsigned NOT NULL,
  `category_id` bigint(20) unsigned NOT NULL,
  `service_type_id` bigint(20) unsigned NOT NULL,
  `category_name_snapshot` varchar(120) NOT NULL,
  `item_name` varchar(150) NOT NULL,
  `quantity` smallint(5) unsigned NOT NULL DEFAULT 1,
  `answers_json` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`answers_json`)),
  `item_notes` text DEFAULT NULL,
  `pricing_snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`pricing_snapshot`)),
  `final_price` decimal(10,2) DEFAULT NULL,
  `final_max_coins` int(10) unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_svc_items_enquiry` (`enquiry_id`,`service_type_id`),
  KEY `idx_svc_items_category` (`category_id`,`service_type_id`),
  CONSTRAINT `fk_svc_items_category_type` FOREIGN KEY (`category_id`, `service_type_id`) REFERENCES `essential_clean_restoration_categories` (`id`, `service_type_id`),
  CONSTRAINT `fk_svc_items_enquiry_type` FOREIGN KEY (`enquiry_id`, `service_type_id`) REFERENCES `essential_clean_restoration_enquiries` (`id`, `service_type_id`),
  CONSTRAINT `chk_svc_items_quantity` CHECK (`quantity` > 0)
) ENGINE=InnoDB AUTO_INCREMENT=59 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_enquiry_photos

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_enquiry_photos` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `enquiry_item_id` bigint(20) unsigned NOT NULL,
  `storage_key` varchar(255) NOT NULL,
  `sort_order` smallint(5) unsigned NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_svc_photos_item` (`enquiry_item_id`,`sort_order`),
  CONSTRAINT `fk_svc_photos_item` FOREIGN KEY (`enquiry_item_id`) REFERENCES `essential_clean_restoration_enquiry_items` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_enquiry_photo_uploads

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_enquiry_photo_uploads` (
  `reference_id` char(36) NOT NULL,
  `customer_user_id` bigint(20) unsigned NOT NULL,
  `storage_key` varchar(255) NOT NULL,
  `claimed_item_id` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `claimed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`reference_id`),
  UNIQUE KEY `storage_key` (`storage_key`),
  KEY `idx_svc_photo_upload_owner` (`customer_user_id`,`claimed_item_id`,`created_at`),
  KEY `fk_svc_photo_upload_item` (`claimed_item_id`),
  CONSTRAINT `fk_svc_photo_upload_item` FOREIGN KEY (`claimed_item_id`) REFERENCES `essential_clean_restoration_enquiry_items` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_payments

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_payments` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `enquiry_id` bigint(20) unsigned NOT NULL,
  `customer_user_id` int(11) NOT NULL,
  `bill_version` int(10) unsigned NOT NULL,
  `method` enum('RAZORPAY','COINS_ONLY') NOT NULL,
  `total_amount` decimal(10,2) NOT NULL,
  `coins_used` int(10) unsigned NOT NULL DEFAULT 0,
  `payable_amount` decimal(10,2) NOT NULL,
  `status` enum('CREATED','PAID','RELEASED','REVIEW') NOT NULL DEFAULT 'CREATED',
  `razorpay_order_id` varchar(64) DEFAULT NULL,
  `razorpay_payment_id` varchar(64) DEFAULT NULL,
  `raw_response` longtext DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `paid_at` datetime DEFAULT NULL,
  `released_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_cr_payments_order` (`razorpay_order_id`),
  UNIQUE KEY `uq_cr_payments_payment` (`razorpay_payment_id`),
  KEY `idx_cr_payments_enquiry` (`enquiry_id`,`status`),
  CONSTRAINT `fk_cr_payments_enquiry` FOREIGN KEY (`enquiry_id`) REFERENCES `essential_clean_restoration_enquiries` (`id`),
  CONSTRAINT `chk_cr_payments_amounts` CHECK (`total_amount` >= 0 and `payable_amount` >= 0 and `payable_amount` + `coins_used` = `total_amount`)
) ENGINE=InnoDB AUTO_INCREMENT=48 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_providers

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_providers` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(40) NOT NULL,
  `name` varchar(150) NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_provider_categories

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_provider_categories` (
  `provider_id` bigint(20) unsigned NOT NULL,
  `category_id` bigint(20) unsigned NOT NULL,
  PRIMARY KEY (`provider_id`,`category_id`),
  KEY `fk_svc_offering_category` (`category_id`),
  CONSTRAINT `fk_svc_offering_category` FOREIGN KEY (`category_id`) REFERENCES `essential_clean_restoration_categories` (`id`),
  CONSTRAINT `fk_svc_offering_provider` FOREIGN KEY (`provider_id`) REFERENCES `essential_clean_restoration_providers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_schema_migrations

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_schema_migrations` (
  `migration_name` varchar(255) NOT NULL,
  `applied_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`migration_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_service_pricing

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_service_pricing` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `provider_id` bigint(20) unsigned NOT NULL,
  `service_code` varchar(60) NOT NULL,
  `service_name` varchar(150) NOT NULL,
  `price_role` enum('BASE','ADD_ON','FEE') NOT NULL DEFAULT 'BASE',
  `pricing_type` enum('FIXED','STARTING_FROM','PER_UNIT','RANGE','QUOTE_ON_INSPECTION','FEE') NOT NULL,
  `unit` enum('PAIR','PIECE','ITEM','SEAT','ORDER') NOT NULL,
  `standard_price` decimal(10,2) DEFAULT NULL,
  `standard_min` decimal(10,2) DEFAULT NULL,
  `standard_max` decimal(10,2) DEFAULT NULL,
  `vendor_cost` decimal(10,2) DEFAULT NULL,
  `vendor_cost_note` varchar(255) DEFAULT NULL,
  `rp_price_mode` enum('DIRECT','DISCOUNT_PERCENT') NOT NULL DEFAULT 'DIRECT',
  `rp_price` decimal(10,2) DEFAULT NULL,
  `rp_min` decimal(10,2) DEFAULT NULL,
  `rp_max` decimal(10,2) DEFAULT NULL,
  `rp_discount_percent` decimal(5,2) DEFAULT NULL,
  `can_redeem_reward` tinyint(1) NOT NULL DEFAULT 1,
  `redemption_type` enum('percentage','fixed') NOT NULL DEFAULT 'percentage',
  `redemption_value` decimal(10,2) NOT NULL DEFAULT 12.00,
  `max_redemption_amount` decimal(10,2) DEFAULT NULL,
  `remarks` varchar(500) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `effective_from` datetime DEFAULT NULL,
  `effective_to` datetime DEFAULT NULL,
  `version` int(10) unsigned NOT NULL DEFAULT 1,
  `published_at` datetime DEFAULT NULL,
  `published_by` int(11) DEFAULT NULL,
  `created_by` int(11) DEFAULT NULL,
  `updated_by` int(11) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_svc_pricing_provider_code` (`provider_id`,`service_code`),
  UNIQUE KEY `uq_svc_pricing_id_provider` (`id`,`provider_id`),
  KEY `idx_svc_pricing_live` (`provider_id`,`is_active`,`is_published`,`price_role`),
  CONSTRAINT `fk_svc_pricing_provider` FOREIGN KEY (`provider_id`) REFERENCES `essential_clean_restoration_providers` (`id`),
  CONSTRAINT `chk_svc_pricing_amounts` CHECK ((`standard_price` is null or `standard_price` >= 0) and (`standard_min` is null or `standard_min` >= 0) and (`standard_max` is null or `standard_max` >= 0) and (`vendor_cost` is null or `vendor_cost` >= 0) and (`rp_price` is null or `rp_price` >= 0) and (`rp_min` is null or `rp_min` >= 0) and (`rp_max` is null or `rp_max` >= 0) and (`max_redemption_amount` is null or `max_redemption_amount` >= 0) and `redemption_value` >= 0),
  CONSTRAINT `chk_svc_pricing_ranges` CHECK ((`standard_min` is null or `standard_max` is null or `standard_min` <= `standard_max`) and (`rp_min` is null or `rp_max` is null or `rp_min` <= `rp_max`)),
  CONSTRAINT `chk_svc_pricing_percent` CHECK ((`redemption_type` <> 'percentage' or `redemption_value` <= 100) and (`rp_discount_percent` is null or `rp_discount_percent` >= 0 and `rp_discount_percent` <= 100)),
  CONSTRAINT `chk_svc_pricing_fee` CHECK (`price_role` <> 'FEE' or `pricing_type` = 'FEE' and `can_redeem_reward` = 0),
  CONSTRAINT `chk_svc_pricing_period` CHECK (`effective_from` is null or `effective_to` is null or `effective_from` < `effective_to`)
) ENGINE=InnoDB AUTO_INCREMENT=37 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_service_pricing_categories

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_service_pricing_categories` (
  `pricing_id` bigint(20) unsigned NOT NULL,
  `provider_id` bigint(20) unsigned NOT NULL,
  `category_id` bigint(20) unsigned NOT NULL,
  `treatment_code` varchar(60) DEFAULT NULL,
  `is_default` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` smallint(5) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY (`pricing_id`,`category_id`),
  KEY `idx_svc_pricing_categories_category` (`category_id`,`provider_id`),
  KEY `fk_svc_pricing_categories_pricing` (`pricing_id`,`provider_id`),
  KEY `fk_svc_pricing_categories_offering` (`provider_id`,`category_id`),
  CONSTRAINT `fk_svc_pricing_categories_offering` FOREIGN KEY (`provider_id`, `category_id`) REFERENCES `essential_clean_restoration_provider_categories` (`provider_id`, `category_id`),
  CONSTRAINT `fk_svc_pricing_categories_pricing` FOREIGN KEY (`pricing_id`, `provider_id`) REFERENCES `essential_clean_restoration_service_pricing` (`id`, `provider_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_service_pricing_history

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_service_pricing_history` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `pricing_id` bigint(20) unsigned NOT NULL,
  `version` int(10) unsigned NOT NULL,
  `action` enum('CREATE','UPDATE','PUBLISH','UNPUBLISH','ACTIVATE','DEACTIVATE','SEED') NOT NULL,
  `snapshot` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`snapshot`)),
  `changed_by` int(11) DEFAULT NULL,
  `changed_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_svc_pricing_history` (`pricing_id`,`version`),
  CONSTRAINT `fk_svc_pricing_history_pricing` FOREIGN KEY (`pricing_id`) REFERENCES `essential_clean_restoration_service_pricing` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=34 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

## essential_clean_restoration_service_types

```sql
CREATE TABLE IF NOT EXISTS `essential_clean_restoration_service_types` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(40) NOT NULL,
  `name` varchar(100) NOT NULL,
  `sort_order` smallint(5) unsigned NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
```

