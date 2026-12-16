/** Production wiring for the mutual fund module: real database, NSE and auth. */
const db = require("../../../../config/database");
const customerAuth = require("../../../common/middlewares/auth");
const { authenticateToken, authorizeRoles } = require("../../../../middleware/auth");
const { loadConfig, missingSettings } = require("../config");
const { createNseClient } = require("../nse/client");
const { createRepository } = require("../models/repository");
const { createServices } = require("../services");
const { createInvestRouter } = require("./investRoute");

const config = loadConfig();
const missing = missingSettings(config);
if (missing.length) console.warn(`[mf] Investing APIs disabled; missing settings: ${missing.join(", ")}`);

const services = createServices({ repo: createRepository(db), nse: createNseClient(config.nse), config });

module.exports = createInvestRouter({
  services,
  config,
  auth: customerAuth,
  adminAuth: [authenticateToken, authorizeRoles("admin")],
});
