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
const { createSettleService } = require("./settleService");
const { createNavService } = require("./navService");
const { createPortfolioService } = require("./portfolioService");

function createServices({ repo, nse, config }) {
  const vault = createVault(config.dataKey);
  const base = { repo, nse, vault, config };

  const schemes = createSchemeService(base);
  const mandates = createMandateService(base);
  const orders = createOrderService({ ...base, mandates, schemes });

  const services = {
    onboarding: createOnboardingService(base),
    schemes,
    mandates,
    orders,
    payments: createPaymentService({ ...base, mandates }),
    plans: createPlanService({ ...base, mandates, schemes }),
    reports: createReportService(base),
    links: createLinkService(base),
    nav: createNavService({ ...base, schemes }),
    portfolio: createPortfolioService(base),
  };
  services.settle = createSettleService({ repo, ...services });
  return services;
}

module.exports = { createServices };
