const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { test } = require("node:test");

const { HealthProfileModel } = require("../models/healthProfileModel");
const {
  resolveLabstackConfig,
  assertLabstackConfigured,
  LabstackConfigError,
} = require("../services/labstackConfig");
const {
  LabstackService,
  LabstackServiceError,
  buildUniqueMemberId,
  normalizeMobile,
  formatDateOnly,
  buildGenerateTokenRequest,
  validateFeedbackPayload,
  validateSlotsQuery,
} = require("../services/labstackService");
const { createLabstackController } = require("../controllers/labstackController");
const { createLabstackRouter } = require("../routes/labstackRoute");

function makeSampleProfile(overrides = {}) {
  return {
    userId: 37,
    name: "Asha Sharma",
    email: "asha@example.com",
    phone: "+91 98765-43210",
    dob: "1992-05-15",
    gender: "female",
    address: {
      address_id: 10,
      address1: "101 MG Road",
      address2: "Suite 4",
      landmark: "Near Metro",
      city: "Mumbai",
      state_name: "Maharashtra",
      zipcode: "400001",
      contact_phone: "9876543210",
    },
    requestedAddressMissing: false,
    ...overrides,
  };
}

function makeBaseEnv(overrides = {}) {
  return {
    NODE_ENV: "development",
    LABSTACK_WIDGET_BASE_URL: "https://widget.labstack.in/",
    LABSTACK_CONSOLE_BASE_URL: "https://integration.labstack.in/",
    LABSTACK_API_KEY: "test-api-key-123",
    LABSTACK_WIDGET_CONFIG_ID: "39",
    LABSTACK_GYM_WIDGET_CONFIG_ID: "48",
    ...overrides,
  };
}

async function withServer(app, run) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await run(baseUrl);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test("config resolves URLs cleanly and rejects unsafe production settings", () => {
  const cfg = resolveLabstackConfig(makeBaseEnv());
  assert.equal(cfg.widgetBaseUrl, "https://widget.labstack.in");
  assert.equal(cfg.consoleBaseUrl, "https://integration.labstack.in");
  assert.equal(cfg.embedScriptUrl, "https://widget.labstack.in/embed.js");
  assert.equal(cfg.defaultConfigId, 39);
  assert.equal(cfg.gymConfigId, 48);
  assert.equal(cfg.isConfigured, true);
  assert.equal(cfg.isGymConfigured, true);

  assert.throws(
    () =>
      assertLabstackConfigured({
        NODE_ENV: "development",
        LABSTACK_WIDGET_BASE_URL: "https://widget.labstack.in",
      }),
    (err) => err instanceof LabstackConfigError && err.statusCode === 503 && err.code === "LABSTACK_NOT_CONFIGURED",
  );

  assert.throws(
    () =>
      resolveLabstackConfig({
        NODE_ENV: "production",
        LABSTACK_WIDGET_BASE_URL: "http://widget.labstack.in",
        LABSTACK_API_KEY: "k",
      }),
    (err) => err instanceof LabstackConfigError && err.code === "LABSTACK_CONFIG_INVALID",
  );
});

test("mobile and calendar date normalizers handle real formats and reject bad dates", () => {
  assert.equal(normalizeMobile("+91 98765-43210"), "9876543210");
  assert.equal(normalizeMobile("09876543210"), "9876543210");
  assert.equal(normalizeMobile("12345"), null);
  assert.throws(
    () => normalizeMobile("12345", { strict: true }),
    (err) => err instanceof LabstackServiceError && err.statusCode === 400,
  );

  assert.equal(formatDateOnly("1992-05-15"), "1992-05-15");
  assert.equal(formatDateOnly("1992-05-15T10:30:00.000Z"), "1992-05-15");
  assert.equal(formatDateOnly("15-05-1992"), "1992-05-15");
  assert.equal(formatDateOnly("0000-00-00"), null);
  assert.equal(formatDateOnly("2026-02-30"), null);
  assert.throws(
    () => formatDateOnly("2026-02-30", { strict: true }),
    (err) => err instanceof LabstackServiceError && err.statusCode === 400,
  );
});

