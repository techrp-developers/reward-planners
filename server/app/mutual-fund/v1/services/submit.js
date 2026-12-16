/**
 * Safe submission of money-moving requests.
 *
 *  1. The app sends an Idempotency-Key header with every create request.
 *  2. A local row is saved BEFORE NSE is called. UNIQUE(user_id,
 *     idempotency_key) means a double tap or network retry from the phone can
 *     never create a second order.
 *  3. If NSE's answer is lost, the row becomes UNKNOWN and is resolved later by
 *     a report lookup using member_unique_id. It is never resent automatically.
 */
const crypto = require("crypto");
const { MfError, NseError, badRequest, conflict } = require("../utils/errors");

const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};
const hashOf = (value) => crypto.createHash("sha256").update(stable(value)).digest("hex");

function requireKey(key) {
  if (!/^[A-Za-z0-9._:-]{8,64}$/.test(String(key || ""))) {
    throw badRequest("An Idempotency-Key header (8-64 characters) is required");
  }
  return String(key);
}

/** Returns the earlier row for this key, or null if the key is new. */
async function findReplay(repo, table, userId, key, requestHash) {
  const existing = await repo.findOne(table, { user_id: userId, idempotency_key: key });
  if (existing && existing.request_hash !== requestHash) {
    throw conflict("IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different request");
  }
  return existing;
}

/**
 * @param {object} options
 * @param {object} options.input    validated request; identifies the request for replays
 * @param {Function} options.build  async () => extra columns for the new row (runs only for new requests)
 * @param {Function} options.send   async (row) => columns to save after NSE accepts; must set `status`
 * @param {Function} [options.release]  undo any claims made in build() when NSE definitely did not act
 * @returns {{row: object, replayed: boolean, pending: boolean}}
 */
async function submitOnce({ repo, table, userId, key, input, build, send, release }) {
  const idempotencyKey = requireKey(key);
  const requestHash = hashOf(input);
  const replay = await findReplay(repo, table, userId, idempotencyKey, requestHash);
  if (replay) return { row: replay, replayed: true, pending: ["SUBMITTING", "UNKNOWN"].includes(replay.status) };

  const columns = await build();
  const data = { ...columns, user_id: userId, idempotency_key: idempotencyKey, request_hash: requestHash, status: "SUBMITTING" };
  let id;
  try {
    id = await repo.insert(table, data);
  } catch (error) {
    if (release) await release(columns);
    if (error.code !== "ER_DUP_ENTRY") throw error;
    const row = await findReplay(repo, table, userId, idempotencyKey, requestHash);
    if (!row) throw error;
    return { row, replayed: true, pending: true };
  }

  const row = { ...data, id };
  let patch;
  try {
    patch = await send(row);
  } catch (error) {
    const definitelyNotDone = error instanceof MfError && !(error instanceof NseError && error.outcomeUnknown);
    await repo.update(table, { id }, {
      status: definitelyNotDone ? "FAILED" : "UNKNOWN",
      remark: error instanceof MfError ? error.message.slice(0, 255) : "Awaiting verification",
    });
    if (definitelyNotDone) {
      if (release) await release(columns, row);
      throw error;
    }
    if (!(error instanceof NseError)) console.error(`[mf] ${table} #${id} submit error: ${error.name}`);
    return { row: await repo.findOne(table, { id }), replayed: false, pending: true };
  }

  await repo.update(table, { id }, patch);
  return { row: await repo.findOne(table, { id }), replayed: false, pending: false };
}

module.exports = { submitOnce, requireKey, hashOf };
