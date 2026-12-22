-- Daily NAV history for mutual fund schemes. Filled by: npm run mf:sync-nav
-- NSE's NAV file holds only the latest NAV per scheme, so history grows one row
-- per scheme per NAV date, starting from the first sync.

CREATE TABLE IF NOT EXISTS `mf_nav` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `scheme_code` varchar(30) NOT NULL,
  `nav_date` date NOT NULL,
  `nav` decimal(18,4) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mf_nav_scheme_date` (`scheme_code`,`nav_date`),
  KEY `idx_mf_nav_date` (`nav_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
