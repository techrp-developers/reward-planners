-- ============================================================================
-- RewardPlanners x Pratyaya Wellbeing — Simple Wellness MySQL Schema & Seed
-- Compatible with MariaDB 10.4+ and MySQL 5.7+ / 8.0+ (rewardplanners_db)
-- ============================================================================

-- 1. Daily Wellness Quotes (WellnessHomeScreen top thought card)
CREATE TABLE IF NOT EXISTS wellness_quotes (
  id INT NOT NULL AUTO_INCREMENT,
  quote_key VARCHAR(64) NOT NULL,
  eyebrow VARCHAR(80) NOT NULL DEFAULT 'DAILY WELLNESS THOUGHT',
  quote_text TEXT NOT NULL,
  reflection_tip VARCHAR(160) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_quote_key (quote_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. "What's on your mind?" Topics
CREATE TABLE IF NOT EXISTS wellness_topics (
  id INT NOT NULL AUTO_INCREMENT,
  topic_key VARCHAR(40) NOT NULL,
  label VARCHAR(80) NOT NULL,
  subtitle VARCHAR(100) NULL,
  concern_query VARCHAR(80) NOT NULL,
  default_service_code VARCHAR(64) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_topic_key (topic_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Mood Check-in Options
CREATE TABLE IF NOT EXISTS wellness_moods (
  id INT NOT NULL AUTO_INCREMENT,
  mood_key VARCHAR(32) NOT NULL,
  label VARCHAR(40) NOT NULL,
  nudge_text VARCHAR(255) NOT NULL,
  suggested_service_code VARCHAR(64) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_mood_key (mood_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Wellness Services & Packages (Single sessions, Starter Pack, Support Pack, CareForHER)
CREATE TABLE IF NOT EXISTS wellness_services (
  id INT NOT NULL AUTO_INCREMENT,
  service_code VARCHAR(64) NOT NULL,
  kind ENUM('single', 'package') NOT NULL,
  title VARCHAR(120) NOT NULL,
  short_title VARCHAR(60) NOT NULL,
  description TEXT NOT NULL,
  suitable_for LONGTEXT NULL,
  what_to_expect TEXT NULL,
  online_price INT NOT NULL,
  offline_price INT NULL,
  duration_minutes INT NOT NULL DEFAULT 50,
  sessions_count INT NOT NULL DEFAULT 1,
  validity_weeks INT NULL,
  target_audience VARCHAR(64) NULL,
  mode_tags LONGTEXT NULL,
  tags LONGTEXT NULL,
  counsellor_codes LONGTEXT NULL,
  is_featured TINYINT(1) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_service_code (service_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Counsellors Directory
CREATE TABLE IF NOT EXISTS wellness_counsellors (
  id INT NOT NULL AUTO_INCREMENT,
  counsellor_code VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  initials VARCHAR(8) NOT NULL,
  qualification VARCHAR(150) NOT NULL,
  experience_years INT NOT NULL DEFAULT 1,
  languages LONGTEXT NOT NULL,
  specialties LONGTEXT NOT NULL,
  partner_name VARCHAR(100) NOT NULL DEFAULT 'Pratyaya Wellbeing',
  supports_online TINYINT(1) NOT NULL DEFAULT 1,
  supports_offline TINYINT(1) NOT NULL DEFAULT 0,
  centre_city VARCHAR(80) NULL,
  centre_address VARCHAR(255) NULL,
  time_slots LONGTEXT NOT NULL,
  accent_color VARCHAR(16) NOT NULL DEFAULT '#1F2937',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_counsellor_code (counsellor_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Helplines (112, Tele-MANAS, MPower Minds, AASRA)
CREATE TABLE IF NOT EXISTS wellness_helplines (
  id INT NOT NULL AUTO_INCREMENT,
  helpline_key VARCHAR(40) NOT NULL,
  label VARCHAR(120) NOT NULL,
  subtitle VARCHAR(180) NULL,
  phone_display VARCHAR(40) NOT NULL,
  phone_dial VARCHAR(40) NOT NULL,
  kind ENUM('emergency', 'primary', 'partner') NOT NULL DEFAULT 'partner',
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_helpline_key (helpline_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Confidential Wellness Enquiries
CREATE TABLE IF NOT EXISTS wellness_enquiries (
  id INT NOT NULL AUTO_INCREMENT,
  enquiry_code VARCHAR(32) NULL,
  user_id INT NULL,
  company_id INT NULL,
  full_name VARCHAR(120) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  email VARCHAR(160) NOT NULL,
  location VARCHAR(120) NULL,
  topic VARCHAR(180) NOT NULL,
  status ENUM('new', 'in_review', 'resolved') NOT NULL DEFAULT 'new',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_enquiry_code (enquiry_code),
  KEY idx_wellness_enq_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Wellness Bookings
CREATE TABLE IF NOT EXISTS wellness_bookings (
  id INT NOT NULL AUTO_INCREMENT,
  booking_code VARCHAR(32) NULL,
  user_id INT NOT NULL,
  company_id INT NULL,
  service_id INT NOT NULL,
  counsellor_id INT NOT NULL,
  mode ENUM('online', 'in_person') NOT NULL DEFAULT 'online',
  session_date DATE NOT NULL,
  time_slot VARCHAR(10) NOT NULL,
  active_slot_key VARCHAR(32) NULL,
  duration_minutes INT NOT NULL DEFAULT 50,
  sessions_count INT NOT NULL DEFAULT 1,
  session_fee INT NOT NULL,
  points_used INT NOT NULL DEFAULT 0,
  amount_paid INT NOT NULL DEFAULT 0,
  payment_method_label VARCHAR(80) NOT NULL,
  payment_status ENUM('pending', 'paid', 'refunded', 'partially_refunded', 'failed') NOT NULL DEFAULT 'paid',
  razorpay_order_id VARCHAR(80) NULL,
  razorpay_payment_id VARCHAR(80) NULL,
  meeting_url VARCHAR(255) NULL,
  calendar_added TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('upcoming', 'completed', 'cancelled') NOT NULL DEFAULT 'upcoming',
  cancelled_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_booking_code (booking_code),
  UNIQUE KEY uq_wellness_active_slot (counsellor_id, active_slot_key),
  KEY idx_wellness_booking_user (user_id, status, session_date),
  CONSTRAINT fk_wb_service FOREIGN KEY (service_id) REFERENCES wellness_services(id),
  CONSTRAINT fk_wb_counsellor FOREIGN KEY (counsellor_id) REFERENCES wellness_counsellors(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Refunds Ledger (12-hour cancellation policy)
CREATE TABLE IF NOT EXISTS wellness_refunds (
  id INT NOT NULL AUTO_INCREMENT,
  refund_code VARCHAR(32) NULL,
  booking_id INT NOT NULL,
  user_id INT NOT NULL,
  refund_amount INT NOT NULL DEFAULT 0,
  points_restored INT NOT NULL DEFAULT 0,
  expected_timeline VARCHAR(120) NOT NULL DEFAULT '5–7 working days to original payment method',
  reason VARCHAR(255) NOT NULL,
  status ENUM('In progress', 'Refunded') NOT NULL DEFAULT 'In progress',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_refund_code (refund_code),
  KEY idx_wellness_refund_user (user_id, created_at),
  CONSTRAINT fk_wr_booking FOREIGN KEY (booking_id) REFERENCES wellness_bookings(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Confidential Complaints (WellnessHelpScreen)
CREATE TABLE IF NOT EXISTS wellness_complaints (
  id INT NOT NULL AUTO_INCREMENT,
  complaint_code VARCHAR(32) NULL,
  user_id INT NOT NULL,
  booking_code VARCHAR(32) NULL,
  category VARCHAR(100) NOT NULL,
  details TEXT NOT NULL,
  status ENUM('open', 'reviewing', 'resolved') NOT NULL DEFAULT 'open',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_wellness_complaint_code (complaint_code),
  KEY idx_wellness_complaint_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- SEED DATA (Safe & idempotent)
-- ============================================================================

INSERT INTO wellness_quotes (quote_key, eyebrow, quote_text, reflection_tip, sort_order) VALUES
  ('quote-pause', 'DAILY WELLNESS THOUGHT', 'Taking a moment to pause is not falling behind — it is how you stay grounded for what truly matters.', 'Mindful pause · Take three slow breaths', 1),
  ('quote-checkin', 'GOOD THOUGHT FOR TODAY', 'Your mind deserves the same gentle care and check-ins you give to everything else in your day.', 'Self-care · Check in with how you feel', 2),
  ('quote-clarity', 'WELLBEING REFLECTION', 'Clarity rarely comes from rushing. Slow down, soften your shoulders, and give yourself room to think.', 'Calm focus · One step at a time', 3),
  ('quote-support', 'GOOD THOUGHT FOR TODAY', 'Asking for support is a quiet form of strength. You never have to carry everything alone.', 'Safe, confidential support', 4),
  ('quote-rest', 'DAILY MINDFULNESS', 'Small moments of rest compound into steady resilience, one peaceful boundary at a time.', 'Balance · Protect a quiet five minutes', 5),
  ('quote-gentle', 'GOOD THOUGHT FOR TODAY', 'Progress on your wellbeing is measured in gentler mornings and honest pauses, not perfect days.', 'Kindness · Be patient with yourself', 6)
ON DUPLICATE KEY UPDATE
  eyebrow = VALUES(eyebrow),
  quote_text = VALUES(quote_text),
  reflection_tip = VALUES(reflection_tip),
  sort_order = VALUES(sort_order),
  is_active = 1;

INSERT INTO wellness_topics (topic_key, label, subtitle, concern_query, default_service_code, sort_order) VALUES
  ('work-stress', 'Work stress', 'Load & balance', 'Stress', 'one-on-one', 1),
  ('anxiety', 'Anxiety', 'Calm & breath', 'Anxiety', 'one-on-one', 2),
  ('sleep', 'Sleep & rest', 'Fatigue & rhythm', 'Sleep', 'one-on-one', 3),
  ('burnout', 'Burnout', 'Energy & reset', 'Burnout', 'one-on-one', 4),
  ('relationships', 'Relationships', 'Bonds & family', 'Couples', 'relationship', 5),
  ('career', 'Career', 'Growth & clarity', 'Career', 'career', 6)
ON DUPLICATE KEY UPDATE
  label = VALUES(label),
  subtitle = VALUES(subtitle),
  concern_query = VALUES(concern_query),
  default_service_code = VALUES(default_service_code),
  sort_order = VALUES(sort_order),
  is_active = 1;

INSERT INTO wellness_moods (mood_key, label, nudge_text, suggested_service_code, sort_order) VALUES
  ('calm', 'Calm', 'Glad today feels steady. A 1-minute breath helps keep this clarity.', NULL, 1),
  ('balanced', 'Okay', 'Steady days are great for gentle check-ins and protecting quiet breaks.', NULL, 2),
  ('stressed', 'Stressed', 'Unloading work pressure with a counsellor can bring quick relief.', 'one-on-one', 3),
  ('tired', 'Tired', 'Rest matters. Consider talking through sleep or burnout patterns.', 'one-on-one', 4),
  ('low', 'Low', 'You do not have to carry a heavy day alone. Private support is ready.', 'one-on-one', 5)
ON DUPLICATE KEY UPDATE
  label = VALUES(label),
  nudge_text = VALUES(nudge_text),
  suggested_service_code = VALUES(suggested_service_code),
  sort_order = VALUES(sort_order),
  is_active = 1;

INSERT INTO wellness_services (
  service_code, kind, title, short_title, description,
  suitable_for, what_to_expect, online_price, offline_price,
  duration_minutes, sessions_count, validity_weeks, target_audience,
  mode_tags, tags, counsellor_codes, is_featured, sort_order
) VALUES
  (
    'free-intro-15', 'single', 'Free demo for 15 min', '15-min Demo',
    'Private 15-minute online call with a counsellor (one free session per user).',
    '["Employees trying counselling for the first time","Understanding how confidential sessions work","Picking the right counsellor or care pack"]',
    'A confidential 15-minute online session at zero cost before booking full sessions.',
    0, NULL, 15, 1, NULL, 'all_users_once',
    '["Free · 15 min","Demo session","Online"]',
    '["free","demo","15 min","complimentary"]',
    '["dr-meera","rohan-deshmukh","neha-patwardhan"]', 0, 0
  ),
  (
    'one-on-one', 'single', 'Single Session', 'Single Session',
    'A one-on-one counselling session for individuals who would like a safe, confidential and non-judgmental space to discuss their current concerns. The session helps clients explore their thoughts, emotions and experiences, gain a better understanding of their situation, and identify possible ways forward.',
    '["Managing work-related stress or emotional overwhelm.","Navigating relationships or family concerns.","Coping with difficult emotions or life transitions.","Exploring a concern before deciding on ongoing counselling."]',
    'An initial understanding of the concern, emotional support, and relevant coping strategies or next steps, depending on the client''s needs.',
    1100, 1400, 50, 1, NULL, NULL,
    '["1 session · 50 min","Online · ₹1,100","Offline · ₹1,400"]',
    '["stress","workplace stress","anxiety","burnout","self-esteem","body image","relationship","marital conflicts","lgbtq+","emotional well-being","personal"]',
    '["dr-meera","rohan-deshmukh","neha-patwardhan"]', 1, 1
  ),
  (
    'relationship', 'single', 'Relationship Counselling', 'Relationship',
    'Individual one-on-one counselling for relationship and marital conflicts, family concerns, communication difficulties, and boundaries in a safe, confidential space.',
    '["Navigating relationships or marital conflicts.","Improving healthy communication and boundaries.","Working through family expectations or interpersonal patterns."]',
    'An initial understanding of the relationship concern, emotional support, and relevant coping strategies or next steps, depending on the client''s needs.',
    1100, 1400, 50, 1, NULL, NULL,
    '["1 session · 50 min","Online · ₹1,100","Offline · ₹1,400"]',
    '["relationships","couples","marriage","marital conflicts","family"]',
    '["neha-patwardhan","dr-meera"]', 0, 2
  ),
  (
    'career', 'single', 'Career Counselling', 'Career',
    'Confidential one-on-one guidance for workplace stress, burnout, career transitions, confidence, and adjusting to professional challenges.',
    '["Managing work-related stress or burnout concerns.","Adjusting to workplace or role changes.","Building confidence, boundaries, and clarity at work."]',
    'An initial understanding of your workplace concern, emotional support, and practical coping strategies or next steps tailored to your needs.',
    1100, 1400, 50, 1, NULL, NULL,
    '["1 session · 50 min","Online · ₹1,100","Offline · ₹1,400"]',
    '["career","work","workplace stress","growth","direction","burnout"]',
    '["rohan-deshmukh","dr-meera"]', 0, 3
  ),
  (
    'starter-pack-3', 'package', 'Starter Package', 'Starter Pack',
    'A short-term counselling package for individuals who want to explore a concern beyond a single conversation. Across the sessions, clients can develop a clearer understanding of their emotional experiences, identify recurring thoughts or behavioural patterns, and begin exploring healthier ways to respond to challenging situations.',
    '["Understanding stress triggers and emotional responses.","Adjusting to workplace or personal changes.","Exploring recurring interpersonal difficulties.","Beginning to build emotional awareness and coping skills."]',
    'Initial exploration of the concern, identification of patterns or triggers, and the beginning of a personalised approach to managing the difficulty.',
    3100, 4000, 50, 3, 12, NULL,
    '["3 sessions × 50 min","Online · ₹3,100","Offline · ₹4,000"]',
    '["package","starter","stress","emotional awareness","coping skills","3 sessions"]',
    '["dr-meera","rohan-deshmukh","neha-patwardhan"]', 1, 4
  ),
  (
    'support-pack-5', 'package', 'Support Package', 'Support Pack',
    'A structured counselling package for individuals who would benefit from continued support in understanding and working through personal or professional challenges. The sessions provide space to explore underlying concerns, examine unhelpful thought and behaviour patterns, and practise coping strategies suited to the individual''s needs.',
    '["Ongoing work stress, burnout concerns or difficulty maintaining boundaries.","Anxiety, overthinking or challenges with emotional regulation.","Relationship concerns and communication difficulties.","Self-esteem, confidence and adjustment challenges."]',
    'Continued exploration, personalised coping strategies, reflection on progress, and adjustments to the approach based on the client''s experiences.',
    5200, 6700, 50, 5, 16, NULL,
    '["5 sessions × 50 min","Online · ₹5,200","Offline · ₹6,700"]',
    '["package","support","burnout","anxiety","overthinking","self-esteem","5 sessions"]',
    '["dr-meera","rohan-deshmukh","neha-patwardhan"]', 1, 5
  ),
  (
    'care-for-her', 'package', 'CareForHER Package', 'CareForHER',
    'Designed specifically for female employees — supporting life transition, personal well-being & return to work support.',
    '["Life transitions and personal milestones","Personal well-being and emotional balance","Smooth return-to-work support and boundaries"]',
    '3 confidential 45-minute sessions around life transitions, personal well-being, and return-to-work confidence.',
    3000, 3000, 45, 3, 12, 'female_employees',
    '["Package","For female employees","45 min each"]',
    '["package","careforher","care for her","female","women","life transition","return to work"]',
    '["dr-meera","neha-patwardhan"]', 1, 6
  )
ON DUPLICATE KEY UPDATE
  kind = VALUES(kind),
  title = VALUES(title),
  short_title = VALUES(short_title),
  description = VALUES(description),
  suitable_for = VALUES(suitable_for),
  what_to_expect = VALUES(what_to_expect),
  online_price = VALUES(online_price),
  offline_price = VALUES(offline_price),
  duration_minutes = VALUES(duration_minutes),
  sessions_count = VALUES(sessions_count),
  validity_weeks = VALUES(validity_weeks),
  target_audience = VALUES(target_audience),
  mode_tags = VALUES(mode_tags),
  tags = VALUES(tags),
  counsellor_codes = VALUES(counsellor_codes),
  is_featured = VALUES(is_featured),
  sort_order = VALUES(sort_order),
  is_active = 1;

INSERT INTO wellness_counsellors (
  counsellor_code, name, initials, qualification, experience_years,
  languages, specialties, partner_name, supports_online, supports_offline,
  centre_city, centre_address, time_slots, accent_color
) VALUES
  (
    'dr-meera', 'Dr. Meera Kulkarni', 'MK', 'M.Phil Clinical Psychology', 8,
    '["English","Hindi","Marathi"]',
    '["Stress & burnout","Anxiety","Personal wellbeing","LGBTQ+ affirmative care"]',
    'Pratyaya Wellbeing', 1, 1, 'Pune', 'Pratyaya Mental Well-being Centre, FC Road, Pune',
    '["10:00","11:30","13:00","15:00","17:30","19:00"]', '#1F2937'
  ),
  (
    'rohan-deshmukh', 'Rohan Deshmukh', 'RD', 'MA Counselling Psychology', 6,
    '["English","Hindi","Marathi"]',
    '["Work stress","Career transitions","Burnout recovery"]',
    'Pratyaya Wellbeing', 1, 1, 'Pune', 'Pratyaya Mental Well-being Centre, FC Road, Pune',
    '["10:00","11:30","13:00","15:00","17:30","19:00"]', '#374151'
  ),
  (
    'neha-patwardhan', 'Neha Patwardhan', 'NP', 'M.Sc Marriage & Family Therapy', 9,
    '["English","Hindi","Marathi"]',
    '["Couples therapy","Family dynamics","Life transitions","Return-to-work support"]',
    'Pratyaya Wellbeing', 1, 1, 'Pune', 'Pratyaya Mental Well-being Centre, FC Road, Pune',
    '["10:00","11:30","13:00","15:00","17:30","19:00"]', '#4B5563'
  )
ON DUPLICATE KEY UPDATE
  name = VALUES(name),
  qualification = VALUES(qualification),
  experience_years = VALUES(experience_years),
  languages = VALUES(languages),
  specialties = VALUES(specialties),
  supports_online = VALUES(supports_online),
  supports_offline = VALUES(supports_offline),
  centre_city = VALUES(centre_city),
  centre_address = VALUES(centre_address),
  time_slots = VALUES(time_slots),
  is_active = 1;

INSERT INTO wellness_helplines (helpline_key, label, subtitle, phone_display, phone_dial, kind, sort_order) VALUES
  ('emergency-112', 'Emergency', 'Immediate crisis & emergency response', 'Call 112', '112', 'emergency', 1),
  ('tele-manas', 'Tele-MANAS mental health line', '24×7 Govt. of India mental health support', '14416', '14416', 'primary', 2),
  ('mpower-minds', 'MPower Minds', '24×7 mental health support line', '1800-120-820050', '1800120820050', 'partner', 3),
  ('aasra', 'AASRA', '24×7 crisis & emotional support helpline', '02227546669', '02227546669', 'partner', 4)
ON DUPLICATE KEY UPDATE
  label = VALUES(label),
  subtitle = VALUES(subtitle),
  phone_display = VALUES(phone_display),
  phone_dial = VALUES(phone_dial),
  kind = VALUES(kind),
  sort_order = VALUES(sort_order),
  is_active = 1;
