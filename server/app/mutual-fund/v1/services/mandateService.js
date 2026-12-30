/** Bank mandates (eNACH or scanned), needed for XSIP and mandate payments. */
const { validate, oneOf, amount, date, int, base64 } = require("../utils/schema");
const { badRequest, conflict } = require("../utils/errors");
const { todayIso, addDays, slash } = require("../utils/dates");
const { uniqueRef } = require("../utils/secure");
const envelope = require("../nse/envelope");
const access = require("./investorAccess");
const { submitOnce } = require("./submit");

const CREATE_SHAPE = {
  bank_id: int({ required: true }),
  mandate_type: oneOf(["X", "E"], { required: true }),
  amount: amount({ required: true }),
  start_date: date({ required: true }),
  end_date: date({ required: true }),
};
const IMAGE_SHAPE = {
  file_extension: oneOf(["JPG", "JPEG", "PNG", "PDF", "TIF", "TIFF"], { required: true }),
  file_data: base64({ required: true }),
};

const publicMandate = (row) => ({
  id: row.id, mandate_id: row.nse_mandate_id || null, bank_id: row.bank_id, mandate_type: row.mandate_type,
  amount: row.amount, start_date: row.start_date, end_date: row.end_date, status: row.status,
  nse_status: row.nse_status || null, umrn: row.umrn || null, remark: row.remark || null,
});

function createMandateService({ repo, nse, vault }) {
  async function create(userId, key, body) {
    const input = validate(CREATE_SHAPE, body);
    const investor = await access.requireActive(repo, userId);
    const bank = await access.ownedBank(repo, vault, userId, input.bank_id);

    const result = await submitOnce({
      repo, table: "mandates", userId, key, input,
      build: async () => {
        if (input.start_date < todayIso()) throw badRequest("start_date cannot be in the past", { field: "start_date" });
        if (input.end_date <= input.start_date) throw badRequest("end_date must be after start_date", { field: "end_date" });
        return { ...input, member_mandate_no: uniqueRef("MD") };
      },
      send: async (row) => {
        const response = await nse.post("mandate", {
          reg_data: [{
            // NSE refuses "5000.00" for a mandate ("INVALID AMOUNT", verified on UAT) but takes "5000".
            client_code: investor.client_code, amount: String(Number(input.amount)), mandate_type: input.mandate_type,
            account_no: bank.account_no, ac_type: bank.account_type, ifsc_code: bank.ifsc,
            micr_code: bank.micr || "", start_date: slash(input.start_date), end_date: slash(input.end_date),
            member_mandate_no: row.member_mandate_no,
          }],
        });
        const record = envelope.registration(response);
        return { status: "REGISTERED", nse_mandate_id: String(record.reg_id), remark: null };
      },
    });
    return { ...result, data: publicMandate(result.row) };
  }

  async function list(userId) {
    return (await repo.findMany("mandates", { user_id: userId })).map(publicMandate);
  }

  /** Pulls the bank's approval state and UMRN; also settles lost responses. */
  async function refresh(userId, id) {
    const investor = await access.requireRegistered(repo, userId);
    const mandate = await access.owned(repo, "mandates", userId, id, "Mandate");
    if (mandate.status === "FAILED") return publicMandate(mandate);

    // With a mandate id NSE ignores the other filters; otherwise it needs a date range.
    const today = todayIso();
    const response = await nse.post("mandateStatus", {
      mandate_id: mandate.nse_mandate_id || "",
      client_code: mandate.nse_mandate_id ? "" : investor.client_code,
      from_date: addDays(today, -30), to_date: today,
      memberMandateIds: mandate.nse_mandate_id ? "" : mandate.member_mandate_no,
    });
    const row = access.onlyOwnRows(envelope.reportRows(response), investor.client_code).find((item) =>
      (mandate.nse_mandate_id && String(item.mandateId) === mandate.nse_mandate_id)
      || String(item.memberMandateId) === mandate.member_mandate_no);
    if (row) {
      const nseStatus = String(row.status || "").trim().toUpperCase();
      await repo.update("mandates", { id: mandate.id }, {
        nse_mandate_id: String(row.mandateId),
        nse_status: nseStatus.slice(0, 30),
        status: nseStatus === "APPROVED" ? "APPROVED" : "REGISTERED",
        umrn: String(row.umrnNo || "").trim() || null,
        remark: String(row.remarks || "").trim().slice(0, 255) || null,
      });
    }
    return publicMandate(await repo.findOne("mandates", { id: mandate.id }));
  }

  /** Scanned (type X) mandates need an image of the signed form. */
  async function uploadImage(userId, id, body) {
    const input = validate(IMAGE_SHAPE, body);
    const investor = await access.requireActive(repo, userId);
    const mandate = await access.owned(repo, "mandates", userId, id, "Mandate");
    if (mandate.mandate_type !== "X" || !mandate.nse_mandate_id) {
      throw conflict("NOT_ALLOWED", "An image can only be uploaded for a registered scan mandate");
    }
    const response = envelope.upload(await nse.post("mandateImage", {
      client_code: investor.client_code, mandate_id: mandate.nse_mandate_id,
      file_name: `${investor.client_code}_MD${mandate.id}.${input.file_extension.toLowerCase()}`,
      file_data: input.file_data,
    }));
    return { message: response.message };
  }

  /** An approved mandate owned by this user that covers `required` rupees. */
  async function requireUsable(userId, id, required) {
    const mandate = await access.owned(repo, "mandates", userId, id, "Mandate");
    if (mandate.status !== "APPROVED") throw conflict("MANDATE_NOT_APPROVED", "This mandate is not approved yet");
    if (Number(mandate.amount) < Number(required)) throw conflict("MANDATE_LIMIT", "The amount is higher than the mandate limit");
    return mandate;
  }

  return { create, list, refresh, uploadImage, requireUsable };
}

module.exports = { createMandateService };
