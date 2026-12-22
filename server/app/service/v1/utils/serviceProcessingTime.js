const P = require('./managerPolicy');

function processingTime(value) {
  return P.text(typeof value === 'number' ? String(value) : value, 'Estimated processing time', 100, false) || null;
}

// Only day-based estimates have a deadline. For ranges use the upper bound;
// text such as "On approval" must not be coerced into a numeric deadline.
function processingDaysSql(column) {
  const normalized = `TRIM(REPLACE(REPLACE(LOWER(${column}), '–', '-'), '—', '-'))`;
  return `(CASE WHEN ${normalized} REGEXP '^[0-9]+([[:space:]]*-[[:space:]]*[0-9]+)?([[:space:]]+days?)?$'
    THEN CAST(TRIM(SUBSTRING_INDEX(${normalized}, '-', -1)) AS UNSIGNED) ELSE NULL END)`;
}

module.exports = { processingTime, processingDaysSql };
