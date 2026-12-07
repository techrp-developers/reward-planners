-- Push notification schema (2026-12-07): every table and column the current push code uses.
--
-- The original migrations (20260921_01, 20261026_02/_03, 20261027_01, 20261028_01, 20261102_01)
-- were removed from the repo in 33615bd, so a fresh database had no way to get these tables.
-- This file replaces them. Table shapes match the working local schema of 2026-11-17, which was
-- checked against every query in app/common, services/Notifications and the auth push-token code.
--
-- Safe to run on any server, any number of times (MariaDB 10.4+):
--   * Part 1 creates the tables that are missing and leaves existing ones alone.
--   * Part 2 adds the columns/keys that later releases added, only where they are missing.
--   * No DROP, no DELETE, no UPDATE of rows. Existing tokens, notifications, campaigns,
--     preferences and opt-outs are kept as they are.
--
-- Run:  mysql -u <user> -p <database> < migrations/20261207_01_push_notification_schema.sql
-- Then: the "Verify" query at the end must return 10 table rows and 0 missing columns.
--
-- Rollback: only Part 1 tables that this run created can be dropped, and only if empty.
-- Columns added in Part 2 are nullable or defaulted, so leaving them in place is harmless.

SET NAMES utf8mb4;

-- ===========================================================================================
-- Part 1: tables
-- ===========================================================================================

