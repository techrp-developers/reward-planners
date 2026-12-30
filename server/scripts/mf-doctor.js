/**
 * Readiness check: npm run mf:doctor
 * Run it after setting up a server (and after any change to .env) to see, in one list, what is
 * ready and what is not. It only READS: no order, payment or registration is ever sent.
 *
 *   OK    ready          WARN  works but needs your attention          FAIL  will not work
 * Exit code 1 if anything FAILs.
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const db = require("../config/database");
const { loadConfig, missingSettings } = require("../app/mutual-fund/v1/config");
const { createNseClient } = require("../app/mutual-fund/v1/nse/client");
const { createRepository } = require("../app/mutual-fund/v1/models/repository");
const { GROUPS } = require("../app/mutual-fund/v1/masters");
const { todayIso, addDays, dash, daysBetween } = require("../app/mutual-fund/v1/utils/dates");
const axios = require("axios");

const TABLES = [
  "mf_investors", "mf_investor_banks", "mf_mandates", "mf_orders", "mf_plans", "mf_payments", "mf_schemes",
  "mf_nav", "mf_fund_meta", "mf_fund_nav", "mf_fund_returns", "mf_watchlist", "mf_sip_rules", "mf_acceptances", "mf_calendar",
];
const lines = [];
const report = (level, text) => { lines.push(level); console.log(`${level.padEnd(5)} ${text}`); };
const ok = (text) => report("OK", text);
const warn = (text) => report("WARN", text);
const fail = (text) => report("FAIL", text);

function checkConfig(config) {
  const missing = missingSettings(config);
  if (missing.length) fail(`Missing or invalid settings: ${missing.join(", ")}`);
  else ok("All required NSE and encryption settings are present");

  const production = /^https:\/\/www\.nseinvest\.com/i.test(config.nse.baseUrl);
  ok(`Pointing at NSE ${production ? "PRODUCTION" : "UAT (test)"}: ${config.nse.baseUrl}`);
  if (!config.callbackBaseUrl) warn("MF_CALLBACK_BASE_URL is empty: UPI and net banking payments cannot work");
  else if (!/^https:\/\//.test(config.callbackBaseUrl)) warn("MF_CALLBACK_BASE_URL should be a public https address NSE can reach");
  else ok(`Payment callbacks go to ${config.callbackBaseUrl}`);
  if (process.env.NODE_ENV === "production" && !process.env.TRUST_PROXY_HOPS) {
    warn("TRUST_PROXY_HOPS is not set: behind a proxy, consent would record the proxy's IP address");
  }
  if (!config.distributor.arn || !config.distributor.euin) fail("ARN or EUIN is missing: orders would be refused");
  if (String(process.env.MF_SCHEDULER || "").toLowerCase() === "on") ok("MF_SCHEDULER=on: this app runs settlement, daily data and reminders itself");
  else warn("MF_SCHEDULER is off: nothing runs on its own. Turn it on, or schedule npm run mf:settle (10 min), mf:daily (evening) and mf:remind (morning) externally");
  if (!config.termsVersion) warn("MF_TERMS_VERSION is empty: investors are not asked to accept terms and a risk disclosure before investing");
  else ok(`Terms and risk disclosure version ${config.termsVersion} must be accepted before investing`);
  if (config.elogEnabled) ok("eLOG consent is ON (the app records consent itself)");
  else ok("eLOG consent is OFF: consent is given on NSE's authorisation page (the safe default)");
}

/**
 * Proves the callback address really reaches THIS API from the internet. It sends a made-up token to
 * our own callback route: a working setup answers "Payment not found" (404), and nothing is changed.
 */
async function checkCallback(config) {
  const base = config.callbackBaseUrl;
  if (!base || !base.startsWith("https://")) return;
  let host = "";
  try { host = new URL(base).hostname; } catch { return fail("MF_CALLBACK_BASE_URL is not a valid address"); }
  if (host === "localhost" || host.endsWith(".local") || /^(127|10|192\.168)\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
    return warn(`MF_CALLBACK_BASE_URL points at a private address (${host}): NSE cannot reach it`);
  }
  try {
    const response = await axios.post(`${base}/v1/mf/callbacks/payment/doctor-check`, {}, {
      timeout: 10000, maxRedirects: 0, validateStatus: () => true, headers: { "ngrok-skip-browser-warning": "1" },
    });
    if (response.status === 404 && response.data?.code === "NOT_FOUND") ok("The callback address reaches this API from the internet");
    else if (response.status === 503) warn("The callback address answers, but that server has no NSE settings (MF_NOT_CONFIGURED): it must be this app, configured");
    else warn(`The callback address answered HTTP ${response.status}, not this API's "Payment not found": check the address, the proxy and that it routes /v1 to this app`);
  } catch (error) {
    warn(`The callback address could not be reached (${error.code || error.message}): NSE would not reach it either`);
  }
}

async function checkDatabase() {
  const [present] = await db.query("SHOW TABLES LIKE 'mf\\_%'");
  const have = new Set(present.map((row) => Object.values(row)[0]));
  const missing = TABLES.filter((table) => !have.has(table));
  if (missing.length) fail(`Tables missing: ${missing.join(", ")}. Run: npm run migrate:mf`);
  else ok(`All ${TABLES.length} database tables exist`);
  return !missing.length;
}

