// SSO against a real, DISPOSABLE MariaDB/MySQL database.
//
//   npm run test:sso:db
//
// Creates rp_test_sso_<random>, copies only the STRUCTURE of the existing
// tables SSO reads (CREATE TABLE ... LIKE, no rows), runs both SSO migrations,
// seeds synthetic data and drops the database afterwards. It never writes to
// the application database. The identity provider is a local fake, and push,
// email and WhatsApp are replaced: nothing leaves the machine.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const SERVER = path.join(__dirname, "../..");
require("dotenv").config({ path: path.join(SERVER, ".env"), quiet: true });
const mysql = require("mysql2/promise");
const { SSO_ENV, createFakeOidc, createRes } = require("../helpers/ssoFakes");

const ENABLED = process.env.RP_DISPOSABLE_DB_TESTS === "1" || process.env.npm_lifecycle_event === "test:sso:db";
const SOURCE_DB = process.env.DB_NAME || "rewardplanners_db";
const TEST_DB = `rp_test_sso_${crypto.randomBytes(4).toString("hex")}`;
const SAFE_NAME = /^rp_test_sso_[0-9a-f]{8}$/;
const TABLES = ["companies", "company_users", "customer", "customer_wallet", "wallet_transactions", "customer_auth_sessions", "rm_company_assignments"];

