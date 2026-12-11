// The shared last step of OTP, company SSO and personal Gmail sign-in.
// Every outbound channel (push, email, WhatsApp) is replaced; nothing is sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRes, stubDatabase } = require("./helpers/ssoFakes");

stubDatabase();
const completion = require("../app/common/utils/employeeLoginCompletion");
const { FIRST_LOGIN_REWARD_COINS } = require("../app/common/constants/rewards");

function install(t, { wallet }) {
  const sent = { notify: [], mail: [], whatsapp: [], activation: [], sessions: 0, meta: [] };
  const original = { ...completion._deps };
  Object.assign(completion._deps, {
    issueCustomerSession: async (userId, req, res) => {
      sent.sessions += 1;
      res.cookie("rp_customer_refresh", "r", { path: "/v1/auth" });
      return { accessToken: `access-${userId}`, refreshToken: "refresh" };
    },
    updateLoginMeta: async (userId, ip) => sent.meta.push([userId, ip]),
    createWalletOnFirstLogin: wallet,
    notifyUser: (payload) => sent.notify.push(payload.type),
    rewardCreditMail: async (args) => sent.mail.push(args),
    accountCreationSuccessMail: async (args) => sent.activation.push(args),
    enqueueWhatsApp: async (args) => sent.whatsapp.push(args.eventName),
    defer: (fn) => fn(),
  });
  t.after(() => Object.assign(completion._deps, original));
  return sent;
}

const employee = { name: "Asha", email: "asha@acme.test", phone: "9000000001", company_id: 10 };

test("first login: one reward, its notifications, and the OTP-compatible body", async (t) => {
  const sent = install(t, { wallet: async () => true });
  const res = createRes();
  const body = await completion.completeEmployeeLogin({ userId: 1001, employee, req: { ip: "10.0.0.1" }, res });
  assert.deepEqual(body, {
    success: true,
    message: "Login successful",
    user: { userId: 1001, name: "Asha", email: "asha@acme.test", phone: "9000000001" },
    accessToken: "access-1001",
    refreshToken: "refresh",
    firstLoginReward: { awarded: true, coins: FIRST_LOGIN_REWARD_COINS },
  });
  assert.equal(sent.sessions, 1);
  assert.deepEqual(sent.meta, [[1001, "10.0.0.1"]]);
  assert.deepEqual(sent.notify, ["first_login_reward"]);
  assert.equal(sent.mail.length, 1);
  assert.deepEqual(sent.whatsapp, ["wallet_credit_first_login"]);
  assert.equal(res.cookies[0].name, "rp_customer_refresh");
});

test("later logins through any flow never grant the reward again", async (t) => {
  let granted = false;
  // Mirrors WalletModel.createWalletOnFirstLogin: true only for the first call.
  const sent = install(t, { wallet: async () => (granted ? false : (granted = true)) });
  const bodies = [];
  for (let i = 0; i < 3; i += 1) {
    bodies.push(await completion.completeEmployeeLogin({ userId: 1001, employee, req: { ip: "x" }, res: createRes() }));
  }
  assert.deepEqual(bodies.map((b) => b.firstLoginReward), [
    { awarded: true, coins: FIRST_LOGIN_REWARD_COINS },
    { awarded: false, coins: 0 },
    { awarded: false, coins: 0 },
  ]);
  assert.deepEqual(sent.notify, ["first_login_reward"]);
  assert.equal(sent.mail.length, 1);
});

test("account creation (OTP activation only) adds the activation message and notifications", async (t) => {
  const sent = install(t, { wallet: async () => false });
  const body = await completion.completeEmployeeLogin({ userId: 7, employee, req: { ip: "x" }, res: createRes(), created: true });
  assert.equal(body.message, "Account activated and login successful");
  assert.deepEqual(sent.notify, ["account_activated"]);
  assert.equal(sent.activation.length, 1);
  assert.deepEqual(sent.whatsapp, ["create_account_notification"]);
});

test("WalletModel: a concurrent duplicate first-login insert reports 'not awarded' instead of failing", async () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "../app/common/models/walletModel.js"), "utf8");
  const runWith = (insertError) => {
    const conn = {
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => { conn.rolledBack = true; },
      release() {},
      execute: async (sql) => {
        if (sql.includes("SELECT wallet_id")) return [[]];
        if (sql.includes("INSERT INTO customer_wallet")) throw insertError;
        return [{}];
      },
    };
    const context = {
      module: { exports: {} },
      process: { env: {} },
      require(name) {
        if (name.endsWith("/config/database")) return { getConnection: async () => conn };
        if (name.endsWith("/constants/rewards")) return { FIRST_LOGIN_REWARD_COINS: 50 };
        return {};
      },
    };
    vm.runInNewContext(source, context);
    return { wallet: context.module.exports, conn };
  };

  const dup = Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry '1001' for key 'unique_wallet_customer'" });
  const { wallet, conn } = runWith(dup);
  assert.equal(await wallet.createWalletOnFirstLogin(1001), false);
  assert.equal(conn.rolledBack, true);

  const other = Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry for key 'PRIMARY'" });
  await assert.rejects(runWith(other).wallet.createWalletOnFirstLogin(1001), /dup/);
});
