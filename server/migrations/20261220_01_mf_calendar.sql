-- NSE settlement calendar (trading days and when money moves). Filled by: npm run mf:daily
CREATE TABLE IF NOT EXISTS `mf_calendar` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `settlement_type` varchar(4) NOT NULL,
  `settlement_no` varchar(12) DEFAULT NULL,
  `trading_date` date NOT NULL,
  `funds_pay_in` date DEFAULT NULL,
  `funds_pay_out` date DEFAULT NULL,
  `synced_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mf_calendar` (`settlement_type`,`trading_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
