/**
 * CSV for statements that people open in Excel or Google Sheets.
 *
 * Text cells that start with = + - @ (or a tab / carriage return) would be run as a formula
 * by a spreadsheet, so a leading apostrophe is added to them. Real numbers are written as
 * numbers, so a negative gain is not mistaken for text.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** columns: [{ key, header }]. Lines end with CRLF and a byte order mark helps Excel read UTF-8 (the rupee sign). */
function toCsv(rows, columns) {
  const lines = [columns.map((column) => cell(column.header)).join(",")];
  for (const row of rows) lines.push(columns.map((column) => cell(row[column.key])).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

module.exports = { toCsv, cell };