async function scalar(sql) {
  const [[row]] = await db.query(sql);
  return Object.values(row)[0];
}

async function checkData() {
  const today = todayIso();
  const stale = (date, days) => !date || daysBetween(String(date).slice(0, 10), today) > days;

  const schemes = Number(await scalar("SELECT COUNT(*) FROM mf_schemes"));
  const schemeSync = await scalar("SELECT MAX(synced_at) FROM mf_schemes");
  if (!schemes) fail("Scheme master is empty. Run: npm run mf:daily");
  else if (stale(schemeSync, 2)) warn(`Scheme master is ${schemes} schemes but last synced ${String(schemeSync).slice(0, 10)}. Is mf:daily scheduled?`);
  else ok(`Scheme master: ${schemes} schemes, synced ${String(schemeSync).slice(0, 10)}`);

  const sipRules = Number(await scalar("SELECT COUNT(*) FROM mf_sip_rules"));
  if (!sipRules) warn("No SIP rules stored: SIP forms cannot show allowed dates and amounts. Run: npm run mf:daily");
  else ok(`SIP rules: ${sipRules} (scheme, frequency) rules`);

  const lastTrading = await scalar("SELECT MAX(trading_date) FROM mf_calendar WHERE settlement_type = 'MF'");
  if (!lastTrading) warn("No market calendar: order timing and holiday messages cannot be shown. Run: npm run mf:daily");
  else if (daysBetween(today, String(lastTrading).slice(0, 10)) < 14) warn(`The market calendar ends ${String(lastTrading).slice(0, 10)}; refresh it with npm run mf:daily`);
  else ok(`Market calendar covers until ${String(lastTrading).slice(0, 10)}`);

  const matched = Number(await scalar("SELECT COUNT(*) FROM mf_fund_meta"));
  if (!matched) warn("No fund categories yet (AMFI). Run: npm run mf:daily");
  else ok(`Fund categories: ${matched} schemes matched to AMFI (${Math.round((matched / Math.max(schemes, 1)) * 100)}%)`);

  const withReturns = Number(await scalar("SELECT COUNT(*) FROM mf_fund_returns"));
  if (withReturns < 100) warn(`Only ${withReturns} funds have price history, so rankings and returns are thin. Run: npm run mf:sync-funds -- --backfill 600`);
  else ok(`${withReturns} funds have price history and returns`);

  const navDate = await scalar("SELECT MAX(nav_date) FROM mf_nav");
  if (!navDate) warn("No NSE NAVs stored: holdings cannot be valued. Run: npm run mf:daily");
  else if (stale(navDate, 4)) warn(`Newest stored NSE NAV is ${String(navDate).slice(0, 10)}. Is mf:daily scheduled?`);
  else ok(`NSE NAVs are current (${String(navDate).slice(0, 10)})`);

  const stuck = Number(await scalar(
    "SELECT COUNT(*) FROM mf_investors WHERE status IN ('UCC_UNKNOWN','UCC_SUBMITTING') AND updated_at < (NOW() - INTERVAL 1 HOUR)",
  ));
  if (stuck) warn(`${stuck} account registration(s) have been waiting over an hour. Is mf:settle scheduled?`);
  else ok("No account registrations are stuck");

  const staleOrders = Number(await scalar(
    "SELECT COUNT(*) FROM mf_orders WHERE status IN ('SUBMITTING','UNKNOWN') AND updated_at < (NOW() - INTERVAL 1 HOUR)",
  ));
  if (staleOrders) warn(`${staleOrders} order(s) are in an unknown state for over an hour. Is mf:settle scheduled?`);
  else ok("No orders are stuck in an unknown state");
}

async function checkNse(config) {
  // A cheap read: an empty client code returns "No record(s) found" when the login and headers are accepted.
  try {
    const today = todayIso();
    const reply = await createNseClient(config.nse).post("clientDetail", {
      from_date: dash(addDays(today, -1)), to_date: dash(today), client_code: "",
    });
    if (reply && typeof reply === "object" && "response_status" in reply) ok("NSE accepted the API login");
    else warn("NSE answered, but not in the expected shape");
  } catch (error) {
    fail(`NSE login failed: ${error.message}${error.httpStatus ? ` (HTTP ${error.httpStatus})` : ""}`);
  }
}

function checkMasters() {
  const incomplete = Object.entries(GROUPS).filter(([, group]) => !group.complete).map(([key]) => key);
  if (incomplete.length) {
    warn(`${incomplete.length} code lists are incomplete (${incomplete.slice(0, 5).join(", ")}...). Ask NSE for the UCC/FATCA code masters before launch`);
  } else ok("All code lists are complete");
}

async function main() {
  const config = loadConfig();
  console.log("Mutual fund readiness check\n");
  checkConfig(config);
  try {
    if (await checkDatabase()) await checkData();
  } catch (error) {
    fail(`Database check failed: ${error.message}`);
  }
  if (!missingSettings(config).length) await checkNse(config);
  checkMasters();
  await checkCallback(config);
  warn("Not checked here: that push notifications reach a real phone (send one test and look)");

  const failures = lines.filter((level) => level === "FAIL").length;
  const warnings = lines.filter((level) => level === "WARN").length;
  console.log(`\n${failures} failed, ${warnings} to look at.`);
  if (failures) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error("Readiness check failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => db.end());
