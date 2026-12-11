const db = require("../../../config/database");
const { FIRST_LOGIN_REWARD_COINS } = require("../constants/rewards");

class WalletModel {
  // create wallet
  async createWalletOnFirstLogin(userId) {
    const conn = await db.getConnection();

    try {
      await conn.beginTransaction();

      const EXPIRY_MONTHS = parseInt(
        process.env.WALLET_EXPIRY_MONTHS || "3",
        10,
      );

      // check wallet
      const [wallet] = await conn.execute(
        `SELECT wallet_id
         FROM customer_wallet
         WHERE user_id = ?`,
        [userId],
      );

      if (wallet.length > 0) {
        await conn.commit();
        return false;
      }

      // create wallet
      await conn.execute(
        `INSERT INTO customer_wallet
        (user_id, balance)
        VALUES (?, ?)`,
        [userId, FIRST_LOGIN_REWARD_COINS],
      );

      const expiryDate = new Date();
      expiryDate.setMonth(expiryDate.getMonth() + EXPIRY_MONTHS);

      // insert transaction
      await conn.execute(
        `INSERT INTO wallet_transactions
        (user_id, title, description, transaction_type, coins, category, expiry_date)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          "Welcome Bonus",
          "First login reward",
          "credit",
          FIRST_LOGIN_REWARD_COINS,
          "reward",
          expiryDate,
        ],
      );

      await conn.commit();

      return true;
    } catch (err) {
      await conn.rollback();
      // Two simultaneous first logins (e.g. OTP and SSO) both passed the check
      // above; unique_wallet_customer let only one insert win. The reward was
      // granted exactly once, so the loser reports "not awarded" instead of failing.
      if (err?.code === "ER_DUP_ENTRY" && /unique_wallet_customer/.test(err.sqlMessage || "")) return false;
      throw err;
    } finally {
      conn.release();
    }
  }

  // Get wallet
  async getWalletSummary(userId) {
    const [[wallet]] = await db.execute(
      `SELECT balance
     FROM customer_wallet
     WHERE user_id = ?`,
      [userId],
    );

    const [[expiry]] = await db.execute(
      `SELECT 
        COALESCE(SUM(wt.coins), 0) AS expiring_coins,
        MIN(wt.expiry_date) AS expiry_date
     FROM (
       SELECT DATE(MIN(expiry_date)) AS expiry_day
       FROM wallet_transactions
       WHERE user_id = ?
       AND transaction_type = 'credit'
       AND expiry_date IS NOT NULL
       AND expiry_date > NOW()
     ) AS next_expiry
     LEFT JOIN wallet_transactions wt
       ON wt.user_id = ?
      AND wt.transaction_type = 'credit'
      AND DATE(wt.expiry_date) = next_expiry.expiry_day
     GROUP BY next_expiry.expiry_day`,
      [userId, userId],
    );

    const [[earned]] = await db.execute(
      `SELECT COALESCE(SUM(coins), 0) AS total_earned_points
     FROM wallet_transactions
     WHERE user_id = ?
     AND transaction_type = 'credit'`,
      [userId],
    );

    return {
      balance: wallet?.balance ?? 0,
      total_earned_points: earned?.total_earned_points || 0,
      expiring_coins: expiry?.expiring_coins || 0,
      expiry_date: expiry?.expiry_date || null,
    };
  }

  // Get wallet transactions
  async getWalletTransactions(userId, type, page, limit) {
    let condition = "";

    if (type === "credit") {
      condition = "AND transaction_type = 'credit'";
    } else if (type === "debit") {
      condition = "AND transaction_type = 'debit'";
    } else if (type === "expired") {
      condition =
        "AND transaction_type = 'credit' AND expiry_date IS NOT NULL AND expiry_date < NOW()";
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 50));
    const offset = (pageNum - 1) * limitNum;

    const [rows] = await db.execute(
      `SELECT
      transaction_id,
      title,
      description,
      transaction_type,
      coins,
      category,
      created_at,
      expiry_date,
      CASE 
        WHEN expiry_date IS NOT NULL AND expiry_date < NOW()
        THEN 1 ELSE 0 
      END AS is_expired
     FROM wallet_transactions
     WHERE user_id = ?
     ${condition}
     ORDER BY transaction_id DESC
     LIMIT ? OFFSET ?`,

      // MySQL 8 rejects numeric LIMIT/OFFSET bindings from execute(); strings work.
      [userId, String(limitNum), String(offset)],
    );

    return rows;
  }
}

module.exports = new WalletModel();
