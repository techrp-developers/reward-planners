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
        });
    if (e.code && e.code.startsWith("ER_")) {
      console.error("Clean and Restoration database error:", e.code);
      return next(new Error("Clean and Restoration request failed"));
    }
    next(e);
  }
};
