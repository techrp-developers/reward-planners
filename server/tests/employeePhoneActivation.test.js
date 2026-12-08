// Regression tests: first-time employee activation by mobile number when HR
// stored the contact with +91, spaces, dashes or a leading zero, and when a
// number is shared by more than one active employee.
// Real authController + real authModel phone lookups; MySQL, OTP storage,
// WhatsApp/mail, wallet and session issuing are in-memory stubs.
// Run: node --test tests/employeePhoneActivation.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const employees = [
  { id: 1, company_id: 1, name: "Plus Space", email: null, contact: "+91 98765 43210", status: 1 },
  { id: 2, company_id: 1, name: "Dashes", email: null, contact: "98765-43211", status: 1 },
  { id: 3, company_id: 1, name: "Leading Zero", email: null, contact: "098765 43212", status: 1 },
  { id: 4, company_id: 1, name: "Plus Dashes", email: null, contact: "+91-98765-43213", status: 1 },
  { id: 5, company_id: 1, name: "Plain", email: null, contact: "9876543214", status: 1 },
  // Same number for two active employees (different companies).
  { id: 6, company_id: 1, name: "Dup A", email: null, contact: "98111 22222", status: 1 },
  { id: 7, company_id: 2, name: "Dup B", email: null, contact: "+91 9811122222", status: 1 },
  // Identical plain number for two active employees (old code picked one silently).
  { id: 12, company_id: 1, name: "Same A", email: null, contact: "9822233333", status: 1 },
  { id: 13, company_id: 3, name: "Same B", email: null, contact: "9822233333", status: 1 },
  // Same number, but only one of the two is active: unique within scope.
  { id: 8, company_id: 1, name: "Active Twin", email: null, contact: "97000 00001", status: 1 },
  { id: 9, company_id: 2, name: "Left Twin", email: null, contact: "+91 9700000001", status: 0 },
  { id: 10, company_id: 1, name: "Inactive", email: null, contact: "+91 96000 00001", status: 0 },
  // Foreign number whose last 10 digits look like an Indian mobile.
  { id: 11, company_id: 1, name: "Foreign", email: null, contact: "+44 7955 501234", status: 1 },
];
let customers = [];
const otps = new Map(); // otpKey -> { code, verified, attempts }
const whatsapp = [];
const sessions = [];

