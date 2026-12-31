CREATE TABLE IF NOT EXISTS festival_collections (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  module ENUM('product','service') NOT NULL,
  published TINYINT(1) NOT NULL DEFAULT 0,
  starts BIGINT UNSIGNED NOT NULL,
  ends BIGINT UNSIGNED NOT NULL,
  priority SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  config JSON NOT NULL,
  INDEX festival_schedule (module, published, ends, starts)
);
