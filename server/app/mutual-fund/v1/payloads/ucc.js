/**
 * UCC (Unique Client Code) registration: input validation and the NSE
 * 183-column record.
 *
 * The app sends readable fields, with banks and nominees as arrays and ISO
 * dates. This file converts them to NSE's flat record. NSE expects every column
 * to be present, so unused ones are sent as "".
 * Code values (tax status, occupation, state, relationship) come from NSE's
 * code masters; only their size is checked here.
 */
const { validate, str, oneOf, date } = require("../utils/schema");
const { badRequest } = require("../utils/errors");
const { slash, todayIso, addDays } = require("../utils/dates");

const HOLDERS = ["primary_holder", "second_holder", "third_holder", "guardian"];
const NAME = { max: 70 };
const DP_FIELDS = ["pms", "default_dp", "cdsl_dpid", "cdslcltid", "cmbp_id", "nsdldpid", "nsdlcltid"];
const FOREIGN_FIELDS = [
  "foreign_address_1", "foreign_address_2", "foreign_address_3", "foreign_address_city",
  "foreign_address_pincode", "foreign_address_state", "foreign_address_country",
  "foreign_address_resi_phone", "foreign_address_fax", "foreign_address_off_phone", "foreign_address_off_fax",
];
const NOMINEE_FIELDS = [
  "name", "relationship", "applicable", "dob", "minor_flag", "guardian", "guardian_pan",
  "identity_type", "identity_number", "email", "mobile", "address1", "address2", "address3",
  "city", "pin", "country",
];
const DECLARATION = ["SE", "SP", "DC", "DS", "DP", "GD", "PM", "CD", "PO"]; // NSE Member Desk list

const textFields = (names, max) => Object.fromEntries(names.map((name) => [name, str({ max })]));

const holderShape = Object.fromEntries(
  HOLDERS.flatMap((holder) => [
    [`${holder}_pan_exempt`, oneOf(["Y", "N"])],
    [`${holder}_pan`, str({ upper: true, pattern: "pan" })],
    [`${holder}_exempt_category`, str({ max: 2 })],
    [`${holder}_kyc_type`, oneOf(["K", "C", "B", "E"])],
    [`${holder}_ckyc_number`, str({ max: 14 })],
  ]),
);

const UCC_SHAPE = {
  primary_holder_first_name: str({ ...NAME, required: true }),
  primary_holder_middle_name: str(NAME),
  primary_holder_last_name: str(NAME),
  primary_holder_dob: date({ required: true }),
  tax_status: str({ required: true, max: 2, pattern: "digits" }),
  gender: oneOf(["M", "F", "O", "T"], { required: true }),
  occupation_code: str({ required: true, max: 2 }),
  holding_nature: oneOf(["SI", "JO", "AS"], { required: true }),
  ...textFields(["second_holder_first_name", "second_holder_middle_name", "second_holder_last_name",
    "third_holder_first_name", "third_holder_middle_name", "third_holder_last_name",
    "guardian_first_name", "guardian_middle_name", "guardian_last_name"], 70),
  second_holder_dob: date(),
  third_holder_dob: date(),
  guardian_dob: date(),
  ...holderShape,
  ...textFields(["primary_holder_kra_exempt_ref_no", "second_holder_kra_exempt_ref_no",
    "third_holder_kra_exempt_ref_no", "guardian_exempt_ref_no"], 20),
  client_type: oneOf(["D", "P"], { required: true }),
  ...textFields(DP_FIELDS, 20),
  cheque_name: str({ max: 35 }),
  div_pay_mode: oneOf(["01", "02", "03", "04", "05"], { required: true }),
  address_1: str({ required: true, max: 40 }),
  address_2: str({ max: 40 }),
  address_3: str({ max: 40 }),
  city: str({ required: true, max: 35 }),
  state: str({ required: true, max: 2, upper: true }),
  pincode: str({ required: true, pattern: "pincode" }),
  country: str({ max: 35 }),
  ...textFields(["resi_phone", "resi_fax", "office_phone", "office_fax"], 15),
  email: str({ required: true, max: 50, pattern: "email" }),
  communication_mode: oneOf(["P", "E", "M"], { required: true }),
  ...textFields(FOREIGN_FIELDS, 40),
  indian_mobile_no: str({ required: true, pattern: "mobile" }),
  aadhaar_updated: oneOf(["Y", "N"]),
  mapin_id: str({ max: 16 }),
  paperless_flag: oneOf(["P", "Z"], { required: true }),
  lei_no: str({ max: 20 }),
  lei_validity: date(),
  mobile_declaration_flag: oneOf(DECLARATION, { required: true }),
  email_declaration_flag: oneOf(DECLARATION, { required: true }),
  second_holder_email: str({ max: 50, pattern: "email" }),
  second_holder_email_declaration: oneOf(DECLARATION),
  second_holder_mobile: str({ pattern: "mobile" }),
  second_holder_mobile_declaration: oneOf(DECLARATION),
  third_holder_email: str({ max: 50, pattern: "email" }),
  third_holder_email_declaration: oneOf(DECLARATION),
  third_holder_mobile: str({ pattern: "mobile" }),
  third_holder_mobile_declaration: oneOf(DECLARATION),
  guardian_relation: oneOf(["06", "13", "23"]),
  nomination_opt: oneOf(["Y", "N"], { required: true }),
  nomination_authentication: oneOf(["W", "E", "O"], { required: true }),
  nominee_soa: oneOf(["Y", "N"]),
};

