// Run from server: npm run migrate:company-sso
//   --verify-only     check the existing structure without creating anything
//   --fix-collation   switch ascii columns of existing tables to ascii_bin
// Creates the company SSO tables if missing, then verifies their structure.
// It never drops a table; any other mismatch is reported and the script exits
// non-zero so it can be fixed deliberately.
const db = require("../config/database");
const { COMPANY_SSO, runCli } = require("./lib/ssoSchema");

runCli(db, COMPANY_SSO, "Company SSO").catch((error) => {
  console.error("Company SSO migration failed:", error.code || error.message);
  process.exitCode = 1;
});
