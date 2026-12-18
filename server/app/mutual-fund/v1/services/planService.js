/**
 * Systematic plans: SIP, XSIP, SIP top-up, STP and SWP, including pause,
 * modification and cancellation.
 *
 * Registration, cancellation and modification may each need the investor's
 * authorisation on an NSE link (see linkService).
 */
const { validate, str, oneOf, amount, units, int, date } = require("../utils/schema");
const { NseError, badRequest, conflict } = require("../utils/errors");
const { todayIso, addDays, slash, dash } = require("../utils/dates");
const { uniqueRef } = require("../utils/secure");
const envelope = require("../nse/envelope");
const access = require("./investorAccess");
const { submitOnce } = require("./submit");
const { dematMode } = require("./orderService");

const SCHEME = str({ required: true, max: 20, upper: true, pattern: "code" });
const FOLIO = str({ max: 20, pattern: "code" });
const YES_NO = oneOf(["Y", "N"]);
const COMMON_FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY"];
const SIP_FREQUENCIES = [...COMMON_FREQUENCIES, "SEMI-ANNUALLY", "ANNUALLY"];
const XSIP_FREQUENCIES = [...COMMON_FREQUENCIES, "SEMI-ANNUAL", "ANNUAL", "FORTNIGHTLY"];
// STP / SWP frequencies are scheme specific; NSE validates them against its masters.
const FREQUENCY_TEXT = str({ required: true, max: 15, upper: true, pattern: "code" });

const STEP_UP = {
  step_up_required: YES_NO, step_up_start_date: date(), step_up_end_date: date(),
  step_up_frequency: str({ max: 15, upper: true }), step_up_amount: amount(),
};
const SIP_BASE = {
  scheme_code: SCHEME, amc_code: str({ required: true, max: 10, upper: true }), amount: amount({ required: true }),
  start_date: date({ required: true }), end_date: date(), installments: int({ max: 9999 }), folio_no: FOLIO,
  mandate_id: int(), first_order_today: YES_NO, remarks: str({ max: 100 }), ...STEP_UP,
};
const SHAPES = {
  SIP: {
    ...SIP_BASE, frequency: oneOf(SIP_FREQUENCIES, { required: true }),
    goal_based_sip: YES_NO, goal_type: str({ max: 50 }), goal_name: str({ max: 50 }), goal_amount: amount(),
  },
  XSIP: { ...SIP_BASE, frequency: oneOf(XSIP_FREQUENCIES, { required: true }), mandate_id: int({ required: true }) },
  STP: {
    from_scheme_code: SCHEME, to_scheme_code: SCHEME, frequency: FREQUENCY_TEXT, start_date: date({ required: true }),
    end_date: date(), installments: int({ required: true, max: 9999 }), amount: amount(), units: units(),
    folio_no: FOLIO, first_order_today: YES_NO, remarks: str({ max: 100 }),
  },
  SWP: {
    scheme_code: SCHEME, frequency: FREQUENCY_TEXT, start_date: date({ required: true }), end_date: date(),
    installments: int({ required: true, max: 9999 }), amount: amount(), units: units(), folio_no: FOLIO,
    bank_id: int({ required: true }), first_order_today: YES_NO, remarks: str({ max: 100 }),
  },
};
/** NSE's top-up reports, keyed by the parent plan type. */
const TOPUP_REPORTS = {
  SIP: { endpoint: "sipTopupReport", parentParam: "parent_sip_reg_id" },
  XSIP: { endpoint: "xsipTopupReport", parentParam: "parent_xsip_reg_id" },
};
const positive = (...values) => {
  const found = values.find((value) => Number.isFinite(Number(value)) && Number(String(value ?? "").trim() || 0) > 0);
  return found === undefined ? null : String(found).trim();
};
/** The amount and units NSE currently holds for a plan, from its registration report row. */
const currentValues = (planType, row) => (planType === "STP"
  ? { amount: positive(row.transfer_amount), units: positive(row.transfer_units) }
  : planType === "SWP"
    ? { amount: positive(row.withdrawl_amount, row.withdrawal_amount), units: positive(row.withdrawal_units, row.withdrawl_units, row.installment_units) }
    : { amount: positive(row.installments_amount, row.installment_amount), units: null });
