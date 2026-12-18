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
  fundMeta: "mf_fund_meta",
  fundNav: "mf_fund_nav",
  fundReturns: "mf_fund_returns",
  watchlist: "mf_watchlist",
  sipRules: "mf_sip_rules",
  acceptances: "mf_acceptances",
  calendar: "mf_calendar",
});

// Columns a fund list may be sorted by. Request input only ever picks a key here.
const FUND_SORTS = Object.freeze({
  name: "m.base_name",
  return_1m: "r.return_1m", return_3m: "r.return_3m", return_6m: "r.return_6m",
  return_1y: "r.return_1y", return_3y: "r.return_3y", return_5y: "r.return_5y",
});
// NSE's "-L1" style codes are higher-ticket duplicates of the same fund.
const ONE_CODE_PER_FUND = `m.id IN (SELECT MIN(id) FROM mf_fund_meta WHERE scheme_code NOT REGEXP '-L[0-9]+$' GROUP BY amfi_code)`;
const FUND_COLUMNS = `m.scheme_code, m.amfi_code, m.base_name, m.fund_house, m.category, m.scheme_class, m.plan, m.option_type,
  s.scheme_name, s.min_purchase_amount, s.purchase_allowed, s.redemption_allowed,
  r.latest_nav, r.latest_nav_date, r.history_start, r.return_1m, r.return_3m, r.return_6m, r.return_1y, r.return_3y, r.return_5y`;
const FUND_FROM = `FROM mf_fund_meta m JOIN mf_schemes s ON s.scheme_code = m.scheme_code
  LEFT JOIN mf_fund_returns r ON r.amfi_code = m.amfi_code`;

