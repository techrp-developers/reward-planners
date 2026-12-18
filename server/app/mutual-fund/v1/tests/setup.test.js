/** First-time setup of the journey: consent on NSE's page, code masters, support view. No network. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, uccInput, TEST_ENV } = require("./helpers");
const { parseUcc } = require("../payloads/ucc");
const { GROUPS, mastersResponse } = require("../masters");

const consentOnNsePage = { ...TEST_ENV, MF_ELOG_ENABLED: "false" };

async function withApp(env, run) {
  const app = await startApp(env);
  try { await run(app); } finally { await app.close(); }
}

const step = (journey, key) => journey.steps.find((item) => item.key === key);

test("without eLOG access consent happens on NSE's authorisation page and never blocks the journey", async () => {
  await withApp(consentOnNsePage, async ({ call, nse }) => {
    assert.equal((await call("POST", "/onboarding/ucc", { body: uccInput() })).status, 201);
    const journey = (await call("GET", "/journey")).body.data;
    assert.equal(step(journey, "CONSENT").state, "INCLUDED");
    assert.match(step(journey, "CONSENT").action, /authorisation page/);
    assert.equal(journey.next_step.key, "FATCA");

    // Our own consent call is refused with a message the app can show, and nothing is sent to NSE.
    const refused = await call("POST", "/onboarding/consent", { body: { consent: true } });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "CONSENT_ON_NSE_PAGE");
    assert.equal(nse.sent("elog").length, 0);

    // After FATCA the next thing to do is authorisation, not a consent screen that would fail.
    await call("POST", "/onboarding/fatca", { body: {
      place_of_birth: "PUNE", country_of_birth: "IN", address_type: "1", tax_res1: "IN", tpin1: "ABCPS1234K", id1_type: "C",
      source_of_wealth: "01", income_slab: "32", pep_flag: "N", occupation_code: "01", occupation_type: "S",
    } });
    const afterFatca = (await call("GET", "/journey")).body.data;
    assert.equal(afterFatca.next_step.key, "AUTHORIZATION");
    assert.equal(afterFatca.ready_to_invest, false);

    // NSE's report says the investor authorised and consented there, so the account becomes ready.
    await call("POST", "/onboarding/refresh");
    const ready = (await call("GET", "/journey")).body.data;
    assert.equal(ready.ready_to_invest, true);
    assert.equal(step(ready, "CONSENT").state, "DONE");
    assert.equal(ready.next_step, null);
  });
});

test("a paper account still needs its signed form even without eLOG", async () => {
  await withApp(consentOnNsePage, async ({ call }) => {
    await call("POST", "/onboarding/ucc", { body: uccInput({ paperless_flag: "P" }) });
    const consent = step((await call("GET", "/journey")).body.data, "CONSENT");
    assert.equal(consent.state, "PENDING");
    assert.equal(consent.action, "POST /onboarding/aof");
  });
});

test("with eLOG access the app's own consent step is shown as before", async () => {
  await withApp(TEST_ENV, async ({ call }) => {
    await call("POST", "/onboarding/ucc", { body: uccInput() });
    await call("POST", "/onboarding/fatca", { body: {
      place_of_birth: "PUNE", country_of_birth: "IN", address_type: "1", tax_res1: "IN", tpin1: "ABCPS1234K", id1_type: "C",
      source_of_wealth: "01", income_slab: "32", pep_flag: "N", occupation_code: "01", occupation_type: "S",
    } });
    const journey = (await call("GET", "/journey")).body.data;
    assert.equal(step(journey, "CONSENT").state, "PENDING");
    assert.equal(journey.next_step.key, "CONSENT");
    assert.equal(journey.next_step.action, "POST /onboarding/consent");
  });
});

test("the masters endpoint is for signed-in users and is honest about what is unconfirmed", async () => {
  await withApp(TEST_ENV, async ({ call }) => {
    assert.equal((await call("GET", "/masters", { user: 0 })).status, 401);
    const response = await call("GET", "/masters");
    const { groups, ready_for_launch: ready, incomplete } = response.body.data;
    assert.equal(ready, false);
    assert.ok(incomplete.includes("occupation") && incomplete.includes("nominee_relationship") && incomplete.includes("state"));
    assert.deepEqual(groups.occupation.options, [{ code: "02", label: "Services", verified: true }]);
    assert.deepEqual(groups.tax_status.options, [{ code: "01", label: "Individual", verified: true }]);
    assert.equal(groups.gender.complete, true);

    // NSE accepts 01 to 23 for a nominee relationship, and we do not pretend to know what they mean.
    const relationships = groups.nominee_relationship.options;
    assert.equal(relationships.length, 23);
    assert.ok(relationships.every((option) => option.label === null && option.verified === false));
    for (const group of Object.values(groups)) {
      for (const option of group.options) assert.equal(option.verified === false, option.label === null, `${group.field} ${option.code}`);
    }
  });
});

test("every code the masters publish is accepted by our own validator", () => {
  // A published code that our API then refuses would break a form that follows the masters.
  const topLevel = {
    gender: "gender", holding_nature: "holding_nature", client_type: "client_type", kyc_type: "primary_holder_kyc_type",
    dividend_payment_mode: "div_pay_mode", communication_mode: "communication_mode", paperless: "paperless_flag",
    nomination_opt: "nomination_opt", nomination_authentication: "nomination_authentication",
  };
  let checked = 0;
  for (const [key, field] of Object.entries(topLevel)) {
    for (const option of GROUPS[key].options) {
      try {
        parseUcc({ ...uccInput(), [field]: option.code });
      } catch (error) {
        // Other rules (a demat account needs a DP, and so on) may refuse the whole form; only a
        // complaint about this very field means the published code is not accepted.
        assert.notEqual(error.details?.field, field, `${field}=${option.code} is published but refused: ${error.message}`);
      }
      checked += 1;
    }
  }
  assert.ok(checked > 20);
  const bank = (code) => parseUcc({ ...uccInput(), banks: [{ account_type: code, account_no: "123456789012", ifsc: "SBIN0000018" }] });
  for (const option of GROUPS.bank_account_type.options) assert.doesNotThrow(() => bank(option.code), option.code);
  assert.equal(mastersResponse().groups.gender.options.length, 4);
});

test("the support view shows who is stuck where, with masked data only", async () => {
  await withApp(TEST_ENV, async ({ call, services, repo }) => {
    await call("POST", "/onboarding/ucc", { user: 1, body: uccInput() });
    await call("POST", "/onboarding/refresh", { user: 1 });
    await repo.insert("investors", { user_id: 7, client_code: "RP00000007", pan_masked: "XXXXXX999Z", holder_name: "ASHA RAO", status: "UCC_UNKNOWN", status_remark: "Awaiting verification", fatca_status: "PENDING", consent_status: "PENDING", paperless_flag: "Z" });

    const all = await services.admin.investors({});
    assert.deepEqual(all.counts, { ACTIVE: 1, UCC_UNKNOWN: 1 });
    assert.equal(all.investors.length, 2);
    const stuck = (await services.admin.investors({ status: "ucc_unknown" })).investors;
    assert.deepEqual(stuck.map((row) => [row.user_id, row.holder_name, row.pan, row.status, row.status_remark]), [[7, "ASHA RAO", "XXXXXX999Z", "UCC_UNKNOWN", "Awaiting verification"]]);
    // Nothing that could identify an account number, the PAN itself or the form is passed on.
    const row = all.investors[0];
    assert.equal(Object.keys(row).some((key) => /sealed|hash|account/.test(key)), false);
    await assert.rejects(services.admin.investors({ status: "DELETED" }), { status: 400 });
  });
});