const PREFIX = { SIP: "SI", XSIP: "XS", STP: "ST", SWP: "SW", SIP_TOPUP: "TU" };

/** Per plan type: cancellation endpoint, NSE's key name, report endpoints and report fields. */
const TYPES = {
  SIP: { cancel: "sipCancel", cancelKey: "sip_reg_no", report: "sipRegReport", cancelReport: "sipCancelReport", idParam: "sip_reg_id", idFields: ["sip_reg_number", "sip_registration_no"], modify: "sipModify" },
  XSIP: { cancel: "xsipCancel", cancelKey: "xsip_reg_no", report: "xsipRegReport", cancelReport: "xsipCancelReport", idParam: "xsip_reg_id", idFields: ["xsip_registration_no", "xsip_reg_number"], modify: "xsipModify" },
  STP: { cancel: "stpCancel", cancelKey: "stp_reg_no", report: "stpRegReport", cancelReport: "stpCancelReport", idParam: "stp_reg_id", idFields: ["stp_registration_no"], modify: "stpModify" },
  SWP: { cancel: "swpCancel", cancelKey: "swp_reg_no", report: "swpRegReport", cancelReport: "swpCancelReport", idParam: "swp_reg_id", idFields: ["swp_registration_no"], modify: "swpModify" },
};

const publicPlan = (row) => ({
  id: row.id, plan_type: row.plan_type, status: row.status, registration_no: row.nse_reg_no || null,
  scheme_code: row.scheme_code, to_scheme_code: row.to_scheme_code || null, amount: row.amount ?? null,
  units: row.units ?? null, frequency: row.frequency, start_date: row.start_date, end_date: row.end_date || null,
  installments: row.installments ?? null, parent_plan_id: row.parent_plan_id || null,
  nse_status: row.nse_status || null, remark: row.remark || null,
});

