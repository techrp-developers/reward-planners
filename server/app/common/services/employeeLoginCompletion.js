// Shared final step of every employee login (password and SSO): issue the
// standard RP customer session, record login metadata, and grant the
// first-login reward. Callers must have fully authorised the user first.
const AuthModel = require("../models/authModel");
const WalletModel = require("../models/walletModel");
const { issueCustomerSession } = require("../utils/customerAuthSession");
const { notifyUser } = require("../utils/notification");
const { rewardCreditMail } = require("../../../services/mailBuilder/firstTimeReward");
const { enqueueWhatsApp } = require("../../../services/whatsapp/waEnqueueService");
const { FIRST_LOGIN_REWARD_COINS } = require("../constants/rewards");

async function completeEmployeeLogin({ user, employee, req, res }) {
  const { accessToken, refreshToken } = await issueCustomerSession(user.user_id, req, res);

  await AuthModel.updateLoginMeta(user.user_id, req.ip);

  const firstLoginBonus = await WalletModel.createWalletOnFirstLogin(user.user_id);

  if (firstLoginBonus) {
    notifyUser(
      {
        userId: user.user_id,
        module: "wallet",
        type: "first_login_reward",
        title: "Coins credited",
        message: `You received ${FIRST_LOGIN_REWARD_COINS} reward coins for your first login.`,
        icon: "wallet",
        reference_type: "wallet",
        reference_id: user.user_id,
        action_url: "/wallet",
        metadata: { coins: FIRST_LOGIN_REWARD_COINS },
      },
      "first login reward notification",
    );

    setImmediate(() => {
      rewardCreditMail({
        email: user.email,
        name: user.name,
        coins: FIRST_LOGIN_REWARD_COINS,
      }).catch((err) => {
        console.error("First login reward email failed:", err);
      });

      enqueueWhatsApp({
        eventName: "wallet_credit_first_login",
        ctx: {
          phone: employee.phone,
          company_id: employee.company_id,
          customer_name: employee.name || "User",
          coins: FIRST_LOGIN_REWARD_COINS,
        },
      }).catch((err) => {
        console.error("First login reward WhatsApp failed:", err);
      });
    });
  }

  return {
    success: true,
    accessToken,
    refreshToken,
    firstLoginReward: {
      awarded: firstLoginBonus,
      coins: firstLoginBonus ? FIRST_LOGIN_REWARD_COINS : 0,
    },
  };
}

module.exports = { completeEmployeeLogin };
