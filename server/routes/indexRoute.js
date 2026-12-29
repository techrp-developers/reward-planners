const express = require("express");
const router = express.Router();
const { onWrite } = require("../services/catalogCache");
router.use(["/product", "/variant", "/vendor", "/warehouse", "/order", "/manager/product"], onWrite("discovery", "products", "campaigns", "categories"));
router.use(["/category", "/subcategory", "/subsubcategory", "/store-sections"], onWrite("discovery", "categories", "stores", "products", "campaigns"));
router.use("/campaign", onWrite("campaigns"));
router.use("/content", onWrite("cms"));
router.use("/maintenance", onWrite("settings"));
router.use(["/reward", "/product", "/variant"], onWrite("rewards"));
router.use(["/admin/essential", "/admin/external-services", "/admin/service-partners"], onWrite("essential"));
const authRoutes = require("./auth");
const vendorRoutes = require("./vendorRoutes");
const managerRoutes = require("./managerRoutes");
const productRoutes = require("./productRoutes");
const variantRoutes = require("./productVariantRoute");
const wareHouseRoutes = require("./warehouseRoutes");
const categoryRoutes = require("./categoryRoutes");
const subCategoryRoutes = require("./subCategoryRoutes");
const subSubCategoryRoutes = require("./subSubCategoryRoutes");
const orderRoutes = require("./orderRoutes");
const vendorReportRoutes = require("./vendorReportRoutes");
const managerReportRoutes = require("./managerReportRoutes");
const rewardRoutes = require("./rewardRoutes");
const logisticRoutes = require("./logisticsRoute");
const companyRoutes = require("./companyRoute");
const maintenanceRoutes = require("./maintenanceRoute");
const campaignRoutes = require("./campaignRoutes");
const contentRoutes = require("./contentRoutes");
const employeeRoutes = require("./employeeRoutes");
const companyWalletRoutes = require("./companyWalletRoutes");
const clientOnboardingOtpRoutes = require("./clientOnboardingOtpRoutes");
const clientOnboardingReviewRoutes = require("./clientOnboardingReviewRoutes");
const supportTicketRoutes = require("./supportTicketRoutes");
const pollRoutes = require("./pollRoutes");
const quizScheduleRoutes = require("./quizScheduleRoutes");
const essential = require("../app/Essential");

// dashboard Routes
router.use("/manager/app-settings", require("./appSettingsRoute"));
// Expose app-global endpoints when this router is mounted at /api/crm.
router.use("/v1/global", require("../app/common/routes/globalRoute"));
// BBPS operator logos are managed from the vendor manager portal.
router.use("/v1/bills", require("../app/bbps/v1/routes/billRoute"));
// Expose LabStack health routes cleanly under /api/crm/v1 as well as /v1.
router.use("/v1", require("../app/health/routes/indexRoute"));
router.use("/auth", authRoutes);
router.use("/vendor", vendorRoutes);
router.use("/manager", managerRoutes);
router.use("/product", productRoutes);
router.use("/store-sections", require("./storeSectionRoutes"));
router.use("/variant", variantRoutes);
router.use("/category", categoryRoutes);
router.use("/warehouse", wareHouseRoutes);
router.use("/subcategory", subCategoryRoutes);
router.use("/subsubcategory", subSubCategoryRoutes);
router.use("/order", orderRoutes);
router.use("/vendor-reports", vendorReportRoutes);
router.use("/manager-reports", managerReportRoutes);
router.use("/reward", rewardRoutes);
router.use("/logistics", logisticRoutes);
router.use("/company", companyRoutes);
router.use("/maintenance", maintenanceRoutes);
// Campaign and Vendor Manager CMS changes alter the public Service Home response.
const { invalidateOnWrite: clearServiceHome } = require("../app/service/v1/utils/serviceHomeCache");
router.use("/campaign", clearServiceHome("campaign"), campaignRoutes);
router.use("/content", clearServiceHome("cms content"), contentRoutes);
router.use("/employees", employeeRoutes);
router.use("/corporate-gifting", require("./corporateGiftingRoutes"));
router.use("/celebrations", require("./celebrationRoutes"));
router.use("/company-wallet", companyWalletRoutes);
router.use("/client-onboarding/otp", clientOnboardingOtpRoutes);
router.use("/client-onboarding/reviews", clientOnboardingReviewRoutes);
router.use("/manager", supportTicketRoutes);
router.use("/polls", pollRoutes);
router.use("/quiz-schedules", quizScheduleRoutes);
router.use("/admin/essential", essential.adminRouter);
// Previous dashboard builds still use this prefix.
router.use("/admin/external-services", essential.cleanAndRestoration.adminRouter);
// Service partner portal (all Essential verticals) and its admin management.
const partners = require("../app/Essential/Partners/routes");
router.use("/partner", partners.partnerRouter);
router.use("/admin/service-partners", partners.adminRouter);

module.exports = router;
