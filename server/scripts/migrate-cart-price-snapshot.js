// Run from server: npm run migrate:cart-price-snapshot [-- --verify-only | --print-sql]
//
// Adds cart_items.price_at_add DECIMAL(10,2) NULL (last column) if missing.
// Never drops or rewrites data: existing rows keep NULL and are never sent a
// price-drop alert (a drop cannot be proven for them).
//
// Locking: the column is added with ALGORITHM=INSTANT (metadata only, no table
// copy) on MariaDB >= 10.3 / MySQL >= 8.0.12. If the server cannot do that,
// the script stops instead of silently copying the table under a lock; re-run
// with --allow-inplace to use ALGORITHM=INPLACE, LOCK=NONE (online rebuild).
//
// Rollback: the application works with or without the column. Revert the code
// first, then (optionally) ALTER TABLE cart_items DROP COLUMN price_at_add.
const db = require("../config/database");

const ADD = "ALTER TABLE cart_items ADD COLUMN price_at_add DECIMAL(10,2) NULL DEFAULT NULL";

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--print-sql")) {
    console.log(`${ADD}, ALGORITHM=INSTANT;`);
    return;
  }
  const [[server]] = await db.query("SELECT VERSION() AS version, DATABASE() AS name");
  console.log(`Database ${server.name} on ${server.version}`);
  const [cols] = await db.query(
    `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cart_items' AND COLUMN_NAME = 'price_at_add'`,
  );
  if (cols.length) {
    const ok = /^decimal\(10,2\)$/i.test(cols[0].COLUMN_TYPE) && cols[0].IS_NULLABLE === "YES";
    console.log(ok ? "cart_items.price_at_add present." : `cart_items.price_at_add has unexpected type ${cols[0].COLUMN_TYPE} nullable=${cols[0].IS_NULLABLE}`);
    if (!ok) process.exitCode = 1;
    return;
  }
  if (args.has("--verify-only")) {
    console.log("cart_items.price_at_add missing.");
    process.exitCode = 1;
    return;
  }
  try {
    await db.query(`${ADD}, ALGORITHM=INSTANT`);
    console.log("Added cart_items.price_at_add (instant, metadata only).");
  } catch (error) {
    if (!/ALGORITHM|not supported/i.test(String(error.message)) || !args.has("--allow-inplace")) {
      console.error(`Instant add not possible (${error.code || error.message}). Nothing changed.`);
      console.error("Re-run with --allow-inplace for an online (LOCK=NONE) rebuild during a quiet period.");
      process.exitCode = 1;
      return;
    }
    await db.query(`${ADD}, ALGORITHM=INPLACE, LOCK=NONE`);
    console.log("Added cart_items.price_at_add (online in-place rebuild).");
  }
}

main()
  .catch((error) => {
    console.error("Cart price snapshot migration failed:", error.code || error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end && db.end());
