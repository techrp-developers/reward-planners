// The real /verify-otp handler issues a personal Gmail link token only when the
// feature is enabled, the client asks for it, and a REAL OTP was verified.
// Real authController + personalGoogleService; MySQL, OTP storage, mail,
// WhatsApp, wallet and session issuing are in-memory stubs.
// Run: node --test tests/personalGoogleOtpLink.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const crypto = require("node:crypto");

Object.assign(process.env, {
  SSO_PUBLIC_API_BASE_URL: "https://staging.example.test/api/crm",
  SSO_FRONTEND_URL: "https://staging.example.test/employee-login",
  SSO_GOOGLE_CLIENT_ID: "google-client",
  SSO_GOOGLE_CLIENT_SECRET: "google-secret",
  OTP_BYPASS_IDENTIFIERS: "bypass@acme.test",
  OTP_BYPASS_CODE: "999999",
});
// Keep the disabled fixture independent of a developer's enabled local .env.
process.env.SSO_PERSONAL_GOOGLE_ENABLED = "false";

const employees = [
  { id: 10, company_id: 1, name: "Asha", email: "asha@acme.test", phone: "9000000001", status: 1 },
  { id: 13, company_id: 1, name: "Bypass", email: "bypass@acme.test", phone: "9000000009", status: 1 },
];
const customers = [];
const otps = new Map();
const linkAuths = [];
const sha256 = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");

function stub(rel, exportsValue) {
  const resolved = require.resolve(path.join(__dirname, rel));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsValue };
}
stub("../config/database", {
  async execute(sql) { throw new Error(`Unexpected query: ${sql}`); },
  async query(sql) { throw new Error(`Unexpected query: ${sql}`); },
  async getConnection() {
    return { async beginTransaction() {}, async commit() {}, async rollback() {}, release() {}, async execute() { throw new Error("unexpected conn query"); } };
  },
});
stub("../services/whatsapp/waEnqueueService", { async enqueueWhatsApp() { return { ok: true }; } });
stub("../services/mailBuilder/sendOtp", { async sendOtpMail() {} });
stub("../services/mailBuilder/accountCreation", { async accountCreationSuccessMail() {} });
stub("../services/mailBuilder/firstTimeReward", { async rewardCreditMail() {} });
stub("../app/common/utils/notification", { notifyUser() {} });
stub("../app/common/models/walletModel", { async createWalletOnFirstLogin() { return false; } });
stub("../app/common/utils/customerAuthSession", {
  async issueCustomerSession(userId) { return { accessToken: `access-${userId}`, refreshToken: `refresh-${userId}` }; },
  rotateCustomerSession() {}, revokeCustomerSession() {},
});
stub("../app/common/models/ssoModel", {
  async findCustomerWithEmployment(userId) {
    const c = customers.find((x) => x.user_id === userId);
    const e = c && employees.find((x) => x.id === c.company_user_id);
    if (!c || !e) return null;
    return {
      user_id: c.user_id, name: c.name, email: c.email, status: c.status, is_verified: c.is_verified,
      employee_id: e.id, employee_company_id: e.company_id, employee_name: e.name, employee_phone: e.phone,
      employment_status: e.status, company_status: 1,
    };
  },
});
stub("../app/common/models/personalGoogleModel", {
  async revokeLinkAuthorizations(userId) { for (const a of linkAuths) if (a.userId === userId) a.consumed = true; },
  async createLinkAuthorization(a) { linkAuths.push({ ...a, consumed: false }); },
});

