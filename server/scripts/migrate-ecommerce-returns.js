// Additive and safe to re-run. Run BEFORE deploying the code that uses it:
//   npm run migrate:ecommerce-returns
const path = require("path");
const mysql = require("mysql2/promise");

require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const REQUEST_COLUMNS = {
  stage: "VARCHAR(40) NULL",
  stage_note: "VARCHAR(1000) NULL",
  refund_amount: "DECIMAL(10,2) NULL",
  refunded_at: "DATETIME NULL",
  received_at: "DATETIME NULL",
  replacement_reserved: "TINYINT(1) NOT NULL DEFAULT 0",
};

const WALLET_REASONS = ["SHIPMENT_CANCEL_COIN_REFUND", "RETURN_COIN_REFUND", "RETURN_REWARD_REVERSAL"];

const TABLES = [
  `CREATE TABLE IF NOT EXISTS ecommerce_return_shipments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    request_id BIGINT UNSIGNED NOT NULL,
    leg ENUM('reverse_pickup','replacement_delivery') NOT NULL,
    attempt INT NOT NULL DEFAULT 1,
    vendor_id INT NOT NULL,
    order_id INT NOT NULL,
    courier_id VARCHAR(50) NULL,
    courier_name VARCHAR(150) NULL,
    awb_number VARCHAR(100) NULL,
    manifest_url TEXT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'pending',
    raw_status VARCHAR(255) NULL,
    booking_in_progress TINYINT(1) NOT NULL DEFAULT 0,
    booking_attempts INT NOT NULL DEFAULT 0,
    booking_last_attempt_at DATETIME NULL,
    last_booking_error TEXT NULL,
    last_tracked_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_return_leg_attempt (request_id, leg, attempt),
    UNIQUE KEY uniq_return_awb (awb_number),
    KEY idx_return_leg_status (status, booking_in_progress),
    KEY idx_return_leg_vendor (vendor_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS ecommerce_return_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    request_id BIGINT UNSIGNED NOT NULL,
    event VARCHAR(40) NOT NULL,
    detail VARCHAR(500) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_return_events_request (request_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

async function columnType(connection, table, column) {
  const [[row]] = await connection.query(
    `SELECT COLUMN_TYPE AS type FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column],
  );
  return row?.type || null;
}

// Appends values to an enum without dropping any that are already there.
async function extendEnum(connection, table, column, values, suffix) {
  const type = await columnType(connection, table, column);
  if (!type?.startsWith("enum(")) return;
  const missing = values.filter((value) => !type.includes(`'${value}'`));
  if (!missing.length) return;
  const next = `${type.slice(0, -1)},${missing.map((value) => `'${value}'`).join(",")})`;
  await connection.query(`ALTER TABLE \`${table}\` MODIFY \`${column}\` ${next} ${suffix}`);
}

async function migrate(connection) {
  for (const statement of TABLES) await connection.query(statement);
  for (const [column, definition] of Object.entries(REQUEST_COLUMNS)) {
    if (!(await columnType(connection, "product_return_requests", column))) {
      await connection.query(`ALTER TABLE product_return_requests ADD COLUMN ${column} ${definition}`);
    }
  }
  await extendEnum(connection, "product_return_requests", "status", ["cancelled"], "NOT NULL DEFAULT 'pending'");
  await extendEnum(connection, "wallet_transactions", "reason_code", WALLET_REASONS, "DEFAULT 'ORDER_REWARD'");
}

if (require.main === module) {
  (async () => {
    const connection = await mysql.createConnection({
      host: process.env.DB_HOST || "localhost",
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
      database: process.env.DB_NAME || "rewardplanners_db",
    });
    try {
      await migrate(connection);
      console.log("Ecommerce returns migration completed.");
    } finally {
      await connection.end();
    }
  })().catch((error) => {
    console.error("Ecommerce returns migration failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { migrate };