test("buildGenerateTokenRequest constructs Case 2 dynamic member with deterministic uniqueId and no internal userId leak", () => {
  const config = resolveLabstackConfig(makeBaseEnv());
  const built = buildGenerateTokenRequest({
    userId: 37,
    profile: makeSampleProfile(),
    input: {
      flags: ["corporate_wellness", "corporate_wellness"],
      expiresInSeconds: 7200,
      member: {
        uniqueId: "SPOOFED_OTHER_USER",
        dependents: [{ name: "Rohan Sharma", dateOfBirth: "2015-08-12", gender: "male" }],
        policies: [{ planId: "PLAN-1", policyStartDate: "2026-01-01", policyEndDate: "2026-12-31" }],
      },
    },
    config,
  });

  assert.equal(built.memberMode, "member");
  assert.equal(built.uniqueId, "RP_USER_37");
  assert.equal(built.payload.configId, 39);
  assert.deepEqual(built.payload.flags, ["corporate_wellness"]);
  assert.equal(built.payload.expiresInSeconds, 7200);
  assert.equal(built.payload.member.uniqueId, "RP_USER_37");
  assert.equal(built.payload.member.userId, undefined);
  assert.equal(built.payload.member.name, "Asha Sharma");
  assert.equal(built.payload.member.mobile, "9876543210");
  assert.equal(built.payload.member.dateOfBirth, "1992-05-15");
  assert.equal(built.payload.member.gender, "Female");
  assert.equal(built.payload.member.address, "101 MG Road, Suite 4, Near Metro");
  assert.equal(built.payload.member.city, "Mumbai");
  assert.equal(built.payload.member.state, "Maharashtra");
  assert.equal(built.payload.member.pincode, "400001");
  assert.deepEqual(built.payload.member.dependents, [
    {
      name: "Rohan Sharma",
      mobile: "9876543210",
      dateOfBirth: "2015-08-12",
      gender: "Male",
    },
  ]);
  assert.deepEqual(built.payload.member.policies, [
    { planId: "PLAN-1", policyStartDate: "2026-01-01", policyEndDate: "2026-12-31" },
  ]);
});

test("buildGenerateTokenRequest enforces mutual exclusion, Case 3 OTP fallback, and Case 1 IDOR guard", () => {
  const config = resolveLabstackConfig(makeBaseEnv());

  assert.throws(
    () =>
      buildGenerateTokenRequest({
        userId: 37,
        profile: makeSampleProfile(),
        input: { member: { name: "Asha" }, memberUniqueIds: ["RP_USER_37"] },
        config,
      }),
    (err) => err instanceof LabstackServiceError && err.code === "CONFLICTING_MEMBER_FIELDS",
  );

  assert.throws(
    () =>
      buildGenerateTokenRequest({
        userId: 37,
        profile: makeSampleProfile(),
        input: { memberUniqueIds: ["RP_USER_99"] },
        config,
      }),
    (err) => err instanceof LabstackServiceError && err.statusCode === 403 && err.code === "FORBIDDEN_MEMBER_UNIQUE_ID",
  );

  const ownIds = buildGenerateTokenRequest({
    userId: 37,
    profile: makeSampleProfile(),
    input: { memberUniqueIds: [buildUniqueMemberId(37)] },
    config,
  });
  assert.equal(ownIds.memberMode, "memberUniqueIds");
  assert.deepEqual(ownIds.payload.memberUniqueIds, ["RP_USER_37"]);
  assert.equal(ownIds.payload.member, undefined);

  const otpFallback = buildGenerateTokenRequest({
    userId: 37,
    profile: makeSampleProfile({ phone: null, address: null }),
    input: {},
    config,
  });
  assert.equal(otpFallback.memberMode, "otp");
  assert.deepEqual(otpFallback.payload, { configId: 39 });

  const gymRequest = buildGenerateTokenRequest({
    userId: 37,
    profile: makeSampleProfile(),
    input: { widgetType: "gym" },
    config,
  });
  assert.equal(gymRequest.payload.configId, 48);

  const labRequest = buildGenerateTokenRequest({
    userId: 37,
    profile: makeSampleProfile(),
    input: { widgetType: "lab" },
    config,
  });
  assert.equal(labRequest.payload.configId, 39);

  assert.throws(
    () =>
      buildGenerateTokenRequest({
        userId: 37,
        profile: makeSampleProfile(),
        input: { widgetType: "gym" },
        config: resolveLabstackConfig(makeBaseEnv({ LABSTACK_GYM_WIDGET_CONFIG_ID: "" })),
      }),
    (err) => err instanceof LabstackConfigError && err.statusCode === 503 && err.code === "LABSTACK_GYM_NOT_CONFIGURED",
  );

  assert.throws(
    () =>
      buildGenerateTokenRequest({
        userId: 37,
        profile: makeSampleProfile(),
        input: { widgetType: "unknown" },
        config,
      }),
    (err) => err instanceof LabstackServiceError && err.statusCode === 400 && err.code === "INVALID_WIDGET_TYPE",
  );

  assert.throws(
    () =>
      buildGenerateTokenRequest({
        userId: 37,
        profile: makeSampleProfile({ phone: null, address: null }),
        input: { requirePreVerified: true },
        config,
      }),
    (err) => err instanceof LabstackServiceError && err.statusCode === 400 && err.code === "MEMBER_DETAILS_INCOMPLETE",
  );
});

