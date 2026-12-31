CREATE TABLE IF NOT EXISTS essential_whatsapp_settings (
  vertical_code VARCHAR(64) PRIMARY KEY,
  settings JSON NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Keep existing dashboard settings when this migration is run again.
INSERT INTO essential_whatsapp_settings (vertical_code, settings)
VALUES (
  'CLEAN_RESTORATION',
  JSON_OBJECT(
    'admins', '',
    'rules', JSON_ARRAY(JSON_OBJECT(
      'provider', '',
      'type', '',
      'category', '',
      'phone', '8805714266',
      'mode', 'auto',
      'template', 'cr_provider_new_lead'
    ))
  )
)
ON DUPLICATE KEY UPDATE vertical_code = vertical_code;
