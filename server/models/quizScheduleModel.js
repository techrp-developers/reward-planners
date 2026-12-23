const db = require("../config/database");

const parseJSON = (value) => (typeof value === "string" ? JSON.parse(value) : value);

// One entry per scheduled date in [from, to), each with its ordered questions.
exports.list = async (from, to) => {
  const [rows] = await db.execute(
    `SELECT s.quiz_date, s.start_time, s.status, s.updated_at,
            q.question, q.options, q.correct_index
       FROM quiz_schedules s
       LEFT JOIN quiz_questions q ON q.schedule_id = s.id
      WHERE s.quiz_date >= ? AND s.quiz_date < ?
      ORDER BY s.quiz_date, q.position`,
    [from, to],
  );
  const days = new Map();
  for (const row of rows) {
    if (!days.has(row.quiz_date)) {
      days.set(row.quiz_date, {
        quiz_date: row.quiz_date,
        start_time: String(row.start_time).slice(0, 5),
        status: row.status,
        updated_at: row.updated_at,
        questions: [],
      });
    }
    if (row.question !== null) {
      days.get(row.quiz_date).questions.push({
        question: row.question,
        options: parseJSON(row.options),
        correct_index: row.correct_index,
      });
    }
  }
  return [...days.values()];
};

// Rounds already in progress keep their own copy of the questions, so
// replacing the rows here never changes a quiz someone is playing.
exports.save = async ({ date, startTime, status, questions, userId }) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    // LAST_INSERT_ID(id) returns the existing row's id on update, and the upsert
    // locks that row so two saves of the same date run one after the other.
    const [result] = await connection.execute(
      `INSERT INTO quiz_schedules (quiz_date, start_time, status, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id), start_time = VALUES(start_time),
         status = VALUES(status), updated_by = VALUES(updated_by), updated_at = CURRENT_TIMESTAMP`,
      [date, startTime, status, userId, userId],
    );
    const scheduleId = result.insertId;
    await connection.execute("DELETE FROM quiz_questions WHERE schedule_id = ?", [scheduleId]);
    for (const [position, item] of questions.entries()) {
      await connection.execute(
        `INSERT INTO quiz_questions (question, options, correct_index, schedule_id, position)
         VALUES (?, ?, ?, ?, ?)`,
        [item.question, JSON.stringify(item.options), item.correctIndex, scheduleId, position],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

// The foreign key removes the date's questions with it.
exports.remove = async (date) => {
  const [result] = await db.execute("DELETE FROM quiz_schedules WHERE quiz_date = ?", [date]);
  return result.affectedRows > 0;
};

// Every draft and scheduled quiz from `from` onwards, whatever the month.
exports.listUpcoming = async (from) => {
  const [rows] = await db.execute(
    `SELECT s.quiz_date, s.start_time, s.status, COUNT(q.id) AS question_count
       FROM quiz_schedules s
       LEFT JOIN quiz_questions q ON q.schedule_id = s.id
      WHERE s.quiz_date >= ?
      GROUP BY s.id
      ORDER BY s.quiz_date`,
    [from],
  );
  return rows.map((row) => ({
    quiz_date: row.quiz_date,
    start_time: String(row.start_time).slice(0, 5),
    status: row.status,
    question_count: Number(row.question_count),
  }));
};

exports.find = async (date) => {
  const [rows] = await db.execute(
    "SELECT quiz_date, start_time, status FROM quiz_schedules WHERE quiz_date = ?",
    [date],
  );
  return rows[0] || null;
};

// Questions follow the schedule row, so only the date changes. The unique
// date key makes a taken date fail with ER_DUP_ENTRY instead of overwriting.
exports.move = async (from, to, userId) => {
  const [result] = await db.execute(
    "UPDATE quiz_schedules SET quiz_date = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE quiz_date = ?",
    [to, userId, from],
  );
  return result.affectedRows > 0;
};
