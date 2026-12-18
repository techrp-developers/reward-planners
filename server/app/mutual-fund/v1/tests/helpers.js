/** Test doubles: an in-memory repository and a scripted NSE. No database or network. */
const express = require("express");
const { createServices } = require("../services");
const { createInvestRouter } = require("../routes/investRoute");
const { loadConfig } = require("../config");
const { todayIso } = require("../utils/dates");

// The same unique keys as the SQL migration.
const UNIQUE = {
  investors: [["user_id"], ["client_code"], ["pan_hash"]],
  banks: [["user_id", "account_hash"]],
  mandates: [["user_id", "idempotency_key"], ["member_mandate_no"]],
  orders: [["user_id", "idempotency_key"], ["member_unique_id"]],
  plans: [["user_id", "idempotency_key"], ["member_unique_id"]],
  payments: [["user_id", "idempotency_key"], ["callback_token"], ["nse_ref_no"]],
  schemes: [["scheme_code"]],
  nav: [["scheme_code", "nav_date"]],
};

const matches = (row, where) => Object.entries(where).every(([key, value]) => {
  if (value === null) return row[key] == null;
  if (Array.isArray(value)) return value.map(String).includes(String(row[key]));
  return String(row[key]) === String(value);
});

function memoryRepo() {
  const tables = Object.fromEntries(Object.keys(UNIQUE).map((name) => [name, []]));
  let nextId = 0;
  const assertUnique = (table, row) => {
    for (const columns of UNIQUE[table]) {
      if (columns.some((column) => row[column] == null)) continue;
      if (tables[table].some((other) => other.id !== row.id && columns.every((c) => String(other[c]) === String(row[c])))) {
        throw Object.assign(new Error("duplicate"), { code: "ER_DUP_ENTRY" });
      }
    }
  };
  const repo = {
    tables,
    async insert(table, data) {
      const row = { created_at: `${todayIso()} 10:00:00`, ...data, id: (nextId += 1) };
      assertUnique(table, row);
      tables[table].push(row);
      return row.id;
    },
    async findMany(table, where, { limit = 100, offset = 0 } = {}) {
      return tables[table].filter((row) => matches(row, where)).reverse().slice(offset, offset + limit).map((row) => ({ ...row }));
    },
    async findOne(table, where) {
      return (await repo.findMany(table, where, { limit: 1 }))[0] || null;
    },
    async update(table, where, patch) {
      const rows = tables[table].filter((row) => matches(row, where));
      for (const row of rows) {
        assertUnique(table, { ...row, ...patch });
        Object.assign(row, patch);
      }
      return rows.length;
    },
    async upsertSchemes(rows) {
      for (const row of rows) {
        if (!(await repo.update("schemes", { scheme_code: row.scheme_code }, row))) await repo.insert("schemes", row);
      }
    },
    async searchSchemes() { return tables.schemes; },
    async upsertNavs(rows) {
      for (const row of rows) {
        const key = { scheme_code: row.scheme_code, nav_date: row.nav_date };
        if (!(await repo.update("nav", key, { nav: row.nav }))) await repo.insert("nav", row);
      }
    },
    async navSeries(codes, fromDate) {
      return tables.nav
        .filter((row) => codes.includes(row.scheme_code) && String(row.nav_date) >= fromDate)
        .sort((a, b) => String(a.nav_date).localeCompare(String(b.nav_date)))
        .map((row) => ({ ...row }));
    },
    async latestNavs(codes) {
      const latest = new Map();
      for (const row of tables.nav) {
        if (!codes.includes(row.scheme_code)) continue;
        const seen = latest.get(row.scheme_code);
        if (!seen || String(row.nav_date) > String(seen.nav_date)) latest.set(row.scheme_code, row);
      }
      return [...latest.values()].map((row) => ({ ...row }));
    },
    async findScheme(code) { return tables.schemes.find((row) => row.scheme_code === code) || null; },
    async schemesByCode(codes) { return tables.schemes.filter((row) => codes.includes(row.scheme_code)); },
  };
  return repo;
}

