// The last step of every employee sign-in (OTP, company SSO, personal Gmail):
// issue the customer session, record login metadata, grant the first-login
// reward once, send the related notifications, and build the login response.
// Keeping this in one place means every flow returns the same body and
// applies the same session and reward behaviour.
const AuthModel = require("../models/authModel");
const WalletModel = require("../models/walletModel");
const { issueCustomerSession } = require("./customerAuthSession");
const { notifyUser } = require("./notification");
const { FIRST_LOGIN_REWARD_COINS } = require("../constants/rewards");
const { accountCreationSuccessMail } = require("../../../services/mailBuilder/accountCreation");
const { rewardCreditMail } = require("../../../services/mailBuilder/firstTimeReward");
const { enqueueWhatsApp } = require("../../../services/whatsapp/waEnqueueService");

const deps = {
  issueCustomerSession,
  updateLoginMeta: (userId, ip) => AuthModel.updateLoginMeta(userId, ip),
  createWalletOnFirstLogin: (userId) => WalletModel.createWalletOnFirstLogin(userId),
  notifyUser,
  rewardCreditMail,
  accountCreationSuccessMail,
  enqueueWhatsApp,
  defer: (fn) => setImmediate(fn),
};

function sendFirstLoginRewardNotifications(userId, employee) {
  deps.notifyUser(
    {
      userId,
      module: "wallet",
      type: "first_login_reward",
      title: "Coins credited",
      message: `You received ${FIRST_LOGIN_REWARD_COINS} reward coins for your first login.`,
      icon: "wallet",
      reference_type: "wallet",
      reference_id: userId,
      action_url: "/wallet",
      metadata: { coins: FIRST_LOGIN_REWARD_COINS },
    },
    "first login reward notification",
  );

  deps.defer(() => {
    if (employee.email) {
      deps
        .rewardCreditMail({ email: employee.email, name: employee.name, coins: FIRST_LOGIN_REWARD_COINS })
        .catch((error) => console.error("First login reward email failed:", error));
    }
    if (employee.phone) {
      deps
        .enqueueWhatsApp({
          eventName: "wallet_credit_first_login",
          ctx: {
            phone: employee.phone,
            company_id: employee.company_id,
            customer_name: employee.name || "User",
            coins: FIRST_LOGIN_REWARD_COINS,
          },
        })
        .catch((error) => console.error("First login reward WhatsApp failed:", error));
    }
  });
}

function sendAccountActivatedNotifications(userId, employee) {
  deps.notifyUser(
    {
      userId,
      module: "common",
      type: "account_activated",
      title: "Account activated",
      message: "Your RewardPlanners account is ready to use.",
      icon: "user-check",
      reference_type: "account",
      reference_id: userId,
      action_url: "/profile",
    },
    "account activation notification",
  );

  if (employee.email) {
    deps.defer(() => {
      deps
        .accountCreationSuccessMail({ name: employee.name, email: employee.email })
        .catch((error) => console.error("Email send failed:", error));
    });
  }
  if (employee.phone) {
    deps.defer(() => {
      deps
        .enqueueWhatsApp({
          eventName: "create_account_notification",
          ctx: {
            phone: employee.phone,
            company_id: employee.company_id ?? null,
            customer_name: employee.name || "User",
          },
        })
        .catch((error) => console.error("WhatsApp enqueue failed:", error));
    });
  }
}

/**
 * @param {object} args
 * @param {number} args.userId    customer.user_id
 * @param {object} args.employee  { name, email, phone, company_id }
 * @param {boolean} [args.created] true when this login created the customer row (OTP activation)
 * @returns {Promise<object>} the login response body (also sets the refresh cookie on res)
 */
async function completeEmployeeLogin({ userId, employee, req, res, created = false }) {
  const tokens = await deps.issueCustomerSession(userId, req, res);
  await deps.updateLoginMeta(userId, req.ip);
  const firstLoginBonus = await deps.createWalletOnFirstLogin(userId);

  if (firstLoginBonus) sendFirstLoginRewardNotifications(userId, employee);
  if (created) sendAccountActivatedNotifications(userId, employee);

  return {
    success: true,
    message: created ? "Account activated and login successful" : "Login successful",
    user: {
      userId,
      name: employee.name,
      email: employee.email,
      phone: employee.phone,
    },
    ...tokens,
    firstLoginReward: {
      awarded: Boolean(firstLoginBonus),
      coins: firstLoginBonus ? FIRST_LOGIN_REWARD_COINS : 0,
    },
  };
}

module.exports = { completeEmployeeLogin, _deps: deps };
