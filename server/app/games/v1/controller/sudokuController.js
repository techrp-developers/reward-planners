const catalogCache = require("../../../../services/catalogCache");
const { getSudoku } = require('sudoku-gen');
const db = require('../../../../config/database');
const { notifyUser } = require('../../../common/utils/notification');

const points = { easy: 1, medium: 2, hard: 4, expert: 7 };
const fail = (res, status, message) =>
  res.status(status).json({ success: false, message });

exports.startGame = async (req, res) => {
  try {
    const { difficulty = 'easy' } = req.body || {};
    if (typeof difficulty !== 'string' || !Object.hasOwn(points, difficulty))
      return fail(res, 400, 'Invalid difficulty');
    const { puzzle, solution } = getSudoku(difficulty);
    const [result] = await db.execute(
      'INSERT INTO sudoku_games (user_id,difficulty,puzzle,solution) VALUES (?,?,?,?)',
      [req.user.user_id, difficulty, puzzle, solution],
    );
    const board = puzzle
      .match(/.{9}/g)
      .map(row => Array.from(row, v => (v === '-' ? 0 : Number(v))));
    return res.json({ success: true, game_id: result.insertId, board });
  } catch (error) {
    console.error(error.message);
    return fail(res, 500, 'Could not start game');
  }
};

exports.hint = async (req, res) => {
  try {
    const { game_id, index } = req.body || {};
    if (
      !Number.isSafeInteger(game_id) ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= 81
    )
      return fail(res, 400, 'Invalid cell');
    const [[game]] = await db.execute(
      "SELECT solution FROM sudoku_games WHERE game_id=? AND user_id=? AND status <> 'completed'",
      [game_id, req.user.user_id],
    );
    if (!game) return fail(res, 404, 'Game unavailable');
    return res.json({ success: true, digit: Number(game.solution[index]) });
  } catch (error) {
    console.error(error.message);
    return fail(res, 500, 'Hint unavailable');
  }
};

exports.completeGame = async (req, res) => {
  let connection;
  try {
    const { game_id, completion_time, board } = req.body || {};
    const { user_id: userId, name } = req.user;
    if (
      !Number.isSafeInteger(game_id) ||
      !Number.isSafeInteger(completion_time) ||
      completion_time < 1 ||
      completion_time > 2147483647 ||
      !Array.isArray(board) ||
      board.length !== 81 ||
      !board.every(v => Number.isInteger(v) && v >= 1 && v <= 9)
    )
      return fail(res, 400, 'Invalid game submission');
    connection = await db.getConnection();
    await connection.beginTransaction();
    const [[game]] = await connection.execute(
      'SELECT * FROM sudoku_games WHERE game_id=? AND user_id=? FOR UPDATE',
      [game_id, userId],
    );
    if (
      !game ||
      board.join('') !== game.solution ||
      !Object.hasOwn(points, game.difficulty)
    ) {
      await connection.rollback();
      return fail(
        res,
        game ? 422 : 404,
        game ? 'Check your entries and try again.' : 'Game not found',
      );
    }
    if (game.status === 'completed') {
      await connection.rollback();
      return res.json({ success: true, points_earned: game.points_earned });
    }
    const basePoints = points[game.difficulty];
    // Speed Bonus
    let speedBonus = 0;

    if (completion_time < 120) {
      speedBonus = 5;
    } else if (completion_time < 300) {
      speedBonus = 3;
    } else if (completion_time < 600) {
      speedBonus = 2;
    } else {
      speedBonus = 1;
    }

    const totalPoints = basePoints + speedBonus;

    // Update Game
    await connection.execute(
      `UPDATE sudoku_games
       SET completion_time = ?,
           status = 'completed',
           points_earned = ?
       WHERE game_id = ?`,
      [completion_time, totalPoints, game_id],
    );

    await connection.execute(
      `INSERT INTO sudoku_leaderboard
      (
        user_id,
        username
      )
      VALUES (?, ?) ON DUPLICATE KEY UPDATE username = VALUES(username)`,
      [userId, name || 'Player'],
    );

    // Difficulty column update
    let difficultyColumn = `${game.difficulty}_completed`;

    // Update leaderboard
    await connection.execute(
      `UPDATE sudoku_leaderboard
       SET total_points =
            total_points + ?,

           total_games =
            total_games + 1,

           ${difficultyColumn} =
            ${difficultyColumn} + 1

       WHERE user_id = ?`,
      [totalPoints, userId],
    );

    await connection.commit();
    catalogCache.invalidate("leaderboards");
    notifyUser(
      {
        userId,
        module: 'games',
        type: 'sudoku_completed',
        title: 'Sudoku completed',
        message: `You earned ${totalPoints} points for completing a ${game.difficulty} Sudoku.`,
        icon: 'gamepad-2',
        reference_type: 'sudoku_game',
        reference_id: game_id,
        action_url: '/games/sudoku/leaderboard',
        metadata: {
          difficulty: game.difficulty,
          completion_time,
          points_earned: totalPoints,
        },
      },
      'sudoku completed notification',
    );

    return res.json({
      success: true,
      message: 'Game completed',
      points_earned: totalPoints,
    });
  } catch (error) {
    await connection?.rollback();
    console.log(error.message);

    return res.status(500).json({
      success: false,
      message: 'Server error',
    });
  } finally {
    connection?.release();
  }
};

exports.getLeaderboard = async (req, res) => {
  try {
    const leaders = await catalogCache.rows("leaderboards", db,
      `SELECT
        user_id,
        username,
        total_points,
        total_games,
        easy_completed,
        medium_completed,
        hard_completed,
        expert_completed

      FROM sudoku_leaderboard

      ORDER BY total_points DESC, user_id ASC

      LIMIT 10`,
    );

    return res.json({
      success: true,
      leaderboard: leaders,
    });
  } catch (error) {
    console.log(error);

    return res.status(500).json({
      success: false,
      message: 'Server error',
    });
  }
};