-- In-app inbox. One row per notification shown to a user; push delivery hangs off this row.
CREATE TABLE IF NOT EXISTS notifications (
  notification_id INT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  module VARCHAR(30) NOT NULL,
  type VARCHAR(255) NOT NULL,
  title VARCHAR(255) NOT NULL,
  message MEDIUMTEXT NOT NULL,
  icon VARCHAR(50) NULL,
  reference_type VARCHAR(30) NULL DEFAULT 'none',
  reference_id VARCHAR(64) NULL,
  action_url VARCHAR(255) NULL,
  metadata JSON NULL,
  priority ENUM('low', 'normal', 'high') NULL DEFAULT 'normal',
  idempotency_key VARCHAR(191) NULL,
  is_read TINYINT(1) NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notification_id),
  UNIQUE KEY uq_notifications_idempotency_key (idempotency_key),
  KEY idx_user_read (user_id, is_read),
  KEY idx_user_created (user_id, created_at),
  KEY idx_user_notifications (user_id, notification_id),
  KEY idx_module_read (user_id, module, is_read),
  KEY idx_unique_notification (user_id, module, type, reference_type, reference_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- FCM device tokens. One row per device token; a token belongs to one user at a time.
CREATE TABLE IF NOT EXISTS user_push_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  fcm_token VARCHAR(512) NOT NULL,
  platform ENUM('android', 'ios') NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  firebase_project_id VARCHAR(100) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_push_token (fcm_token),
  KEY idx_user_push_tokens_active (user_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- One row per FCM send to one device (delivery log / diagnostics).
CREATE TABLE IF NOT EXISTS notification_push_attempts (
  attempt_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  notification_id INT NULL,
  user_id INT NOT NULL,
  push_token_id BIGINT UNSIGNED NULL,
  token_hash CHAR(64) NULL,
  token_preview VARCHAR(32) NULL,
  platform ENUM('android', 'ios') NULL,
  firebase_project_id VARCHAR(100) NULL,
  attempt_no TINYINT UNSIGNED NOT NULL DEFAULT 1,
  status ENUM('accepted', 'failed') NOT NULL,
  fcm_message_id VARCHAR(255) NULL,
  error_code VARCHAR(100) NULL,
  error_message VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (attempt_id),
  KEY idx_push_attempts_notification (notification_id),
  KEY idx_push_attempts_user_created (user_id, created_at),
  KEY idx_push_attempts_status_created (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-user language and opt-outs. Opt-out model: no row, or a 1, means notifications are on.
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id INT NOT NULL,
  language ENUM('en', 'hi', 'mr') NOT NULL DEFAULT 'en',
  marketing_enabled TINYINT(1) NOT NULL DEFAULT 1,
  engagement_enabled TINYINT(1) NOT NULL DEFAULT 1,
  quiet_hours_start TIME NULL,
  quiet_hours_end TIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Message templates (seeded by scripts/importNotificationTemplates.js).
CREATE TABLE IF NOT EXISTS notification_templates (
  template_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  template_key VARCHAR(100) NOT NULL,
  module VARCHAR(40) NOT NULL,
  trigger_description TEXT NOT NULL,
  target_audience VARCHAR(255) NOT NULL,
  notification_type VARCHAR(24) NOT NULL,
  priority VARCHAR(20) NOT NULL DEFAULT 'normal',
  title_en VARCHAR(255) NOT NULL,
  body_en TEXT NOT NULL,
  title_mr VARCHAR(255) NULL,
  body_mr TEXT NULL,
  title_hi VARCHAR(255) NULL,
  body_hi TEXT NULL,
  deep_link_pattern VARCHAR(512) NULL,
  source_status VARCHAR(100) NOT NULL,
  localization_status VARCHAR(80) NULL,
  notes TEXT NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by INT NULL,
  PRIMARY KEY (template_id),
  UNIQUE KEY uq_notification_template_key (template_key),
  KEY idx_notification_templates_module (module),
  KEY idx_notification_templates_enabled (is_enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Campaigns created in the RM / Super Admin notification manager.
CREATE TABLE IF NOT EXISTS notification_campaigns (
  campaign_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(150) NOT NULL,
  source ENUM('template', 'manual') NOT NULL,
  template_id BIGINT UNSIGNED NULL,
  module VARCHAR(30) NOT NULL,
  category ENUM('marketing', 'engagement', 'announcement') NOT NULL,
  announcement_type VARCHAR(40) NULL,
  content_type ENUM('standard', 'image', 'catalog') NOT NULL DEFAULT 'standard',
  priority ENUM('low', 'normal', 'high') NOT NULL DEFAULT 'normal',
  title_en VARCHAR(255) NOT NULL,
  body_en TEXT NOT NULL,
  title_hi VARCHAR(255) NULL,
  body_hi TEXT NULL,
  title_mr VARCHAR(255) NULL,
  body_mr TEXT NULL,
  approved_languages VARCHAR(20) NOT NULL DEFAULT '',
  variables JSON NULL,
  target_screen VARCHAR(60) NULL,
  destination_type VARCHAR(40) NULL,
  destination_id VARCHAR(64) NULL,
  catalog_product_ids JSON NULL,
  reference_type VARCHAR(30) NULL,
  reference_id VARCHAR(64) NULL,
  image_url VARCHAR(500) NULL,
  media JSON NULL,
  audience_type ENUM('test', 'individual', 'selected', 'company', 'assigned_companies', 'module_users', 'all_companies') NOT NULL DEFAULT 'test',
  audience_filter JSON NULL,
  delivery_mode ENUM('now', 'once', 'recurring') NOT NULL DEFAULT 'once',
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  scheduled_at DATETIME NULL,
  recurrence_type ENUM('none', 'daily', 'weekly', 'monthly') NOT NULL DEFAULT 'none',
  recurrence_end_at DATETIME NULL,
  max_occurrences INT UNSIGNED NULL,
  expires_at DATETIME NULL,
  next_run_at DATETIME NULL,
  occurrences_started INT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('draft', 'pending_approval', 'approved', 'rejected', 'scheduled', 'sending', 'completed', 'partially_failed', 'failed', 'cancelled', 'expired') NOT NULL DEFAULT 'draft',
  estimated_recipients INT UNSIGNED NULL,
  created_by INT NOT NULL,
  created_by_role VARCHAR(30) NOT NULL,
  updated_by INT NULL,
  submitted_at DATETIME NULL,
  approved_by INT NULL,
  approved_at DATETIME NULL,
  rejection_reason VARCHAR(500) NULL,
  cancelled_by INT NULL,
  cancelled_at DATETIME NULL,
  locked_until DATETIME NULL,
  lock_token CHAR(36) NULL,
  client_request_id VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (campaign_id),
  UNIQUE KEY uq_campaign_client_request (created_by, client_request_id),
  KEY idx_notification_campaigns_due (status, next_run_at),
  KEY idx_notification_campaigns_creator (created_by, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per (campaign run, user): the campaign worker's queue.
CREATE TABLE IF NOT EXISTS notification_campaign_recipients (
  recipient_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  campaign_id BIGINT UNSIGNED NOT NULL,
  occurrence_no INT UNSIGNED NOT NULL,
  user_id INT NOT NULL,
  language ENUM('en', 'hi', 'mr') NOT NULL DEFAULT 'en',
  status ENUM('pending', 'processing', 'sent', 'inbox_only', 'failed', 'skipped', 'cancelled') NOT NULL DEFAULT 'pending',
  skip_reason VARCHAR(60) NULL,
  notification_id INT NULL,
  devices_attempted TINYINT UNSIGNED NOT NULL DEFAULT 0,
  devices_accepted TINYINT UNSIGNED NOT NULL DEFAULT 0,
  image_fallback TINYINT(1) NOT NULL DEFAULT 0,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME NULL,
  locked_until DATETIME NULL,
  lock_token CHAR(36) NULL,
  last_error_code VARCHAR(100) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (recipient_id),
  UNIQUE KEY uq_campaign_recipient (campaign_id, occurrence_no, user_id),
  KEY idx_campaign_recipients_due (status, next_attempt_at),
  KEY idx_campaign_recipients_lock (lock_token),
  KEY idx_campaign_recipients_campaign_status (campaign_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Who did what in the campaign manager (create, approve, send, cancel, denied attempts).
CREATE TABLE IF NOT EXISTS notification_campaign_audit_logs (
  audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  campaign_id BIGINT UNSIGNED NULL,
  actor_user_id INT NOT NULL,
  actor_role VARCHAR(30) NOT NULL,
  action VARCHAR(40) NOT NULL,
  decision ENUM('allowed', 'denied') NOT NULL DEFAULT 'allowed',
  details JSON NULL,
  ip_address VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (audit_id),
  KEY idx_campaign_audit_campaign (campaign_id, created_at),
  KEY idx_campaign_audit_actor (actor_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Images attached to campaigns (uploads, product/service/category pictures).
CREATE TABLE IF NOT EXISTS notification_media (
  media_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  source ENUM('upload', 'product', 'service', 'service_banner', 'category') NOT NULL,
  source_ref_id VARCHAR(64) NULL,
  label VARCHAR(150) NULL,
  language ENUM('en', 'hi', 'mr') NULL,
  storage_key VARCHAR(500) NOT NULL,
  public_url VARCHAR(600) NOT NULL,
  mime_type VARCHAR(40) NOT NULL,
  width SMALLINT UNSIGNED NOT NULL,
  height SMALLINT UNSIGNED NOT NULL,
  bytes INT UNSIGNED NOT NULL,
  status ENUM('active', 'archived') NOT NULL DEFAULT 'active',
  created_by INT NOT NULL,
  created_by_role VARCHAR(30) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (media_id),
  KEY idx_notification_media_source (source, source_ref_id),
  KEY idx_notification_media_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- First open of each notification (push tap or inbox), for campaign open rates.
CREATE TABLE IF NOT EXISTS notification_open_events (
  open_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  notification_id INT NOT NULL,
  user_id INT NOT NULL,
  campaign_id BIGINT UNSIGNED NULL,
  app_state ENUM('foreground', 'background', 'terminated', 'inbox') NULL,
  outcome ENUM('opened_target', 'fallback', 'login_required') NOT NULL DEFAULT 'opened_target',
  destination_type VARCHAR(40) NULL,
  opened_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (open_id),
  UNIQUE KEY uq_notification_open (notification_id),
  KEY idx_notification_open_campaign (campaign_id, opened_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================================
-- Part 2: bring older copies of these tables up to date (no-ops where already current)
-- ===========================================================================================

-- notifications: idempotency key (stops duplicate inbox rows / double pushes on retries).
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(191) NULL AFTER priority;
ALTER TABLE notifications
  ADD UNIQUE KEY IF NOT EXISTS uq_notifications_idempotency_key (idempotency_key);

-- user_push_tokens: which Firebase project issued the token (prevents SenderId mismatch sends).
ALTER TABLE user_push_tokens
  ADD COLUMN IF NOT EXISTS firebase_project_id VARCHAR(100) NULL;

-- notification_templates: creator of manager-made templates.
ALTER TABLE notification_templates
  ADD COLUMN IF NOT EXISTS created_by INT NULL;

-- notification_campaigns: rich content, destinations, announcements, double-submit guard.
ALTER TABLE notification_campaigns
  ADD COLUMN IF NOT EXISTS announcement_type VARCHAR(40) NULL AFTER category,
  ADD COLUMN IF NOT EXISTS content_type ENUM('standard', 'image', 'catalog') NOT NULL DEFAULT 'standard' AFTER announcement_type,
  ADD COLUMN IF NOT EXISTS destination_type VARCHAR(40) NULL AFTER target_screen,
  ADD COLUMN IF NOT EXISTS destination_id VARCHAR(64) NULL AFTER destination_type,
  ADD COLUMN IF NOT EXISTS catalog_product_ids JSON NULL AFTER destination_id,
  ADD COLUMN IF NOT EXISTS media JSON NULL AFTER image_url,
  ADD COLUMN IF NOT EXISTS client_request_id VARCHAR(64) NULL AFTER lock_token;
ALTER TABLE notification_campaigns
  ADD UNIQUE KEY IF NOT EXISTS uq_campaign_client_request (created_by, client_request_id);

-- notification_campaign_recipients: image fallback flag and the 'inbox_only' status
-- (user had no active device). Re-declaring the full enum is a no-op when it already matches.
ALTER TABLE notification_campaign_recipients
  ADD COLUMN IF NOT EXISTS image_fallback TINYINT(1) NOT NULL DEFAULT 0 AFTER devices_accepted;
ALTER TABLE notification_campaign_recipients
  MODIFY COLUMN status ENUM('pending', 'processing', 'sent', 'inbox_only', 'failed', 'skipped', 'cancelled') NOT NULL DEFAULT 'pending';

-- notification_preferences: opt-out model. The code treats "no row" as notifications ON
-- (commit 2346e59d), so new rows default to ON too. Only the column DEFAULT changes; rows
-- that users already saved (including explicit opt-outs = 0) are not touched.
ALTER TABLE notification_preferences
  ALTER COLUMN marketing_enabled SET DEFAULT 1,
  ALTER COLUMN engagement_enabled SET DEFAULT 1;

-- customer.fcm_token: legacy single-token column that login/logout still clear and that
-- app/common/utils/notification.js still reads as a fallback.
ALTER TABLE customer
  ADD COLUMN IF NOT EXISTS fcm_token VARCHAR(255) NULL;
ALTER TABLE customer
  ADD INDEX IF NOT EXISTS idx_fcm_token (fcm_token);

-- ===========================================================================================
-- Verify (read-only): expect 10 tables and 0 rows in the second result
-- ===========================================================================================
SELECT TABLE_NAME AS push_table, TABLE_ROWS AS approx_rows
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('notifications', 'user_push_tokens', 'notification_push_attempts',
                     'notification_preferences', 'notification_templates', 'notification_campaigns',
                     'notification_campaign_recipients', 'notification_campaign_audit_logs',
                     'notification_media', 'notification_open_events')
ORDER BY TABLE_NAME;

SELECT required.t AS table_name, required.c AS missing_column
FROM (
  SELECT 'notifications' t, 'idempotency_key' c
  UNION ALL SELECT 'user_push_tokens', 'firebase_project_id'
  UNION ALL SELECT 'notification_templates', 'created_by'
  UNION ALL SELECT 'notification_campaigns', 'announcement_type'
  UNION ALL SELECT 'notification_campaigns', 'content_type'
  UNION ALL SELECT 'notification_campaigns', 'destination_type'
  UNION ALL SELECT 'notification_campaigns', 'destination_id'
  UNION ALL SELECT 'notification_campaigns', 'catalog_product_ids'
  UNION ALL SELECT 'notification_campaigns', 'media'
  UNION ALL SELECT 'notification_campaigns', 'client_request_id'
  UNION ALL SELECT 'notification_campaign_recipients', 'image_fallback'
  UNION ALL SELECT 'customer', 'fcm_token'
) required
LEFT JOIN information_schema.COLUMNS col
  ON col.TABLE_SCHEMA = DATABASE() AND col.TABLE_NAME = required.t AND col.COLUMN_NAME = required.c
WHERE col.COLUMN_NAME IS NULL;
