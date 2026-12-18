-- SIP rules per scheme and frequency (from NSE's SIP master) and records of terms acceptance.
-- Applied by: npm run migrate:mf

CREATE TABLE IF NOT EXISTS `mf_sip_rules` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `scheme_code` varchar(30) NOT NULL,
  `frequency` varchar(15) NOT NULL,
  `txn_mode` varchar(3) NOT NULL,
  `dates` varchar(120) DEFAULT NULL,
  `status` tinyint(4) NOT NULL DEFAULT 1,
  `min_amount` decimal(15,2) DEFAULT NULL,
  `max_amount` decimal(15,2) DEFAULT NULL,
  `multiplier` decimal(15,2) DEFAULT NULL,
  `min_installments` int(11) DEFAULT NULL,
  `max_installments` int(11) DEFAULT NULL,
  `pause_flag` char(1) DEFAULT NULL,
  `synced_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mf_sip_rule` (`scheme_code`,`frequency`,`txn_mode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per user, document and version: proof that the investor accepted it, and when and from where.
CREATE TABLE IF NOT EXISTS `mf_acceptances` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint(20) unsigned NOT NULL,
  `document` varchar(30) NOT NULL,
  `version` varchar(30) NOT NULL,
  `ip_address` varchar(45) DEFAULT NULL,
  `accepted_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mf_acceptance` (`user_id`,`document`,`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
