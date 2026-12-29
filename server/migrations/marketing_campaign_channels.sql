CREATE TABLE IF NOT EXISTS marketing_ad_channels (
  ad_id INT UNSIGNED NOT NULL,
  kind VARCHAR(24) NOT NULL,
  source_id BIGINT NOT NULL,
  communication_key VARCHAR(64) UNIQUE,
  placement VARCHAR(32) NOT NULL,
  starts BIGINT NOT NULL,
  ends BIGINT NOT NULL,
  enabled TINYINT NOT NULL,
  PRIMARY KEY (ad_id,kind),
  INDEX source_link(kind,source_id),
  FOREIGN KEY (ad_id) REFERENCES marketing_mobile_ads(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS marketing_ad_audit (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ad_id INT UNSIGNED NOT NULL,
  actor BIGINT NOT NULL,
  action VARCHAR(32) NOT NULL,
  revision INT UNSIGNED NOT NULL,
  details JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX history(ad_id,id),
  FOREIGN KEY (ad_id) REFERENCES marketing_mobile_ads(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS marketing_ad_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ad_id INT UNSIGNED NOT NULL,
  user_id BIGINT NOT NULL,
  company_id BIGINT NOT NULL,
  kind VARCHAR(24) NOT NULL,
  source_id BIGINT NOT NULL,
  event_type ENUM('view','click') NOT NULL,
  occurred BIGINT NOT NULL,
  INDEX attribution(user_id,company_id,kind,source_id,event_type,occurred),
  INDEX reports(ad_id,event_type),
  FOREIGN KEY (ad_id) REFERENCES marketing_mobile_ads(id)
) ENGINE=InnoDB;
