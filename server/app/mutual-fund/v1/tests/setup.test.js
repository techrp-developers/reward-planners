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

test("FATCA is a separate step only for non-demat accounts", async () => {
  await withApp(TEST_ENV, async ({ call }) => {
    // Non-demat (the default): FATCA is the next thing to do, and readiness needs it.
    await call("POST", "/onboarding/ucc", { user: 1, body: uccInput() });
    const physical = (await call("GET", "/journey", { user: 1 })).body.data;
    assert.equal(step(physical, "FATCA").state, "PENDING");
    assert.equal(physical.next_step.key, "FATCA");

    // Demat: NSE takes FATCA from the depository, so the step never blocks.
    await call("POST", "/onboarding/ucc", { user: 2, body: uccInput({ primary_holder_pan: "ABCPS7777K", client_type: "D", default_dp: "CDSL", cdsl_dpid: "12345678", cdslcltid: "8765432112345678", banks: [{ account_type: "SB", account_no: "222233334444", ifsc: "SBIN0000018" }] }) });
    const demat = (await call("GET", "/journey", { user: 2 })).body.data;
    assert.equal(step(demat, "FATCA").state, "INCLUDED");
    assert.match(step(demat, "FATCA").action, /Not needed for a demat account/);
    assert.notEqual(demat.next_step.key, "FATCA");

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
    assert.equal(ready, true);
    // Every list the individual form uses has been copied from NSE's Member Desk.
    assert.deepEqual(incomplete, []);
    assert.equal(groups.occupation.options.length, 8);
    assert.deepEqual(groups.occupation.options[1], { code: "02", label: "Services", verified: true });
    assert.equal(groups.tax_status.options.find((option) => option.code === "04").label, "Company");
    // Only individuals are registered through the app today.
    assert.deepEqual(groups.tax_status.options.filter((option) => option.supported).map((option) => option.code), ["01"]);
    assert.equal(groups.gender.complete, true);
    assert.equal(groups.state.options.find((option) => option.code === "MA").label, "Maharashtra");

    // NSE accepts the codes 01 to 23 for a nominee relationship.
    const relationships = groups.nominee_relationship.options;
    assert.equal(relationships.length, 23);
    assert.equal(relationships.find((option) => option.code === "13").label, "Mother");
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
  for (const option of GROUPS.nominee_relationship.options) {
    assert.doesNotThrow(() => parseUcc({ ...uccInput(), nominees: [{ name: "A B", relationship: option.code, applicable: "100", minor_flag: "N" }] }), option.code);
  }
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

test("refresh trusts NSE's own verdict and reports exactly what is still missing", async () => {
  await withApp(TEST_ENV, async ({ call, nse, repo }) => {
    await call("POST", "/onboarding/ucc", { body: uccInput() });
    const inactive = {
      ucc_status: "Inactive", ucc_remediation: "KYC Check is pending", auth_status: "SUCCESS", primary_holder_kyc_checked: "N",
      first_holder_fatca_exists: "Y", first_holder_fatca_image_exists: "N", first_holder_eLog_exists: "Y", first_holder_normal_aof_exists: "N", bank1_status: "PENDING",
    };
    nse.on("clientDetail", (body) => nse.report([{ client_code: body.client_code, ...inactive }]));
    const waiting = (await call("POST", "/onboarding/refresh")).body.data;
    assert.equal(waiting.status, "REGISTERED");
    assert.equal(waiting.status_remark, "KYC Check is pending");
    assert.deepEqual(waiting.nse, {
      ready: false, source: "CLIENT_DETAIL", ucc_status: "Inactive", remediation: "KYC Check is pending", auth_status: "SUCCESS",
      kyc_checked: "N", kyc_status: null, documents: { fatca: "Y", fatca_image: "N", aof: "N", consent_elog: "Y" }, bank_status: "PENDING",
    });
    // FATCA and consent were read from NSE's report (its "eLog" spelling differs from other reports).
    assert.equal(waiting.fatca_status, "SUBMITTED");
    assert.equal(waiting.consent_status, "SUBMITTED");
    const journey = (await call("GET", "/journey")).body.data;
    assert.equal(journey.ready_to_invest, false);

    // NSE finishes its checks: only now is the account ACTIVE, and the remark is cleared.
    nse.on("clientDetail", (body) => nse.report([{ client_code: body.client_code, ...inactive, ucc_status: "Active", ucc_remediation: " ", primary_holder_kyc_checked: "Y" }]));
    const active = (await call("POST", "/onboarding/refresh")).body.data;
    assert.deepEqual([active.status, active.status_remark, active.nse.ready, active.nse.remediation], ["ACTIVE", null, true, null]);
    assert.ok(active.activated_at);
    assert.equal((await call("GET", "/journey")).body.data.ready_to_invest, true);
    assert.equal((await repo.findOne("investors", { user_id: 1 })).status, "ACTIVE");
  });
});

test("when the detail report has nothing yet the authorisation report fills in, but can never make an account ACTIVE", async () => {
  await withApp(TEST_ENV, async ({ call, nse }) => {
    await call("POST", "/onboarding/ucc", { body: uccInput() });
    // On UAT this answer came back on the day of registration.
    nse.on("clientDetail", { response_status: "F", report_data_total: "0", report_data: [], error_remark: "Client Authorization report request data not found." });
    // Everything in the authorisation report is green, yet it carries no ucc_status.
    const response = (await call("POST", "/onboarding/refresh")).body.data;
    assert.equal(response.nse.source, "CLIENT_AUTHORIZATION");
    assert.equal(response.status, "REGISTERED", "readiness is never guessed from the fallback");
    assert.equal(response.nse.ready, false);
    assert.equal(response.consent_status, "SUBMITTED");
    assert.equal(response.fatca_status, "SUBMITTED");

    // Neither report has the client: no change, no error.
    nse.on("clientDetail", { response_status: "F", report_data_total: "0", report_data: [], error_remark: "Client Authorization report request data not found." });
    nse.on("clientAuth", { response_status: "S", report_data_total: "0", report_data: [], error_remark: "No record(s) found." });
    const nothing = (await call("POST", "/onboarding/refresh")).body.data;
    assert.equal(nothing.nse, null);
    assert.equal(nothing.status, "REGISTERED");
  });
});

test("a FATCA image is only for non-individual accounts, and it is always filed under the account's own PAN", async () => {
  await withApp(TEST_ENV, async ({ call, nse }) => {
    const file = { file_extension: "PDF", file_data: Buffer.from("signed form").toString("base64") };

    await call("POST", "/onboarding/ucc", { user: 1, body: uccInput() }); // tax status 01: an individual
    const refused = await call("POST", "/onboarding/fatca-image", { user: 1, body: file });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "NOT_NON_INDIVIDUAL");
    assert.equal(nse.sent("fatcaImage").length, 0);

    await call("POST", "/onboarding/ucc", { user: 2, body: uccInput({ tax_status: "04", primary_holder_pan: "AAACP1234C" }) });
    // A PAN in the request is ignored: the file can only be filed for this user's own registration.
    const filed = await call("POST", "/onboarding/fatca-image", { user: 2, body: { ...file, pan_no: "ABCPS1234K", client_code: "RP00000001" } });
    assert.equal(filed.status, 200);
    assert.equal(nse.sent("fatcaImage").length, 1);
    const sent = nse.sent("fatcaImage")[0].body;
    assert.equal(sent.pan_no, "AAACP1234C");
    assert.match(sent.file_name, /^RP\w+_FATCA\.pdf$/);
    assert.equal(sent.client_code, undefined);

    assert.equal((await call("POST", "/onboarding/fatca-image", { user: 2, body: { file_extension: "EXE", file_data: file.file_data } })).status, 400);
    assert.equal((await call("POST", "/onboarding/fatca-image", { user: 3, body: file })).status, 409, "no registration yet");
  });
});

test("once everything is done on our side the journey says it is waiting for NSE, and why", async () => {
  await withApp(consentOnNsePage, async ({ call, nse }) => {
    await call("POST", "/onboarding/ucc", { body: uccInput() });
    await call("POST", "/onboarding/fatca", { body: {
      place_of_birth: "PUNE", country_of_birth: "IN", address_type: "1", tax_res1: "IN", tpin1: "ABCPS1234K", id1_type: "C",
      source_of_wealth: "01", income_slab: "32", pep_flag: "N", occupation_code: "01", occupation_type: "S",
    } });
    const waitingOnInvestor = (await call("GET", "/journey")).body.data;
    assert.equal(step(waitingOnInvestor, "AUTHORIZATION").state, "PENDING");
    assert.equal(step(waitingOnInvestor, "ACTIVATION").state, "LOCKED");

    // The investor authorised on NSE's page (consent on file), but NSE's own KYC check is not done.
    nse.on("clientDetail", (body) => nse.report([{
      client_code: body.client_code, ucc_status: "Inactive", ucc_remediation: "KYC Check is pending", auth_status: "SUCCESS",
      first_holder_fatca_exists: "Y", first_holder_eLog_exists: "Y",
    }]));
    await call("POST", "/onboarding/refresh");
    const waiting = (await call("GET", "/journey")).body.data;
    assert.deepEqual(waiting.steps.map((item) => [item.key, item.state]), [
      ["UCC_REGISTRATION", "DONE"], ["FATCA", "DONE"], ["CONSENT", "DONE"], ["AUTHORIZATION", "DONE"], ["ACTIVATION", "IN_PROGRESS"],
    ]);
    assert.deepEqual(waiting.next_step, { key: "ACTIVATION", action: "POST /onboarding/refresh" });
    assert.equal(waiting.account.status_remark, "KYC Check is pending", "the reason NSE gives is shown to the user");
    assert.equal(waiting.ready_to_invest, false);

    nse.on("clientDetail", (body) => nse.report([{ client_code: body.client_code, ucc_status: "Active", ucc_remediation: " ", auth_status: "SUCCESS", first_holder_fatca_exists: "Y", first_holder_eLog_exists: "Y" }]));
    await call("POST", "/onboarding/refresh");
    const done = (await call("GET", "/journey")).body.data;
    assert.ok(done.steps.every((item) => item.state === "DONE"));
    assert.equal(done.next_step, null);
    assert.equal(done.ready_to_invest, true);
  });
});

test("an active account is not taken back when NSE's detail report cannot be read", async () => {
  await withApp(consentOnNsePage, async ({ call, nse }) => {
    await call("POST", "/onboarding/ucc", { body: uccInput() });
    await call("POST", "/onboarding/refresh");
    assert.equal((await call("GET", "/journey")).body.data.ready_to_invest, true);

    // The detail report has no row (NSE finds a client by its registration date); the older report has no ucc_status.
    nse.on("clientDetail", () => ({ response_status: "F", error_remark: "request data not found" }));
    nse.on("clientAuth", (body) => nse.report([{ client_code: body.client_code, auth_status: "SUCCESS", first_holder_fatca_exists: "Y", first_holder_elog_exists: "Y" }]));
    const refreshed = await call("POST", "/onboarding/refresh");
    assert.equal(refreshed.body.data.status, "ACTIVE", "no answer is not the same as inactive");
    assert.equal(refreshed.body.data.nse.ready, true);
    assert.equal((await call("GET", "/journey")).body.data.ready_to_invest, true);

    // NSE saying Inactive in its own report does take the account back.
    nse.on("clientDetail", (body) => nse.report([{ client_code: body.client_code, ucc_status: "Inactive", ucc_remediation: "KYC Check is pending", auth_status: "SUCCESS" }]));
    assert.equal((await call("POST", "/onboarding/refresh")).body.data.status, "REGISTERED");
  });
});

test("the status check looks in the week the client was registered, not only the last 7 days", async () => {
  await withApp(consentOnNsePage, async ({ call, nse }) => {
    await call("POST", "/onboarding/ucc", { body: uccInput() });
    nse.calls.length = 0;
    await call("POST", "/onboarding/refresh");
    const windows = nse.sent("clientDetail").map((request) => request.body);
    assert.ok(windows.length >= 1);
    const [first] = windows;
    const days = (value) => { const [d, m, y] = value.split("-").map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
    assert.ok(days(first.to_date) - days(first.from_date) <= 7, "NSE refuses a window longer than 7 days");
    const today = new Date().toISOString().slice(0, 10).split("-").reverse().join("-");
    assert.ok(days(first.from_date) <= days(today) && days(first.to_date) >= days(first.from_date));
  });
});
