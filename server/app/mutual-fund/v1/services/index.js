/** Wires the services together. Tests pass an in-memory repo and a fake NSE client. */
const { createVault } = require("../utils/secure");
const { createOnboardingService } = require("./onboardingService");
const { createSchemeService } = require("./schemeService");
const { createMandateService } = require("./mandateService");
const { createOrderService } = require("./orderService");
const { createPaymentService } = require("./paymentService");
const { createPlanService } = require("./planService");
const { createReportService } = require("./reportService");
const { createLinkService } = require("./linkService");

function createServices({ repo, nse, config }) {
  const vault = createVault(config.dataKey);
  const base = { repo, nse, vault, config };

  const schemes = createSchemeService(base);
  const mandates = createMandateService(base);
  const orders = createOrderService({ ...base, mandates, schemes });

  return {
    onboarding: createOnboardingService(base),
    schemes,
    mandates,
    orders,
    payments: createPaymentService({ ...base, mandates }),
    plans: createPlanService({ ...base, mandates, schemes }),
    reports: createReportService(base),
    links: createLinkService(base),
  };
}

module.exports = { createServices };
