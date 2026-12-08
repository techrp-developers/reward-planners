// Regression tests for employee email/mobile + password login (POST /v1/auth/login).
// Real controller + real authModel; only the MySQL pool, wallet and session
// issuer are replaced with in-memory stubs.
// Run: node --test tests/employeePasswordLogin.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const bcrypt = require("bcryptjs");

const PASSWORD = "Correct#123";
const HASH = bcrypt.hashSync(PASSWORD, 4);

const data = {
  employees: [
    // No work email: HR registered a personal Gmail address. Company 1 also has
    // SSO on acme.test, which must not affect password login.
    { id: 10, company_id: 1, name: "Priya", email: "priya.personal@gmail.com", contact: "9000000010", status: 1 },
    // Mobile saved with formatting, as HR typed it.
    { id: 11, company_id: 1, name: "Ravi", email: null, contact: "+91 98765 43210", status: 1 },
    { id: 12, company_id: 1, name: "Exact", email: null, contact: "9123456780", status: 1 },
    { id: 13, company_id: 1, name: "Gone", email: "gone.personal@gmail.com", contact: "9000000013", status: 0 },
    { id: 14, company_id: 1, name: "Dup A", email: null, contact: "98765 11111", status: 1 },
    { id: 15, company_id: 2, name: "Dup B", email: null, contact: "+91 9876511111", status: 1 },
    { id: 16, company_id: 1, name: "Legacy", email: null, contact: "9000000016", status: 1 },
  ],
  customers: [
    { user_id: 100, company_user_id: 10, email: "priya.personal@gmail.com", phone: "9000000010" },
    { user_id: 101, company_user_id: 11, email: null, phone: "+91 98765 43210" },
    { user_id: 102, company_user_id: 12, email: null, phone: "9123456780" },
    { user_id: 103, company_user_id: 13, email: "gone.personal@gmail.com", phone: "9000000013" },
    { user_id: 104, company_user_id: 14, email: null, phone: "98765 11111" },
    { user_id: 105, company_user_id: 15, email: null, phone: "+91 9876511111" },
    // Legacy row: not linked to an employee id and no email (previously a 500).
    { user_id: 106, company_user_id: null, email: null, phone: "9000000016" },
  ].map((c) => ({ name: "Employee", password: HASH, status: 1, is_verified: 1, deleted_at: null, device_id: null, device_name: null, ...c })),
};

const queries = [];
const stripPhone = (v) => String(v ?? "").replace(/[ \-+().]/g, "").slice(-10);
const employeeRow = (e) => ({ id: e.id, company_id: e.company_id, name: e.name, email: e.email, phone: e.contact });