function createPlanService({ repo, nse, vault, config, mandates, schemes }) {
  const { arn, euin, subBrokerCode } = config.distributor;
  const euinFields = { euin_number: euin, euin_declaration: euin ? "Y" : "N" };

  /** NSE needs a mobile or email on STP, SWP and top-up requests; use the registered ones. */
  const contactOf = (investor) => {
    const ucc = vault.open(investor.ucc_sealed);
    return { mobile: ucc.indian_mobile_no || "", email: ucc.email || "" };
  };

  /** STP and SWP take an amount or units; demat holdings allow units only. */
  function requireTransferQuantity(input, mode) {
    if (Boolean(input.amount) === Boolean(input.units)) throw badRequest("Send either amount or units");
    if (mode === "D" && !input.units) throw badRequest("units is required for a demat account", { field: "units" });
    if (mode === "P" && !input.folio_no) throw badRequest("folio_no is required", { field: "folio_no" });
  }

  const requireFutureStart = (input) => {
    if (input.start_date < todayIso()) throw badRequest("start_date cannot be in the past", { field: "start_date" });
    if (input.end_date && input.end_date <= input.start_date) {
      throw badRequest("end_date must be after start_date", { field: "end_date" });
    }
  };

  async function submit(userId, key, input, build, send) {
    const result = await submitOnce({ repo, table: "plans", userId, key, input, build, send });
    return { ...result, data: publicPlan(result.row) };
  }

  const registered = (response) => {
    const record = envelope.registration(response);
    return { status: "REGISTERED", nse_reg_no: String(record.reg_id), remark: String(record.reg_remark || "").trim().slice(0, 255) || null };
  };

  const rowFor = (planType, input, extra = {}) => ({
    plan_type: planType,
    scheme_code: input.scheme_code || input.from_scheme_code,
    to_scheme_code: input.to_scheme_code || null,
    amount: input.amount || null,
    units: input.units || null,
    frequency: input.frequency,
    start_date: input.start_date,
    end_date: input.end_date || null,
    installments: input.installments || null,
    folio_no: input.folio_no || null,
    mandate_id: input.mandate_id || null,
    member_unique_id: uniqueRef(PREFIX[planType]),
    ...extra,
  });

  /* ---------------- Registration ---------------- */

  async function createSip(planType, userId, key, body) {
    const input = validate(SHAPES[planType], body);
    const investor = await access.requireActive(repo, userId);
    const daily = input.frequency === "DAILY";
    let mandate = null;

    return submit(userId, key, { kind: planType, ...input },
      async () => {
        requireFutureStart(input);
        if (daily && !input.end_date) throw badRequest("end_date is required for a daily plan", { field: "end_date" });
        if (!daily && !input.installments) throw badRequest("installments is required", { field: "installments" });
        if (input.step_up_required === "Y") {
          for (const field of ["step_up_start_date", "step_up_frequency", "step_up_amount"]) {
            if (!input[field]) throw badRequest(`${field} is required for step-up`, { field });
          }
        }
        await schemes.assertAllowed(input.scheme_code, "purchase");
        await schemes.assertSipRules(input.scheme_code, {
          frequency: input.frequency, amount: input.amount, installments: input.installments,
          start_date: input.start_date, mode: dematMode(investor),
        });
        if (input.mandate_id) mandate = await mandates.requireUsable(userId, input.mandate_id, input.amount);
        return rowFor(planType, input);
      },
      async (row) => {
        const mode = dematMode(investor);
        const record = {
          amc_code: input.amc_code, sch_code: input.scheme_code, client_code: investor.client_code,
          trans_mode: mode === "P" ? "P" : "D", dp_txn_mode: mode,
          start_date: slash(input.start_date), frequency_type: input.frequency, frequency_allowed: "1",
          installment_amount: input.amount, status: "1", member_code: config.nse.memberId,
          folio_no: input.folio_no || "", sip_remarks: input.remarks || "",
          installment_no: daily ? "" : String(input.installments), sub_broker_code: subBrokerCode, ...euinFields,
          dpc_flag: "Y", first_order_today: input.first_order_today || "N", sub_broker_arn: arn,
          end_date: daily ? slash(input.end_date) : "", primary_holder_mobile: "", primary_holder_email: "",
          step_up_required: input.step_up_required || "N", step_up_start_date: slash(input.step_up_start_date),
          step_up_end_date: slash(input.step_up_end_date), step_up_frequency: input.step_up_frequency || "",
          step_up_amount: input.step_up_amount || "", filler_1: "", filler_2: "", filler_3: "", filler_4: "",
          filler_5: "", member_unique_id: row.member_unique_id,
        };
        if (planType === "SIP") {
          Object.assign(record, {
            internal_ref_no: "", sip_mandate_id: mandate?.nse_mandate_id || "", goal_based_sip: input.goal_based_sip || "N",
            goal_type: input.goal_type || "", goal_name: input.goal_name || "", goal_amount: input.goal_amount || "",
          });
        } else {
          Object.assign(record, {
            xsip_mandate_id: mandate.nse_mandate_id, isip_mandate: "", bank_ref_no: "", convenience_fee: "",
          });
        }
        return registered(await nse.post(planType === "SIP" ? "sip" : "xsip", { reg_data: [record] }));
      });
  }

  async function createStp(userId, key, body) {
    const input = validate(SHAPES.STP, body);
    const investor = await access.requireActive(repo, userId);
    const mode = dematMode(investor) === "P" ? "P" : "D";

    return submit(userId, key, { kind: "STP", ...input },
      async () => {
        requireFutureStart(input);
        requireTransferQuantity(input, mode);
        if (input.from_scheme_code === input.to_scheme_code) throw badRequest("Choose two different schemes");
        await schemes.assertAllowed(input.from_scheme_code, "redemption");
        await schemes.assertAllowed(input.to_scheme_code, "purchase");
        return rowFor("STP", input);
      },
      async (row) => registered(await nse.post("stp", {
        reg_data: [{
          client_code: investor.client_code, from_scheme_code: input.from_scheme_code,
          to_scheme_code: input.to_scheme_code, buy_sell_type: "ADDITIONAL", transaction_mode: mode,
          folio_no: input.folio_no || "", internal_ref_number: "", start_date: slash(input.start_date),
          frequency_type: input.frequency, no_of_transfers: String(input.installments), to_date: slash(input.end_date),
          installment_amount: input.amount || "", installment_units: input.units || "",
          first_order_today: input.first_order_today || "N", sub_broker_code: subBrokerCode, ...euinFields,
          remarks: input.remarks || "", sub_broker_arn_code: arn, ...contactOf(investor),
          member_unique_id: row.member_unique_id,
        }],
      })));
  }

  async function createSwp(userId, key, body) {
    const input = validate(SHAPES.SWP, body);
    const investor = await access.requireActive(repo, userId);
    const mode = dematMode(investor) === "P" ? "P" : "D";
    let bank = null;

    return submit(userId, key, { kind: "SWP", ...input },
      async () => {
        requireFutureStart(input);
        requireTransferQuantity(input, mode);
        await schemes.assertAllowed(input.scheme_code, "redemption");
        bank = await access.ownedBank(repo, vault, userId, input.bank_id);
        return rowFor("SWP", input);
      },
      async (row) => registered(await nse.post("swp", {
        reg_data: [{
          client_code: investor.client_code, scheme_code: input.scheme_code, trans_mode: mode,
          folio_no: input.folio_no || "", internal_ref_no: "", start_date: slash(input.start_date),
          frequency_type: input.frequency, no_of_withdrawals: String(input.installments),
          // NSE's samples and Postman collection spell this key "installmenamount"
          // (the spec's field table says installment_amount). Confirm in UAT.
          end_date: slash(input.end_date), installmenamount: input.amount || "",
          installment_units: input.units || "", first_order_today: input.first_order_today || "N",
          sub_broker_code: subBrokerCode, ...euinFields, remarks: input.remarks || "", sub_broker_arn: arn,
          ...contactOf(investor), account_no: bank.account_no, member_unique_id: row.member_unique_id,
        }],
      })));
  }

  /** Adds a yearly top-up to a registered SIP or XSIP. */
  async function createTopup(userId, key, planId, body) {
    const input = validate({ topup_amount: amount({ required: true }), start_date: date({ required: true }), end_date: date({ required: true }) }, body);
    const investor = await access.requireActive(repo, userId);
    const parent = await access.owned(repo, "plans", userId, planId, "Plan");

    return submit(userId, key, { kind: "SIP_TOPUP", plan_id: parent.id, ...input },
      async () => {
        if (!["SIP", "XSIP"].includes(parent.plan_type) || parent.status !== "REGISTERED") {
          throw conflict("NOT_ALLOWED", "A top-up needs a registered SIP or XSIP");
        }
        requireFutureStart(input);
        return rowFor("SIP_TOPUP", {
          scheme_code: parent.scheme_code, amount: input.topup_amount, frequency: "ANNUALLY",
          start_date: input.start_date, end_date: input.end_date,
        }, { parent_plan_id: parent.id });
      },
      async () => registered(await nse.post("sipTopup", {
        reg_data: [{
          client_code: investor.client_code, req_type: parent.plan_type === "SIP" ? "SIP" : "XSP",
          sip_reg_no: parent.nse_reg_no, installment_amount: String(parent.amount),
          topup_frequency: "ANNUALLY", topup_amount: input.topup_amount, start_date: slash(input.start_date),
          end_date: slash(input.end_date), internal_ref_no: "",
          primary_holder_mobile: contactOf(investor).mobile, primary_holder_email: contactOf(investor).email,
        }],
      })));
  }

  /* ---------------- Reading and refreshing ---------------- */

  async function list(userId) {
    return (await repo.findMany("plans", { user_id: userId })).map(publicPlan);
  }
  const get = async (userId, id) => publicPlan(await access.owned(repo, "plans", userId, id, "Plan"));

  async function findInReport(endpoint, type, investor, plan) {
    const today = todayIso();
    const response = await nse.post(endpoint, {
      [type.idParam]: plan.nse_reg_no || "",
      client_code: plan.nse_reg_no ? "" : investor.client_code,
      from_date: dash(addDays(today, -30)), to_date: dash(today),
      member_unique_ids: plan.nse_reg_no ? "" : plan.member_unique_id,
    });
    const regNo = (row) => String(type.idFields.map((field) => row[field]).find(Boolean) || "");
    const row = access.onlyOwnRows(envelope.reportRows(response), investor.client_code).find((item) =>
      (plan.nse_reg_no && regNo(item) === plan.nse_reg_no) || String(item.member_unique_id || "") === plan.member_unique_id);
    return row ? { row, regNo: regNo(row) } : null;
  }

  /** Reads NSE's view of a plan; also resolves lost registrations and cancellations. */
  async function refresh(userId, id) {
    const investor = await access.requireRegistered(repo, userId);
    const plan = await access.owned(repo, "plans", userId, id, "Plan");
    if (plan.plan_type === "SIP_TOPUP") return refreshTopup(investor, plan);
    const type = TYPES[plan.plan_type];
    if (!type || ["FAILED", "CANCELLED"].includes(plan.status)) return publicPlan(plan);

    if (["CANCELLING", "CANCEL_REQUESTED"].includes(plan.status)) {
      if (await findInReport(type.cancelReport, type, investor, plan)) {
        await repo.update("plans", { id: plan.id }, { status: "CANCELLED" });
      }
      return get(userId, id);
    }

    const found = await findInReport(type.report, type, investor, plan);
    if (found) {
      await repo.update("plans", { id: plan.id }, {
        status: ["SUBMITTING", "UNKNOWN"].includes(plan.status) ? "REGISTERED" : plan.status,
        nse_reg_no: found.regNo || plan.nse_reg_no,
        nse_status: String(found.row.status || "").trim().slice(0, 30) || null,
        // Picks up an accepted modification: NSE's report shows what it now holds.
        ...Object.fromEntries(Object.entries(currentValues(plan.plan_type, found.row)).filter(([, value]) => value)),
      });
    }
    return get(userId, id);
  }

  /** Settles a top-up whose answer was lost, using NSE's top-up report for the parent plan. */
  async function refreshTopup(investor, plan) {
    if (!["SUBMITTING", "UNKNOWN"].includes(plan.status)) return publicPlan(plan);
    const parent = plan.parent_plan_id ? await repo.findOne("plans", { id: plan.parent_plan_id, user_id: plan.user_id }) : null;
    const report = parent && TOPUP_REPORTS[parent.plan_type];
    if (!report || !parent.nse_reg_no) return publicPlan(plan);

    const today = todayIso();
    const response = await nse.post(report.endpoint, {
      [report.parentParam]: parent.nse_reg_no, client_code: "", from_date: dash(addDays(today, -30)), to_date: dash(today),
    });
    const row = access.onlyOwnRows(envelope.reportRows(response), investor.client_code).find((item) =>
      String(item.principle_sip_reg_no || "") === parent.nse_reg_no
      && Number(item.top_up_amount) === Number(plan.amount)
      && !/cxl|cancel/i.test(String(item.top_up_status || "")));
    if (row) {
      await repo.update("plans", { id: plan.id }, {
        status: "REGISTERED", nse_status: String(row.top_up_status || "").trim().slice(0, 30) || null, remark: null,
      });
    }
    return get(plan.user_id, plan.id);
  }

  /* ---------------- Changes ---------------- */

  async function requirePlan(userId, id, types, statuses = ["REGISTERED"]) {
    const investor = await access.requireActive(repo, userId);
    const plan = await access.owned(repo, "plans", userId, id, "Plan");
    if (!types.includes(plan.plan_type) || !statuses.includes(plan.status) || !plan.nse_reg_no) {
      throw conflict("NOT_ALLOWED", "This action is not available for this plan");
    }
    return { investor, plan };
  }

  async function cancel(userId, id, body) {
    const input = validate({
      reason_code: str({ max: 2, pattern: "digits" }), remarks: str({ max: 200 }), cancel_date: date(),
    }, body);
    const { investor, plan } = await requirePlan(userId, id, Object.keys(TYPES), ["REGISTERED", "PAUSED"]);
    const type = TYPES[plan.plan_type];
    const record = { client_code: investor.client_code, [type.cancelKey]: plan.nse_reg_no, remarks: input.remarks || "Cancelled by investor" };
    let endpoint = type.cancel;

    // SIP and XSIP take NSE's reason code; 13 means "other" and needs text.
    if (["SIP", "XSIP"].includes(plan.plan_type)) {
      const code = String(input.reason_code || "").padStart(2, "0");
      if (!/^(0[1-9]|1[0-3])$/.test(code)) throw badRequest("reason_code must be 01 to 13", { field: "reason_code" });
      if (code === "13" && !input.remarks) throw badRequest("remarks is required for reason 13", { field: "remarks" });
      record.remarks = code === "13" ? `13:${input.remarks}` : code;
    }
    if (plan.plan_type === "XSIP" && plan.frequency === "DAILY") {
      if (!input.cancel_date || input.cancel_date < addDays(todayIso(), 2)) {
        throw badRequest("cancel_date must be at least 2 days from today", { field: "cancel_date" });
      }
      endpoint = "dailyXsipCancel";
      record.xsip_cancel_date = slash(input.cancel_date);
    }

    if (!(await repo.update("plans", { id: plan.id, status: plan.status }, { status: "CANCELLING" }))) {
      throw conflict("NOT_ALLOWED", "Another change to this plan is in progress");
    }
    try {
      envelope.cancellation(await nse.post(endpoint, { can_data: [record] }));
    } catch (error) {
      if (!(error instanceof NseError && error.outcomeUnknown)) {
        await repo.update("plans", { id: plan.id }, { status: plan.status });
      }
      throw error;
    }
    // The investor may still have to authorise it; refresh() confirms it.
    await repo.update("plans", { id: plan.id }, { status: "CANCEL_REQUESTED" });
    return get(userId, id);
  }

  /** Pauses (or resumes) the next two instalments of a SIP / XSIP. */
  async function pause(userId, id, body) {
    const input = validate({ pause: oneOf(["Y", "N"], { required: true }), effective_date: date({ required: true }), remarks: str({ max: 200 }) }, body);
    const { plan } = await requirePlan(userId, id, ["SIP", "XSIP"], [input.pause === "Y" ? "REGISTERED" : "PAUSED"]);
    if (plan.frequency === "DAILY") throw conflict("NOT_ALLOWED", "Daily plans cannot be paused");
    if (input.effective_date <= todayIso()) throw badRequest("effective_date must be in the future", { field: "effective_date" });

    const response = await nse.post("xsipPause", {
      pause_data: [{ sip_reg_no: plan.nse_reg_no, effective_date: slash(input.effective_date), pause_flag: input.pause, remarks: input.remarks || "" }],
    });
    envelope.record(response, "pause_data", { field: "pause_status", ok: ["SUCCESS"], failed: ["FAILED", "FAIL"], remark: "pause_remark" });
    await repo.update("plans", { id: plan.id }, { status: input.pause === "Y" ? "PAUSED" : "REGISTERED" });
    return get(userId, id);
  }

  /** AMC-level pause of a chosen number of SIP instalments. */
  async function amcPause(userId, id, body) {
    const input = validate({ modification_type: oneOf(["PAUSE", "UNPAUSE"], { required: true }), installments: int({ required: true, max: 999 }), pause_from: date() }, body);
    const pausing = input.modification_type === "PAUSE";
    const { investor, plan } = await requirePlan(userId, id, ["SIP"], [pausing ? "REGISTERED" : "PAUSED"]);

    const response = await nse.post("sipAmcPause", {
      pause_data: [{
        client_code: investor.client_code, reg_type: "SIP", sip_reg_no: plan.nse_reg_no,
        modification_type: input.modification_type, no_of_installments: String(input.installments),
        pause_from: slash(input.pause_from), filler_1: "", filler_2: "", filler_3: "", filler_4: "",
      }],
    });
    const record = envelope.record(response, "pause_data", { field: "status_flag", ok: ["0"], failed: ["1"], remark: "nse_remarks" });
    await repo.update("plans", { id: plan.id }, {
      status: pausing ? "PAUSED" : "REGISTERED",
      remark: String(record.nse_remarks || "").trim().slice(0, 255) || null,
    });
    return get(userId, id);
  }

  async function modify(userId, id, body) {
    const input = validate({
      amount: amount(), units: units(), folio_no: FOLIO, email: str({ max: 50, pattern: "email" }),
      mobile: str({ pattern: "mobile" }), remarks: str({ max: 100 }),
    }, body);
    if (!["amount", "units", "folio_no", "email", "mobile"].some((field) => input[field])) {
      throw badRequest("Send at least one value to change");
    }
    const { plan } = await requirePlan(userId, id, Object.keys(TYPES));
    const response = await nse.post(TYPES[plan.plan_type].modify, {
      mod_data: [{
        sys_reg_no: plan.nse_reg_no, primary_holder_email: input.email || "", primary_holder_mobile: input.mobile || "",
        sub_broker_code: subBrokerCode, sub_broker_arn: arn, euin_number: euin, folio_no: input.folio_no || "",
        trans_mode: "", amount: input.amount || "", units: input.units || "", remarks: input.remarks || "",
        send_2fa: "Y", send_comm: "Y", filler_1: "", filler_2: "", member_unique_id: uniqueRef("MO"),
      }],
    });
    envelope.record(response, "mod_data", {
      field: "status", ok: ["MODIFICATION_SUCCESS"], failed: ["MODIFICATION_FAILED"], remark: "status_remarks",
    });
    // Local values stay unchanged until NSE's report shows the change applied.
    await repo.update("plans", { id: plan.id }, { remark: "Change submitted to NSE; it may need investor authorisation" });
    return get(userId, id);
  }

  /** Links an approved mandate's UMRN to a SIP. */
  async function mapUmrn(userId, id, body) {
    const input = validate({ mandate_id: int({ required: true }), remarks: str({ max: 100 }) }, body);
    const { plan } = await requirePlan(userId, id, ["SIP"]);
    const mandate = await mandates.requireUsable(userId, input.mandate_id, plan.amount);
    if (!mandate.umrn) throw conflict("MANDATE_NOT_APPROVED", "This mandate has no UMRN yet. Refresh it first.");
    envelope.upload(await nse.post("sipUmrn", { sip_reg_id: plan.nse_reg_no, umrn: mandate.umrn, remark: input.remarks || "" }));
    await repo.update("plans", { id: plan.id }, { mandate_id: mandate.id });
    return get(userId, id);
  }

  return {
    createSip: (userId, key, body) => createSip("SIP", userId, key, body),
    createXsip: (userId, key, body) => createSip("XSIP", userId, key, body),
    createStp, createSwp, createTopup, list, get, refresh, cancel, pause, amcPause, modify, mapUmrn,
  };
}

module.exports = { createPlanService };
