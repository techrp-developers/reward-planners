// Run from server/: npm run migrate:quiz-schedules (safe to run more than once).
// Requires the quiz_questions table.
const db = require('../config/database');

async function exists(table, column) {
  const [[row]] = await db.query(
    'SELECT COUNT(*) AS total FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?',
    [table, column]);
  return row.total > 0;
}

async function main() {
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS quiz_schedules (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      quiz_date DATE NOT NULL,
      start_time TIME NOT NULL DEFAULT '00:00:00',
      status ENUM('draft','published') NOT NULL DEFAULT 'draft',
      created_by INT NULL,
      updated_by INT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY quiz_schedule_date (quiz_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    // schedule_id NULL means the question belongs to the random pool.
    if (!(await exists('quiz_questions', 'schedule_id'))) {
      await db.query(`ALTER TABLE quiz_questions
        ADD COLUMN schedule_id INT UNSIGNED NULL,
        ADD COLUMN position TINYINT UNSIGNED NOT NULL DEFAULT 0,
        ADD KEY quiz_question_schedule (schedule_id, position),
        ADD CONSTRAINT quiz_question_schedule_fk FOREIGN KEY (schedule_id) REFERENCES quiz_schedules (id) ON DELETE CASCADE`);
    }
    console.log('Quiz scheduling tables are ready.');
  } finally { await db.end(); }
}
main().catch(error => { console.error('Quiz schedule migration failed:', error.code || error.message); process.exitCode = 1; });
