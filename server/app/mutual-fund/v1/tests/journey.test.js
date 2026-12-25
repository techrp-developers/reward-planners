/** End to end over HTTP: the real router and services with a fake NSE. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, activate, uccInput, fatcaInput, TEST_ENV } = require("./helpers");
const { NseError } = require("../utils/errors");
const { todayIso, addDays } = require("../utils/dates");
const { REPORTS } = require("../services/reportService");

const lost = () => { throw new NseError("timeout", { outcomeUnknown: true }); };
const purchaseBody = { scheme_code: "AXBDGP-GR", amount: "5000" };

async function withApp(run, env) {
  const app = await startApp(env);
  const quiet = console.error;
  console.error = () => {};
  try {
    await run(app);
  } finally {
    console.error = quiet;
    await app.close();
  }
}

test("answers 503 until configured and 401 without a signed-in user", async () => {
  await withApp(async (app) => {
    const response = await app.call("GET", "/journey");
    assert.equal(response.status, 503);
    assert.ok(!JSON.stringify(response.body).includes("NSE_"));
  }, { ...TEST_ENV, NSE_API_SECRET: "" });
  await withApp(async (app) => {
    assert.equal((await app.call("GET", "/journey", { user: 0 })).status, 401);
    assert.equal((await app.call("POST", "/admin/schemes/sync")).status, 403);
  });
});

test("full journey: onboarding, activation, purchase, payment, allotment, plans, redemption", async () => {
  await withApp(async (app) => {
    const { call, nse, repo } = app;
    const next = async () => (await call("GET", "/journey")).body.data.next_step?.key ?? null;

    assert.equal(await next(), "UCC_REGISTRATION");
    nse.on("kycStatus", nse.report([{ client_pan: "ABCPS1234K", holder_name: "SOMEONE", kyc_status: "KYC Registered" }]));
    const kyc = await call("POST", "/onboarding/kyc/status", { body: { pan: "abcps1234k" } });
    assert.equal(kyc.body.data.kyc_status, "KYC Registered");
    assert.ok(!JSON.stringify(kyc.body).includes("SOMEONE"), "KYC must not reveal holder details");

    // Nothing can be traded before the account exists.
    assert.equal((await call("POST", "/orders/purchase", { body: purchaseBody })).body.code, "UCC_NOT_REGISTERED");

    const ucc = await call("POST", "/onboarding/ucc", { body: uccInput() });
    assert.equal(ucc.status, 201);
    assert.equal(ucc.body.data.client_code, "RP00000001");
    assert.equal(ucc.body.data.pan, "XXXXXX234K");
    assert.ok(!JSON.stringify(repo.tables).includes("ABCPS1234K"), "PAN must not be stored in plain text");
    assert.ok(!JSON.stringify(repo.tables).includes("123456789012"), "account number must not be stored in plain text");
    assert.equal(await next(), "FATCA");

    assert.equal((await call("POST", "/onboarding/fatca", { body: fatcaInput })).status, 200);
    assert.equal(await next(), "CONSENT");
    assert.equal((await call("POST", "/onboarding/consent", { body: { consent: false } })).status, 400);
    assert.equal((await call("POST", "/onboarding/consent", { body: { consent: true, primary_holder_ip_address: "1.2.3.4" } })).status, 200);
    assert.equal(nse.sent("elog")[0].body.primary_holder_ip_address, "127.0.0.1", "IP is taken by the server");
    assert.equal(await next(), "AUTHORIZATION");
    assert.equal((await call("POST", "/orders/purchase", { body: purchaseBody })).body.code, "ACCOUNT_NOT_ACTIVE");

    const link = await call("POST", "/links", { body: { target: "ACCOUNT" } });
    assert.equal(link.body.data.first_holder_link, "https://nse.test/auth");
    assert.deepEqual(nse.sent("getLink")[0].body, { productType: "CL_ACT", productRefId: "RP00000001" });

    await call("POST", "/onboarding/refresh");
    const journey = (await call("GET", "/journey")).body.data;
    assert.equal(journey.ready_to_invest, true);
    assert.equal(journey.next_step, null);

    // Purchase: server-controlled fields cannot be supplied by the app.
    const order = await call("POST", "/orders/purchase", {
      body: { ...purchaseBody, client_code: "SOMEONEELSE", euin_number: "E999999", member_unique_id: "X" },
    });
    assert.equal(order.status, 201);
    const sent = nse.sent("order")[0].body.transaction_details[0];
    assert.equal(sent.client_code, "RP00000001");
    assert.equal(sent.euin_number, "E123456");
    assert.equal(sent.sub_broker_arn, "ARN-1");
    assert.notEqual(sent.member_unique_id, "X");

    const bankId = (await call("GET", "/banks")).body.data[0].id;
    const payment = await call("POST", "/payments", {
      body: { payment_mode: "UPI", order_ids: [order.body.data.id], bank_id: bankId, vpa: "rahul@upi" },
    });
    assert.equal(payment.status, 201);
    assert.equal(payment.body.data.status, "INITIATED");
    assert.equal(nse.sent("payment")[0].body.bank_account_no, "123456789012");
    const callbackPath = new URL(nse.sent("payment")[0].body.callback_url).pathname.replace("/v1/mf", "");

    // A forged "SUCCESS" body is ignored: NSE's status API decides.
    nse.on("upiStatus", { client_code: "RP00000001", order_amount: 5000, status: "PENDING" });
    await call("POST", callbackPath, { user: 0, body: { status: "SUCCESS", nse_upi_ref_no: "UPI1" } });
    assert.equal((await call("GET", `/orders/${order.body.data.id}`)).body.data.payment_status, "INITIATED");
    nse.on("upiStatus", { client_code: "RP00000001", order_amount: 1, status: "SUCCESS" });
    assert.equal((await call("GET", `/payments/${payment.body.data.id}`)).body.data.status, "INITIATED", "wrong amount");
    nse.on("upiStatus", { client_code: "RP00000001", order_amount: 5000, status: "SUCCESS" });
    assert.equal((await call("GET", `/payments/${payment.body.data.id}`)).body.data.status, "SUCCESS");
    assert.equal((await call("GET", `/orders/${order.body.data.id}`)).body.data.payment_status, "SUCCESS");

    const orderNo = order.body.data.order_id;
    nse.on("orderStatus", nse.report([{ client_code: "RP00000001", order_id: orderNo, order_status: "VALID" }]));
    nse.on("allotments", nse.report([{ clientcode: "RP00000001", orderno: orderNo, allottednav: "10.0000", allottedqty: "500.0000", allotmentamt: "5000.00" }]));
    const refreshed = (await call("POST", `/orders/${order.body.data.id}/refresh`)).body.data;
    assert.equal(refreshed.nse_order_status, "VALID");
    assert.equal(refreshed.allotted_units, "500.0000");

    // Mandate -> approval -> XSIP -> top-up -> pause -> cancel
    const mandate = await call("POST", "/mandates", {
      body: { bank_id: bankId, mandate_type: "E", amount: "10000", start_date: todayIso(), end_date: addDays(todayIso(), 3650) },
    });
    assert.equal(mandate.status, 201);
    const plan = {
      scheme_code: "AXBDGP-GR", amc_code: "AXF", amount: "2000", frequency: "MONTHLY",
      start_date: addDays(todayIso(), 10), installments: 12, mandate_id: mandate.body.data.id,
    };
    assert.equal((await call("POST", "/plans/xsip", { body: plan })).body.code, "MANDATE_NOT_APPROVED");
    nse.on("mandateStatus", nse.report([{ clientCode: "RP00000001", mandateId: mandate.body.data.mandate_id, status: "APPROVED", umrnNo: "UMRN1" }]));
    assert.equal((await call("POST", `/mandates/${mandate.body.data.id}/refresh`)).body.data.status, "APPROVED");
    assert.equal((await call("POST", "/plans/xsip", { body: { ...plan, amount: "20000" } })).body.code, "MANDATE_LIMIT");

    const xsip = await call("POST", "/plans/xsip", { body: plan });
    assert.equal(xsip.status, 201);
    assert.equal(nse.sent("xsip")[0].body.reg_data[0].xsip_mandate_id, mandate.body.data.mandate_id);
    const planId = xsip.body.data.id;

    assert.equal((await call("POST", `/plans/${planId}/topup`, {
      body: { topup_amount: "500", start_date: addDays(todayIso(), 40), end_date: addDays(todayIso(), 400) },
    })).status, 201);

    nse.on("xsipPause", (body) => ({ pause_data: [{ ...body.pause_data[0], pause_status: "SUCCESS" }] }));
    const paused = await call("POST", `/plans/${planId}/pause`, { body: { pause: "Y", effective_date: addDays(todayIso(), 5) } });
    assert.equal(paused.body.data.status, "PAUSED");

    assert.equal((await call("POST", `/plans/${planId}/cancel`, { body: {} })).status, 400);
    const cancel = await call("POST", `/plans/${planId}/cancel`, { body: { reason_code: "13", remarks: "Changed goals" } });
    assert.equal(cancel.body.data.status, "CANCEL_REQUESTED");
    assert.equal(nse.sent("xsipCancel")[0].body.can_data[0].remarks, "13:Changed goals");
    nse.on("xsipCancelReport", nse.report([{ client_code: "RP00000001", xsip_registration_no: xsip.body.data.registration_no }]));
    assert.equal((await call("POST", `/plans/${planId}/refresh`)).body.data.status, "CANCELLED");

    // SIP, STP, SWP, redemption, switch, order cancel
    const sip = await call("POST", "/plans/sip", { body: { ...plan, mandate_id: undefined } });
    assert.equal(sip.status, 201);
    const transfer = { frequency: "MONTHLY", start_date: addDays(todayIso(), 10), installments: 6, amount: "1000", folio_no: "F123" };
    assert.equal((await call("POST", "/plans/stp", { body: { ...transfer, from_scheme_code: "A-GR", to_scheme_code: "B-GR" } })).status, 201);
    assert.equal((await call("POST", "/plans/swp", { body: { ...transfer, scheme_code: "A-GR", bank_id: bankId } })).status, 201);
    assert.equal(nse.sent("swp")[0].body.reg_data[0].installmenamount, "1000");
    for (const name of ["stp", "swp"]) {
      const record = nse.sent(name)[0].body.reg_data[0];
      assert.equal(record.mobile, "9876543210", `${name} needs a contact`);
      assert.equal(record.email, "rahul@example.com");
    }

    assert.equal((await call("POST", "/orders/redeem", { body: { scheme_code: "A-GR", folio_no: "F123", amount: "10", all_units: "Y" } })).status, 400);
    const redemption = await call("POST", "/orders/redeem", { body: { scheme_code: "A-GR", folio_no: "F123", all_units: "Y" } });
    assert.equal(redemption.status, 201);
    assert.equal(redemption.body.data.payment_status, "NOT_REQUIRED");
    assert.equal((await call("POST", "/orders/switch", {
      body: { from_scheme_code: "A-GR", to_scheme_code: "B-GR", folio_no: "F123", units: "5.125" },
    })).status, 201);
    assert.equal((await call("POST", `/orders/${redemption.body.data.id}/cancel`)).body.data.status, "CANCELLED");
  });
});

test("one user can never reach another user's records", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app, 1);
    await activate(app, 2, {
      primary_holder_pan: "XYZPS9999K",
      banks: [{ account_type: "SB", account_no: "999999999999", ifsc: "HDFC0000001" }],
    });
    const order = (await call("POST", "/orders/purchase", { user: 1, body: purchaseBody })).body.data;
    const bank1 = (await call("GET", "/banks", { user: 1 })).body.data[0].id;
    const before = nse.calls.length;

    for (const [method, path, body] of [
      ["GET", `/orders/${order.id}`],
      ["POST", `/orders/${order.id}/refresh`],
      ["POST", `/orders/${order.id}/cancel`],
      ["POST", "/payments", { payment_mode: "NEFT", utr_no: "U1", order_ids: [order.id] }],
      ["POST", "/links", { target: "ORDER", id: order.id }],
      ["DELETE", `/banks/${bank1}`],
      ["POST", "/orders/redeem", { scheme_code: "A-GR", folio_no: "F1", all_units: "Y", bank_id: bank1 }],
    ]) {
      const response = await call(method, path, { user: 2, body });
      assert.equal(response.status, 404, `${method} ${path}`);
    }
    assert.equal(nse.calls.length, before, "nothing was sent to NSE");

    // Even if NSE returns other investors' rows, they are filtered out.
    nse.on("orderStatus", nse.report([
      { client_code: "RP00000001", order_id: "mine" },
      { client_code: "RP00000002", order_id: "theirs" },
      { order_id: "unattributed" },
    ]));
    const report = (await call("GET", "/reports/orders?client_code=RP00000002", { user: 1 })).body.data;
    assert.deepEqual(report.rows.map((row) => row.order_id), ["mine"]);
    assert.equal(nse.sent("orderStatus").at(-1).body.client_code, "RP00000001");
  });
});

test("a PAN cannot be registered twice, and a refused UCC can be corrected", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    nse.on("ucc", (body) => ({ reg_details: [{ ...body.reg_details[0], reg_status: "REG_FAILED", reg_remark: "Invalid state code" }] }));
    const refused = await call("POST", "/onboarding/ucc", { user: 1, body: uccInput() });
    assert.equal(refused.status, 422);
    assert.equal(refused.body.message, "Invalid state code");
    nse.reset("ucc");
    assert.equal((await call("POST", "/onboarding/ucc", { user: 1, body: uccInput() })).status, 201);
    assert.equal((await call("POST", "/onboarding/ucc", { user: 1, body: uccInput() })).body.code, "UCC_EXISTS");
    assert.equal((await call("POST", "/onboarding/ucc", { user: 2, body: uccInput() })).body.code, "PAN_ALREADY_REGISTERED");
  });
});

test("an inactive account can be corrected through UCC modification; PAN and active accounts cannot", async () => {
  await withApp(async (app) => {
    const { call, nse, repo } = app;
    assert.equal((await call("POST", "/onboarding/ucc", { user: 1, body: uccInput() })).status, 201);
    const registeredCode = nse.sent("ucc")[0].body.reg_details[0].client_code;

    const newBank = [{ account_type: "SB", account_no: "50100504943821", ifsc: "HDFC0000029" }];
    const changed = await call("POST", "/onboarding/ucc/modify", { user: 1, body: uccInput({ banks: newBank }) });
    assert.equal(changed.status, 200);
    // Same client code is re-sent, with the new bank in the first slot.
    const sent = nse.sent("ucc")[1].body.reg_details[0];
    assert.equal(sent.client_code, registeredCode);
    assert.equal(sent.account_no_1, "50100504943821");
    assert.equal(sent.ifsc_code_1, "HDFC0000029");
    // The saved bank list now matches what NSE holds.
    const banks = (await call("GET", "/banks", { user: 1 })).body.data;
    assert.deepEqual(banks.map((bank) => bank.account_no), ["XXXX3821"]);
    assert.equal(banks[0].is_default, true);

    // The PAN cannot be swapped.
    const other = await call("POST", "/onboarding/ucc/modify", { user: 1, body: uccInput({ primary_holder_pan: "AAAPL1234C", banks: newBank }) });
    assert.equal(other.body.code, "PAN_CHANGE");

    // A refusal leaves the saved registration alone.
    nse.on("ucc", (body) => ({ reg_details: [{ ...body.reg_details[0], reg_status: "REG_FAILED", reg_remark: "Bad IFSC" }] }));
    const refused = await call("POST", "/onboarding/ucc/modify", { user: 1, body: uccInput({ banks: [{ account_type: "SB", account_no: "111122223333", ifsc: "SBIN0000018" }] }) });
    assert.equal(refused.status, 422);
    assert.deepEqual((await call("GET", "/banks", { user: 1 })).body.data.map((bank) => bank.account_no), ["XXXX3821"]);
    nse.reset("ucc");

    // Once active, NSE wants the bank API instead.
    await call("POST", "/onboarding/refresh", { user: 1 });
    assert.equal((await call("POST", "/onboarding/ucc/modify", { user: 1, body: uccInput({ banks: newBank }) })).body.code, "UCC_ACTIVE");
    assert.equal((await repo.findOne("investors", { user_id: 1 })).status, "ACTIVE");
  });
});

test("refresh picks up FATCA and consent the investor finished on NSE's own page", async () => {
  await withApp(async (app) => {
    const { call, nse, repo } = app;
    assert.equal((await call("POST", "/onboarding/ucc", { user: 1, body: uccInput() })).status, 201);
    assert.equal((await repo.findOne("investors", { user_id: 1 })).consent_status, "PENDING");

    const refreshed = await call("POST", "/onboarding/refresh", { user: 1 });
    assert.equal(refreshed.body.data.fatca_status, "SUBMITTED");
    assert.equal(refreshed.body.data.consent_status, "SUBMITTED");

    // A report that says nothing never takes a finished step back.
    nse.on("clientDetail", (body) => nse.report([{ client_code: body.client_code, auth_status: "-" }]));
    const later = await call("POST", "/onboarding/refresh", { user: 1 });
    assert.equal(later.body.data.consent_status, "SUBMITTED");
    assert.equal(later.body.data.status, "REGISTERED");
  });
});

test("a lost UCC response is verified with NSE, not resubmitted", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    nse.on("ucc", lost);
    assert.equal((await call("POST", "/onboarding/ucc", { body: uccInput() })).status, 502);
    nse.reset("ucc");
    assert.equal((await call("POST", "/onboarding/ucc", { body: uccInput() })).body.code, "UCC_PENDING_VERIFICATION");
    nse.on("clientMaster", nse.report([{ client_code: "RP00000001" }]));
    assert.equal((await call("POST", "/onboarding/ucc/reconcile")).body.data.status, "REGISTERED");
    assert.equal(nse.sent("ucc").length, 1);
    assert.equal((await call("GET", "/banks")).body.data.length, 1);
  });
});

test("idempotency: repeats and concurrent taps create exactly one NSE order", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app);
    const key = "same-key-123456";
    const both = await Promise.all([1, 2].map(() => call("POST", "/orders/purchase", { key, body: purchaseBody })));
    assert.equal(nse.sent("order").length, 1);
    assert.ok(both.some((response) => response.status === 201));
    const repeat = await call("POST", "/orders/purchase", { key, body: purchaseBody });
    assert.equal(repeat.status, 200);
    assert.equal(nse.sent("order").length, 1);
    const changed = await call("POST", "/orders/purchase", { key, body: { ...purchaseBody, amount: "9000" } });
    assert.equal(changed.body.code, "IDEMPOTENCY_KEY_REUSED");
    assert.equal((await call("POST", "/orders/purchase", { key: "x", body: purchaseBody })).status, 400);
  });
});

test("a lost order response is held as UNKNOWN and resolved from the report", async () => {
  await withApp(async (app) => {
    const { call, nse, repo } = app;
    await activate(app);
    nse.on("order", lost);
    const key = "lost-order-123456";
    const pending = await call("POST", "/orders/purchase", { key, body: purchaseBody });
    assert.equal(pending.status, 202);
    assert.equal(pending.body.data.status, "UNKNOWN");
    assert.equal((await call("POST", "/orders/purchase", { key, body: purchaseBody })).status, 202);
    assert.equal(nse.sent("order").length, 1, "never resent");

    nse.on("orderStatus", nse.report([]));
    assert.equal((await call("POST", `/orders/${pending.body.data.id}/refresh`)).body.data.status, "UNKNOWN");
    nse.on("orderStatus", nse.report([
      { client_code: "RP00000001", order_id: "777", member_unique_id: repo.tables.orders[0].member_unique_id },
    ]));
    nse.on("allotments", nse.report([]));
    const resolved = (await call("POST", `/orders/${pending.body.data.id}/refresh`)).body.data;
    assert.equal(resolved.status, "SUBMITTED");
    assert.equal(resolved.order_id, "777");
  });
});

test("a refused order is FAILED with NSE's reason", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app);
    nse.on("order", { transaction_details: [{ trxn_status: "TRXN FAILED", trxn_remark: "Below minimum amount" }] });
    const response = await call("POST", "/orders/purchase", { body: purchaseBody });
    assert.equal(response.status, 422);
    assert.equal(response.body.message, "Below minimum amount");
    assert.equal((await call("GET", "/orders")).body.data[0].status, "FAILED");
  });
});

test("an order cannot be paid twice; a failed payment frees it", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app);
    const id = (await call("POST", "/orders/purchase", { body: purchaseBody })).body.data.id;
    const bankId = (await call("GET", "/banks")).body.data[0].id;
    const pay = { payment_mode: "NETBANKING", order_ids: [id], bank_id: bankId };
    const paymentStatus = async () => (await call("GET", `/orders/${id}`)).body.data.payment_status;

    nse.on("payment", { status: "fail", remark: "Bank not verified" });
    assert.equal((await call("POST", "/payments", { body: pay })).status, 422);
    assert.equal(await paymentStatus(), "PENDING");
    nse.reset("payment");
    const results = await Promise.all([call("POST", "/payments", { body: pay }), call("POST", "/payments", { body: pay })]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    assert.equal(await paymentStatus(), "INITIATED", "the losing request must not free the order");

    const path = new URL(nse.sent("payment").at(-1).body.callback_url).pathname.replace("/v1/mf", "");
    assert.equal((await call("POST", `/callbacks/payment/${"0".repeat(48)}`, { user: 0, body: {} })).status, 404);
    await call("POST", path, { user: 0, body: { status: "CAPTURED" } });
    assert.equal(await paymentStatus(), "INITIATED", "an unverified success is not treated as paid");
    await call("POST", path, { user: 0, body: { status: "FAILED" } });
    assert.equal(await paymentStatus(), "FAILED");
    assert.equal((await call("POST", "/payments", { body: pay })).status, 201);
  });
});

test("every report is scoped to the signed-in investor and enforces NSE's date limits", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app);
    for (const [name, spec] of Object.entries(REPORTS)) {
      const before = nse.sent(spec.endpoint).length;
      nse.on(spec.endpoint, nse.report([]));
      const response = await call("GET", `/reports/${name}`);
      assert.equal(response.status, 200, name);
      if (spec.needsOrders) {
        assert.equal(nse.sent(spec.endpoint).length, before, `${name}: never queried without own order ids`);
      } else {
        const body = nse.sent(spec.endpoint).at(-1).body;
        assert.equal(body.client_code || body.pan_pkern_no, spec.byPan ? "ABCPS1234K" : "RP00000001", name);
      }
    }
    assert.equal((await call("GET", "/reports/orders?from_date=2026-01-01&to_date=2026-03-01")).status, 400);
    assert.equal((await call("GET", "/reports/constructor")).status, 404);
  });
});

test("KYC lookup is rate limited per user", async () => {
  await withApp(async (app) => {
    app.nse.on("kycStatus", app.nse.report([]));
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await app.call("POST", "/onboarding/kyc/status", { body: { pan: "ABCPS1234K" } })).status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  });
});

test("demat STP and SWP must be in units", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app, 1, { client_type: "D", default_dp: "CDSL", cdsl_dpid: "12064000", cdslcltid: "12345678" });
    const bankId = (await call("GET", "/banks")).body.data[0].id;
    const swp = { scheme_code: "A-GR", frequency: "MONTHLY", start_date: addDays(todayIso(), 10), installments: 6, bank_id: bankId };
    assert.equal((await call("POST", "/plans/swp", { body: { ...swp, amount: "1000" } })).status, 400);
    assert.equal((await call("POST", "/plans/swp", { body: { ...swp, units: "10" } })).status, 201);
    assert.equal(nse.sent("swp")[0].body.reg_data[0].trans_mode, "D");
  });
});

test("scheme master sync stores schemes and blocks ones NSE disallows", async () => {
  await withApp(async (app) => {
    const { call, nse, services } = app;
    await activate(app);
    nse.on("masterDownload", '{"response_status":"F","response_status_remarks":"No Record Found!!"}');
    await assert.rejects(services.schemes.sync(), /No Record Found/);
    nse.on("masterDownload", "Scheme Code|Scheme Name|Purchase Allowed\nCLOSED-GR|Closed Fund|N\nOPEN-GR|Open Fund|Y\n");
    assert.equal((await services.schemes.sync()).schemes, 2);
    assert.equal((await call("GET", "/schemes")).body.data.length, 2);
    const blocked = await call("POST", "/orders/purchase", { body: { scheme_code: "CLOSED-GR", amount: "1000" } });
    assert.equal(blocked.body.code, "SCHEME_NOT_ALLOWED");
    assert.equal(nse.sent("order").length, 0);
    assert.equal((await call("POST", "/orders/purchase", { body: { scheme_code: "OPEN-GR", amount: "1000" } })).status, 201);
  });
});

test("a net banking purchase is marked paid from NSE's order lifecycle report", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app);
    const order = (await call("POST", "/orders/purchase", { body: purchaseBody })).body.data;
    const bankId = (await call("GET", "/banks")).body.data[0].id;
    const payment = (await call("POST", "/payments", { body: { payment_mode: "NETBANKING", order_ids: [order.id], bank_id: bankId } })).body.data;
    nse.on("orderStatus", nse.report([{ client_code: "RP00000001", order_id: order.order_id, order_status: "VALID" }]));

    nse.on("orderLifecycle", nse.report([{ client_code: "RP00000001", product_id: order.order_id, payment_status: " " }]));
    assert.equal((await call("POST", `/orders/${order.id}/refresh`)).body.data.payment_status, "INITIATED");

    nse.on("orderLifecycle", nse.report([{ client_code: "RP00000001", product_id: order.order_id, payment_status: "SUCCESS" }]));
    assert.equal((await call("POST", `/orders/${order.id}/refresh`)).body.data.payment_status, "SUCCESS");
    assert.equal((await call("GET", `/payments/${payment.id}`)).body.data.status, "SUCCESS");
  });
});

test("settle job moves pending payments forward without the app calling refresh", async () => {
  await withApp(async (app) => {
    const { call, nse, services } = app;
    await activate(app);
    const order = (await call("POST", "/orders/purchase", { body: purchaseBody })).body.data;
    const bankId = (await call("GET", "/banks")).body.data[0].id;
    await call("POST", "/payments", { body: { payment_mode: "NETBANKING", order_ids: [order.id], bank_id: bankId } });
    nse.on("orderStatus", nse.report([{ client_code: "RP00000001", order_id: order.order_id, order_status: "VALID" }]));
    nse.on("orderLifecycle", nse.report([{ client_code: "RP00000001", product_id: order.order_id, payment_status: "SUCCESS" }]));

    const summary = await services.settle.run();
    assert.equal(summary.errors, 0);
    assert.equal((await call("GET", `/orders/${order.id}`)).body.data.payment_status, "SUCCESS");
  });
});

test("an admin can release a stuck payment only after confirming no money was taken", async () => {
  await withApp(async (app) => {
    const { call, services } = app;
    await activate(app);
    const order = (await call("POST", "/orders/purchase", { body: purchaseBody })).body.data;
    const bankId = (await call("GET", "/banks")).body.data[0].id;
    const payment = (await call("POST", "/payments", { body: { payment_mode: "NETBANKING", order_ids: [order.id], bank_id: bankId } })).body.data;

    await assert.rejects(() => services.payments.release(payment.id, {}), /confirm_not_paid/);
    const released = await services.payments.release(payment.id, { confirm_not_paid: true, note: "checked bank" });
    assert.equal(released.status, "FAILED");
    assert.equal((await call("GET", `/orders/${order.id}`)).body.data.payment_status, "FAILED");
    await assert.rejects(() => services.payments.release(payment.id, { confirm_not_paid: true }), /final result/);
    // The order can be paid again.
    const retry = await call("POST", "/payments", { body: { payment_mode: "NETBANKING", order_ids: [order.id], bank_id: bankId } });
    assert.equal(retry.status, 201);
  });
});

test("a registrar rejection of the consent document is surfaced", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app, 1, { paperless_flag: "Z" });
    await call("POST", "/onboarding/consent", { body: { consent: true } });
    const before = (await call("GET", "/journey")).body.data.account.consent_status;
    assert.equal(before, "SUBMITTED");
    nse.on("elogReport", nse.report([{ client_code: "RP00000001", cams_status: "Rejected", cams_reason: "Image unclear", kfin_status: " " }]));
    await call("POST", "/onboarding/refresh");
    assert.equal((await call("GET", "/journey")).body.data.account.consent_status, "PENDING");
    assert.match((await call("GET", "/journey")).body.data.account.status_remark, /Image unclear/);
  });
});

test("a mandate amount goes to NSE as a whole number (NSE refuses 5000.00)", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app);
    const bankId = (await call("GET", "/banks")).body.data[0].id;
    const made = await call("POST", "/mandates", { body: { bank_id: bankId, mandate_type: "E", amount: "5000.00", start_date: addDays(todayIso(), 1), end_date: addDays(todayIso(), 400) } });
    assert.equal(made.status, 201);
    assert.equal(nse.sent("mandate")[0].body.reg_data[0].amount, "5000");
    assert.equal(made.body.data.amount, "5000.00", "the app still shows two decimals");
  });
});

test("a lost top-up answer is settled from NSE's top-up report", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app);
    const bankId = (await call("GET", "/banks")).body.data[0].id;
    const mandate = (await call("POST", "/mandates", { body: { bank_id: bankId, mandate_type: "E", amount: "50000", start_date: addDays(todayIso(), 1), end_date: addDays(todayIso(), 400) } })).body.data;
    nse.on("mandateStatus", nse.report([{ client_code: "RP00000001", mandateId: mandate.mandate_id, memberMandateId: "x", status: "APPROVED", umrnNo: "U1" }]));
    await call("POST", `/mandates/${mandate.id}/refresh`);
    const sip = (await call("POST", "/plans/sip", { body: { scheme_code: "AXBDGP-GR", amc_code: "AXIS", amount: "1000", frequency: "MONTHLY", start_date: addDays(todayIso(), 2), installments: 24 } })).body.data;

    nse.on("sipTopup", lost);
    const topup = await call("POST", `/plans/${sip.id}/topup`, { body: { topup_amount: "500", start_date: addDays(todayIso(), 30), end_date: addDays(todayIso(), 400) } });
    assert.equal(topup.status, 202);
    nse.on("sipTopupReport", nse.report([{ client_code: "RP00000001", principle_sip_reg_no: sip.registration_no, top_up_amount: "500", top_up_status: "ACTIVE" }]));
    const settled = (await call("POST", `/plans/${topup.body.data.id}/refresh`)).body.data;
    assert.equal(settled.status, "REGISTERED");
  });
});

test("a plan's stored amount follows NSE's report after a modification", async () => {
  await withApp(async (app) => {
    const { call, nse } = app;
    await activate(app);
    const sip = (await call("POST", "/plans/sip", { body: { scheme_code: "AXBDGP-GR", amc_code: "AXIS", amount: "1000", frequency: "MONTHLY", start_date: addDays(todayIso(), 2), installments: 24 } })).body.data;
    nse.on("sipRegReport", nse.report([{ client_code: "RP00000001", sip_reg_number: sip.registration_no, status: "ACTIVE", installments_amount: "2500" }]));
    const refreshed = (await call("POST", `/plans/${sip.id}/refresh`)).body.data;
    assert.equal(refreshed.amount, "2500");
  });
});
