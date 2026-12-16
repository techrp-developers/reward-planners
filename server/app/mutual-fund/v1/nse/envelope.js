/**
 * Readers for NSE's response shapes.
 *
 * HTTP 200 does not mean success: each record carries its own status field, and
 * the field name and values differ per API family. A response that cannot be
 * recognised is treated as "outcome unknown", never as success or failure.
 */
const { NseError, rejected } = require("../utils/errors");

const upper = (value) => String(value ?? "").trim().toUpperCase().replace(/[\s_]+/g, "_");

function unrecognised() {
  return new NseError("NSE returned an unexpected response.", { outcomeUnknown: true });
}

/**
 * First record of a batch response, e.g. record(res, "reg_data", {
 *   field: "reg_status", ok: ["REG_SUCCESS"], failed: ["REG_FAILED"], remark: "reg_remark" })
 * Returns the record on success and throws NSE_REJECTED on a clear failure.
 */
function record(response, wrapper, { field, ok, failed, remark }) {
  const list = response?.[wrapper];
  const item = Array.isArray(list) ? list[0] : null;
  if (!item) throw unrecognised();
  const status = upper(item[field]);
  if (ok.map(upper).includes(status)) return item;
  if (failed.map(upper).includes(status)) throw rejected(String(item[remark] || "").trim());
  throw unrecognised();
}

const registration = (response, wrapper = "reg_data") =>
  record(response, wrapper, { field: "reg_status", ok: ["REG_SUCCESS"], failed: ["REG_FAILED"], remark: "reg_remark" });

const transaction = (response) =>
  record(response, "transaction_details", { field: "trxn_status", ok: ["TRXN_SUCCESS"], failed: ["TRXN_FAILED"], remark: "trxn_remark" });

// ORDER_CAN answers "CAN SUCCESS"; other cancellations answer "CAN_SUCCESS".
const cancellation = (response) =>
  record(response, "reg_data", { field: "can_status", ok: ["CAN_SUCCESS"], failed: ["CAN_FAILED"], remark: "can_remark" });

/** File-style responses: {status: "100" | "101", message}. */
function upload(response) {
  const status = String(response?.status ?? "");
  if (status === "100") return response;
  if (status === "101") throw rejected(response.message);
  // Some refusals (e.g. "MEMBER IS NOT TRUSTED") come back with a message and no
  // status code at all. A message that does not claim success is a refusal.
  const message = String(response?.message ?? "").trim();
  if (!status && message && !/success/i.test(message)) throw rejected(message);
  throw unrecognised();
}

/**
 * Report rows. NSE reports "no data" as response_status F with a "no record"
 * remark; that is returned as an empty list.
 */
function reportRows(response) {
  const status = upper(response?.response_status);
  if (status === "S") return Array.isArray(response.report_data) ? response.report_data : [];
  if (status === "F") {
    const remark = String(response.error_remark || response.response_status_remarks || "");
    if (/no\s+(record|data)/i.test(remark)) return [];
    throw rejected(remark);
  }
  throw unrecognised();
}

module.exports = { record, registration, transaction, cancellation, upload, reportRows };
