// verify-otp and personal Gmail linking: authController.verifyActivationOTP
// runs for real (in a vm, like loginOtpDelivery.test.js) against stub models;
// the real personalGoogleService issues link tokens into an in-memory model.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { SSO_ENV, createFakePersonalModel, createFakeSsoModel, stubDatabase, withEnv } = require("./helpers/ssoFakes");

stubDatabase();
const sso = require("../app/common/services/ssoService");
const personal = require("../app/common/services/personalGoogleService");

const REAL_OTP = "654321";
const BYPASS_CODE = "123456";
const SOURCE = fs.readFileSync(path.join(__dirname, "../app/common/controller/authController.js"), "utf8");

function loadController(t, env = SSO_ENV) {
  withEnv(t, env);
  const ssoModel = createFakeSsoModel();
  const model = createFakePersonalModel({ clock: ssoModel.clock });
  const originalSso = { ...sso._deps };
  const originalPersonal = { ...personal._deps };
  Object.assign(sso._deps, { model: ssoModel });
  Object.assign(personal._deps, { model });
  t.after(() => {
    Object.assign(sso._deps, originalSso);
    Object.assign(personal._deps, originalPersonal);
  });

  const completions = [];
  const employee = { id: 101, company_id: 10, name: "Asha", email: "asha@acme.test", phone: "9000000001" };
  const AuthModel = {
    getOtpAttempts: async () => ({ attempt_count: 0 }),
    verifyOTP: async (key, otp) => (String(otp) === REAL_OTP ? { id: 1, attempt_count: 0 } : null),
    incrementOtpAttempts: async () => {},
    findEmployeeByEmail: async () => employee,
    findEmployeeByPhone: async () => null,
    isEmployeeInactive: async () => false,
    findByCompanyUserId: async () => ({ user_id: 1001, status: 1 }),
    findOrCreateCustomerForEmployee: async () => ({ user_id: 1001, created: false }),
    deleteOTP: async () => {},
    bootstrapDevice: async () => {},
  };
  const context = {
    module: { exports: {} },
    process: { env: { NODE_ENV: "test", OTP_BYPASS_IDENTIFIERS: "asha@acme.test", OTP_BYPASS_CODE: BYPASS_CODE } },
    console: { error() {}, warn() {}, log() {} },
    setImmediate,
    require(name) {
      if (name.endsWith("/authModel")) return AuthModel;
      if (name.endsWith("/config/database")) {
        return { getConnection: async () => ({ beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {} }) };
      }
      if (name === "bcryptjs") return { hash: async () => "unusable" };
      if (name === "crypto") return require("node:crypto");
      if (name.endsWith("/employeeLoginCompletion")) {
        return {
          completeEmployeeLogin: async (args) => {
            completions.push(args);
            return {
              success: true,
              message: "Login successful",
              user: { userId: args.userId, name: args.employee.name, email: args.employee.email, phone: args.employee.phone },
              accessToken: "access",
              refreshToken: "refresh",
              firstLoginReward: { awarded: false, coins: 0 },
            };
          },
        };
      }
      if (name.endsWith("/personalGoogleService")) return personal;
      return {};
    },
  };
  vm.runInNewContext(SOURCE, context);
  return { controller: context.module.exports, completions, model };
}

async function verify(controller, body) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await controller.verifyActivationOTP({ body, ip: "127.0.0.1", get: () => "" }, res);
  return res;
}

test("ordinary OTP login is unchanged when linking is not requested", async (t) => {
  const { controller, completions, model } = loadController(t);
  const res = await verify(controller, { email: "asha@acme.test", otp: REAL_OTP });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body), ["success", "message", "user", "accessToken", "refreshToken", "firstLoginReward"]);
  assert.equal(completions.length, 1);
  assert.equal(completions[0].userId, 1001);
  assert.equal(completions[0].created, false);
  assert.equal(model.db.links.length, 0);
});

test("a real OTP with link_personal_google:true returns a 5-minute one-time link token", async (t) => {
  const { controller, model } = loadController(t);
  const res = await verify(controller, { email: "asha@acme.test", otp: REAL_OTP, link_personal_google: true });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.accessToken, "access");
  assert.match(res.body.personalGoogleLink.linkToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(res.body.personalGoogleLink.expiresInSeconds, 300);
  assert.equal(model.db.links.length, 1);
  assert.deepEqual(
    [model.db.links[0].user_id, model.db.links[0].company_id, model.db.links[0].employee_id],
    [1001, 10, 101],
    "bound to the user, company and employee the OTP proved",
  );
  assert.notEqual(model.db.links[0].token_hash, res.body.personalGoogleLink.linkToken);
});

test("the development/test OTP bypass never authorizes Gmail linking", async (t) => {
  const { controller, completions, model } = loadController(t);
  const res = await verify(controller, { email: "asha@acme.test", otp: BYPASS_CODE, link_personal_google: true });
  assert.equal(res.statusCode, 200, "the bypass login itself still works");
  assert.equal(completions.length, 1);
  assert.deepEqual(res.body.personalGoogleLink, { error: "SSO_LINK_OTP_REQUIRED" });
  assert.equal(model.db.links.length, 0);
});

test("linking disabled: the OTP response has no personalGoogleLink and login works", async (t) => {
  const { controller, model } = loadController(t, { ...SSO_ENV, SSO_PERSONAL_GOOGLE_ENABLED: "false" });
  const res = await verify(controller, { email: "asha@acme.test", otp: REAL_OTP, link_personal_google: true });
  assert.equal(res.statusCode, 200);
  assert.equal("personalGoogleLink" in res.body, false);
  assert.equal(model.db.links.length, 0);
});

test("a failed OTP issues neither a session nor a link token", async (t) => {
  const { controller, completions, model } = loadController(t);
  const res = await verify(controller, { email: "asha@acme.test", otp: "000000", link_personal_google: true });
  assert.equal(res.statusCode, 400);
  assert.equal(completions.length, 0);
  assert.equal(model.db.links.length, 0);
});

test("only true or \"true\" requests linking", async (t) => {
  const { controller, model } = loadController(t);
  for (const value of [1, "yes", {}, "TRUE"]) {
    const res = await verify(controller, { email: "asha@acme.test", otp: REAL_OTP, link_personal_google: value });
    assert.equal("personalGoogleLink" in res.body, false, JSON.stringify(value));
  }
  const res = await verify(controller, { email: "asha@acme.test", otp: REAL_OTP, link_personal_google: "true" });
  assert.ok(res.body.personalGoogleLink.linkToken);
  assert.equal(model.db.links.length, 1);
});

test("an ineligible account gets an error code instead of a link token; login is unaffected", async (t) => {
  const { controller } = loadController(t);
  // Customer 1001 inactive in the SSO eligibility source (e.g. RM deactivated meanwhile).
  sso._deps.model.dir.customers[0].status = 0;
  const res = await verify(controller, { email: "asha@acme.test", otp: REAL_OTP, link_personal_google: true });
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.personalGoogleLink, { error: "SSO_ACCOUNT_INACTIVE" });
});
