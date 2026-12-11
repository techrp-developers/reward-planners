// Run from server: npm run migrate:personal-google-sso
//   --verify-only     check the existing structure without creating anything
//   --fix-collation   switch ascii columns of existing tables to ascii_bin
//                     (tables created from the original notes SQL use
//                     case-insensitive ascii_general_ci for subjects and hashes)
// Creates the personal Gmail tables if missing, then verifies their structure.
// It never drops a table.
const db = require("../config/database");
const { PERSONAL_GOOGLE_SSO, runCli } = require("./lib/ssoSchema");

runCli(db, PERSONAL_GOOGLE_SSO, "Personal Gmail").catch((error) => {
  console.error("Personal Gmail migration failed:", error.code || error.message);
  process.exitCode = 1;
});
