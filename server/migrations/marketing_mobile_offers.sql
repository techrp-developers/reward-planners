CREATE TABLE IF NOT EXISTS marketing_mobile_ads (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  status ENUM('draft','active','paused','archived') NOT NULL,
  creative JSON NOT NULL,
  starts BIGINT NOT NULL,
  ends BIGINT NOT NULL,
  priority INT NOT NULL,
  claim_limit INT UNSIGNED NOT NULL,
  fee DECIMAL(12,2) NOT NULL,
  paid DECIMAL(12,2) NOT NULL,
  invoice VARCHAR(100) NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  INDEX owner_ads (owner_id,id),
  INDEX live_ads (status,ends)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS marketing_mobile_targets (
  ad_id INT UNSIGNED NOT NULL,
  company_id BIGINT NOT NULL,
  PRIMARY KEY (ad_id,company_id),
  INDEX by_company (company_id,ad_id),
  FOREIGN KEY (ad_id) REFERENCES marketing_mobile_ads(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS marketing_mobile_activity (
  ad_id INT UNSIGNED NOT NULL,
  user_id BIGINT NOT NULL,
  company_id BIGINT NOT NULL,
  views INT UNSIGNED NOT NULL DEFAULT 0,
  clicks INT UNSIGNED NOT NULL DEFAULT 0,
  last_view BIGINT NOT NULL DEFAULT 0,
  daily_views INT UNSIGNED NOT NULL DEFAULT 0,
  saved TINYINT NOT NULL DEFAULT 0,
  code VARCHAR(24) UNIQUE,
  claimed BIGINT,
  redeemed BIGINT,
  PRIMARY KEY (ad_id,user_id,company_id),
  INDEX claims (ad_id,claimed),
  INDEX recent_views (user_id,last_view),
  FOREIGN KEY (ad_id) REFERENCES marketing_mobile_ads(id)
) ENGINE=InnoDB;
