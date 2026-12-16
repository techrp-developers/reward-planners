/**
 * Errors that are safe to show to the app. Anything that is not an MfError is
 * reported as a generic 500 so internal details never reach the client.
 */
class MfError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const badRequest = (message, details) => new MfError(400, "VALIDATION_FAILED", message, details);
const notFound = (what) => new MfError(404, "NOT_FOUND", `${what} not found`);
const conflict = (code, message) => new MfError(409, code, message);
/** NSE processed the request and refused it; `message` is NSE's own remark. */
const rejected = (message) => new MfError(422, "NSE_REJECTED", message || "NSE rejected the request");

/**
 * Transport-level failure talking to NSE.
 * `outcomeUnknown` means NSE may have processed the request, so a
 * money-moving call must be reconciled and never blindly resent.
 */
class NseError extends MfError {
  constructor(message, { outcomeUnknown, httpStatus } = {}) {
    super(502, "NSE_UNAVAILABLE", message);
    this.outcomeUnknown = Boolean(outcomeUnknown);
    this.httpStatus = httpStatus;
  }
}

module.exports = { MfError, NseError, badRequest, notFound, conflict, rejected };