const AuthModel = require("../app/common/models/authModel");
Object.assign(AuthModel, {
  async getOtpAttempts(key) { const r = otps.get(key); return r ? { attempt_count: r.attempts } : null; },
  async incrementOtpAttempts(key) { const r = otps.get(key); if (r) r.attempts += 1; },
  async verifyOTP(key, code) { const r = otps.get(key); return r && r.code === String(code) ? { id: 1 } : null; },
  async deleteOTP(key) { otps.delete(key); },
  async findEmployeeByEmail(email) { return employees.find((e) => e.email === email && e.status === 1); },
  async findEmployeeByPhone() { return undefined; },
  async isEmployeeInactive() { return false; },
  async findByCompanyUserId(id) { return customers.find((c) => c.company_user_id === id); },
  async findOrCreateCustomerForEmployee(employee) {
    const existing = customers.find((c) => c.company_user_id === employee.id);
    if (existing) return { ...existing, created: false };
    const row = { user_id: 1000 + employee.id, company_user_id: employee.id, name: employee.name, email: employee.email, status: 1, is_verified: 1 };
    customers.push(row);
    return { ...row, created: true };
  },
  async bootstrapDevice() {},
  async updateLoginMeta() {},
  async reactivateIfWithinGracePeriod() { return false; },
});

const authController = require("../app/common/controller/authController");

async function verifyOtp(body) {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, cookie() {} };
  await authController.verifyActivationOTP({ body, ip: "127.0.0.1", get: () => "" }, res);
  return res;
}
const sendCode = (email, code = "123456") => otps.set(email, { code, attempts: 0 });

test("disabled (default): OTP login response is unchanged even when linking is requested", async () => {
  sendCode("asha@acme.test");
  const res = await verifyOtp({ email: "asha@acme.test", otp: "123456", link_personal_google: true });
  assert.equal(res.code, 200);
  assert.equal(res.body.accessToken, "access-1010");
  assert.equal("personalGoogleLink" in res.body, false);
  assert.equal(linkAuths.length, 0);
});

test("enabled: a real OTP plus explicit opt-in yields a single-use link token, stored hashed", async () => {
  process.env.SSO_PERSONAL_GOOGLE_ENABLED = "true";
  try {
    sendCode("asha@acme.test");
    const plain = await verifyOtp({ email: "asha@acme.test", otp: "123456" });
    assert.equal("personalGoogleLink" in plain.body, false, "no token unless requested");

    sendCode("asha@acme.test");
    const res = await verifyOtp({ email: "asha@acme.test", otp: "123456", link_personal_google: true });
    assert.equal(res.code, 200);
    assert.equal(res.body.accessToken, "access-1010", "normal OTP session still issued");
    const { linkToken, expiresInSeconds } = res.body.personalGoogleLink;
    assert.equal(expiresInSeconds, 300);
    assert.equal(linkAuths.length, 1);
    assert.deepEqual(
      { tokenHash: linkAuths[0].tokenHash, userId: linkAuths[0].userId, companyId: linkAuths[0].companyId, employeeId: linkAuths[0].employeeId },
      { tokenHash: sha256(linkToken), userId: 1010, companyId: 1, employeeId: 10 },
    );
    assert.ok(linkAuths[0].expiresAt - Date.now() <= 300000);
  } finally {
    delete process.env.SSO_PERSONAL_GOOGLE_ENABLED;
  }
});

test("enabled: wrong OTP gives no session and no link token; bypass code gives no link token", async () => {
  process.env.SSO_PERSONAL_GOOGLE_ENABLED = "true";
  try {
    const before = linkAuths.length;
    sendCode("asha@acme.test");
    const wrong = await verifyOtp({ email: "asha@acme.test", otp: "000000", link_personal_google: true });
    assert.equal(wrong.code, 400);
    assert.equal(wrong.body.accessToken, undefined);
    assert.equal(wrong.body.personalGoogleLink, undefined);

    // Test-account bypass still logs in (existing behaviour) but cannot link.
    const bypass = await verifyOtp({ email: "bypass@acme.test", otp: "999999", link_personal_google: true });
    assert.equal(bypass.code, 200);
    assert.equal(bypass.body.accessToken, "access-1013");
    assert.deepEqual(bypass.body.personalGoogleLink, { error: "SSO_LINK_OTP_REQUIRED" });
    assert.equal(linkAuths.length, before);
  } finally {
    delete process.env.SSO_PERSONAL_GOOGLE_ENABLED;
  }
});
