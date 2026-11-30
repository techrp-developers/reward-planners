const { RULES } = require('./quizPolicy');

// Quiz dates and start times are always India time, whatever timezone the
// server or database is running in.
function istNow(now = Date.now()) {
  const value = new Date(now + 330 * 60000).toISOString();
  return { date: value.slice(0, 10), time: value.slice(11, 19) };
}

// Questions of the quiz that is live right now, in the order the manager set.
// Empty when nothing is scheduled, still a draft, or not yet started.
async function liveQuestions(connection, now) {
  const { date, time } = istNow(now);
  const [rows] = await connection.execute(
    `SELECT s.id AS schedule_id, q.id, q.question, q.options, q.correct_index
       FROM quiz_schedules s JOIN quiz_questions q ON q.schedule_id = s.id
      WHERE s.quiz_date = ? AND s.status = 'published' AND s.start_time <= ? AND q.active = 1
      ORDER BY q.position`,
    [date, time],
  );
  return rows.length === RULES.questionCount ? rows : [];
}

module.exports = { istNow, liveQuestions };