/** Replies the way the spec shows NSE succeeding; a test can override any endpoint. */
function fakeNse() {
  let sequence = 0;
  const number = () => `46000000${String((sequence += 1)).padStart(4, "0")}`;
  const echo = (wrapper, extra) => (body) => ({ [wrapper]: body[wrapper].map((item) => ({ ...item, ...extra() })) });
  const registered = () => echo("reg_data", () => ({ reg_id: number(), reg_status: "REG_SUCCESS", reg_remark: "" }));
  const cancelled = (status) => (body) => ({ reg_data: [{ ...body.can_data[0], can_status: status }] });
  const report = (rows) => ({ response_status: "S", report_data_total: String(rows.length), report_data: rows });

  const defaults = {
    ucc: echo("reg_details", () => ({ reg_id: "1", reg_status: "REG_SUCCESS", reg_remark: "" })),
    fatca: echo("reg_details", () => ({ reg_status: "REG_SUCCESS" })),
    elog: (body) => ({ ...body, elog_status: "100", elog_status_message: "eLog Uploaded Successfully!!" }),
    clientDetail: (body) => report([{
      client_code: body.client_code, auth_status: "SUCCESS", first_holder_auth_status: "SUCCESS",
      first_holder_fatca_exists: "Y", first_holder_elog_exists: "Y", first_holder_aof_exists: "N", bank1_status: "ACTIVE",
    }]),
    order: echo("transaction_details", () => ({ trxn_order_id: number(), trxn_status: "TRXN SUCCESS", trxn_remark: "" })),
    switchOrder: echo("transaction_details", () => ({ trxn_so_order_id: number(), trxn_si_order_id: number(), trxn_status: "TRXN SUCCESS" })),
    orderCancel: cancelled("CAN SUCCESS"),
    sipCancel: cancelled("CAN_SUCCESS"),
    xsipCancel: cancelled("CAN_SUCCESS"),
    stpCancel: cancelled("CAN_SUCCESS"),
    swpCancel: cancelled("CAN_SUCCESS"),
    dailyXsipCancel: cancelled("CAN_SUCCESS"),
    payment: (body) => ({ ...body, status: "success", short_url: "https://nse.test/pay", basket_id: "B1" }),
    mandate: registered(), sip: registered(), xsip: registered(), stp: registered(), swp: registered(), sipTopup: registered(),
    getLink: () => ({ firstHolderLink: "https://nse.test/auth", errorMessage: "" }),
    resendComm: () => ({ response_status: "S" }),
    orderLifecycle: () => report([]),
    allotments: () => report([]),
    elogReport: () => report([]),
    aofReport: () => report([]),
  };

  const calls = [];
  const overrides = {};
  return {
    calls,
    on(name, reply) { overrides[name] = reply; },
    reset(name) { delete overrides[name]; },
    sent: (name) => calls.filter((call) => call.name === name),
    report,
    async post(name, body) {
      calls.push({ name, body });
      const reply = overrides[name] || defaults[name];
      if (!reply) throw new Error(`No fake reply for ${name}`);
      return typeof reply === "function" ? reply(body) : reply;
    },
  };
}

const TEST_ENV = {
  NSE_BASE_URL: "https://nse.test", NSE_MEMBER_CODE: "12345", NSE_LOGIN_USER_ID: "ADMIN",
  NSE_API_SECRET: "secret", NSE_MEMBER_LICENSE_KEY: "license",
  MF_DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  NSE_ARN_CODE: "ARN-1", NSE_EUIN: "E123456", MF_CALLBACK_BASE_URL: "https://app.test",
};

/** The real router over HTTP. The x-user header stands in for the signed-in user. */
async function startApp(env = TEST_ENV, { repo = memoryRepo() } = {}) {
  const nse = fakeNse();
  const config = loadConfig(env);
  const services = createServices({ repo, nse, config });
  const auth = (req, res, next) => {
    const userId = Number(req.get("x-user"));
    if (!userId) return res.status(401).json({ success: false });
    req.user = { user_id: userId };
    return next();
  };
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/v1/mf", createInvestRouter({ services, config, auth, adminAuth: [(req, res) => res.status(403).json({})] }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${server.address().port}/v1/mf`;

  let keys = 0;
  async function call(method, path, { user = 1, body, key } = {}) {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(user ? { "x-user": String(user) } : {}),
        ...(method === "POST" ? { "Idempotency-Key": key || `test-key-${(keys += 1)}-abcdef` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  }

  return { repo, nse, services, config, call, close: () => new Promise((resolve) => server.close(resolve)) };
}

const uccInput = (overrides = {}) => ({
  primary_holder_first_name: "RAHUL", primary_holder_last_name: "SHARMA", primary_holder_dob: "1990-06-15",
  primary_holder_pan: "ABCPS1234K", primary_holder_kyc_type: "K", tax_status: "01", gender: "M",
  occupation_code: "01", holding_nature: "SI", client_type: "P", div_pay_mode: "04",
  address_1: "FLAT 12", city: "MUMBAI", state: "MA", pincode: "400001", country: "INDIA",
  email: "rahul@example.com", communication_mode: "E", indian_mobile_no: "9876543210", paperless_flag: "Z",
  mobile_declaration_flag: "SE", email_declaration_flag: "SE", nomination_opt: "Y", nomination_authentication: "O",
  banks: [{ account_type: "SB", account_no: "123456789012", ifsc: "SBIN0000018" }],
  nominees: [{ name: "SUNITA SHARMA", relationship: "MOTHER", applicable: "100", minor_flag: "N" }],
  ...overrides,
});

const fatcaInput = {
  place_of_birth: "MUMBAI", country_of_birth: "IN", address_type: "1", tax_res1: "IN", tpin1: "ABCPS1234K",
  id1_type: "C", source_of_wealth: "01", income_slab: "32", pep_flag: "N", occupation_code: "01", occupation_type: "S",
};

/** Registers and activates an investor through the real endpoints. */
async function activate(app, user = 1, overrides = {}) {
  const registered = await app.call("POST", "/onboarding/ucc", { user, body: uccInput(overrides) });
  if (registered.status !== 201) throw new Error(`UCC failed: ${JSON.stringify(registered.body)}`);
  await app.call("POST", "/onboarding/refresh", { user });
}

module.exports = { memoryRepo, fakeNse, startApp, activate, uccInput, fatcaInput, TEST_ENV };
