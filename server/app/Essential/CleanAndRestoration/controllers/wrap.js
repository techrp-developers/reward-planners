const { isDatabaseUnavailable } = require("../../../../middleware/errorHandler");

// The essential_clean_restoration_* tables or columns are missing: the Clean and Restoration migration
// has not been applied to this database. That is a configuration problem, not a
// crash, so it answers 503 with a code an operator can act on.
const SCHEMA_MISSING_CODES = new Set(["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"]);

module.exports = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e.status)
      return res
        .status(e.status)
        .json({
          success: false,
          ...(e.code ? { code: e.code } : {}),
          message: e.message,
          ...(e.fields ? { errors: e.fields } : {}),
          ...(e.data ? { data: e.data } : {}),
        });
    // Connection, credential and unknown-database errors: the global handler
    // answers 503 DATABASE_UNAVAILABLE for these, so pass them on unchanged.
    if (isDatabaseUnavailable(e)) return next(e);
    if (e.code && e.code.startsWith("ER_")) {
      // Log the real cause server-side only; never the request body (customer data).
      console.error(
        `[CleanAndRestoration] ${req.method} ${req.baseUrl}${req.path} failed`,
        { message: e.message, code: e.code, stack: e.stack },
      );
      if (SCHEMA_MISSING_CODES.has(e.code))
        return res.status(503).json({
          success: false,
          code: "CLEAN_AND_RESTORATION_NOT_MIGRATED",
          message: "Clean and Restoration is temporarily unavailable.",
        });
      return next(new Error("Clean and Restoration request failed"));
    }
    next(e);
  }
};
