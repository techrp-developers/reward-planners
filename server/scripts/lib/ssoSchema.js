// Expected structure of the SSO tables. CREATE TABLE IF NOT EXISTS skips a
// table that already exists, so every migration run and the disposable-DB test
// check the live structure against this list and fail on any difference.
const fs = require("fs");
const path = require("path");

const MIGRATIONS = path.join(__dirname, "../../migrations");

const ascii = (type, nullable = false) => ({ type, nullable, collation: "ascii_bin" });
const col = (type, nullable = false) => ({ type, nullable });

const COMPANY_SSO = {
  file: "20261211_01_create_company_sso.sql",
  tables: {
    company_sso_settings: {
      columns: {
        company_id: col("int"),
        provider: col("enum('google','microsoft')"),
        enabled: col("tinyint(1)"),
        microsoft_tenant_id: ascii("char(36)", true),
        updated_by: col("int", true),
      },
      unique: [["company_id"]],
    },
    company_sso_domains: {
      columns: {
        id: col("int"),
        company_id: col("int"),
        domain: ascii("varchar(253)"),
        verification_token: ascii("char(48)"),
        verified_at: col("datetime", true),
        verification_method: col("enum('dns','manual')", true),
      },
      unique: [["id"], ["company_id", "domain"]],
    },
    customer_sso_identities: {
      columns: {
        id: col("bigint"),
        user_id: col("int"),
        company_id: col("int"),
        provider: col("enum('google','microsoft')"),
        issuer: ascii("varchar(255)"),
        subject: ascii("varchar(255)"),
        email: col("varchar(320)", true),
        last_login_at: col("datetime", true),
      },
      unique: [["id"], ["issuer", "subject"], ["user_id", "issuer"]],
    },
    sso_login_transactions: {
      columns: {
        id: col("bigint"),
        state_hash: ascii("char(64)"),
        browser_hash: ascii("char(64)"),
        provider: col("enum('google','microsoft')"),
        company_id: col("int"),
        nonce: ascii("varchar(128)"),
        code_verifier: ascii("varchar(128)"),
        expires_at: col("datetime"),
        consumed_at: col("datetime", true),
        handoff_hash: ascii("char(64)", true),
        handoff_user_id: col("int", true),
        handoff_company_id: col("int", true),
        handoff_expires_at: col("datetime", true),
        handoff_consumed_at: col("datetime", true),
      },
      unique: [["id"], ["state_hash"], ["handoff_hash"]],
    },
  },
};

const PERSONAL_GOOGLE_SSO = {
  file: "20261211_02_create_personal_google_sso.sql",
  tables: {
    customer_personal_google_identities: {
      columns: {
        id: col("bigint"),
        user_id: col("int"),
        company_id: col("int"),
        employee_id: col("int"),
        subject: ascii("varchar(255)"),
        email: col("varchar(320)", true),
        linked_via: col("enum('otp')"),
        last_login_at: col("datetime", true),
      },
      unique: [["id"], ["subject"], ["user_id"]],
    },
    personal_google_link_authorizations: {
      columns: {
        id: col("bigint"),
        token_hash: ascii("char(64)"),
        user_id: col("int"),
        company_id: col("int"),
        employee_id: col("int"),
        expires_at: col("datetime"),
        consumed_at: col("datetime", true),
        created_ip: col("varchar(45)", true),
      },
      unique: [["id"], ["token_hash"]],
    },
    personal_google_transactions: {
      columns: {
        id: col("bigint"),
        state_hash: ascii("char(64)"),
        browser_hash: ascii("char(64)"),
        purpose: col("enum('link','login')"),
        link_user_id: col("int", true),
        link_company_id: col("int", true),
        link_employee_id: col("int", true),
        nonce: ascii("varchar(128)"),
        code_verifier: ascii("varchar(128)"),
        expires_at: col("datetime"),
        consumed_at: col("datetime", true),
        handoff_hash: ascii("char(64)", true),
        handoff_user_id: col("int", true),
        handoff_company_id: col("int", true),
        handoff_employee_id: col("int", true),
        handoff_expires_at: col("datetime", true),
        handoff_consumed_at: col("datetime", true),
      },
      unique: [["id"], ["state_hash"], ["handoff_hash"]],
    },
  },
};

// MariaDB and MySQL 5.7 report int(11)/bigint(20); MySQL 8 reports int/bigint.
function normalizeType(type) {
  return String(type).toLowerCase().replace(/^(int|bigint)\(\d+\)/, "$1").replace(/\s+unsigned$/, " unsigned");
}

