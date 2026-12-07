/**
 * Small declarative input validator.
 *
 * `validate(shape, body)` returns a new object containing ONLY the fields named
 * in `shape`. Unknown fields are dropped, which is what stops the app from
 * injecting values such as client_code, member_code or euin_number into an NSE
 * payload.
 */
const { badRequest } = require("./errors");
const { isIsoDate } = require("./dates");

const rule = (type) => (options = {}) => ({ type, ...options });
const str = rule("str");
const oneOf = (values, options = {}) => ({ type: "enum", values, ...options });
const amount = rule("amount"); // money: > 0, 2 decimals
const units = rule("units"); // fund units: > 0, 3 decimals
const int = rule("int");
const date = rule("date");
const bool = rule("bool");
const base64 = rule("base64");

const PATTERNS = {
  pan: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
  ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/,
  mobile: /^[6-9][0-9]{9}$/,
  email: /^[^\s@,|]+@[^\s@,|]+\.[^\s@,|]+$/,
  pincode: /^[0-9]{6}$/,
  account: /^[A-Za-z0-9]{5,40}$/,
  code: /^[A-Za-z0-9&._\/-]+$/,
  digits: /^[0-9]+$/,
};

function check(name, spec, raw) {
  const fail = (reason) => { throw badRequest(`${name} ${reason}`, { field: name }); };

  switch (spec.type) {
    case "str": {
      if (typeof raw !== "string" && typeof raw !== "number") fail("must be text");
      let value = String(raw).trim();
      // Pipes and control characters would corrupt NSE's delimited records.
      if (/[|\u0000-\u001f]/.test(value)) fail("contains characters that are not allowed");
      if (spec.upper) value = value.toUpperCase();
      if (value.length > (spec.max || 255)) fail(`must be at most ${spec.max || 255} characters`);
      if (spec.pattern && !PATTERNS[spec.pattern].test(value)) fail("is not valid");
      return value;
    }
    case "enum": {
      const value = String(raw).trim().toUpperCase();
      if (!spec.values.includes(value)) fail(`must be one of ${spec.values.join(", ")}`);
      return value;
    }
    case "amount":
    case "units": {
      const decimals = spec.type === "amount" ? 2 : 3;
      const value = String(raw).trim();
      if (!new RegExp(`^\\d{1,12}(\\.\\d{1,${decimals}})?$`).test(value) || Number(value) <= 0) {
        fail(`must be a positive number with at most ${decimals} decimals`);
      }
      return value;
    }
    case "int": {
      const value = Number(raw);
      if (!Number.isSafeInteger(value) || value < (spec.min ?? 1) || value > (spec.max ?? Number.MAX_SAFE_INTEGER)) {
        fail("must be a whole number in the allowed range");
      }
      return value;
    }
    case "date":
      if (!isIsoDate(raw)) fail("must be a date in YYYY-MM-DD format");
      return String(raw);
    case "bool":
      if (raw === true || raw === "true") return true;
      if (raw === false || raw === "false") return false;
      return fail("must be true or false");
    case "base64": {
      const value = String(raw).replace(/^data:[^;,]+;base64,/, "").replace(/\s+/g, "");
      if (!value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) fail("must be base64 file data");
      if (value.length * 0.75 > (spec.maxBytes || 5 * 1024 * 1024)) fail("file is too large (maximum 5 MB)");
      return value;
    }
    default:
      throw new Error(`Unknown rule type ${spec.type}`);
  }
}

function validate(shape, input) {
  const body = input && typeof input === "object" ? input : {};
  const output = {};
  for (const [name, spec] of Object.entries(shape)) {
    const raw = body[name];
    if (raw === undefined || raw === null || raw === "") {
      if (spec.required) throw badRequest(`${name} is required`, { field: name });
      continue;
    }
    output[name] = check(name, spec, raw);
  }
  return output;
}

module.exports = { validate, str, oneOf, amount, units, int, date, bool, base64 };
