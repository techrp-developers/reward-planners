/**
 * Investor onboarding.
 *
 *   KYC check -> UCC registration -> FATCA -> consent (eLOG or signed AOF)
 *   -> investor authorises on NSE's link -> NSE activates the account
 *
 * One app user has exactly one UCC. The client code is derived from the user id.
 */
const { validate, str, oneOf, bool, base64 } = require("../utils/schema");
const { MfError, NseError, badRequest, conflict, rejected } = require("../utils/errors");
const { todayIso, addDays, dash, elogTimestamp } = require("../utils/dates");
const { mask } = require("../utils/secure");
const envelope = require("../nse/envelope");
const { parseUcc, buildUccRecord, BANK_SHAPE } = require("../payloads/ucc");
const { parseFatca, buildFatcaRecord } = require("../payloads/fatca");
const access = require("./investorAccess");

const STALE_SUBMIT_SECONDS = 120;
const PAN = { pan: str({ required: true, upper: true, pattern: "pan" }) };
const FILE = {
  file_extension: oneOf(["JPG", "JPEG", "PNG", "PDF", "TIF", "TIFF"], { required: true }),
  file_data: base64({ required: true }),
};
const sqlDateTime = (date) => date.toISOString().slice(0, 19).replace("T", " ");

function createOnboardingService({ repo, nse, vault, config, now = () => new Date() }) {
  const epochSeconds = () => Math.floor(now().getTime() / 1000);

  /** Prefix + user id in base 36, padded to NSE's 10 character limit. */
  const clientCodeFor = (userId) =>
    `${config.clientCodePrefix}${Number(userId).toString(36).toUpperCase().padStart(10 - config.clientCodePrefix.length, "0")}`;

  const fileName = (clientCode, kind, extension) => `${clientCode}_${kind}.${extension.toLowerCase()}`.slice(0, 40);
  const uccOf = (investor) => vault.open(investor.ucc_sealed);
  const setInvestor = (investor, patch) => repo.update("investors", { id: investor.id }, patch);
  const reload = async (userId) => publicInvestor(await access.getInvestor(repo, userId));

  function publicInvestor(investor) {
    if (!investor) return null;
    return {
      client_code: investor.client_code,
      holder_name: investor.holder_name,
      pan: investor.pan_masked,
      status: investor.status,
      status_remark: investor.status_remark || null,
      fatca_status: investor.fatca_status,
      consent_status: investor.consent_status,
      paperless_flag: investor.paperless_flag,
      holding_nature: investor.holding_nature,
      client_type: investor.client_type,
      activated_at: investor.activated_at || null,
    };
  }

  const publicBank = (bank) => ({
    id: bank.id,
    account_type: bank.account_type,
    account_no: `XXXX${bank.account_last4}`,
    ifsc: bank.ifsc,
    is_default: bank.is_default === "Y",
    status: bank.status,
  });

  const bankRow = (userId, bank) => ({
    user_id: userId,
    account_type: bank.account_type,
    account_sealed: vault.seal(bank.account_no),
    account_hash: vault.fingerprint(`${bank.account_no}|${bank.ifsc}`),
    account_last4: bank.account_no.slice(-4),
    ifsc: bank.ifsc,
    micr: bank.micr || null,
    is_default: bank.is_default || "N",
    status: "ACTIVE",
  });

  async function saveBanks(userId, banks) {
    for (const bank of banks) {
      try {
        await repo.insert("banks", bankRow(userId, bank));
      } catch (error) {
        if (error.code !== "ER_DUP_ENTRY") throw error;
      }
    }
  }

  /* ---------------- KYC ---------------- */

  /** Returns only the KYC verdict: the report also holds names and dates of birth. */
  async function kycStatus(body) {
    const { pan } = validate(PAN, body);
    const rows = envelope.reportRows(await nse.post("kycStatus", { pan_no: pan, client_code: "", from_date: "", to_date: "" }));
    const row = rows.find((item) => !item.client_pan || String(item.client_pan).toUpperCase() === pan);
    return {
      pan: mask(pan),
      kyc_status: row?.kyc_status?.trim() || null,
      remark: row?.status_remark?.trim() || (row ? null : "No KYC record was returned for this PAN"),
    };
  }

  /** Starts fresh eKYC for an investor who has none; returns NSE's hosted link. */
  async function kycRegister(body) {
    const input = validate({
      amc_code: str({ required: true, max: 10, upper: true }),
      pan: PAN.pan,
      mobile: str({ required: true, pattern: "mobile" }),
      email: str({ required: true, max: 50, pattern: "email" }),
    }, body);
    const response = await nse.post("kycRegister", {
      amcCode: input.amc_code, panNo: input.pan, mobileNo: input.mobile, invEmail: input.email,
    });
    if (!response?.link) throw rejected(response?.message);
    return { link: response.link, message: response.message || null };
  }

  /* ---------------- UCC registration ---------------- */

  /** Atomically reserves this user's single investor row before calling NSE. */
  async function claimInvestor(userId, columns) {
    const existing = await access.getInvestor(repo, userId);
    if (existing) {
      if (["REGISTERED", "ACTIVE"].includes(existing.status)) {
        throw conflict("UCC_EXISTS", "Your investment account is already registered");
      }
      if (existing.status !== "UCC_FAILED") {
        throw conflict("UCC_PENDING_VERIFICATION", "Your earlier registration is being verified. Check its status first.");
      }
    }
    try {
      if (existing) {
        if (!(await repo.update("investors", { id: existing.id, status: "UCC_FAILED" }, columns))) {
          throw conflict("UCC_PENDING_VERIFICATION", "A registration is already in progress");
        }
        return { ...existing, ...columns };
      }
      const id = await repo.insert("investors", { user_id: userId, ...columns });
      return { id, user_id: userId, ...columns };
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error;
      if (!existing && (await access.getInvestor(repo, userId))) {
        throw conflict("UCC_PENDING_VERIFICATION", "A registration is already in progress");
      }
      throw conflict("PAN_ALREADY_REGISTERED", "This PAN is already linked to another account. Please contact support.");
    }
  }

  async function registerUcc(userId, body) {
    const data = parseUcc(body);
    const clientCode = clientCodeFor(userId);
    const pan = data.primary_holder_pan || "";
    const investor = await claimInvestor(userId, {
      client_code: clientCode,
      pan_hash: pan ? vault.fingerprint(pan) : null,
      pan_masked: pan ? mask(pan) : null,
      holder_name: [data.primary_holder_first_name, data.primary_holder_last_name].filter(Boolean).join(" "),
      holding_nature: data.holding_nature,
      client_type: data.client_type,
      default_dp: data.default_dp || null,
      paperless_flag: data.paperless_flag,
      ucc_sealed: vault.seal(data),
      status: "UCC_SUBMITTING",
      status_remark: null,
      fatca_status: "PENDING",
      consent_status: "PENDING",
      submitted_at: epochSeconds(),
    });

    let result;
    try {
      const response = await nse.post("ucc", { reg_details: [buildUccRecord(data, clientCode)] });
      result = envelope.registration(response, "reg_details");
    } catch (error) {
      const unknown = !(error instanceof MfError) || (error instanceof NseError && error.outcomeUnknown);
      await setInvestor(investor, {
        status: unknown ? "UCC_UNKNOWN" : "UCC_FAILED",
        status_remark: error instanceof MfError ? error.message.slice(0, 500) : "Awaiting verification",
        // A refused registration must not keep the PAN reserved.
        ...(unknown ? {} : { pan_hash: null }),
      });
      throw error;
    }

    await saveBanks(userId, data.banks);
    await setInvestor(investor, {
      status: "REGISTERED",
      ucc_reg_id: String(result.reg_id || ""),
      status_remark: String(result.reg_remark || "").trim().slice(0, 500) || null,
    });
    return reload(userId);
  }

  /**
   * Corrects the registration of a client that is not active yet (for example a wrong
   * bank account). NSE refuses bank changes through the bank API for an inactive client
   * ("KINDLY USE UCC MODIFICATION") and accepts the same registration call again for the
   * same client code. Seen live on UAT: it succeeds but only takes effect once the
   * investor authorises it again. The PAN cannot change.
   *
   * Local data is replaced only after NSE accepts, so a refusal or a lost reply leaves
   * the saved registration as it was; the caller can retry.
   */
  async function modifyUcc(userId, body) {
    const data = parseUcc(body);
    const investor = await access.requireRegistered(repo, userId);
    if (investor.status !== "REGISTERED") {
      throw conflict("UCC_ACTIVE", "This account is already active. Use the bank account and profile services to change it.");
    }
    const pan = data.primary_holder_pan || "";
    if (!pan || vault.fingerprint(pan) !== investor.pan_hash) {
      throw conflict("PAN_CHANGE", "The PAN of a registered account cannot be changed");
    }

    const response = await nse.post("ucc", { reg_details: [buildUccRecord(data, investor.client_code)] });
    const result = envelope.registration(response, "reg_details");

    // Replace the saved bank accounts with the ones NSE now holds.
    await repo.update("banks", { user_id: userId, status: "ACTIVE" }, { status: "DELETED", is_default: "N" });
    for (const bank of data.banks) {
      const row = bankRow(userId, bank);
      const key = { user_id: userId, account_hash: row.account_hash };
      if (!(await repo.update("banks", key, row))) await repo.insert("banks", row);
    }
    await setInvestor(investor, {
      holder_name: [data.primary_holder_first_name, data.primary_holder_last_name].filter(Boolean).join(" "),
      holding_nature: data.holding_nature,
      client_type: data.client_type,
      default_dp: data.default_dp || null,
      paperless_flag: data.paperless_flag,
      ucc_sealed: vault.seal(data),
      ucc_reg_id: String(result.reg_id || investor.ucc_reg_id || ""),
      status_remark: "Changes sent to NSE. The investor must authorise them again.",
    });
    return reload(userId);
  }

  /** Settles a registration whose NSE response was lost. */
  async function reconcileUcc(userId) {
    const investor = await access.getInvestor(repo, userId);
    if (!investor) throw conflict("UCC_NOT_REGISTERED", "No registration was found");
    const stale = investor.status === "UCC_SUBMITTING" && epochSeconds() - Number(investor.submitted_at) > STALE_SUBMIT_SECONDS;
    if (investor.status !== "UCC_UNKNOWN" && !stale) return publicInvestor(investor);

    const response = await nse.post("clientMaster", { client_code: investor.client_code, pan: "", from_date: "", to_date: "" });
    if (access.onlyOwnRows(envelope.reportRows(response), investor.client_code).length) {
      await saveBanks(userId, uccOf(investor).banks);
      await setInvestor(investor, { status: "REGISTERED", status_remark: null });
    } else {
      await setInvestor(investor, {
        status: "UCC_FAILED", pan_hash: null,
        status_remark: "NSE has no record of the registration. Please submit again.",
      });
    }
    return reload(userId);
  }

  /* ---------------- FATCA and consent ---------------- */

  async function submitFatca(userId, body) {
    const input = parseFatca(body);
    const investor = await access.requireRegistered(repo, userId);
    try {
      const response = await nse.post("fatca", { reg_details: [buildFatcaRecord(input, uccOf(investor))] });
      envelope.registration(response, "reg_details");
    } catch (error) {
      await setInvestor(investor, { fatca_status: error instanceof NseError && error.outcomeUnknown ? "UNKNOWN" : "FAILED" });
      throw error;
    }
    await setInvestor(investor, { fatca_status: "SUBMITTED" });
    return reload(userId);
  }

  /**
   * Paperless (Z) consent. The IP address and time are taken by the server, not
   * sent by the app, because NSE treats them as evidence of consent.
   */
  async function submitElog(userId, body, ipAddress) {
    if (!config.elogEnabled) {
      throw conflict("CONSENT_ON_NSE_PAGE", "Consent is given on the authorisation page. Open the authorisation link instead.");
    }
    const { consent } = validate({ consent: bool({ required: true }) }, body);
    if (!consent) throw badRequest("The investor must give consent", { field: "consent" });
    const investor = await access.requireRegistered(repo, userId);
    if (investor.paperless_flag !== "Z") throw conflict("AOF_REQUIRED", "This account needs a signed account opening form");
    // Joint holders each have to consent themselves; one device cannot do it for them.
    if (investor.holding_nature !== "SI") throw conflict("AOF_REQUIRED", "Joint accounts need a signed account opening form");

    const ip = String(ipAddress || "").replace(/^::ffff:/, "");
    const at = now();
    const response = await nse.post("elog", {
      client_code: investor.client_code,
      primary_holder_pan: uccOf(investor).primary_holder_pan || "",
      primary_holder_ip_address: ip,
      primary_holder_log_date: elogTimestamp(at),
      second_holder_pan: "", second_holder_ip_address: "", second_holder_log_date: "",
      third_holder_pan: "", third_holder_ip_address: "", third_holder_log_date: "",
    });
    envelope.upload({ status: response?.elog_status, message: response?.elog_status_message });
    await setInvestor(investor, { consent_status: "SUBMITTED", consent_ip: ip, consent_at: sqlDateTime(at) });
    return reload(userId);
  }

  async function uploadAof(userId, body) {
    const input = validate({ ...FILE, document_type: oneOf(["NRM", "RIA"]) }, body);
    const investor = await access.requireRegistered(repo, userId);
    envelope.upload(await nse.post("aofImage", {
      client_code: investor.client_code,
      file_name: fileName(investor.client_code, "AOF", input.file_extension),
      document_type: input.document_type || "NRM",
      file_data: input.file_data,
    }));
    await setInvestor(investor, { consent_status: "SUBMITTED" });
    return reload(userId);
  }

  async function uploadPoa(userId, body) {
    const input = validate(FILE, body);
    const investor = await access.requireRegistered(repo, userId);
    const response = envelope.upload(await nse.post("poaUpload", {
      client_code: investor.client_code,
      file_name: fileName(investor.client_code, "POA", input.file_extension),
      file_data: input.file_data,
    }));
    return { message: response.message };
  }

  /* ---------------- Bank accounts ---------------- */

  async function listBanks(userId) {
    return (await repo.findMany("banks", { user_id: userId, status: "ACTIVE" })).map(publicBank);
  }

  async function changeBank(investor, action, bank) {
    const response = await nse.post("clientBank", {
      bank_dtl: [{
        client_code: investor.client_code, action_type: action, account_type: bank.account_type,
        account_no: bank.account_no, micr_no: bank.micr || "", ifsc_code: bank.ifsc,
        default_bank_flag: bank.is_default || "N",
      }],
    });
    envelope.record(response, "bank_dtl", { field: "status", ok: ["SUCCESS"], failed: ["FAIL", "FAILED"], remark: "error_remark" });
  }

  async function addBank(userId, body) {
    const bank = validate(BANK_SHAPE, body);
    const investor = await access.requireRegistered(repo, userId);
    const active = await repo.findMany("banks", { user_id: userId, status: "ACTIVE" });
    if (active.length >= 5) throw conflict("BANK_LIMIT", "At most 5 bank accounts are allowed");
    const row = bankRow(userId, { ...bank, is_default: bank.is_default || "N" });
    if (active.some((item) => item.account_hash === row.account_hash)) {
      throw conflict("BANK_EXISTS", "This bank account is already added");
    }

    await changeBank(investor, "ADD", bank);
    if (row.is_default === "Y") await repo.update("banks", { user_id: userId }, { is_default: "N" });
    // An account removed earlier is revived rather than duplicated.
    const key = { user_id: userId, account_hash: row.account_hash };
    if (!(await repo.update("banks", key, row))) await repo.insert("banks", row);
    return publicBank(await repo.findOne("banks", key));
  }

  async function removeBank(userId, bankId) {
    const investor = await access.requireRegistered(repo, userId);
    const bank = await access.ownedBank(repo, vault, userId, bankId);
    if (bank.is_default === "Y") throw conflict("DEFAULT_BANK", "The default bank account cannot be removed");
    await changeBank(investor, "DEL", bank);
    await repo.update("banks", { id: bank.id }, { status: "DELETED" });
    return { id: bank.id, status: "DELETED" };
  }

  async function uploadCancelledCheque(userId, bankId, body) {
    const input = validate(FILE, body);
    const investor = await access.requireRegistered(repo, userId);
    const bank = await access.ownedBank(repo, vault, userId, bankId);
    const response = envelope.upload(await nse.post("cancelCheque", {
      file_name: fileName(investor.client_code, `CHQ${bank.id}`, input.file_extension),
      client_code: investor.client_code,
      account_no: bank.account_no,
      ifsc: bank.ifsc,
      account_type: bank.account_type,
      file_data: input.file_data,
    }));
    return { message: response.message };
  }

  /** Records the investor's consent for a bank account (bank eLOG). */
  async function bankElog(userId, bankId, body) {
    const { consent } = validate({ consent: bool({ required: true }) }, body);
    if (!consent) throw badRequest("The investor must give consent", { field: "consent" });
    const investor = await access.requireRegistered(repo, userId);
    const bank = await access.ownedBank(repo, vault, userId, bankId);
    // This API wants DD-MM-YY HH:MM:SS (IST).
    const [day, time] = new Date(now().getTime() + 5.5 * 3600 * 1000).toISOString().split("T");
    const response = envelope.upload(await nse.post("elogBank", {
      client_code: investor.client_code,
      account_no: bank.account_no,
      ifsc: bank.ifsc,
      request_date: `${day.slice(8)}-${day.slice(5, 7)}-${day.slice(2, 4)} ${time.slice(0, 8)}`,
      beneficiary_name: investor.holder_name,
    }));
    return { message: response.message };
  }

  /* ---------------- Status and journey ---------------- */

  /**
   * Looks for a registrar rejection of the uploaded eLOG or AOF. A missing row proves
   * nothing, so the consent stays SUBMITTED; a clear rejection resets it to PENDING and
   * returns the reason.
   */
  async function checkDocuments(investor) {
    if (investor.consent_status !== "SUBMITTED") return null;
    const today = todayIso(now());
    const paperless = investor.paperless_flag === "Z" && investor.holding_nature === "SI";
    let rows;
    try {
      rows = access.onlyOwnRows(envelope.reportRows(await nse.post(paperless ? "elogReport" : "aofReport", {
        client_code: investor.client_code, from_date: dash(addDays(today, -30)), to_date: dash(today),
      })), investor.client_code);
    } catch (error) {
      if (error instanceof NseError) return null;
      throw error;
    }
    const rejected = rows.find((row) => /reject|fail|error|invalid/i.test(`${row.cams_status} ${row.kfin_status}`));
    if (!rejected) return null;
    const reason = [rejected.cams_reason, rejected.kfin_reason].map((text) => String(text || "").trim()).filter(Boolean).join("; ");
    // Back to PENDING (an existing value) so the app asks for the document again.
    const remark = (`Consent document rejected${reason ? `: ${reason}` : ""}`).slice(0, 500);
    await setInvestor(investor, { consent_status: "PENDING" });
    return remark;
  }

  /** Reads the activation state from NSE and stores it. */
  async function refreshStatus(userId) {
    const investor = await access.requireRegistered(repo, userId);
    const today = todayIso(now());
    const response = await nse.post("clientDetail", {
      from_date: dash(addDays(today, -7)), to_date: dash(today),
      client_code: investor.client_code,
    });
    const row = access.onlyOwnRows(envelope.reportRows(response), investor.client_code)[0];
    if (!row) return { ...publicInvestor(investor), nse: null };

    const clean = (value) => String(value ?? "").trim() || null;
    const is = (value, word) => String(value ?? "").trim().toUpperCase() === word;

    // NSE is the record of what it holds: an investor may have finished FATCA or consent on
    // NSE's own page, so a "PENDING" in our table is corrected from its report. Only upward:
    // a missing flag proves nothing, so a SUBMITTED step is never taken back here.
    const consentOnFile = is(row.first_holder_elog_exists, "Y") || is(row.first_holder_aof_exists, "Y");
    const synced = {
      ...(is(row.first_holder_fatca_exists, "Y") && investor.fatca_status !== "SUBMITTED" ? { fatca_status: "SUBMITTED" } : {}),
      ...(consentOnFile && investor.consent_status !== "SUBMITTED" ? { consent_status: "SUBMITTED" } : {}),
    };
    if (Object.keys(synced).length) await setInvestor(investor, synced);
    const documentRemark = await checkDocuments({ ...investor, ...synced });
    // Ready to invest once NSE reports the client authorised, FATCA on file, and a
    // consent record (eLOG or signed form). Seen live on UAT: auth_status SUCCESS.
    // Seen live on UAT: authorisation alone left NSE saying "Client status is inactive"
    // while the bank was still PENDING, so the bank must also be past PENDING. NSE's
    // other bank status words are not confirmed yet; anything unknown is treated as not ready.
    const bankStatus = String(row.bank1_status ?? "").trim().toUpperCase();
    const bankReady = Boolean(bankStatus) && !["PENDING", "REJECTED", "FAILED", "FAIL", "INVALID"].includes(bankStatus);
    const active = is(row.auth_status, "SUCCESS") && is(row.first_holder_fatca_exists, "Y")
      && (is(row.first_holder_elog_exists, "Y") || is(row.first_holder_aof_exists, "Y")) && bankReady;
    const remark = [row.first_holder_auth_remarks, row.first_holder_fatca_remarks, row.first_holder_aof_elog_remarks]
      .map((value) => String(value ?? "").trim()).filter(Boolean).join("; ");
    await setInvestor(investor, {
      status: active ? "ACTIVE" : "REGISTERED",
      status_remark: remark.slice(0, 500) || documentRemark,
      ...(active && !investor.activated_at ? { activated_at: sqlDateTime(now()) } : {}),
    });
    return {
      ...(await reload(userId)),
      nse: {
        ready: active,
        remediation: clean(remark),
        auth_status: clean(row.auth_status),
        first_holder_auth_status: clean(row.first_holder_auth_status),
        kyc_status: clean(row.primary_holder_kyc_status),
        fatca_exists: clean(row.first_holder_fatca_exists),
        elog_exists: clean(row.first_holder_elog_exists),
        bank_status: clean(row.bank1_status),
      },
    };
  }

  /** What the app should show: each onboarding step and the next action. */
  async function journey(userId) {
    const investor = await access.getInvestor(repo, userId);
    const registered = Boolean(investor && ["REGISTERED", "ACTIVE"].includes(investor.status));
    const active = investor?.status === "ACTIVE";
    const uccState = registered ? "DONE"
      : !investor ? "PENDING"
        : investor.status === "UCC_FAILED" ? "FAILED" : "VERIFYING";
    const documentState = (status) => {
      if (!registered) return "LOCKED";
      if (active || status === "SUBMITTED") return "DONE";
      return status === "FAILED" ? "FAILED" : "PENDING";
    };
    const needsAof = Boolean(investor && (investor.paperless_flag === "P" || investor.holding_nature !== "SI"));
    // Without eLOG access the investor consents on NSE's authorisation page, so there is no separate
    // consent screen: INCLUDED means "happens during AUTHORIZATION". A signed form (AOF) is still its own step.
    const consentOnNsePage = !config.elogEnabled && !needsAof;
    const consentState = consentOnNsePage && registered && !active && investor.consent_status !== "SUBMITTED"
      ? "INCLUDED" : documentState(investor?.consent_status);

    const steps = [
      { key: "UCC_REGISTRATION", state: uccState, action: uccState === "VERIFYING" ? "POST /onboarding/ucc/reconcile" : "POST /onboarding/ucc" },
      { key: "FATCA", state: documentState(investor?.fatca_status), action: "POST /onboarding/fatca" },
      {
        key: "CONSENT", state: consentState,
        action: needsAof ? "POST /onboarding/aof" : consentOnNsePage ? "Given on the authorisation page (POST /links)" : "POST /onboarding/consent",
      },
      { key: "AUTHORIZATION", state: active ? "DONE" : registered ? "PENDING" : "LOCKED", action: "POST /links then POST /onboarding/refresh" },
    ];
    const next = steps.find((step) => !(["DONE", "INCLUDED"]).includes(step.state));
    return {
      account: publicInvestor(investor),
      ready_to_invest: Boolean(active),
      next_step: active || !next ? null : { key: next.key, action: next.action },
      steps,
    };
  }

  return {
    clientCodeFor, kycStatus, kycRegister, registerUcc, modifyUcc, reconcileUcc, submitFatca, submitElog, uploadAof,
    uploadPoa, listBanks, addBank, removeBank, uploadCancelledCheque, bankElog, refreshStatus, journey,
  };
}

module.exports = { createOnboardingService };