function readStatements(file) {
  return fs
    .readFileSync(path.join(MIGRATIONS, file), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

/** Returns a list of human-readable problems; empty when the structure matches. */
async function verifySchema(db, spec) {
  const problems = [];
  for (const [table, expected] of Object.entries(spec.tables)) {
    const [[info]] = await db.query(
      "SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
      [table],
    );
    if (!info) {
      problems.push(`${table}: table is missing`);
      continue;
    }
    if (String(info.engine).toLowerCase() !== "innodb") problems.push(`${table}: engine is ${info.engine}, expected InnoDB`);

    const [columns] = await db.query(
      `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLLATION_NAME AS collation
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    const actual = new Map(columns.map((column) => [column.name, column]));
    for (const [name, want] of Object.entries(expected.columns)) {
      const got = actual.get(name);
      if (!got) {
        problems.push(`${table}.${name}: column is missing`);
        continue;
      }
      if (normalizeType(got.type) !== want.type) problems.push(`${table}.${name}: type ${got.type}, expected ${want.type}`);
      if ((got.nullable === "YES") !== want.nullable) problems.push(`${table}.${name}: nullable=${got.nullable}, expected ${want.nullable ? "YES" : "NO"}`);
      if (want.collation && got.collation !== want.collation) problems.push(`${table}.${name}: collation ${got.collation}, expected ${want.collation}`);
    }

    const [indexes] = await db.query(
      `SELECT INDEX_NAME AS name, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols, MIN(SUB_PART) AS prefix
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND NON_UNIQUE = 0
       GROUP BY INDEX_NAME`,
      [table],
    );
    const uniqueSets = new Set(indexes.filter((index) => index.prefix == null).map((index) => index.cols));
    for (const unique of expected.unique) {
      if (!uniqueSets.has(unique.join(","))) problems.push(`${table}: missing full-length UNIQUE key on (${unique.join(", ")})`);
    }
  }
  return problems;
}

/**
 * ALTER statements that change only the collation of ascii columns to
 * ascii_bin, for tables created earlier with the default ascii_general_ci.
 * Type and nullability must already match; anything else is left for a human.
 * Going from case-insensitive to binary only relaxes uniqueness, so it cannot
 * fail on existing rows and changes no stored value.
 */
async function collationFixStatements(db, spec) {
  const statements = [];
  for (const [table, expected] of Object.entries(spec.tables)) {
    const [columns] = await db.query(
      `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, CHARACTER_SET_NAME AS charset, COLLATION_NAME AS collation
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    for (const column of columns) {
      const want = expected.columns[column.name];
      if (!want?.collation || column.collation === want.collation) continue;
      if (column.charset !== "ascii" || normalizeType(column.type) !== want.type || (column.nullable === "YES") !== want.nullable) continue;
      statements.push(
        `ALTER TABLE \`${table}\` MODIFY \`${column.name}\` ${want.type.toUpperCase()} CHARACTER SET ascii COLLATE ${want.collation} ${want.nullable ? "NULL" : "NOT NULL"}`,
      );
    }
  }
  return statements;
}

async function migrate(db, spec) {
  for (const statement of readStatements(spec.file)) await db.query(statement);
  return verifySchema(db, spec);
}

/** Shared runner for the migrate-*.js scripts. */
async function runCli(db, spec, label) {
  const verifyOnly = process.argv.includes("--verify-only");
  const fixCollation = process.argv.includes("--fix-collation");
  const [[{ dbName }]] = await db.query("SELECT DATABASE() AS dbName");
  console.log(`${verifyOnly ? "Verifying" : "Migrating"} ${label} tables in database: ${dbName}`);
  try {
    let problems = verifyOnly ? await verifySchema(db, spec) : await migrate(db, spec);
    if (problems.length && fixCollation && !verifyOnly) {
      for (const statement of await collationFixStatements(db, spec)) {
        console.log(`Applying: ${statement}`);
        await db.query(statement);
      }
      problems = await verifySchema(db, spec);
    }
    if (problems.length) {
      console.error(`${label} schema does not match what the application expects:`);
      for (const problem of problems) console.error(`  - ${problem}`);
      if (problems.some((problem) => problem.includes("collation"))) {
        console.error("Tables created from an earlier script use case-insensitive ascii_general_ci. Re-run with --fix-collation to switch those columns to ascii_bin (no data change).");
      }
      process.exitCode = 1;
      return;
    }
    console.log(`${label} tables are present and verified.`);
  } finally {
    await db.end();
  }
}

module.exports = { COMPANY_SSO, PERSONAL_GOOGLE_SSO, collationFixStatements, migrate, normalizeType, readStatements, runCli, verifySchema };
