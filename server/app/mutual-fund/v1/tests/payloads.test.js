/** Input validation, NSE record building and data protection. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseUcc, buildUccRecord } = require("../payloads/ucc");
const { parseFatca, buildFatcaRecord } = require("../payloads/fatca");
const { parseSchemeMaster } = require("../services/schemeService");
const { createVault, mask } = require("../utils/secure");
const { elogTimestamp, slash, dash, todayIso } = require("../utils/dates");
const { loadConfig, missingSettings } = require("../config");
const { createRepository } = require("../models/repository");
const { uccInput, fatcaInput, TEST_ENV } = require("./helpers");

test("UCC record uses NSE's column names, date format and all bank/nominee slots", () => {
  const record = buildUccRecord(parseUcc(uccInput()), "RP00000001");
  assert.equal(record.client_code, "RP00000001");
  assert.equal(record.primary_holder_dob_incorporation, "15/06/1990");
  assert.equal(record.primary_holder_dob, undefined);
  assert.equal(record.default_bank_flag_1, "Y");
  assert.equal(record.account_no_5, "");
  assert.equal(record.nominee_1_applicable, "100");
  assert.equal(record.nominee_3_country, "");
  assert.equal(record.banks, undefined);
  assert.ok(Object.values(record).every((value) => typeof value === "string"));
});

test("UCC input cannot set server-controlled columns", () => {
  const record = buildUccRecord(parseUcc(uccInput({ client_code: "ATTACKER", reg_id: "9" })), "RP00000001");
  assert.equal(record.client_code, "RP00000001");
  assert.equal(record.reg_id, "");
});

test("UCC cross-field rules", () => {
  const bad = (overrides, field) =>
    assert.throws(() => parseUcc(uccInput(overrides)), (error) => error.details?.field === field, field);
  bad({ primary_holder_pan: "BADPAN" }, "primary_holder_pan");
  bad({ primary_holder_pan: "" }, "primary_holder_pan");
  bad({ holding_nature: "JO" }, "second_holder_first_name");
  bad({ client_type: "D" }, "default_dp");
  bad({ primary_holder_dob: "2020-01-01" }, "guardian_first_name");
  bad({ banks: [] }, "banks");
  bad({ nominees: [{ name: "A", relationship: "13", applicable: "60", minor_flag: "N" }] }, "nominees");
  // NSE takes the code, not the word.
  bad({ nominees: [{ name: "A", relationship: "MOTHER", applicable: "100", minor_flag: "N" }] }, "relationship");
  bad({ nominees: [{ name: "A", relationship: "24", applicable: "100", minor_flag: "N" }] }, "relationship");
  bad({ address_1: "FLAT|12" }, "address_1");
  bad({ email: "not-an-email" }, "email");
});

test("FATCA identity comes from the registered UCC, not the request", () => {
  const record = buildFatcaRecord(parseFatca({ ...fatcaInput, pan_rp: "ZZZZZ9999Z" }), parseUcc(uccInput()));
  assert.equal(record.pan_rp, "ABCPS1234K");
  assert.equal(record.inv_name, "RAHUL SHARMA");
  assert.equal(record.dob, "15/06/1990");
  assert.equal(record.ubo_appl, "N");
});

test("dates are converted per API, and eLOG time is IST", () => {
  assert.equal(slash("2026-12-01"), "01/12/2026");
  assert.equal(dash("2026-12-01"), "01-12-2026");
  assert.equal(elogTimestamp(new Date("2026-11-30T20:00:05Z")), "01-DEC-26 01:30:05");
  assert.equal(todayIso(new Date("2026-11-30T20:00:00Z")), "2026-12-01");
});

test("sensitive data is encrypted, tamper-evident and masked", () => {
  const vault = createVault(TEST_ENV.MF_DATA_ENCRYPTION_KEY);
  const sealed = vault.seal({ pan: "ABCPS1234K" });
  assert.ok(!sealed.includes("ABCPS1234K"));
  assert.deepEqual(vault.open(sealed), { pan: "ABCPS1234K" });
  const [iv, tag, data] = sealed.split(".");
  const flipped = Buffer.from(data, "base64");
  flipped[0] ^= 1;
  assert.throws(() => vault.open([iv, tag, flipped.toString("base64")].join(".")));
  assert.equal(vault.fingerprint("abcps1234k"), vault.fingerprint("ABCPS1234K"));
  assert.equal(mask("ABCPS1234K"), "XXXXXX234K");
});

test("missing configuration is reported by name", () => {
  assert.deepEqual(missingSettings(loadConfig(TEST_ENV)), []);
  assert.deepEqual(missingSettings(loadConfig({ ...TEST_ENV, NSE_API_SECRET: "", MF_DATA_ENCRYPTION_KEY: "short" })),
    ["NSE_API_SECRET", "MF_DATA_ENCRYPTION_KEY"]);
});

test("ARN and EUIN are normalised to NSE's format, and malformed ones are refused", () => {
  const distributor = (arn, euin) => loadConfig({ ...TEST_ENV, NSE_ARN_CODE: arn, NSE_EUIN: euin }).distributor;
  assert.deepEqual(distributor("123456", "654321"), { arn: "ARN-123456", euin: "E654321", subBrokerCode: "" });
  assert.deepEqual(distributor("arn-123456", "e654321"), { arn: "ARN-123456", euin: "E654321", subBrokerCode: "" });
  assert.deepEqual(missingSettings(loadConfig({ ...TEST_ENV, NSE_ARN_CODE: "12AB", NSE_EUIN: "E12" })), ["NSE_ARN_CODE", "NSE_EUIN"]);
});

test("scheme master parsing is header based and refuses unknown layouts", () => {
  const rows = parseSchemeMaster("Scheme Code|Scheme Name|ISIN|Purchase Allowed\nABC-GR|Abc Fund|INF000000001|N\n");
  assert.equal(rows[0].scheme_code, "ABC-GR");
  assert.equal(rows[0].purchase_allowed, "N");
  assert.throws(() => parseSchemeMaster("foo|bar\n1|2"), /Unrecognised scheme master columns/);
});

test("the repository rejects unknown tables and unsafe column names", async () => {
  const repo = createRepository({ execute: async () => { throw new Error("must not run"); } });
  await assert.rejects(repo.findMany("customer", { id: 1 }), /Unknown table/);
  await assert.rejects(repo.findMany("orders", { "id = 1 OR 1": 1 }), /Unsafe SQL identifier/);
  await assert.rejects(repo.update("orders", {}, { status: "X" }), /WHERE condition is required/);
});
