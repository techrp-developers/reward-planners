/**
 * Ownership rules shared by every service.
 *
 * The NSE client code is always looked up from the signed-in user. The app can
 * never name a client code, bank account number, or NSE order/registration
 * number: it refers to its own records by our ids.
 */
const { conflict, notFound } = require("../utils/errors");

async function getInvestor(repo, userId) {
  return repo.findOne("investors", { user_id: userId });
}

async function requireRegistered(repo, userId) {
  const investor = await getInvestor(repo, userId);
  if (!investor || !["REGISTERED", "ACTIVE"].includes(investor.status)) {
    throw conflict("UCC_NOT_REGISTERED", "Complete investor account registration first");
  }
  return investor;
}

/** Orders, mandates and plans need an account NSE has fully activated. */
async function requireActive(repo, userId) {
  const investor = await requireRegistered(repo, userId);
  if (investor.status !== "ACTIVE") {
    throw conflict("ACCOUNT_NOT_ACTIVE", "Your investment account is not active yet. Finish the pending onboarding steps.");
  }
  return investor;
}

async function owned(repo, table, userId, id, label) {
  const row = /^\d{1,18}$/.test(String(id)) ? await repo.findOne(table, { id: Number(id), user_id: userId }) : null;
  if (!row) throw notFound(label);
  return row;
}

async function ownedBank(repo, vault, userId, bankId) {
  const bank = await owned(repo, "banks", userId, bankId, "Bank account");
  if (bank.status !== "ACTIVE") throw notFound("Bank account");
  return { ...bank, account_no: vault.open(bank.account_sealed) };
}

/** NSE spells the client code key three different ways across reports. */
const rowClientCode = (row) => String(row?.client_code ?? row?.clientcode ?? row?.clientCode ?? "").trim().toUpperCase();

/**
 * Defence in depth: NSE ignores some filters when others are present, so every
 * report row is checked again and rows we cannot attribute are dropped.
 */
const onlyOwnRows = (rows, clientCode) => rows.filter((row) => rowClientCode(row) === clientCode.toUpperCase());

module.exports = { getInvestor, requireRegistered, requireActive, owned, ownedBank, onlyOwnRows, rowClientCode };