if (!ENABLED) {
  test("disposable-database SSO tests", { skip: "set RP_DISPOSABLE_DB_TESTS=1 (npm run test:sso:db)" }, () => {});
} else {
  let admin;
  let m;
  const idp = createFakeOidc();
  const sent = [];

  test.before(async () => {
    assert.match(TEST_DB, SAFE_NAME);
    assert.notEqual(TEST_DB, SOURCE_DB);
    admin = await mysql.createConnection({
      host: process.env.DB_HOST || "localhost",
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
      multipleStatements: false,
    });
    await admin.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4`);
    for (const table of TABLES) {
      await admin.query(`CREATE TABLE \`${TEST_DB}\`.\`${table}\` LIKE \`${SOURCE_DB}\`.\`${table}\``);
    }
    await admin.query(`USE \`${TEST_DB}\``);
    await admin.query("INSERT INTO companies (company_id, company_name, status) VALUES (10, 'Acme', 1), (20, 'Beta', 1)");
    await admin.query(
      `INSERT INTO company_users (id, company_id, name, email, contact, status) VALUES
       (101, 10, 'Asha', 'asha@acme.test', '9000000001', 1),
       (102, 10, 'Ravi', 'ravi@acme.test', NULL, 0),
       (201, 20, 'Bo', 'bo@beta.test', NULL, 1)`,
    );
    await admin.query(
      `INSERT INTO customer (user_id, company_id, company_user_id, name, email, password, status, is_verified) VALUES
       (1001, 10, 101, 'Asha', 'asha@acme.test', 'x', 1, 1),
       (1002, 10, 102, 'Ravi', 'ravi@acme.test', 'x', 1, 1),
       (2001, 20, 201, 'Bo', 'bo@beta.test', 'x', 1, 1)`,
    );
    await admin.query("INSERT INTO rm_company_assignments (rm_user_id, company_id) VALUES (18, 10)");

    // Point the application pool at the disposable database before any model loads.
    process.env.DB_NAME = TEST_DB;
    Object.assign(process.env, SSO_ENV);
    process.env.ACCESS_TOKEN_SECRET ||= crypto.randomBytes(32).toString("hex");
    const firebaseFile = require.resolve(path.join(SERVER, "config/firebase"));
    require.cache[firebaseFile] = {
      id: firebaseFile, filename: firebaseFile, loaded: true,
      exports: { firebaseStatus: { enabled: false }, legacyFirebaseStatus: { enabled: false }, knownProjectIds: () => new Set() },
    };

    m = {
      db: require(path.join(SERVER, "config/database")),
      schema: require(path.join(SERVER, "scripts/lib/ssoSchema")),
      ssoModel: require(path.join(SERVER, "app/common/models/ssoModel")),
      pgModel: require(path.join(SERVER, "app/common/models/personalGoogleModel")),
      wallet: require(path.join(SERVER, "app/common/models/walletModel")),
      sso: require(path.join(SERVER, "app/common/services/ssoService")),
      personal: require(path.join(SERVER, "app/common/services/personalGoogleService")),
      adminService: require(path.join(SERVER, "app/common/services/companySsoAdminService")),
      ssoController: require(path.join(SERVER, "app/common/controller/ssoController")),
      pgController: require(path.join(SERVER, "app/common/controller/personalGoogleController")),
      completion: require(path.join(SERVER, "app/common/utils/employeeLoginCompletion")),
    };
    const [[{ name }]] = await m.db.query("SELECT DATABASE() AS name");
    assert.equal(name, TEST_DB, "application pool must use the disposable database");

    m.sso._deps.loadOidc = async () => idp.oidc;
    Object.assign(m.completion._deps, {
      notifyUser: (payload) => sent.push(payload.type),
      rewardCreditMail: async () => sent.push("mail"),
      accountCreationSuccessMail: async () => sent.push("mail"),
      enqueueWhatsApp: async (args) => sent.push(args.eventName),
      defer: (fn) => fn(),
    });
  });

  test.after(async () => {
    await m?.db.end().catch(() => {});
    if (admin) {
      if (SAFE_NAME.test(TEST_DB)) await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
      await admin.end();
    }
  });

  const count = async (sql, params = []) => Number((await m.db.query(sql, params))[0][0].n);

  /* ----------------------------- Migrations ---------------------------- */

  test("migrations create verified tables and can be run again", async () => {
    for (let run = 0; run < 2; run += 1) {
      assert.deepEqual(await m.schema.migrate(m.db, m.schema.COMPANY_SSO), []);
      assert.deepEqual(await m.schema.migrate(m.db, m.schema.PERSONAL_GOOGLE_SSO), []);
    }
  });

  test("an existing table with the wrong structure is reported, not silently accepted", async () => {
    await m.db.query("ALTER TABLE customer_personal_google_identities MODIFY subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL");
    await m.db.query("ALTER TABLE sso_login_transactions DROP INDEX uq_sso_tx_handoff");
    try {
      assert.deepEqual(await m.schema.migrate(m.db, m.schema.PERSONAL_GOOGLE_SSO), [
        "customer_personal_google_identities.subject: collation ascii_general_ci, expected ascii_bin",
      ]);
      assert.deepEqual(await m.schema.verifySchema(m.db, m.schema.COMPANY_SSO), [
        "sso_login_transactions: missing full-length UNIQUE key on (handoff_hash)",
      ]);
      // --fix-collation repairs only the collation drift, leaving the missing key for a human.
      await m.db.query("INSERT INTO customer_personal_google_identities (user_id, company_id, employee_id, subject) VALUES (1001, 10, 101, 'KeepMe')");
      const fixes = await m.schema.collationFixStatements(m.db, m.schema.PERSONAL_GOOGLE_SSO);
      assert.deepEqual(fixes, [
        "ALTER TABLE `customer_personal_google_identities` MODIFY `subject` VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL",
      ]);
      for (const statement of fixes) await m.db.query(statement);
      assert.deepEqual(await m.schema.collationFixStatements(m.db, m.schema.COMPANY_SSO), []);
      assert.equal((await m.pgModel.findIdentityBySubject("KeepMe")).user_id, 1001, "data survives the repair");
      await m.db.query("DELETE FROM customer_personal_google_identities");
    } finally {
      await m.db.query("ALTER TABLE customer_personal_google_identities MODIFY subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL");
      await m.db.query("ALTER TABLE sso_login_transactions ADD UNIQUE KEY uq_sso_tx_handoff (handoff_hash)");
    }
    assert.deepEqual(await m.schema.verifySchema(m.db, m.schema.COMPANY_SSO), []);
    assert.deepEqual(await m.schema.verifySchema(m.db, m.schema.PERSONAL_GOOGLE_SSO), []);
  });

  /* --------------------------- Atomic single use --------------------------- */

  test("concurrent transaction consumption: exactly one wins", async () => {
    const stateHash = m.sso.sha256(crypto.randomUUID());
    await m.ssoModel.createTransaction({ stateHash, browserHash: "b".repeat(64), provider: "google", companyId: 10, nonce: "n", codeVerifier: "v", ttlSeconds: 600 });
    const results = await Promise.all(Array.from({ length: 12 }, () => m.ssoModel.consumeTransaction(stateHash)));
    assert.equal(results.filter(Boolean).length, 1);
  });

  test("expiry is decided by database time", async () => {
    const stateHash = m.sso.sha256(crypto.randomUUID());
    await m.ssoModel.createTransaction({ stateHash, browserHash: "b".repeat(64), provider: "google", companyId: 10, nonce: "n", codeVerifier: "v", ttlSeconds: 0 });
    assert.equal(await m.ssoModel.consumeTransaction(stateHash), null);

    const live = m.sso.sha256(crypto.randomUUID());
    const id = await m.ssoModel.createTransaction({ stateHash: live, browserHash: "b".repeat(64), provider: "google", companyId: 10, nonce: "n", codeVerifier: "v", ttlSeconds: 600 });
    const handoffHash = m.sso.sha256(crypto.randomUUID());
    assert.equal(await m.ssoModel.setHandoff({ transactionId: id, handoffHash, userId: 1001, companyId: 10, ttlSeconds: 0 }), true);
    assert.equal(await m.ssoModel.setHandoff({ transactionId: id, handoffHash: "c".repeat(64), userId: 2001, companyId: 20, ttlSeconds: 120 }), false, "handoff is set once");
    assert.equal(await m.ssoModel.consumeHandoff(handoffHash), null);
  });

  test("concurrent handoff and link-token consumption: exactly one wins", async () => {
    const id = await m.ssoModel.createTransaction({ stateHash: m.sso.sha256(crypto.randomUUID()), browserHash: "b".repeat(64), provider: "google", companyId: 10, nonce: "n", codeVerifier: "v", ttlSeconds: 600 });
    const handoffHash = m.sso.sha256(crypto.randomUUID());
    await m.ssoModel.setHandoff({ transactionId: id, handoffHash, userId: 1001, companyId: 10, ttlSeconds: 120 });
    const handoffs = await Promise.all(Array.from({ length: 12 }, () => m.ssoModel.consumeHandoff(handoffHash)));
    assert.deepEqual(handoffs.filter(Boolean), [{ user_id: 1001, company_id: 10 }]);

    const tokenHash = m.sso.sha256(crypto.randomUUID());
    await m.pgModel.createLinkAuthorization({ tokenHash, userId: 1001, companyId: 10, employeeId: 101, ip: "127.0.0.1", ttlSeconds: 300 });
    const links = await Promise.all(Array.from({ length: 12 }, () => m.pgModel.consumeLinkAuthorization(tokenHash)));
    assert.equal(links.filter(Boolean).length, 1);
  });

  test("Google subjects compare case-sensitively and each is unique", async () => {
    await m.pgModel.createIdentity({ userId: 1001, companyId: 10, employeeId: 101, subject: "CaseSub", email: null });
    await m.pgModel.createIdentity({ userId: 1002, companyId: 10, employeeId: 102, subject: "casesub", email: null });
    assert.equal((await m.pgModel.findIdentityBySubject("CASESUB")), null);
    assert.equal((await m.pgModel.findIdentityBySubject("CaseSub")).user_id, 1001);
    await assert.rejects(m.pgModel.createIdentity({ userId: 2001, companyId: 20, employeeId: 201, subject: "CaseSub" }), { code: "ER_DUP_ENTRY" });
    await assert.rejects(m.pgModel.createIdentity({ userId: 1001, companyId: 10, employeeId: 101, subject: "other" }), { code: "ER_DUP_ENTRY" });
    await m.db.query("DELETE FROM customer_personal_google_identities");
  });

  test("concurrent duplicate company links: one row, every caller gets the same customer", async () => {
    const identity = { companyId: 10, provider: "google", issuer: "https://accounts.google.com", subject: "race-subject", email: "asha@acme.test" };
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => m.sso.linkIdentity(identity)));
    assert.ok(results.every((r) => r.status === "fulfilled" && r.value.userId === 1001), JSON.stringify(results.map((r) => r.reason?.code)));
    assert.equal(await count("SELECT COUNT(*) n FROM customer_sso_identities WHERE subject = 'race-subject'"), 1);
    await m.db.query("DELETE FROM customer_sso_identities");
  });

  test("first-login reward is granted once under concurrent logins", async () => {
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => m.wallet.createWalletOnFirstLogin(2001)));
    assert.ok(results.every((r) => r.status === "fulfilled"), "no login fails because of the race");
    assert.equal(results.filter((r) => r.value === true).length, 1);
    assert.equal(await count("SELECT COUNT(*) n FROM customer_wallet WHERE user_id = 2001"), 1);
    assert.equal(await count("SELECT COUNT(*) n FROM wallet_transactions WHERE user_id = 2001"), 1);
  });

  /* ----------------------------- End to end ----------------------------- */

  test("company SSO end to end: admin setup, sign-in, exchange, session, one reward", async () => {
    const actor = { user_id: 1, role: "admin" };
    let overview = await m.adminService.addDomain(10, "acme.test", actor);
    await m.adminService.verifyDomain(10, overview.domains[0].id, "manual", actor);
    overview = await m.adminService.saveSettings(10, { provider: "google", enabled: true }, actor);
    assert.equal(overview.settings.enabled, true);
    assert.equal(await m.adminService.canManageCompany({ user_id: 18, role: "rm" }, 10), true);
    assert.equal(await m.adminService.canManageCompany({ user_id: 18, role: "rm" }, 20), false);

    const bodies = [];
    for (let i = 0; i < 2; i += 1) {
      const startRes = createRes();
      await m.ssoController.start({ query: { email: "asha@acme.test" } }, startRes);
      assert.equal(startRes.statusCode, 303, JSON.stringify(startRes.body));
      const state = new URL(startRes.redirectedTo).searchParams.get("state");
      assert.equal(await count("SELECT COUNT(*) n FROM sso_login_transactions WHERE state_hash = ?", [state]), 0, "raw state is never stored");

      const query = idp.approve(startRes.redirectedTo, {
        iss: "https://accounts.google.com", sub: "g-asha", email: "asha@acme.test", email_verified: true, hd: "acme.test",
      });
      const cbRes = createRes();
      await m.ssoController.callback({ params: { provider: "google" }, query, headers: { cookie: `rp_sso_tx=${startRes.cookies[0].value}` } }, cbRes);
      const code = new URL(cbRes.redirectedTo).hash.match(/^#code=([A-Za-z0-9_-]+)$/)?.[1];
      assert.ok(code, cbRes.redirectedTo);

      const exRes = createRes();
      await m.ssoController.exchange({ body: { code }, ip: "127.0.0.1", get: () => "test-agent" }, exRes);
      assert.equal(exRes.body.success, true, JSON.stringify(exRes.body));
      bodies.push(exRes.body);
    }
    assert.equal(bodies[0].firstLoginReward.awarded, true);
    assert.equal(bodies[1].firstLoginReward.awarded, false);
    assert.equal(bodies[0].user.userId, 1001);
    assert.ok(bodies[0].accessToken && bodies[0].refreshToken);
    assert.equal(await count("SELECT COUNT(*) n FROM customer_auth_sessions WHERE user_id = 1001"), 2);
    assert.equal(await count("SELECT COUNT(*) n FROM customer_sso_identities WHERE user_id = 1001"), 1);
    assert.equal(await count("SELECT COUNT(*) n FROM wallet_transactions WHERE user_id = 1001"), 1);
    assert.equal(sent.filter((type) => type === "first_login_reward").length, 1);

    overview = await m.adminService.deleteDomain(10, overview.domains[0].id, actor);
    assert.equal(overview.sso_disabled, true);
    assert.equal(overview.settings.enabled, false);
  });

  test("personal Gmail end to end: OTP-issued link, link, sign-in, exchange", async () => {
    const issued = await m.personal.issueLinkAuthorizationAfterOtp({ requested: true, otpVerified: true, userId: 2001, companyId: 20, employeeId: 201, ip: "127.0.0.1" });
    assert.ok(issued.linkToken, JSON.stringify(issued));

    const linkRes = createRes();
    await m.pgController.linkStart({ body: { link_token: issued.linkToken }, get: (h) => ({ origin: "http://localhost:5173" }[h.toLowerCase()]) }, linkRes);
    assert.equal(linkRes.statusCode, 303);
    const gmail = { iss: "https://accounts.google.com", sub: "g-bo-personal", email: "bo.personal@gmail.com", email_verified: true };
    const cb = createRes();
    await m.pgController.callback({ query: idp.approve(linkRes.redirectedTo, gmail), headers: { cookie: `rp_sso_pg_tx=${linkRes.cookies[0].value}` } }, cb);
    assert.equal(cb.redirectedTo, "http://localhost:5173/employee-login/sso/personal-google/linked?status=success");

    const startRes = createRes();
    await m.pgController.start({}, startRes);
    const loginCb = createRes();
    await m.pgController.callback({ query: idp.approve(startRes.redirectedTo, gmail), headers: { cookie: `rp_sso_pg_tx=${startRes.cookies[0].value}` } }, loginCb);
    const code = new URL(loginCb.redirectedTo).hash.match(/^#code=([A-Za-z0-9_-]+)&flow=personal-google$/)?.[1];
    assert.ok(code, loginCb.redirectedTo);
    const exRes = createRes();
    await m.pgController.exchange({ body: { code }, ip: "127.0.0.1", get: () => "" }, exRes);
    assert.equal(exRes.body.success, true, JSON.stringify(exRes.body));
    assert.equal(exRes.body.user.userId, 2001);
    assert.equal(exRes.body.firstLoginReward.awarded, false, "2001 got its reward in the concurrency test");

    const replay = createRes();
    await m.pgController.exchange({ body: { code }, ip: "127.0.0.1", get: () => "" }, replay);
    assert.equal(replay.body.code, "SSO_HANDOFF_INVALID");
  });
}
