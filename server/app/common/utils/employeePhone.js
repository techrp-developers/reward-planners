// Shared employee mobile normalisation for password login and first-time
// activation. HR saves contacts as typed (e.g. "+91 98765 43210",
// "098765-43210"); the apps send whatever the employee types. Both sides are
// compared as 10-digit Indian mobiles.
function normalizeEmployeePhone(value) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const digits = String(value).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

// SQL that narrows candidates to rows whose stored number ends with the same
// 10 digits once common separators are removed. Callers must still confirm
// each candidate with normalizeEmployeePhone (e.g. to reject 13-digit values).
function phoneCandidateSql(column) {
  return `RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${column}, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', ''), 10) = ?`;
}

module.exports = { normalizeEmployeePhone, phoneCandidateSql };
