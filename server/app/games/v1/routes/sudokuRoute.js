const express = require('express');
const router = express.Router();
const SudokuController = require('../controller/sudokuController');

const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const auth = require('../../../common/middlewares/auth');
// Sudoku scores require verified identity even when the shared local auth fallback is enabled.
router.use((req, res, next) => {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
    next();
  } catch {
    res
      .status(401)
      .json({ success: false, message: 'Please sign in again to play.' });
  }
}, auth);
router.use(
  rateLimit({
    windowMs: 60000,
    limit: 120,
    keyGenerator: req => String(req.user.user_id),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message: 'Too many Sudoku requests. Please wait a moment.',
    },
  }),
);
router.post('/hint', SudokuController.hint);
router.post('/start', SudokuController.startGame);
router.post('/complete', SudokuController.completeGame);
router.get('/leaderboard', SudokuController.getLeaderboard);

module.exports = router;