const fakeDb = {
  async execute(sql, params = []) {
    const q = sql.replace(/\s+/g, " ");
    queries.push(q);
    if (/FROM customer WHERE RIGHT\(REPLACE/.test(q)) {
      return [data.customers.filter((c) => stripPhone(c.phone) === params[0])];
    }
    if (/FROM customer WHERE (LOWER\(TRIM\(email\)\) = \?|phone = \?)/.test(q)) {
      const byEmail = q.includes("LOWER(TRIM(email))");
      return [data.customers.filter((c) => (byEmail && String(c.email || "").trim().toLowerCase() === params[0])
        || (!byEmail && c.phone === params[0]) || (byEmail && q.includes("phone = ?") && c.phone === params[1])).slice(0, 1)];
    }
    if (/FROM company_users WHERE id = \? AND status = 1/.test(q)) {
      return [data.employees.filter((e) => e.id === params[0] && e.status === 1).map(employeeRow)];
    }
    if (/FROM company_users WHERE email = \? AND status = 1/.test(q)) {
      return [data.employees.filter((e) => e.email === params[0] && e.status === 1).map(employeeRow)];
    }
    if (/FROM company_users WHERE RIGHT\(REPLACE/.test(q)) {
      const active = /status = 1/.test(q);
      return [data.employees
        .filter((e) => stripPhone(e.contact) === params[0] && (active ? e.status === 1 : e.status !== 1))
        .map((e) => ({ ...employeeRow(e), contact: e.contact }))];
    }
    if (/FROM company_users WHERE TRIM\(contact\) = \? AND status = 1/.test(q)) {
      return [data.employees.filter((e) => String(e.contact).trim() === params[0] && e.status === 1).map(employeeRow)];
    }
    if (/FROM company_users WHERE (id|email|TRIM\(contact\)) = \? AND status != 1/.test(q)) {
      const field = q.includes("WHERE id") ? "id" : q.includes("WHERE email") ? "email" : "contact";
      return [data.employees.filter((e) => String(e[field]).trim() === String(params[0]) && e.status !== 1)];
    }
    if (/^ ?UPDATE customer SET last_login_at/.test(q)) return [{ affectedRows: 1 }];
    throw new Error(`Unexpected query: ${q}`);
  },
  async query() { throw new Error("Unexpected query()"); },
  async getConnection() { throw new Error("Unexpected getConnection()"); },
};

const sessions = [];
function stub(rel, exportsValue) {
  const resolved = require.resolve(path.join(__dirname, rel));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsValue };
}
stub("../config/database", fakeDb);
stub("../app/common/models/walletModel", { async createWalletOnFirstLogin() { return false; } });
stub("../app/common/utils/customerAuthSession", {
  async issueCustomerSession(userId) { sessions.push(userId); return { accessToken: `access-${userId}`, refreshToken: `refresh-${userId}` }; },
  rotateCustomerSession() {}, revokeCustomerSession() {},
});
const authController = require("../app/common/controller/authController");

async function login(body) {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, cookie() {} };
  await authController.loginUser({ body, ip: "127.0.0.1", get: () => "" }, res);
  return res;
}
// Mirrors the web app's payload (src/api/authApi.ts loginUser).
const webPayload = (identifier, password = PASSWORD) => {
  const isEmail = identifier.includes("@");
  return { email: isEmail ? identifier : undefined, phone: isEmail ? undefined : identifier, login: identifier, identifier, password };
};

test("employee with no work email signs in with registered personal email + RP password", async () => {
  for (const id of ["priya.personal@gmail.com", "  Priya.Personal@Gmail.com "]) {
    const res = await login(webPayload(id));
    assert.equal(res.code, 200, `${id}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.success, true);
    assert.equal(res.body.accessToken, "access-100");
  }
  // Password login never consults company SSO configuration.
  assert.ok(!queries.some((q) => /sso/i.test(q)));
});

test("registered mobile + password works for plain and HR-formatted numbers", async () => {
  assert.equal((await login(webPayload("9123456780"))).body.accessToken, "access-102");
  for (const typed of ["9876543210", "+91 98765 43210", "+91-98765-43210", "09876543210"]) {
    const res = await login(webPayload(typed));
    assert.equal(res.code, 200, `${typed}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.accessToken, "access-101");
  }
});

test("legacy unlinked customer without email can sign in by mobile (no 500)", async () => {
  const res = await login(webPayload("9000000016"));
  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.equal(res.body.accessToken, "access-106");
});

test("password checks still apply: wrong password, inactive employee, ambiguous or unknown mobile", async () => {
  const before = sessions.length;
  assert.equal((await login(webPayload("priya.personal@gmail.com", "wrong"))).code, 401);
  assert.equal((await login(webPayload("9876543210", "wrong"))).code, 401);
  const inactive = await login(webPayload("gone.personal@gmail.com"));
  assert.equal(inactive.code, 403);
  assert.equal(inactive.body.code, "USER_INACTIVE");
  // Two accounts normalise to the same number: refuse instead of guessing.
  assert.equal((await login(webPayload("9876511111"))).code, 401);
  assert.equal((await login(webPayload("nobody@gmail.com"))).code, 401);
  assert.equal(sessions.length, before);
});
