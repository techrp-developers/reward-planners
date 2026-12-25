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
const { createFundDataService } = require("./fundDataService");
const { createExploreService } = require("./exploreService");
const { createWatchlistService } = require("./watchlistService");
const { createActivityService } = require("./activityService");
const { createToolsService } = require("./toolsService");
const { createNotificationService } = require("./notificationService");
const { createStatementService } = require("./statementService");
const { createAdminService } = require("./adminService");
const { createTermsService } = require("./termsService");
const { createMarketService } = require("./marketService");
const { createRecommendedService } = require("./recommendedService");
const { createDueService } = require("./dueService");
const { createPublicHttp } = require("../utils/publicHttp");

function createServices({ repo, nse, config, publicHttp = createPublicHttp(), notify = () => {} }) {
  const vault = createVault(config.dataKey);
  const base = { repo, nse, vault, config };
  const fundData = createFundDataService({ repo, http: publicHttp, log: (line) => console.error(line) });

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
    nav: createNavService({ ...base, schemes, fundData }),
    portfolio: createPortfolioService({ ...base, fundData }),
    fundData,
    explore: createExploreService({ repo, fundData }),
    watchlist: createWatchlistService({ repo }),
    activity: createActivityService({ repo }),
    tools: createToolsService(),
    statements: createStatementService({ repo }),
    admin: createAdminService({ repo }),
    terms: createTermsService({ repo, config }),
    market: createMarketService({ repo, schemes }),
    recommended: createRecommendedService({ repo, fundHouses: config.recommendOnly }),
    notifications: createNotificationService({ repo, notify, windowHours: Number(process.env.MF_NOTIFY_WINDOW_HOURS) || undefined }),
  };
  services.due = createDueService({ repo, terms: services.terms });
  services.settle = createSettleService({ repo, ...services });
  return services;
}

module.exports = { createServices };
