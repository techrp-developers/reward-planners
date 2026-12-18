-- Fund discovery data (from AMFI's public NAV file and mfapi.in history) and watchlists.
-- Applied by: npm run migrate:mf

-- One row per NSE scheme code that could be matched to an AMFI scheme by ISIN.
CREATE TABLE IF NOT EXISTS `mf_fund_meta` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `scheme_code` varchar(30) NOT NULL,
  `amfi_code` varchar(12) NOT NULL,
  `isin` varchar(20) DEFAULT NULL,
  `fund_house` varchar(120) DEFAULT NULL,
  `category` varchar(160) DEFAULT NULL,
  `scheme_class` varchar(12) NOT NULL DEFAULT 'OTHER',
  `base_name` varchar(255) NOT NULL,
  `plan` varchar(10) NOT NULL DEFAULT 'OTHER',
  `option_type` varchar(10) NOT NULL DEFAULT 'OTHER',
  `history_synced_at` datetime DEFAULT NULL,
  `history_failed_at` datetime DEFAULT NULL,
  `synced_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mf_fund_scheme` (`scheme_code`),
  KEY `idx_mf_fund_amfi` (`amfi_code`),
  KEY `idx_mf_fund_class` (`scheme_class`,`category`),
  KEY `idx_mf_fund_house` (`fund_house`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Full NAV history per AMFI scheme (used for charts and returns).
CREATE TABLE IF NOT EXISTS `mf_fund_nav` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `amfi_code` varchar(12) NOT NULL,
  `nav_date` date NOT NULL,
  `nav` decimal(18,4) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mf_fund_nav` (`amfi_code`,`nav_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Returns worked out from mf_fund_nav, kept for fast sorting. NULL = not enough history.
CREATE TABLE IF NOT EXISTS `mf_fund_returns` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `amfi_code` varchar(12) NOT NULL,
  `latest_nav` decimal(18,4) NOT NULL,
  `latest_nav_date` date NOT NULL,
  `history_start` date NOT NULL,
  `return_1m` decimal(9,2) DEFAULT NULL,
  `return_3m` decimal(9,2) DEFAULT NULL,
  `return_6m` decimal(9,2) DEFAULT NULL,
  `return_1y` decimal(9,2) DEFAULT NULL,
  `return_3y` decimal(9,2) DEFAULT NULL,
  `return_5y` decimal(9,2) DEFAULT NULL,
  `computed_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mf_fund_returns` (`amfi_code`),
  KEY `idx_mf_returns_1y` (`return_1y`),
  KEY `idx_mf_returns_3y` (`return_3y`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mf_watchlist` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint(20) unsigned NOT NULL,
  `scheme_code` varchar(30) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mf_watch` (`user_id`,`scheme_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
