const P = require('./managerPolicy');

/**
 * Auto-generated Service Master codes: two letters from the name followed by a
 * sequence number, e.g. "Income Tax Return" -> IT001, "Passport" -> PA001.
 * Service and variant codes share one namespace (imports bind rows by code), so
 * the next number is taken across both tables.
 */
function codePrefix(name) {
  const words = String(name || '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return 'SV';
  if (words.length === 1) return (words[0] + 'X').slice(0, 2);
  return words[0][0] + words[1][0];
}

async function nextCode(conn, name) {
  const prefix = codePrefix(name);
  const [rows] = await conn.query(
    `SELECT service_code AS code FROM services WHERE service_code LIKE ?
     UNION ALL SELECT variant_code FROM service_variants WHERE variant_code LIKE ?`,
    [`${prefix}%`, `${prefix}%`],
  );
  const pattern = new RegExp(`^${prefix}(\\d{3,5})$`);
  const highest = rows.reduce((max, row) => {
    const match = pattern.exec(String(row.code || '').toUpperCase());
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  const next = highest + 1;
  if (next > 99999) throw P.invalid(`No free code is left for prefix ${prefix}.`);
  return prefix + String(next).padStart(3, '0');
}

module.exports = { codePrefix, nextCode };
