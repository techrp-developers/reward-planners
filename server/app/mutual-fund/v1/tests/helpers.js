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
  fundMeta: [["scheme_code"]],
  fundNav: [["amfi_code", "nav_date"]],
  fundReturns: [["amfi_code"]],
  watchlist: [["user_id", "scheme_code"]],
  sipRules: [["scheme_code", "frequency", "txn_mode"]],
  acceptances: [["user_id", "document", "version"]],
  calendar: [["settlement_type", "trading_date"]],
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
    async pruneNav(beforeDate) {
      const newest = new Map();
      for (const row of tables.nav) if (!newest.has(row.scheme_code) || String(row.nav_date) > newest.get(row.scheme_code)) newest.set(row.scheme_code, String(row.nav_date));
      const before = tables.nav.length;
      tables.nav = tables.nav.filter((row) => String(row.nav_date) >= beforeDate || String(row.nav_date) === newest.get(row.scheme_code));
      return before - tables.nav.length;
    },
    async upsertCalendar(rows) {
      for (const row of rows) {
        const key = { settlement_type: row.settlement_type, trading_date: row.trading_date };
        if (!(await repo.update("calendar", key, row))) await repo.insert("calendar", row);
      }
    },
    async calendarFrom(type, fromDate, limit = 5) {
      return tables.calendar
        .filter((row) => row.settlement_type === type && String(row.trading_date) >= fromDate)
        .sort((a, b) => String(a.trading_date).localeCompare(String(b.trading_date)))
        .slice(0, limit)
        .map((row) => ({ trading_date: row.trading_date, funds_pay_in: row.funds_pay_in, funds_pay_out: row.funds_pay_out }));
    },
    async upsertSipRules(rows) {
      for (const row of rows) {
        const key = { scheme_code: row.scheme_code, frequency: row.frequency, txn_mode: row.txn_mode };
        if (!(await repo.update("sipRules", key, row))) await repo.insert("sipRules", row);
      }
    },
    async sipRulesFor(code) { return tables.sipRules.filter((row) => row.scheme_code === code).map((row) => ({ ...row })); },
    async countByStatus(table) {
      const counts = {};
      for (const row of tables[table]) counts[row.status] = (counts[row.status] || 0) + 1;
      return counts;
    },
    async changedSince(table, since, limit = 500) {
      return tables[table]
        .filter((row) => String(row.updated_at || row.created_at || "") >= since)
        .sort((a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)) || b.id - a.id)
        .slice(0, limit)
        .map((row) => ({ ...row }));
    },
    async remove(table, where) {
      const before = tables[table].length;
      tables[table] = tables[table].filter((row) => !matches(row, where));
      return before - tables[table].length;
    },
    async schemesForMapping() { return tables.schemes.filter((row) => row.isin).map((row) => ({ scheme_code: row.scheme_code, isin: row.isin })); },
    async upsertFundMeta(rows) {
      for (const row of rows) {
        if (!(await repo.update("fundMeta", { scheme_code: row.scheme_code }, row))) await repo.insert("fundMeta", row);
      }
    },
    async upsertFundNavs(rows) {
      for (const row of rows) {
        const key = { amfi_code: row.amfi_code, nav_date: row.nav_date };
        if (!(await repo.update("fundNav", key, { nav: row.nav }))) await repo.insert("fundNav", row);
      }
    },
    async fundNavSeries(amfiCode, fromDate = "1900-01-01") {
      return tables.fundNav
        .filter((row) => row.amfi_code === amfiCode && String(row.nav_date) >= fromDate)
        .sort((a, b) => String(a.nav_date).localeCompare(String(b.nav_date)))
        .map((row) => ({ nav_date: row.nav_date, nav: row.nav }));
    },
    async upsertFundReturns(row) {
      if (!(await repo.update("fundReturns", { amfi_code: row.amfi_code }, row))) await repo.insert("fundReturns", row);
    },
    async amfiCodesWithHistory() {
      return [...new Set(tables.fundMeta.filter((row) => row.history_synced_at).map((row) => row.amfi_code))];
    },
    ...(() => {
      // The same joins and rules as the SQL: one code per fund, "-L1" duplicates hidden.
      const joined = (meta) => {
        const scheme = tables.schemes.find((row) => row.scheme_code === meta.scheme_code);
        if (!scheme) return null;
        const returns = tables.fundReturns.find((row) => row.amfi_code === meta.amfi_code) || {};
        return {
          ...meta, scheme_name: scheme.scheme_name, min_purchase_amount: scheme.min_purchase_amount ?? null,
          purchase_allowed: scheme.purchase_allowed ?? null, redemption_allowed: scheme.redemption_allowed ?? null,
          latest_nav: returns.latest_nav ?? null, latest_nav_date: returns.latest_nav_date ?? null, history_start: returns.history_start ?? null,
          return_1m: returns.return_1m ?? null, return_3m: returns.return_3m ?? null, return_6m: returns.return_6m ?? null,
          return_1y: returns.return_1y ?? null, return_3y: returns.return_3y ?? null, return_5y: returns.return_5y ?? null,
        };
      };
      const onePerFund = () => {
        const first = new Map();
        for (const meta of tables.fundMeta) {
          if (/-L[0-9]+$/.test(meta.scheme_code)) continue;
          if (!first.has(meta.amfi_code) || meta.id < first.get(meta.amfi_code).id) first.set(meta.amfi_code, meta);
        }
        return [...first.values()];
      };
      const filtered = (filters) => onePerFund().map(joined).filter(Boolean).filter((row) => {
        if (filters.plan && row.plan !== filters.plan) return false;
        if (filters.option && row.option_type !== filters.option) return false;
        if (filters.schemeClass && row.scheme_class !== filters.schemeClass) return false;
        if (filters.category && row.category !== filters.category) return false;
        if (filters.fundHouse && row.fund_house !== filters.fundHouse) return false;
        if (filters.purchasable && row.purchase_allowed !== "Y") return false;
        if (filters.search) {
          const text = filters.search.toLowerCase();
          if (![row.base_name, row.fund_house, row.scheme_name].some((value) => String(value || "").toLowerCase().includes(text))) return false;
        }
        return true;
      });
      return {
        async listFunds(filters, { sort = "name", order = "asc", limit = 20, offset = 0 } = {}) {
          const rows = filtered(filters);
          const key = sort === "name" ? "base_name" : sort;
          const sign = String(order).toLowerCase() === "desc" ? -1 : 1;
          rows.sort((a, b) => {
            if (key !== "base_name") {
              if (a[key] === null && b[key] !== null) return 1;
              if (b[key] === null && a[key] !== null) return -1;
            }
            const diff = key === "base_name" ? String(a[key]).localeCompare(String(b[key])) : Number(a[key]) - Number(b[key]);
            return sign * (diff || 0) || String(a.base_name).localeCompare(String(b.base_name));
          });
          return { total: rows.length, rows: rows.slice(offset, offset + limit) };
        },
        async fundCategories(filters) {
          const counts = new Map();
          for (const row of filtered(filters)) {
            const key = `${row.scheme_class}|${row.category}`;
            counts.set(key, { scheme_class: row.scheme_class, category: row.category, funds: (counts.get(key)?.funds || 0) + 1 });
          }
          return [...counts.values()].sort((a, b) => `${a.scheme_class}${a.category}`.localeCompare(`${b.scheme_class}${b.category}`));
        },
        async fundByCode(code) {
          const meta = tables.fundMeta.find((row) => row.scheme_code === code);
          return meta ? joined(meta) : null;
        },
        async fundVariants(baseName, fundHouse) {
          return onePerFund().filter((meta) => meta.base_name === baseName && (meta.fund_house ?? null) === (fundHouse ?? null))
            .map(joined).filter(Boolean);
        },
        async fundsByCodes(codes) {
          return tables.fundMeta.filter((meta) => codes.includes(meta.scheme_code)).map(joined).filter(Boolean);
        },
      };
    })(),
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
    fatcaImage: () => ({ status: "100", message: "Image Uploaded Successfully." }),
    elog: (body) => ({ ...body, elog_status: "100", elog_status_message: "eLog Uploaded Successfully!!" }),
    clientDetail: (body) => report([{
      client_code: body.client_code, ucc_status: "Active", ucc_remediation: " ", auth_status: "SUCCESS", first_holder_auth_status: "SUCCESS",
      first_holder_fatca_exists: "Y", first_holder_eLog_exists: "Y", first_holder_normal_aof_exists: "N", bank1_status: "ACTIVE",
    }]),
    clientAuth: (body) => report([{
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

/** Stands in for AMFI and mfapi.in. A test registers a reply by URL fragment. */
function fakePublicHttp() {
  const replies = [];
  const calls = [];
  const find = (url) => {
    calls.push(url);
    const hit = replies.find(([fragment]) => url.includes(fragment));
    if (!hit) throw new Error(`No fake reply for ${url}`);
    if (hit[1] instanceof Error) throw hit[1];
    return typeof hit[1] === "function" ? hit[1](url) : hit[1];
  };
  return {
    calls,
    on(fragment, reply) { replies.unshift([fragment, reply]); },
    getText: async (url) => find(url),
    getJson: async (url) => find(url),
  };
}

const TEST_ENV = {
  NSE_BASE_URL: "https://nse.test", NSE_MEMBER_CODE: "12345", NSE_LOGIN_USER_ID: "ADMIN",
  NSE_API_SECRET: "secret", NSE_MEMBER_LICENSE_KEY: "license",
  MF_DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  NSE_ARN_CODE: "ARN-1", NSE_EUIN: "E123456", MF_CALLBACK_BASE_URL: "https://app.test",
  MF_ELOG_ENABLED: "true",
};

/** The real router over HTTP. The x-user header stands in for the signed-in user. */
async function startApp(env = TEST_ENV, { repo = memoryRepo() } = {}) {
  const nse = fakeNse();
  const http = fakePublicHttp();
  const config = loadConfig(env);
  const services = createServices({ repo, nse, config, publicHttp: http });
  const auth = (req, res, next) => {
    const userId = Number(req.get("x-user"));
    if (!userId) return res.status(401).json({ success: false });
    req.user = { user_id: userId };
    return next();
  };
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  const router = createInvestRouter({ services, config, auth, adminAuth: [(req, res) => res.status(403).json({})] });
  app.use("/v1/mf", router);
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

  return { repo, nse, http, services, config, call, origin, router, close: () => new Promise((resolve) => server.close(resolve)) };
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
