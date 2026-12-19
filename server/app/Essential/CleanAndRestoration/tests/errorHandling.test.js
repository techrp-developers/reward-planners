const test = require("node:test");
const assert = require("node:assert/strict");

const wrap = require("../controllers/wrap");

function run(error) {
  const res = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  let forwarded;
  const req = { method: "GET", baseUrl: "/v1/essential/clean-and-restoration", path: "/providers" };
  const originalError = console.error;
  console.error = () => {};
  return wrap(async () => {
    throw error;
  })(req, res, (e) => {
    forwarded = e;
  })
    .then(() => ({ res, forwarded }))
    .finally(() => {
      console.error = originalError;
    });
}

const dbError = (code, message = code) => Object.assign(new Error(message), { code });

test("a missing essential_clean_restoration_* table answers 503 CLEAN_AND_RESTORATION_NOT_MIGRATED, not a bare 500", async () => {
  const { res, forwarded } = await run(
    dbError("ER_NO_SUCH_TABLE", "Table 'db.essential_clean_restoration_providers' doesn't exist"),
  );
  assert.equal(forwarded, undefined);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, "CLEAN_AND_RESTORATION_NOT_MIGRATED");
  assert.doesNotMatch(JSON.stringify(res.body), /essential_clean_restoration_providers/);
});

test("database outages reach the global handler unchanged so it can answer 503 DATABASE_UNAVAILABLE", async () => {
  for (const code of ["ER_ACCESS_DENIED_ERROR", "ER_BAD_DB_ERROR", "ECONNREFUSED"]) {
    const error = dbError(code);
    const { forwarded } = await run(error);
    assert.equal(forwarded, error, code);
  }
});

test("other SQL errors stay a generic 500 without leaking SQL", async () => {
  const { forwarded } = await run(dbError("ER_PARSE_ERROR", "You have an error in your SQL syntax"));
  assert.equal(forwarded.message, "Clean and Restoration request failed");
});

test("errors with a status keep the existing response shape", async () => {
  const { res } = await run(Object.assign(new Error("Bad id"), { status: 400, code: "VALIDATION_ERROR" }));
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, { success: false, code: "VALIDATION_ERROR", message: "Bad id" });
});

test("GET /providers answers 200 with an empty catalogue instead of failing", async () => {
  const modelPath = require.resolve("../models/catalogueModel");
  const controllerPath = require.resolve("../controllers/customerController");
  const original = require.cache[modelPath];
  require.cache[modelPath] = {
    id: modelPath,
    filename: modelPath,
    loaded: true,
    exports: { providers: async () => [] },
  };
  delete require.cache[controllerPath];
  try {
    const controller = require("../controllers/customerController");
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    await controller.providers({ query: {} }, res, (e) => {
      throw e;
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { success: true, data: [] });
  } finally {
    if (original) require.cache[modelPath] = original;
    else delete require.cache[modelPath];
    delete require.cache[controllerPath];
  }
});
