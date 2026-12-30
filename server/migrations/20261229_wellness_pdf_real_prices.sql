-- ============================================================================
-- Pratyaya Mental Well-being Centre — Real Session Prices & Descriptions
-- Safe, idempotent MySQL queries for existing `wellness_services` & `wellness_counsellors`
-- Database: rewardplanners_db
-- ============================================================================

INSERT INTO wellness_services (
  service_code, kind, title, short_title, description,
  suitable_for, what_to_expect, online_price, offline_price,
  duration_minutes, sessions_count, validity_weeks, target_audience,
  mode_tags, tags, counsellor_codes, is_featured, sort_order, is_active
) VALUES
  (
    'free-intro-15', 'single', 'Free demo for 15 min', '15-min Demo',
    'Private 15-minute online call with a counsellor (one free session per user).',
    '["Employees trying counselling for the first time","Understanding how confidential sessions work","Picking the right counsellor or care pack"]',
    'A confidential 15-minute online session at zero cost before booking full sessions.',
    0, NULL, 15, 1, NULL, 'all_users_once',
    '["Free · 15 min","Demo session","Online"]',
    '["free","demo","15 min","complimentary"]',
    '["dr-meera","rohan-deshmukh","neha-patwardhan"]', 0, 0, 1
  ),
  (
    'one-on-one', 'single', 'Single Session', 'Single Session',
    'A one-on-one counselling session for individuals who would like a safe, confidential and non-judgmental space to discuss their current concerns. The session helps clients explore their thoughts, emotions and experiences, gain a better understanding of their situation, and identify possible ways forward.',
    '["Managing work-related stress or emotional overwhelm.","Navigating relationships or family concerns.","Coping with difficult emotions or life transitions.","Exploring a concern before deciding on ongoing counselling."]',
    'An initial understanding of the concern, emotional support, and relevant coping strategies or next steps, depending on the client''s needs.',
    1100, 1400, 50, 1, NULL, NULL,
    '["1 session · 50 min","Online · ₹1,100","Offline · ₹1,400"]',
    '["stress","workplace stress","anxiety","burnout","self-esteem","body image","relationship","marital conflicts","lgbtq+","emotional well-being","personal"]',
    '["dr-meera","rohan-deshmukh","neha-patwardhan"]', 1, 1, 1
  ),
  (
    'relationship', 'single', 'Relationship Counselling', 'Relationship',
    'Individual one-on-one counselling for relationship and marital conflicts, family concerns, communication difficulties, and boundaries in a safe, confidential space.',
    '["Navigating relationships or marital conflicts.","Improving healthy communication and boundaries.","Working through family expectations or interpersonal patterns."]',
    'An initial understanding of the relationship concern, emotional support, and relevant coping strategies or next steps, depending on the client''s needs.',
    1100, 1400, 50, 1, NULL, NULL,
    '["1 session · 50 min","Online · ₹1,100","Offline · ₹1,400"]',
    '["relationships","couples","marriage","marital conflicts","family"]',
    '["neha-patwardhan","dr-meera"]', 0, 2, 1
  ),
  (
    'career', 'single', 'Career Counselling', 'Career',
    'Confidential one-on-one guidance for workplace stress, burnout, career transitions, confidence, and adjusting to professional challenges.',
    '["Managing work-related stress or burnout concerns.","Adjusting to workplace or role changes.","Building confidence, boundaries, and clarity at work."]',
    'An initial understanding of your workplace concern, emotional support, and practical coping strategies or next steps tailored to your needs.',
    1100, 1400, 50, 1, NULL, NULL,
    '["1 session · 50 min","Online · ₹1,100","Offline · ₹1,400"]',
    '["career","work","workplace stress","growth","direction","burnout"]',
    '["rohan-deshmukh","dr-meera"]', 0, 3, 1
  ),
  (
    'starter-pack-3', 'package', 'Starter Package', 'Starter Pack',
    'A short-term counselling package for individuals who want to explore a concern beyond a single conversation. Across the sessions, clients can develop a clearer understanding of their emotional experiences, identify recurring thoughts or behavioural patterns, and begin exploring healthier ways to respond to challenging situations.',
    '["Understanding stress triggers and emotional responses.","Adjusting to workplace or personal changes.","Exploring recurring interpersonal difficulties.","Beginning to build emotional awareness and coping skills."]',
    'Initial exploration of the concern, identification of patterns or triggers, and the beginning of a personalised approach to managing the difficulty.',
    3100, 4000, 50, 3, 12, NULL,
    '["3 sessions × 50 min","Online · ₹3,100","Offline · ₹4,000"]',
    '["package","starter","stress","emotional awareness","coping skills","3 sessions"]',
    '["dr-meera","rohan-deshmukh","neha-patwardhan"]', 1, 4, 1
  ),
  (
    'support-pack-5', 'package', 'Support Package', 'Support Pack',
    'A structured counselling package for individuals who would benefit from continued support in understanding and working through personal or professional challenges. The sessions provide space to explore underlying concerns, examine unhelpful thought and behaviour patterns, and practise coping strategies suited to the individual''s needs.',
    '["Ongoing work stress, burnout concerns or difficulty maintaining boundaries.","Anxiety, overthinking or challenges with emotional regulation.","Relationship concerns and communication difficulties.","Self-esteem, confidence and adjustment challenges."]',
    'Continued exploration, personalised coping strategies, reflection on progress, and adjustments to the approach based on the client''s experiences.',
    5200, 6700, 50, 5, 16, NULL,
    '["5 sessions × 50 min","Online · ₹5,200","Offline · ₹6,700"]',
    '["package","support","burnout","anxiety","overthinking","self-esteem","5 sessions"]',
    '["dr-meera","rohan-deshmukh","neha-patwardhan"]', 1, 5, 1
  ),
  (
    'care-for-her', 'package', 'CareForHER Package', 'CareForHER',
    'Designed specifically for female employees — supporting life transition, personal well-being & return to work support.',
    '["Life transitions and personal milestones","Personal well-being and emotional balance","Smooth return-to-work support and boundaries"]',
    '3 confidential 45-minute sessions around life transitions, personal well-being, and return-to-work confidence.',
    3000, 3000, 45, 3, 12, 'female_employees',
    '["Package","For female employees","45 min each"]',
    '["package","careforher","care for her","female","women","life transition","return to work"]',
    '["dr-meera","neha-patwardhan"]', 1, 6, 1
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

-- Ensure any legacy placeholder package from early prototypes is deactivated
UPDATE wellness_services
   SET is_active = 0
 WHERE service_code = 'care-pack-4';

-- Ensure all Pratyaya counsellors support both Online and Offline sessions and match PDF expertise
UPDATE wellness_counsellors
   SET supports_online = 1,
       supports_offline = 1,
       centre_city = 'Pune',
       centre_address = 'Pratyaya Mental Well-being Centre, FC Road, Pune',
       is_active = 1
 WHERE counsellor_code IN ('dr-meera', 'rohan-deshmukh', 'neha-patwardhan');

-- Verify inserted/updated rows
SELECT id, service_code, kind, title, online_price, offline_price, duration_minutes, sessions_count, is_active
  FROM wellness_services
 ORDER BY sort_order ASC, id ASC;