test("HealthProfileModel loads core user, selected owned address, and optional profile tables safely", async () => {
  const executed = [];
  const fakeDb = {
    async execute(sql, params) {
      executed.push({ sql, params });
      if (sql.includes("FROM customer c")) {
        return [[{
          user_id: 37,
          name: "Asha",
          email: "asha@example.com",
          phone: null,
          company_user_id: 5,
          employee_name: "Asha Emp",
          employee_email: "asha.emp@corp.com",
          employee_phone: "9876543210",
          employee_dob: "1992-05-15",
        }]];
      }
      if (sql.includes("ca.address_id = ?")) {
        return [[{
          address_id: 12,
          address1: "Plot 8",
          address2: null,
          landmark: "BKC",
          city: "Mumbai",
          zipcode: "400051",
          state_name: "Maharashtra",
          contact_phone: "9876543210",
        }]];
      }
      if (sql.includes("FROM fitness_profiles")) {
        return [[{ gender: "female" }]];
      }
      if (sql.includes("FROM gmc_employee")) {
        throw new Error("ER_NO_SUCH_TABLE");
      }
      return [[]];
    },
  };

  const model = new HealthProfileModel(fakeDb);
  const profile = await model.getCustomerMemberProfile(37, { addressId: 12 });
  assert.equal(profile.phone, "9876543210");
  assert.equal(profile.dob, "1992-05-15");
  assert.equal(profile.gender, "female");
  assert.equal(profile.address.address_id, 12);
  assert.equal(profile.requestedAddressMissing, false);

  const missingAddrDb = {
    async execute(sql) {
      if (sql.includes("FROM customer c")) {
        return [[{ user_id: 37, name: "Asha", email: "asha@example.com", phone: "9876543210" }]];
      }
      return [[]];
    },
  };
  const missingProfile = await new HealthProfileModel(missingAddrDb).getCustomerMemberProfile(37, { addressId: 999 });
  assert.equal(missingProfile.requestedAddressMissing, true);
});

