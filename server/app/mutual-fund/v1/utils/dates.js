/**
 * The app always sends and receives ISO dates (YYYY-MM-DD). NSE uses a
 * different format per API, so conversion happens only on the server.
 * "Today" is always the Indian calendar date.
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAY_MS = 24 * 60 * 60 * 1000;

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const istNow = (now = new Date()) => new Date(now.getTime() + IST_OFFSET_MS);
const todayIso = (now) => istNow(now).toISOString().slice(0, 10);
const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

const parts = (iso) => (iso ? String(iso).slice(0, 10).split("-") : null);
/** DD/MM/YYYY */
const slash = (iso) => (iso ? parts(iso).reverse().join("/") : "");
/** DD-MM-YYYY */
const dash = (iso) => (iso ? parts(iso).reverse().join("-") : "");

/** DD-MON-YY HH:MM:SS in IST, the consent timestamp format used by eLOG. */
function elogTimestamp(now) {
  const [datePart, timePart] = istNow(now).toISOString().split("T");
  const [year, month, day] = datePart.split("-");
  return `${day}-${MONTHS[Number(month) - 1]}-${year.slice(2)} ${timePart.slice(0, 8)}`;
}

module.exports = { isIsoDate, todayIso, addDays, daysBetween, slash, dash, elogTimestamp };
