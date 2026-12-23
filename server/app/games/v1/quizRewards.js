const { RULES } = require('./quizPolicy');

// Coins for a finished scheduled (competition) round: coinsPerCorrect for each
// correct answer. Paid once per player per scheduled quiz, so replaying the same
// quiz never pays again. Random practice rounds (no schedule) pay nothing.
// A failure here never breaks the round: the credit is rolled back on its own
// and the player simply earns nothing for it.
async function awardQuizCoins(connection, userId, state) {
  const coins = Math.max(0, state.correctCount * RULES.coinsPerCorrect);
  if (!state.scheduleId || coins <= 0) return 0;
  try {
    await connection.query('SAVEPOINT quiz_coins');
    const [claimed] = await connection.execute(
      'INSERT IGNORE INTO quiz_rewards (user_id, schedule_id, coins) VALUES (?, ?, ?)',
      [userId, state.scheduleId, coins]);
    if (!claimed.affectedRows) return 0;
    await connection.execute(
      'INSERT INTO customer_wallet (user_id, balance) VALUES (?, 0) ON DUPLICATE KEY UPDATE user_id = user_id', [userId]);
    await connection.execute('UPDATE customer_wallet SET balance = balance + ? WHERE user_id = ?', [coins, userId]);
    const expiry = new Date();
    expiry.setMonth(expiry.getMonth() + parseInt(process.env.WALLET_EXPIRY_MONTHS || '3', 10));
    await connection.execute(
      `INSERT INTO wallet_transactions (user_id, title, description, transaction_type, coins, balance_after, category, expiry_date, reason_code)
       VALUES (?, 'Coins Credited', 'Quiz Reward', 'credit', ?, NULL, 'quiz', ?, 'ORDER_REWARD')`,
      [userId, coins, expiry]);
    return coins;
  } catch (error) {
    console.error('Quiz coin credit failed:', error.code || error.message);
    await connection.query('ROLLBACK TO SAVEPOINT quiz_coins').catch(() => {});
    return 0;
  }
}

module.exports = { awardQuizCoins };