test("slots and feedback validators enforce LabStack API v1.3 contracts", () => {
  assert.deepEqual(validateSlotsQuery({ pincode: "400001", date: "2026-12-08" }), {
    date: "2026-12-08",
    pincode: "400001",
  });
  assert.deepEqual(validateSlotsQuery({ latitude: "18.938", longitude: "72.836", date: "2026-12-08" }), {
    date: "2026-12-08",
    latitude: 18.938,
    longitude: 72.836,
  });
  assert.throws(() => validateSlotsQuery({ pincode: "400001" }), /date query parameter/);
  assert.throws(() => validateSlotsQuery({ date: "2026-12-08" }), /pincode or both latitude and longitude/);

  assert.deepEqual(
    validateFeedbackPayload({
      orderId: 47585,
      feedbackType: "SAMPLE_COLLECTION",
      rating: 4,
      phleboOnTime: false,
      goodPhleboBehavior: true,
      easyBookingProcess: true,
      comments: "Arrived 20m late",
    }),
    {
      orderId: 47585,
      feedbackType: "SAMPLE_COLLECTION",
      rating: 4,
      phleboOnTime: false,
      goodPhleboBehavior: true,
      easyBookingProcess: true,
      comments: "Arrived 20m late",
    },
  );
  assert.throws(
    () => validateFeedbackPayload({ orderId: 47585, feedbackType: "SAMPLE_COLLECTION", rating: 6, phleboOnTime: true, goodPhleboBehavior: true, easyBookingProcess: true }),
    /1 to 5/,
  );
  assert.throws(
    () => validateFeedbackPayload({ orderId: 47585, feedbackType: "ORDER_COMPLETE", rating: 9, phleboOnTime: true }),
    /cannot be sent when feedbackType is ORDER_COMPLETE/,
  );
});

