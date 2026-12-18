/**
 * Data access for the mf_* tables.
 *
 * Services receive this object, so tests can replace it with an in-memory copy.
 * Table and column names always come from server code, never from request data;
 * they are still checked against a strict pattern before reaching SQL.
 */
const TABLES = Object.freeze({
  investors: "mf_investors",
  banks: "mf_investor_banks",
  mandates: "mf_mandates",
  orders: "mf_orders",
  plans: "mf_plans",
  payments: "mf_payments",
  schemes: "mf_schemes",
  nav: "mf_nav",
});

function identifier(name) {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Unsafe SQL identifier: ${name}`);
  return `\`${name}\``;
}

function tableName(table) {
  if (!TABLES[table]) throw new Error(`Unknown table: ${table}`);
  return TABLES[table];
}

/** {a: 1, b: [2, 3], c: null} -> "`a` = ? AND `b` IN (?, ?) AND `c` IS NULL" */
function whereClause(where) {
  const params = [];
  const parts = Object.entries(where).map(([column, value]) => {
    if (value === null) return `${identifier(column)} IS NULL`;
    if (Array.isArray(value)) {
      if (!value.length) return "1 = 0";
      params.push(...value);
      return `${identifier(column)} IN (${value.map(() => "?").join(", ")})`;
    }
    params.push(value);
    return `${identifier(column)} = ?`;
  });
  if (!parts.length) throw new Error("A WHERE condition is required");
  return { sql: parts.join(" AND "), params };
}

function createRepository(db) {
  const repo = {
    async insert(table, data) {
      const columns = Object.keys(data);
      const [result] = await db.execute(
        `INSERT INTO ${tableName(table)} (${columns.map(identifier).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        columns.map((column) => data[column] ?? null),
      );
      return result.insertId;
    },

    async findMany(table, where, { limit = 100, offset = 0 } = {}) {
      const { sql, params } = whereClause(where);
      const [rows] = await db.execute(
        `SELECT * FROM ${tableName(table)} WHERE ${sql} ORDER BY id DESC LIMIT ${Number(limit) | 0} OFFSET ${Number(offset) | 0}`,
        params,
      );
      return rows;
    },

    async findOne(table, where) {
      const rows = await repo.findMany(table, where, { limit: 1 });
      return rows[0] || null;
    },

    /** Returns the number of rows matched, which makes conditional "claims" atomic. */
    async update(table, where, patch) {
      const columns = Object.keys(patch);
      const { sql, params } = whereClause(where);
      const [result] = await db.execute(
        `UPDATE ${tableName(table)} SET ${columns.map((column) => `${identifier(column)} = ?`).join(", ")} WHERE ${sql}`,
        [...columns.map((column) => patch[column] ?? null), ...params],
      );
      return result.affectedRows;
    },

    /** Scheme master rows are replaced on every sync (keyed by scheme_code). */
    async upsertSchemes(rows) {
      if (!rows.length) return;
      const columns = Object.keys(rows[0]);
      const placeholders = `(${columns.map(() => "?").join(", ")})`;
      await db.query(
        `INSERT INTO ${TABLES.schemes} (${columns.map(identifier).join(", ")}) VALUES ${rows.map(() => placeholders).join(", ")}
         ON DUPLICATE KEY UPDATE ${columns.map((c) => `${identifier(c)} = VALUES(${identifier(c)})`).join(", ")}`,
        rows.flatMap((row) => columns.map((column) => row[column] ?? null)),
      );
    },

    /** One NAV per scheme per date; re-running a day's sync just rewrites that day. */
    async upsertNavs(rows) {
      if (!rows.length) return;
      await db.query(
        `INSERT INTO ${TABLES.nav} (scheme_code, nav_date, nav) VALUES ${rows.map(() => "(?, ?, ?)").join(", ")}
         ON DUPLICATE KEY UPDATE nav = VALUES(nav)`,
        rows.flatMap((row) => [row.scheme_code, row.nav_date, row.nav]),
      );
    },

    /** Stored NAVs for these schemes from `fromDate`, oldest first. */
    async navSeries(schemeCodes, fromDate) {
      if (!schemeCodes.length) return [];
      const [rows] = await db.query(
        `SELECT scheme_code, nav_date, nav FROM ${TABLES.nav}
          WHERE scheme_code IN (?) AND nav_date >= ? ORDER BY nav_date ASC`,
        [schemeCodes, fromDate],
      );
      return rows;
    },

    /** The most recent stored NAV for each scheme, as {scheme_code, nav_date, nav}. */
    async latestNavs(schemeCodes) {
      if (!schemeCodes.length) return [];
      const [rows] = await db.query(
        `SELECT n.scheme_code, n.nav_date, n.nav FROM ${TABLES.nav} n
           JOIN (SELECT scheme_code, MAX(nav_date) AS nav_date FROM ${TABLES.nav} WHERE scheme_code IN (?) GROUP BY scheme_code) m
             ON m.scheme_code = n.scheme_code AND m.nav_date = n.nav_date`,
        [schemeCodes],
      );
      return rows;
    },

    async findScheme(schemeCode) {
      const [rows] = await db.query(
        `SELECT scheme_code, scheme_name, isin, amc_code, scheme_type FROM ${TABLES.schemes} WHERE scheme_code = ? LIMIT 1`,
        [schemeCode],
      );
      return rows[0] || null;
    },

    async schemesByCode(schemeCodes) {
      if (!schemeCodes.length) return [];
      const [rows] = await db.query(
        `SELECT scheme_code, scheme_name, isin, amc_code, scheme_type FROM ${TABLES.schemes} WHERE scheme_code IN (?)`,
        [schemeCodes],
      );
      return rows;
    },

    async searchSchemes({ search, amcCode, limit, offset }) {
      const conditions = ["1 = 1"];
      const params = [];
      if (search) {
        const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
        conditions.push("(scheme_name LIKE ? OR scheme_code LIKE ? OR isin LIKE ?)");
        params.push(like, like, like);
      }
      if (amcCode) { conditions.push("amc_code = ?"); params.push(amcCode); }
      const [rows] = await db.query(
        `SELECT scheme_code, scheme_name, isin, amc_code, scheme_type, purchase_allowed, redemption_allowed, min_purchase_amount, synced_at
           FROM ${TABLES.schemes} WHERE ${conditions.join(" AND ")} ORDER BY scheme_name LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      );
      return rows;
    },
  };
  return repo;
}

module.exports = { createRepository, TABLES };