function fundWhere(filters) {
  const conditions = [ONE_CODE_PER_FUND];
  const params = [];
  const same = (column, value) => { if (value) { conditions.push(`${column} = ?`); params.push(value); } };
  same("m.plan", filters.plan);
  same("m.option_type", filters.option);
  same("m.scheme_class", filters.schemeClass);
  same("m.category", filters.category);
  same("m.fund_house", filters.fundHouse);
  if (filters.purchasable) conditions.push("s.purchase_allowed = 'Y'");
  if (filters.search) {
    const like = `%${filters.search.replace(/[\\%_]/g, "\\$&")}%`;
    conditions.push("(m.base_name LIKE ? OR m.fund_house LIKE ? OR s.scheme_name LIKE ?)");
    params.push(like, like, like);
  }
  return { sql: conditions.join(" AND "), params };
}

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

    /** Returns the number of rows removed. A WHERE condition is always required. */
    async remove(table, where) {
      const { sql, params } = whereClause(where);
      const [result] = await db.execute(`DELETE FROM ${tableName(table)} WHERE ${sql}`, params);
      return result.affectedRows;
    },

    /** How many rows are in each status: {REGISTERED: 3, ACTIVE: 9}. */
    async countByStatus(table) {
      const [rows] = await db.query(`SELECT status, COUNT(*) AS n FROM ${tableName(table)} GROUP BY status`);
      return Object.fromEntries(rows.map((row) => [row.status, Number(row.n)]));
    },

    /** Rows of a table changed since a time (UTC "YYYY-MM-DD HH:MM:SS"), newest first. */
    async changedSince(table, since, limit = 500) {
      const [rows] = await db.query(
        `SELECT * FROM ${tableName(table)} WHERE updated_at >= ? ORDER BY updated_at DESC, id DESC LIMIT ?`,
        [since, Number(limit) | 0],
      );
      return rows;
    },

    async upsertCalendar(rows) {
      if (!rows.length) return;
      const columns = Object.keys(rows[0]);
      const placeholders = `(${columns.map(() => "?").join(", ")})`;
      await db.query(
        `INSERT INTO ${TABLES.calendar} (${columns.map(identifier).join(", ")}) VALUES ${rows.map(() => placeholders).join(", ")}
         ON DUPLICATE KEY UPDATE ${columns.map((c) => `${identifier(c)} = VALUES(${identifier(c)})`).join(", ")}`,
        rows.flatMap((row) => columns.map((column) => row[column] ?? null)),
      );
    },

    /** The next trading days of a settlement type on or after a date, oldest first. */
    async calendarFrom(settlementType, fromDate, limit = 5) {
      const [rows] = await db.query(
        `SELECT trading_date, funds_pay_in, funds_pay_out FROM ${TABLES.calendar}
          WHERE settlement_type = ? AND trading_date >= ? ORDER BY trading_date ASC LIMIT ?`,
        [settlementType, fromDate, Number(limit) | 0],
      );
      return rows;
    },

    /** SIP rules are replaced on every sync (keyed by scheme, frequency and transaction mode). */
    async upsertSipRules(rows) {
      if (!rows.length) return;
      const columns = Object.keys(rows[0]);
      const placeholders = `(${columns.map(() => "?").join(", ")})`;
      await db.query(
        `INSERT INTO ${TABLES.sipRules} (${columns.map(identifier).join(", ")}) VALUES ${rows.map(() => placeholders).join(", ")}
         ON DUPLICATE KEY UPDATE ${columns.map((c) => `${identifier(c)} = VALUES(${identifier(c)})`).join(", ")}`,
        rows.flatMap((row) => columns.map((column) => row[column] ?? null)),
      );
    },

    async sipRulesFor(schemeCode) {
      const [rows] = await db.query(`SELECT * FROM ${TABLES.sipRules} WHERE scheme_code = ?`, [schemeCode]);
      return rows;
    },

    /* ---------------- Fund discovery ---------------- */

    async schemesForMapping() {
      const [rows] = await db.query(`SELECT scheme_code, isin FROM ${TABLES.schemes} WHERE isin IS NOT NULL`);
      return rows;
    },

    async upsertFundMeta(rows) {
      if (!rows.length) return;
      const columns = Object.keys(rows[0]);
      const placeholders = `(${columns.map(() => "?").join(", ")})`;
      await db.query(
        `INSERT INTO ${TABLES.fundMeta} (${columns.map(identifier).join(", ")}) VALUES ${rows.map(() => placeholders).join(", ")}
         ON DUPLICATE KEY UPDATE ${columns.map((c) => `${identifier(c)} = VALUES(${identifier(c)})`).join(", ")}`,
        rows.flatMap((row) => columns.map((column) => row[column] ?? null)),
      );
    },

    async upsertFundNavs(rows) {
      if (!rows.length) return;
      await db.query(
        `INSERT INTO ${TABLES.fundNav} (amfi_code, nav_date, nav) VALUES ${rows.map(() => "(?, ?, ?)").join(", ")}
         ON DUPLICATE KEY UPDATE nav = VALUES(nav)`,
        rows.flatMap((row) => [row.amfi_code, row.nav_date, row.nav]),
      );
    },

    async fundNavSeries(amfiCode, fromDate = "1900-01-01") {
      const [rows] = await db.query(
        `SELECT nav_date, nav FROM ${TABLES.fundNav} WHERE amfi_code = ? AND nav_date >= ? ORDER BY nav_date ASC`,
        [amfiCode, fromDate],
      );
      return rows;
    },

    async upsertFundReturns(row) {
      const columns = Object.keys(row);
      await db.query(
        `INSERT INTO ${TABLES.fundReturns} (${columns.map(identifier).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})
         ON DUPLICATE KEY UPDATE ${columns.map((c) => `${identifier(c)} = VALUES(${identifier(c)})`).join(", ")}`,
        columns.map((column) => row[column] ?? null),
      );
    },

    /** AMFI codes whose full history is stored, so they are kept current every day. */
    async amfiCodesWithHistory() {
      const [rows] = await db.query(`SELECT DISTINCT amfi_code FROM ${TABLES.fundMeta} WHERE history_synced_at IS NOT NULL`);
      return rows.map((row) => row.amfi_code);
    },

    async listFunds(filters, { sort = "name", order = "asc", limit = 20, offset = 0 } = {}) {
      const { sql, params } = fundWhere(filters);
      const column = FUND_SORTS[sort] || FUND_SORTS.name;
      const direction = String(order).toLowerCase() === "desc" ? "DESC" : "ASC";
      const [rows] = await db.query(
        `SELECT ${FUND_COLUMNS} ${FUND_FROM} WHERE ${sql}
          ORDER BY ${column.startsWith("r.") ? `${column} IS NULL, ` : ""}${column} ${direction}, m.base_name ASC LIMIT ? OFFSET ?`,
        [...params, Number(limit) | 0, Number(offset) | 0],
      );
      const [[count]] = await db.query(`SELECT COUNT(*) AS total ${FUND_FROM} WHERE ${sql}`, params);
      return { total: Number(count.total), rows };
    },

    async fundCategories(filters) {
      const { sql, params } = fundWhere(filters);
      const [rows] = await db.query(
        `SELECT m.scheme_class, m.category, COUNT(*) AS funds ${FUND_FROM} WHERE ${sql}
          GROUP BY m.scheme_class, m.category ORDER BY m.scheme_class, m.category`,
        params,
      );
      return rows.map((row) => ({ ...row, funds: Number(row.funds) }));
    },

    /** One fund by NSE scheme code, with its scheme-master fields and cached returns. */
    async fundByCode(schemeCode) {
      const [rows] = await db.query(`SELECT ${FUND_COLUMNS} ${FUND_FROM} WHERE m.scheme_code = ? LIMIT 1`, [schemeCode]);
      return rows[0] || null;
    },

    /** Other plans/options of the same fund (Direct vs Regular, Growth vs IDCW). */
    async fundVariants(baseName, fundHouse) {
      const [rows] = await db.query(
        `SELECT m.scheme_code, m.plan, m.option_type, s.min_purchase_amount, s.purchase_allowed
           ${FUND_FROM.split("LEFT JOIN")[0]}
          WHERE m.base_name = ? AND m.fund_house <=> ? AND ${ONE_CODE_PER_FUND}`,
        [baseName, fundHouse],
      );
      return rows;
    },

    async fundsByCodes(codes) {
      if (!codes.length) return [];
      const [rows] = await db.query(`SELECT ${FUND_COLUMNS} ${FUND_FROM} WHERE m.scheme_code IN (?)`, [codes]);
      return rows;
    },

    /**
     * Deletes stored NSE NAVs older than `beforeDate`, but never a scheme's newest one, so a fund
     * that stopped publishing can still be valued. One date at a time keeps each delete short.
     */
    async pruneNav(beforeDate) {
      const [dates] = await db.query(`SELECT DISTINCT nav_date FROM ${TABLES.nav} WHERE nav_date < ? ORDER BY nav_date LIMIT 400`, [beforeDate]);
      let removed = 0;
      for (const { nav_date: date } of dates) {
        const [result] = await db.query(
          `DELETE n FROM ${TABLES.nav} n JOIN ${TABLES.nav} newer ON newer.scheme_code = n.scheme_code AND newer.nav_date > n.nav_date
            WHERE n.nav_date = ?`,
          [date],
        );
        removed += result.affectedRows;
      }
      return removed;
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
