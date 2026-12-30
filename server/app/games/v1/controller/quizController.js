const catalogCache = require("../../../../services/catalogCache");
const { randomUUID } = require('crypto');
const db = require('../../../../config/database');
const policy = require('../quizPolicy');
const { liveQuestions, istNow } = require('../quizSchedule');
const { awardQuizCoins } = require('../quizRewards');
const parseJSON = value => typeof value === 'string' ? JSON.parse(value) : value;

function completedToday(state, player, now) {
  if (state?.status !== 'completed') return false;
  // Older completed sessions predate the explicit completion date.
  const date = state.completedOn ?? istNow(Number(player.updated_ms ?? state.deadline)).date;
  return date === istNow(now).date;
}

// Lock one player row for every mutation: concurrent requests cannot double-score
// answers, restart a timer, or finish the same round twice.
async function mutate(req, res, operation) {
  let connection;
  try {
    connection = await db.getConnection();
    await connection.beginTransaction();
    const userId = req.user.user_id;
    await connection.execute('INSERT INTO quiz_players (user_id) VALUES (?) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)', [userId]);
    const [[player]] = await connection.execute('SELECT *, UNIX_TIMESTAMP(updated_at) * 1000 AS updated_ms FROM quiz_players WHERE user_id = ? FOR UPDATE', [userId]);
    let state = parseJSON(player.state);
    const wasCompleted = state?.status === 'completed';
    const now = Date.now();
    if (operation === 'start') {
      if (completedToday(state, player, now)) {
        await connection.commit();
        return res.json({ success: true, data: policy.publicState(state, now) });
      }
      const live = await liveQuestions(connection, now);
      const scheduleId = live[0]?.schedule_id ?? null;
      // An unfinished round is resumed, unless a scheduled quiz it does not belong to has gone live.
      const replaced = scheduleId !== null && state?.scheduleId !== scheduleId;
      if (!state || state.status === 'completed' || replaced) {
        let rows = live;
        if (!rows.length) {
          // Scheduled questions stay out of the random pool so they are never seen early.
          [rows] = await connection.query(
            'SELECT id, question, options, correct_index FROM quiz_questions WHERE active = 1 AND schedule_id IS NULL ORDER BY RAND() LIMIT 5');
        }
        if (rows.length < policy.RULES.questionCount) {
          const error = new Error('Not enough quiz questions are available yet.');
          error.status = 503;
          throw error;
        }
        state = {
          id: randomUUID(), scheduleId, status: 'playing', index: 0, score: 0, correctCount: 0, wrongCount: 0,
          attempts: [], selected: null, feedback: null,
          deadline: now + policy.RULES.secondsPerQuestion * 1000,
          questions: rows.map(row => ({ id: row.id, question: row.question, options: parseJSON(row.options), correctIndex: row.correct_index })),
        };
      }
    } else {
      if (!state || state.id !== req.params.id) {
        const error = new Error('Quiz session not found. Return to the leaderboard to start.');
        error.status = 404;
        throw error;
      }
      // A repeated request for an older question returns the latest state.
      if (operation !== 'get' && req.body.index === state.index) {
        if (operation === 'answer') policy.answer(state, req.body.option, now);
        if (operation === 'next') policy.next(state, now);
      }
    }
    policy.expire(state, now);
    const finished = !wasCompleted && state.status === 'completed';
    if (finished) {
      state.completedOn = istNow(now).date;
      state.coinsEarned = await awardQuizCoins(connection, userId, state);
    }
    await connection.execute(
      `UPDATE quiz_players SET state = ?, best_score = CASE WHEN ? THEN GREATEST(COALESCE(best_score, ?), ?) ELSE best_score END,
       total_games = total_games + ? WHERE user_id = ?`,
      [JSON.stringify(state), finished ? 1 : 0, state.score, state.score, finished ? 1 : 0, userId],
    );
    await connection.commit();
    if (finished) catalogCache.invalidate("leaderboards");
    res.json({ success: true, data: policy.publicState(state, now) });
  } catch (error) {
    if (connection) await connection.rollback();
    if (!error.status) console.error('Quiz request failed:', error.code || error.message);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Quiz is unavailable. Please try again.' });
  } finally {
    if (connection) connection.release();
  }
}

exports.start = (req, res) => mutate(req, res, 'start');
exports.get = (req, res) => mutate(req, res, 'get');
exports.answer = (req, res) => mutate(req, res, 'answer');
exports.next = (req, res) => mutate(req, res, 'next');
exports.leaderboard = async (req, res) => {
  try {
    const rows = await catalogCache.rows("leaderboards", db, `SELECT p.user_id, c.name, p.best_score AS score, p.total_games
      FROM quiz_players p JOIN customer c ON c.user_id = p.user_id
      WHERE p.best_score IS NOT NULL AND c.status = 1 ORDER BY p.best_score DESC, p.user_id ASC LIMIT 10`);
    const [[player]] = await db.execute(
      'SELECT state, UNIX_TIMESTAMP(updated_at) * 1000 AS updated_ms FROM quiz_players WHERE user_id = ?',
      [req.user.user_id],
    );
    const playedToday = completedToday(parseJSON(player?.state), player, Date.now());
    res.json({ success: true, data: { players: rows, rules: policy.RULES, playedToday } });
  } catch (error) {
    console.error('Quiz leaderboard failed:', error.code || error.message);
    res.status(500).json({ success: false, message: 'Leaderboard is unavailable. Please try again.' });
  }
};