const strip10 = (v) => String(v ?? "").replace(/[ \-+().]/g, "").slice(-10);
const fakeDb = {
  async execute(sql, params = []) {
    const q = sql.replace(/\s+/g, " ");
    if (/FROM company_users WHERE RIGHT\(REPLACE/.test(q)) {
      const active = /status = 1/.test(q);
      return [employees
        .filter((e) => strip10(e.contact) === params[0] && (active ? e.status === 1 : e.status !== 1))
        .map((e) => ({ id: e.id, company_id: e.company_id, name: e.name, email: e.email, phone: e.contact, contact: e.contact }))];
    }
    // Legacy exact-match lookups (kept so the suite also runs against old code).
    if (/FROM company_users WHERE TRIM\(contact\) = \? AND status (!=|=) 1/.test(q)) {
      const active = /status = 1/.test(q);
      return [employees
        .filter((e) => e.contact.trim() === params[0] && (active ? e.status === 1 : e.status !== 1))
        .map((e) => ({ id: e.id, company_id: e.company_id, name: e.name, email: e.email, phone: e.contact }))
        .slice(0, 1)];
    }
    if (/FROM customer WHERE RIGHT\(REPLACE/.test(q)) {
      return [customers.filter((c) => strip10(c.phone) === params[0])];
    }
    if (/FROM customer WHERE (LOWER\(TRIM\(email\)\) = \?|phone = \?)/.test(q)) {
      return [customers.filter((c) => params.includes(c.phone) || (c.email && params.includes(c.email))).slice(0, 1)];
    }
    if (/FROM company_users WHERE id = \? AND status = 1/.test(q)) {
      return [employees.filter((e) => e.id === params[0] && e.status === 1).map((e) => ({ ...e, phone: e.contact }))];
    }
    if (/^ ?UPDATE customer SET last_login_at/.test(q)) return [{ affectedRows: 1 }];
    throw new Error(`Unexpected query: ${q}`);
  },
  async getConnection() {
    return { async beginTransaction() {}, async commit() {}, async rollback() {}, release() {}, async execute() { throw new Error("unexpected conn query"); } };
  },
  async query() { throw new Error("Unexpected query()"); },
};

function stub(rel, exportsValue) {
  const resolved = require.resolve(path.join(__dirname, rel));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsValue };
}
stub("../config/database", fakeDb);
stub("../services/whatsapp/waEnqueueService", {
  async enqueueWhatsApp(job) { whatsapp.push(job); return { ok: true }; },
});
stub("../services/mailBuilder/sendOtp", { async sendOtpMail() { throw new Error("no email in these tests"); } });
stub("../services/mailBuilder/accountCreation", { async accountCreationSuccessMail() {} });
stub("../services/mailBuilder/firstTimeReward", { async rewardCreditMail() {} });
stub("../app/common/utils/notification", { notifyUser() {} });
stub("../app/common/models/walletModel", { async createWalletOnFirstLogin() { return false; } });
stub("../app/common/utils/customerAuthSession", {
  async issueCustomerSession(userId) { sessions.push(userId); return { accessToken: `access-${userId}`, refreshToken: `refresh-${userId}` }; },
  rotateCustomerSession() {}, revokeCustomerSession() {},
});

const AuthModel = require("../app/common/models/authModel");
// OTP persistence and customer writes are storage details, not under test.
Object.assign(AuthModel, {
  async deleteOTPByEmail(key) { otps.delete(key); },
  async storeActivationOTP(key, code) { otps.set(key, { code: String(code), verified: false, attempts: 0 }); },
  async getOtpAttempts(key) { const r = otps.get(key); return r ? { attempt_count: r.attempts } : null; },
  async incrementOtpAttempts(key) { const r = otps.get(key); if (r) r.attempts += 1; },
  async verifyOTP(key, code) { const r = otps.get(key); if (!r || r.code !== String(code)) return null; r.verified = true; return { id: 1 }; },
  async checkOTPVerified(key) { return Boolean(otps.get(key)?.verified); },
  async deleteOTP(key) { otps.delete(key); },
  async findByCompanyUserId(id) { return customers.find((c) => c.company_user_id === id); },
  async findOrCreateCustomerForEmployee(employee) {
    const existing = customers.find((c) => c.company_user_id === employee.id);
    if (existing) return { ...existing, created: false };
    const row = { user_id: 1000 + employee.id, company_user_id: employee.id, name: employee.name, email: employee.email, phone: employee.phone, status: 1, is_verified: 1, password: "x", deleted_at: null };
    customers.push(row);
    return { ...row, created: true };
  },
  async createCustomer(data) {
    customers.push({ user_id: 2000 + data.company_user_id, company_user_id: data.company_user_id, name: data.name, email: data.email, phone: data.phone, password: data.password, status: 1, is_verified: 1, deleted_at: null });
  },
  async bootstrapDevice() {},
  async reactivateIfWithinGracePeriod() { return false; },
});

const authController = require("../app/common/controller/authController");

async function call(method, body) {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, cookie() {} };
  await authController[method]({ body, ip: "127.0.0.1", get: () => "" }, res);
  return res;
}
const lastOtpFor = (employeeName) => [...whatsapp].reverse().find((j) => j.ctx.customer_name === employeeName)?.ctx.otp;
function reset() { customers = []; otps.clear(); whatsapp.length = 0; sessions.length = 0; }

test("formatted stored numbers: request code, verify, and activate the right employee", async () => {
  const cases = [
    ["+91 98765 43210", ["9876543210", "+91 98765 43210", "09876543210", "919876543210"], 1, "Plus Space"],
    ["98765-43211", ["9876543211", "+91-98765-43211"], 2, "Dashes"],
    ["098765 43212", ["9876543212", "098765 43212"], 3, "Leading Zero"],
    ["+91-98765-43213", ["9876543213", "+919876543213"], 4, "Plus Dashes"],
    ["9876543214", ["9876543214", "+91 98765 43214"], 5, "Plain"],
  ];
  for (const [stored, typedVariants, employeeId, name] of cases) {
    for (const typed of typedVariants) {
      reset();
      const requested = await call("activateAccount", { phone: typed });
      assert.equal(requested.code, 200, `${stored} via ${typed}`);
      const job = whatsapp.at(-1);
      assert.ok(job, `code sent for ${stored} via ${typed}`);
      assert.equal(job.eventName, "onbord_verify");
      assert.equal(job.ctx.phone, stored, "code goes to the employee's registered number");

      const verified = await call("verifyActivationOTP", { phone: typed, otp: lastOtpFor(name) });
      assert.equal(verified.code, 200, `${stored} via ${typed}: ${JSON.stringify(verified.body)}`);
      assert.equal(verified.body.user.userId, 1000 + employeeId);
      assert.deepEqual(customers.map((c) => c.company_user_id), [employeeId]);
    }
  }
});