test("Express /v1/labstack routes mint tokens, forward v1.3 endpoints, stream PDFs, and isolate upstream 401s", async () => {
  const requests = [];
  let nextAxiosHandler = null;

  const mockHttpClient = {
    async request(cfg) {
      requests.push(cfg);
      return nextAxiosHandler(cfg);
    },
  };

  const service = new LabstackService({
    profileModel: {
      async getCustomerMemberProfile(userId) {
        assert.equal(userId, 37);
        return makeSampleProfile();
      },
    },
    httpClient: mockHttpClient,
    env: makeBaseEnv(),
  });

  const controller = createLabstackController(service);
  const fakeAuth = (req, _res, next) => {
    req.user = { user_id: 37, name: "Asha Sharma", email: "asha@example.com" };
    next();
  };

  const app = express();
  app.use(express.json());
  app.use("/v1/labstack", createLabstackRouter(controller, fakeAuth));

  await withServer(app, async (baseUrl) => {
    // 1. Public widget config
    const cfgRes = await fetch(`${baseUrl}/v1/labstack/widget-config`);
    const cfgBody = await cfgRes.json();
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgBody.baseUrl, "https://widget.labstack.in");
    assert.equal(cfgBody.embedScriptUrl, "https://widget.labstack.in/embed.js");
    assert.equal(cfgBody.defaultConfigId, 39);
    assert.equal(cfgBody.gymConfigId, 48);
    assert.equal(cfgBody.isGymConfigured, true);
    assert.equal(cfgBody.apiKey, undefined);

    // 2. Generate widget token (POST /v1/labstack/widget-token)
    nextAxiosHandler = async (cfg) => {
      assert.equal(cfg.baseURL, "https://widget.labstack.in");
      assert.equal(cfg.url, "/api/widget/generate-token");
      assert.equal(cfg.headers["ls-api-key"], "test-api-key-123");
      assert.equal(cfg.data.configId, 39);
      assert.equal(cfg.data.member.uniqueId, "RP_USER_37");
      return {
        status: 200,
        data: {
          ok: true,
          token: "jwe.mock.token",
          expiresAt: 1797156033000,
          summary: { configId: 39, flags: [], singleUse: false, member: "pre-verified" },
        },
      };
    };

    const tokRes = await fetch(`${baseUrl}/v1/labstack/widget-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const tokBody = await tokRes.json();
    assert.equal(tokRes.status, 200);
    assert.equal(tokBody.success, true);
    assert.equal(tokBody.ok, true);
    assert.equal(tokBody.token, "jwe.mock.token");
    assert.equal(tokBody.launchUrl, "https://widget.labstack.in/launch/jwe.mock.token");
    assert.equal(tokBody.baseUrl, "https://widget.labstack.in");
    assert.equal(tokBody.summary.configId, 39);
    assert.equal(tokBody.summary.member, "pre-verified");
    assert.equal(tokBody.member.mode, "member");

    // 2b. Generate gym widget token (widgetType: "gym" -> configId 48)
    nextAxiosHandler = async (cfg) => {
      assert.equal(cfg.data.configId, 48);
      return {
        status: 200,
        data: {
          ok: true,
          token: "jwe.gym.token",
          expiresAt: 1797156033000,
          summary: { configId: 48, flags: [], singleUse: false, member: "pre-verified" },
        },
      };
    };
    const gymTokRes = await fetch(`${baseUrl}/v1/labstack/widget-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ widgetType: "gym" }),
    });
    const gymTokBody = await gymTokRes.json();
    assert.equal(gymTokRes.status, 200);
    assert.equal(gymTokBody.token, "jwe.gym.token");
    assert.equal(gymTokBody.summary.configId, 48);

    // 3. Upstream 401 returns 502 (never 401 so client app doesn't log customer out)
    nextAxiosHandler = async () => {
      const err = new Error("Unauthorized");
      err.response = { status: 401, data: { ok: false, error: "Invalid ls-api-key" } };
      throw err;
    };
    const badKeyRes = await fetch(`${baseUrl}/v1/labstack/widget-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const badKeyBody = await badKeyRes.json();
    assert.equal(badKeyRes.status, 502);
    assert.equal(badKeyBody.code, "LABSTACK_AUTH_FAILED");

    // 4. Upstream 400 missingUniqueIds preserves details
    nextAxiosHandler = async () => {
      const err = new Error("Bad Request");
      err.response = {
        status: 400,
        data: { ok: false, error: "Unregistered unique IDs", missingUniqueIds: ["RP_USER_37"] },
      };
      throw err;
    };
    const missingIdRes = await fetch(`${baseUrl}/v1/labstack/widget-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberUniqueIds: ["RP_USER_37"] }),
    });
    const missingIdBody = await missingIdRes.json();
    assert.equal(missingIdRes.status, 400);
    assert.deepEqual(missingIdBody.missingUniqueIds, ["RP_USER_37"]);

    // 5. Host API v1.3 sample report PDF stream & JSON error buffer decoding
    nextAxiosHandler = async (cfg) => {
      assert.equal(cfg.baseURL, "https://integration.labstack.in");
      assert.equal(cfg.url, "/api/v1.3/network/getSampleReport");
      assert.deepEqual(cfg.params, { packageLsId: "LSP10069", labId: "18" });
      return {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-disposition": 'attachment; filename="sample.pdf"',
        },
        data: Buffer.from("%PDF-1.4\n%test"),
      };
    };
    const pdfRes = await fetch(`${baseUrl}/v1/labstack/sample-report?packageLsId=LSP10069&labId=18`);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get("content-type"), "application/pdf");
    assert.equal(await pdfRes.text(), "%PDF-1.4\n%test");

    nextAxiosHandler = async () => {
      const err = new Error("Not Found");
      err.response = {
        status: 404,
        data: Buffer.from(JSON.stringify({ status: "failure", error: "Sample report not found" })),
      };
      throw err;
    };
    const pdfErrRes = await fetch(`${baseUrl}/v1/labstack/sample-report?packageLsId=LSP10069&labId=99`);
    const pdfErrBody = await pdfErrRes.json();
    assert.equal(pdfErrRes.status, 404);
    assert.equal(pdfErrBody.message, "Sample report not found");

    // 6. Host API v1.3 updatePatientDetails
    nextAxiosHandler = async (cfg) => {
      assert.equal(cfg.baseURL, "https://integration.labstack.in");
      assert.equal(cfg.url, "/api/v1.3/patient/updatePatientDetails");
      assert.equal(cfg.data.name, "Asha Sharma");
      assert.equal(cfg.data.mobile, "9876543210");
      assert.equal(cfg.data.pincode, "400001");
      return { status: 200, data: { status: "success" } };
    };
    const patRes = await fetch(`${baseUrl}/v1/labstack/patient`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(patRes.status, 200);
    assert.equal((await patRes.json()).data.status, "success");
  });

  assert.equal(requests.length, 7);
});

test.after(async () => {
  const database = require.cache[require.resolve("../../../config/database")];
  if (database) await database.exports.end();
});