const BANK_SHAPE = {
  account_type: oneOf(["SB", "CB", "NE", "NO"], { required: true }),
  account_no: str({ required: true, pattern: "account" }),
  ifsc: str({ required: true, upper: true, pattern: "ifsc" }),
  micr: str({ max: 9, pattern: "digits" }),
  is_default: oneOf(["Y", "N"]),
};

const NOMINEE_SHAPE = {
  name: str({ required: true, max: 40 }),
  // NSE accepts the code only (01 to 23, see masters.js); a word such as MOTHER is rejected.
  relationship: oneOf(Array.from({ length: 23 }, (_, i) => String(i + 1).padStart(2, "0")), { required: true }),
  applicable: str({ required: true, max: 6 }),
  dob: date(),
  minor_flag: oneOf(["Y", "N"], { required: true }),
  guardian: str({ max: 35 }),
  guardian_pan: str({ upper: true, pattern: "pan" }),
  identity_type: oneOf(["1", "2", "3", "4"]),
  identity_number: str({ max: 20 }),
  email: str({ max: 50, pattern: "email" }),
  mobile: str({ pattern: "mobile" }),
  address1: str({ max: 40 }),
  address2: str({ max: 40 }),
  address3: str({ max: 40 }),
  city: str({ max: 35 }),
  pin: str({ max: 10 }),
  country: str({ max: 35 }),
};

const isMinor = (dob, today = todayIso()) => dob > addDays(today, -Math.floor(18 * 365.2425));

function need(data, fields, why) {
  for (const field of fields) {
    if (!data[field]) throw badRequest(`${field} is required ${why}`, { field });
  }
}