test("passwordless resend and /request-otp alias also resolve formatted numbers", async () => {
  reset();
  assert.equal((await call("activateAccount", { login: "+91 98765 43210" })).code, 200);
  const first = lastOtpFor("Plus Space");
  assert.equal((await call("resendActivationOTP", { mobile: "98765-43210" })).code, 200);
  const second = lastOtpFor("Plus Space");
  assert.equal(whatsapp.length, 2);
  // Resend replaces the code; only the latest one verifies.
  if (first !== second) assert.equal((await call("verifyActivationOTP", { phone: "9876543210", otp: first })).code, 400);
  assert.equal((await call("verifyActivationOTP", { phone: "9876543210", otp: second })).code, 200);
});

test("set-password activation works for a formatted number, then password login works", async () => {
  reset();
  await call("activateAccount", { phone: "9876543211" });
  // Existing two-step flow: verify-activation-otp marks the OTP, set-password creates the account.
  otps.get("9876543211").verified = true;
  const set = await call("setPassword", { phone: "+91 98765-43211", password: "Strong#Pass1" });
  assert.equal(set.code, 200, JSON.stringify(set.body));
  assert.deepEqual(customers.map((c) => [c.company_user_id, c.phone]), [[2, "98765-43211"]]);
  const login = await call("loginUser", { phone: "9876543211", password: "Strong#Pass1" });
  assert.equal(login.code, 200, JSON.stringify(login.body));
  assert.equal(login.body.accessToken, "access-2002");
  // A second attempt is blocked as an existing account even when typed differently.
  otps.set("9876543211", { code: "1", verified: true, attempts: 0 });
  assert.equal((await call("setPassword", { phone: "098765 43211", password: "Strong#Pass1" })).body.message, "Account already exists");
});

test("duplicate number across active employees: no code, no account, no session", async () => {
  reset();
  for (const typed of ["9811122222", "+91 98111 22222", "9822233333"]) {
    const requested = await call("activateAccount", { phone: typed });
    // Same non-enumerating response as an unknown number.
    assert.equal(requested.code, 200);
    assert.equal(requested.body.message, "If your employee account is eligible, a code has been sent.");
    assert.equal((await call("resendActivationOTP", { phone: typed })).code, 200);
  }
  assert.equal(whatsapp.length, 0, "no OTP is sent to an ambiguous number");
  assert.equal(otps.size, 0);

  // Even with a valid OTP record (e.g. issued before the duplicate was added), it must not activate.
  otps.set("9811122222", { code: "123456", verified: false, attempts: 0 });
  const verified = await call("verifyActivationOTP", { phone: "9811122222", otp: "123456" });
  assert.equal(verified.code, 401);
  otps.set("9811122222", { code: "1", verified: true, attempts: 0 });
  assert.equal((await call("setPassword", { phone: "9811122222", password: "Strong#Pass1" })).code, 404);
  assert.equal(customers.length, 0);
  assert.equal(sessions.length, 0);
});

test("a duplicate that is inactive does not block the active employee", async () => {
  reset();
  await call("activateAccount", { phone: "9700000001" });
  assert.equal(whatsapp.at(-1).ctx.customer_name, "Active Twin");
  const verified = await call("verifyActivationOTP", { phone: "+91 97000-00001", otp: lastOtpFor("Active Twin") });
  assert.equal(verified.code, 200);
  assert.deepEqual(customers.map((c) => c.company_user_id), [8]);
});

test("inactive formatted number is reported as inactive; foreign and unknown numbers do not match", async () => {
  reset();
  const inactive = await call("activateAccount", { phone: "9600000001" });
  assert.equal(inactive.code, 403);
  assert.equal(inactive.body.code, "USER_INACTIVE");
  // "+44 7955 501234" ends in 10 digits but is not an Indian mobile.
  assert.equal((await call("activateAccount", { phone: "7955501234" })).code, 200);
  assert.equal((await call("activateAccount", { phone: "9999999999" })).code, 200);
  assert.equal(whatsapp.length, 0);
});

test("existing verification steps still apply: wrong code, attempt limit, missing fields", async () => {
  reset();
  await call("activateAccount", { phone: "+91 98765 43210" });
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await call("verifyActivationOTP", { phone: "9876543210", otp: "000000" })).code, 400);
  }
  assert.equal((await call("verifyActivationOTP", { phone: "9876543210", otp: lastOtpFor("Plus Space") })).code, 429);
  assert.equal((await call("verifyActivationOTP", { phone: "9876543210" })).code, 400);
  assert.equal((await call("activateAccount", {})).code, 400);
  assert.equal(customers.length, 0);
  assert.equal(sessions.length, 0);
});
