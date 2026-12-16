/** NSE authentication, transport and response reading. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { encryptPassword } = require("../nse/auth");
const { createNseClient } = require("../nse/client");
const envelope = require("../nse/envelope");

const CONFIG = {
  baseUrl: "https://nse.test", memberId: "12345", loginUserId: "ADMIN",
  apiSecret: "s3cret", licenseKey: "license", timeoutMs: 1000,
};

test("password matches NSE's Postman script (vector produced with crypto-js 4.1.1)", () => {
  const password = encryptPassword("TEST-API-SECRET", "TEST-LICENSE-KEY", {
    iv: Buffer.from("000102030405060708090a0b0c0d0e0f", "hex"),
    salt: Buffer.from("f0e0d0c0b0a090807060504030201000", "hex"),
    nonce: 1234567890,
  });
  assert.equal(password, "MDAwMTAyMDMwNDA1MDYwNzA4MDkwYTBiMGMwZDBlMGY6OmYwZTBkMGMwYjBhMDkwODA3MDYwNTA0MDMwMjAxMDAwOjp2dEZqcERBREVjS1MyRkhPamhXZkpweVVSMllNZTFNejlOUHdhUVpzMXlrPQ==");
});

test("requests carry NSE's headers and a fresh password each time", async () => {
  const seen = [];
  const client = createNseClient(CONFIG, { http: { request: async (request) => { seen.push(request); return { status: 200, data: {} }; } } });
  await client.post("order", { a: 1 });
  await client.post("order", { a: 1 });

  const [first, second] = seen;
  assert.equal(first.url, "https://nse.test/nsemfdesk/api/v2/transaction/NORMAL");
  assert.equal(first.headers.memberId, "12345");
  assert.equal(first.headers["Accept-Language"], "en-US");
  assert.equal(first.headers.Referer, "www.google.com");
  assert.ok(first.headers["User-Agent"]);
  assert.match(Buffer.from(first.headers.Authorization.slice(6), "base64").toString(), /^ADMIN:/);
  assert.notEqual(first.headers.Authorization, second.headers.Authorization);
});

test("a path can be overridden from configuration", async () => {
  let url;
  const client = createNseClient(
    { ...CONFIG, pathOverrides: { ucc: "/v2/registration/CLIENTCOMMON" } },
    { http: { request: async (request) => { url = request.url; return { status: 200, data: {} }; } } },
  );
  await client.post("ucc", {});
  assert.equal(url, "https://nse.test/nsemfdesk/api/v2/registration/CLIENTCOMMON");
});

test("failures say whether NSE may have acted, and are never retried", async () => {
  const fail = (code) => async () => { throw Object.assign(new Error("x"), { code }); };
  const cases = [
    [fail("ECONNABORTED"), true],
    [fail("ECONNRESET"), true],
    [fail("ECONNREFUSED"), false],
    [async () => ({ status: 403, data: {} }), false],
    [async () => ({ status: 500, data: {} }), true],
    [async () => ({ status: 200, data: "<html>blocked</html>" }), true],
  ];
  const quiet = console.error;
  console.error = () => {};
  try {
    for (const [reply, outcomeUnknown] of cases) {
      let attempts = 0;
      const client = createNseClient(CONFIG, { http: { request: () => { attempts += 1; return reply(); } } });
      await assert.rejects(client.post("order", {}), { code: "NSE_UNAVAILABLE", outcomeUnknown });
      assert.equal(attempts, 1);
    }
  } finally {
    console.error = quiet;
  }
});

test("HTTP 200 with a failed record is a rejection; unknown shapes are not success", () => {
  assert.throws(() => envelope.registration({ reg_data: [{ reg_status: "REG_FAILED", reg_remark: "bad PAN" }] }),
    { code: "NSE_REJECTED", message: "bad PAN" });
  assert.throws(() => envelope.transaction({ transaction_details: [{ trxn_status: "TRXN FAILED" }] }), { code: "NSE_REJECTED" });
  assert.ok(envelope.transaction({ transaction_details: [{ trxn_status: "TRXN SUCCESS" }] }));
  assert.ok(envelope.cancellation({ reg_data: [{ can_status: "CAN SUCCESS" }] }));
  assert.ok(envelope.cancellation({ reg_data: [{ can_status: "CAN_SUCCESS" }] }));
  for (const odd of [{}, { reg_data: [] }, { reg_data: [{ reg_status: "" }] }]) {
    assert.throws(() => envelope.registration(odd), { code: "NSE_UNAVAILABLE", outcomeUnknown: true });
  }
  assert.throws(() => envelope.upload({ status: 101, message: "already uploaded" }), { code: "NSE_REJECTED" });
  assert.deepEqual(envelope.reportRows({ response_status: "F", error_remark: "No Record Found!!" }), []);
  assert.throws(() => envelope.reportRows({ response_status: "F", error_remark: "Invalid date" }), { code: "NSE_REJECTED" });
});