/** Validate app input, including the rules that span several fields. */
function parseUcc(body) {
  const data = validate(UCC_SHAPE, body);
  const rawBanks = Array.isArray(body?.banks) ? body.banks : [];
  if (rawBanks.length < 1 || rawBanks.length > 5) throw badRequest("banks must contain 1 to 5 accounts", { field: "banks" });
  const banks = rawBanks.map((bank) => validate(BANK_SHAPE, bank));
  const defaults = banks.filter((bank) => bank.is_default === "Y").length;
  if (defaults > 1) throw badRequest("Only one bank account can be the default", { field: "banks" });
  banks.forEach((bank, index) => { bank.is_default = bank.is_default === "Y" || (!defaults && index === 0) ? "Y" : "N"; });
  if (new Set(banks.map((bank) => `${bank.account_no}|${bank.ifsc}`)).size !== banks.length) {
    throw badRequest("The same bank account is listed twice", { field: "banks" });
  }

  if (data.primary_holder_dob >= todayIso()) throw badRequest("primary_holder_dob must be in the past", { field: "primary_holder_dob" });

  data.primary_holder_pan_exempt = data.primary_holder_pan_exempt || "N";
  need(data, ["primary_holder_kyc_type"], "for the primary holder");
  if (isMinor(data.primary_holder_dob)) {
    if (data.holding_nature !== "SI") throw badRequest("A minor's account must have single holding", { field: "holding_nature" });
    need(data, ["guardian_first_name", "guardian_dob", "guardian_pan", "guardian_relation"], "for a minor investor");
  } else {
    need(data, data.primary_holder_pan_exempt === "Y" ? ["primary_holder_exempt_category"] : ["primary_holder_pan"], "for the primary holder");
  }
  if (data.holding_nature !== "SI") {
    need(data, ["second_holder_first_name", "second_holder_dob", "second_holder_pan", "second_holder_email",
      "second_holder_email_declaration", "second_holder_mobile", "second_holder_mobile_declaration",
      "second_holder_kyc_type"], "for joint holding");
  }
  if (data.client_type === "D") {
    need(data, ["default_dp"], "for a demat account");
    data.default_dp = data.default_dp.toUpperCase();
    if (!["CDSL", "NSDL"].includes(data.default_dp)) throw badRequest("default_dp must be CDSL or NSDL", { field: "default_dp" });
    need(data, data.default_dp === "CDSL" ? ["cdsl_dpid", "cdslcltid"] : ["nsdldpid", "nsdlcltid"], "for a demat account");
  }

  const rawNominees = Array.isArray(body?.nominees) ? body.nominees : [];
  let nominees = [];
  if (data.nomination_opt === "Y") {
    if (rawNominees.length < 1 || rawNominees.length > 3) throw badRequest("nominees must contain 1 to 3 people", { field: "nominees" });
    nominees = rawNominees.map((nominee) => validate(NOMINEE_SHAPE, nominee));
    for (const nominee of nominees) {
      if (nominee.minor_flag === "Y") need(nominee, ["dob", "guardian"], "for a minor nominee");
    }
    const total = nominees.reduce((sum, nominee) => sum + Math.round(Number(nominee.applicable) * 100), 0);
    if (total !== 10000) throw badRequest("Nominee shares must add up to 100", { field: "nominees" });
  } else if (rawNominees.length) {
    throw badRequest("nominees must be empty when nomination_opt is N", { field: "nominees" });
  }

  return { ...data, banks, nominees };
}

/** Build one NSE reg_details record. `clientCode` is always server generated. */
function buildUccRecord(data, clientCode) {
  const record = { client_code: clientCode };
  for (const name of Object.keys(UCC_SHAPE)) record[name] = data[name] ?? "";

  record.primary_holder_dob_incorporation = slash(data.primary_holder_dob);
  delete record.primary_holder_dob;
  for (const name of ["second_holder_dob", "third_holder_dob", "guardian_dob", "lei_validity"]) record[name] = slash(data[name]);
  record.cheque_name = data.cheque_name
    || [data.primary_holder_first_name, data.primary_holder_last_name].filter(Boolean).join(" ").slice(0, 35);

  for (let i = 1; i <= 5; i += 1) {
    const bank = data.banks[i - 1] || {};
    record[`account_type_${i}`] = bank.account_type || "";
    record[`account_no_${i}`] = bank.account_no || "";
    record[`micr_no_${i}`] = bank.micr || "";
    record[`ifsc_code_${i}`] = bank.ifsc || "";
    record[`default_bank_flag_${i}`] = bank.is_default || "";
  }
  for (let i = 1; i <= 3; i += 1) {
    const nominee = data.nominees[i - 1] || {};
    for (const field of NOMINEE_FIELDS) {
      record[`nominee_${i}_${field}`] = field === "dob" ? slash(nominee.dob) : nominee[field] || "";
    }
  }

  return { ...record, reg_id: "", reg_status: "", reg_remark: "" };
}

module.exports = { parseUcc, buildUccRecord, BANK_SHAPE, isMinor };
