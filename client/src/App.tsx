import { lazy, Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import { routes } from "./routes";
import { Navigate, useLocation } from "react-router-dom";

function LegacyEnquiryRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate replace to={{ pathname: pathname.replace("/service/external-enquiries", "/service/essential/clean-and-restoration/enquiries"), search, hash }} />;
}
import { useAuth } from "./common/auth/useAuth.ts";

/* Auth */
const AuthLayout = lazy(() => import("./common/layouts/AuthLayout.tsx"));
const LoginPage = lazy(() => import("./common/auth/LoginPage.tsx"));
const RegisterPage = lazy(() => import("./common/auth/RegisterPage.tsx"));
const ForgotPassword = lazy(() => import("./common/auth/ForgotPassword.tsx"));
const ResetPassword = lazy(() => import("./common/auth/ResetPassword.tsx"));
const VerifyOtpPage = lazy(() => import("./common/auth/VerifyOtpPage.tsx"));
const ClientOnboarding = lazy(() => import("./modules/clientOnboarding/ClientOnboarding.tsx"));

/* Layouts */
const VendorLayout = lazy(() => import("./modules/products/vendor/VendorLayout.tsx"));
const ManagerLayout = lazy(() => import("./modules/products/vendorManager/ManagerLayout.tsx"));
const AdminLayout = lazy(() => import("./modules/admin/layout/AdminLayout.tsx"));
const HrLayout = lazy(() => import("./modules/hr/layout/HrLayout.tsx"));
const CorporateGifting = lazy(() => import("./modules/hr/gifting/CorporateGifting.tsx"));
const GiftingEnquiries = lazy(() => import("./modules/hr/gifting/GiftingEnquiries.tsx"));
const Celebration = lazy(() => import("./modules/hr/celebration/Celebration.tsx"));
const CelebrationRequests = lazy(() => import("./modules/hr/celebration/CelebrationRequests.tsx"));
const WarehouseLayout = lazy(() => import("./modules/warehouse_manager/layout/WarehouseLayout.tsx"));
const FleaMarketLayout = lazy(() => import("./modules/flea_market/layout/FleaMarketLayout.tsx"));
const CleanAndRestorationEnquiryList = lazy(() => import('./modules/service/serviceManager/CleanAndRestorationEnquiries').then(m => ({ default: m.CleanAndRestorationEnquiryList })));
const CleanAndRestorationEnquiryDetail = lazy(() => import('./modules/service/serviceManager/CleanAndRestorationEnquiries').then(m => ({ default: m.CleanAndRestorationEnquiryDetail })));
const ServiceLayout = lazy(() => import("./modules/service/serviceManager/ServiceLayout.tsx"));
const ServicePartnerLayout = lazy(() => import("./modules/service/servicePartner/ServicePartnerLayout.tsx"));
const MarketingLayout = lazy(() => import("./modules/marketing/MarketingLayout"));
const MarketingHome = lazy(() => import("./modules/marketing/MarketingHome"));
const MobileAds = lazy(() => import("./modules/marketing/MobileAds"));
const Markets = lazy(() => import("./modules/marketing/Markets"));
const MarketingFestivals = lazy(() => import("./modules/marketing/MarketingFestivals"));
const MarketingAccess = lazy(() => import("./modules/marketing/MarketingAccess"));
const RmLayout = lazy(() => import("./modules/rm/RmLayout.tsx"));

/* Dashboards */
const VendorDashboard = lazy(() => import("./modules/products/vendor/Dashboard.tsx"));
const ManagerDashboard = lazy(() => import("./modules/products/vendorManager/Dashboard.tsx"));
const RmDashboard = lazy(() => import("./modules/rm/Dashboard.tsx"));
const RmSettings = lazy(() => import("./modules/rm/settings/AppSettings.tsx"));
const RmPromotions = lazy(() => import("./modules/rm/promotions/Promotions.tsx"));
const RmEmployeeDirectory = lazy(() => import("./modules/rm/employees/EmployeeDirectory.tsx"));
const RmCompanyEmployees = lazy(() => import("./modules/rm/employees/CompanyEmployees.tsx"));
const RmReportPage = lazy(() => import("./modules/rm/reports/RmReportPage.tsx"));
const InactiveUsersReportPage = lazy(() => import("./modules/rm/reports/InactiveUsersReportPage.tsx"));
const ModuleUsersReportPage = lazy(() => import("./modules/rm/reports/ModuleUsersReportPage.tsx"));
const RmSupportTickets = lazy(() => import("./modules/rm/support/SupportTickets.tsx"));
const RmClientApprovals = lazy(() => import("./modules/rm/clients/ClientApprovals.tsx"));
const NotificationManager = lazy(() => import("./modules/rm/notifications/NotificationManager.tsx"));
const NotificationAccessDenied = lazy(() => import("./modules/rm/notifications/NotificationAccessDenied.tsx"));
const HrDashboard = lazy(() => import("./modules/hr/dashboard/HrDashboard.tsx"));
const WarehouseDashboard = lazy(() => import("./modules/warehouse_manager/dashboard/WarehouseDashboard.tsx"));
const FleaMarketDashboard = lazy(() => import("./modules/flea_market/dashboard/FleaMarketDashboard.tsx"));
const FleaMarketBillingPage = lazy(() => import("./modules/flea_market/component/billing/BillingPage.tsx"));
const FleaMarketSchedulePage = lazy(() => import("./modules/flea_market/component/schedule/SchedulePage.tsx"));
const FleaMarketStockPage = lazy(() => import("./modules/flea_market/component/allocations/StockPage.tsx"));
const FleaMarketAllProductsPage = lazy(() => import("./modules/flea_market/component/products/AllProductsPage.tsx"));
const FleaMarketVendorSalesReportPage = lazy(
  () => import("./modules/flea_market/component/reports/VendorSalesReportPage.tsx"),
);
const FleaMarketPurchaseHistoryPage = lazy(
  () => import("./modules/flea_market/component/reports/PurchaseHistoryPage.tsx"),
);
const FleaMarketInvoiceDetailPage = lazy(
  () => import("./modules/flea_market/component/invoices/InvoiceDetailPage.tsx"),
);
const EmployeeOnboarding = lazy(() => import("./modules/hr/onboarding/EmployeeOnboarding.tsx"));
const EmployeeList = lazy(() => import("./modules/hr/employees/EmployeeList.tsx"));

const ProductApprovalList = lazy(() => import("./modules/products/vendorManager/ProductApprovalList.tsx"));
const CategoryManagement = lazy(() => import("./modules/products/vendorManager/category/Categories.tsx"));
const SubcategoryManagement = lazy(() => import("./modules/products/vendorManager/category/Subcategories.tsx"));
const DocumentManagement = lazy(() => import("./modules/products/vendorManager/document/DocumentAdd.tsx"));
const DocumentCategoryManagement = lazy(() => import("./modules/products/vendorManager/document/DocumentCategory.tsx"));
const SubSubCategoryManagement = lazy(() => import("./modules/products/vendorManager/category/Subsubcategories.tsx"));
const ContentManagement = lazy(() => import("./modules/products/content_manager/component/ContentManagement.tsx"));
const ModuleIcon = lazy(() => import("./modules/products/content_manager/component/module_icon/ModuleIcon.tsx"));
const AppIcons = lazy(() => import("./modules/products/content_manager/component/app_icon/AppIcons.tsx"));
const SplashScreens = lazy(() => import("./modules/products/content_manager/component/splash/SplashScreens.tsx"));
const ProductViewPage = lazy(() => import("./modules/products/vendorManager/ProductViewPage.tsx"));
const Onboarding = lazy(() => import("./modules/products/vendor/Onboarding.tsx"));
const ChangePasswordPage = lazy(() => import("./common/auth/changePassword.tsx"));
const EditProfilePage = lazy(() => import("./common/auth/EditProfile.tsx"));
const ProductListingDynamic = lazy(() => import("./modules/products/screens/ProductAdd.tsx"));
const ProductManagerList = lazy(() => import("./modules/products/screens/ProductList.tsx"));
const ProductManage = lazy(() => import("./modules/products/screens/ProductManage.tsx"));
const ProductVariantEdit = lazy(() => import("./modules/products/screens/ProductVariantEdit.tsx"));
const ProductVariantImages = lazy(() => import("./modules/products/screens/ProductVariantImage.tsx"));
const EditProductPage = lazy(() => import("./modules/products/screens/ProductEdit.tsx"));
const ReviewProductPage = lazy(() => import("./modules/products/screens/ProductView.tsx"));
const VendorApprovalList = lazy(() => import("./modules/products/vendorManager/VendorApprovalList.tsx"));
const VendorApprovalForm = lazy(() => import("./modules/products/vendorManager/VendorApprovalForm.tsx"));
const AdminDashboard = lazy(() => import("./modules/admin/dashboard/AdminDashboard.tsx"));
const AdminServicesPage = lazy(() => import("./modules/admin/services/AdminServicesPage.tsx"));
const AdminVendorApprovalList = lazy(() => import("./modules/admin/vendors/AdminVendorApprovalList.tsx"));
const AdminVendorApprovalForm = lazy(() => import("./modules/admin/vendors/AdminVendorApprovalForm.tsx"));
const AdminProductApprovalList = lazy(() => import("./modules/admin/products/AdminProductApprovalList.tsx"));
const AdminProductViewPage = lazy(() => import("./modules/admin/products/AdminProductViewPage.tsx"));
const NotFoundPage = lazy(() => import("./common/auth/NotFound.tsx"));

// Vendor Orders
const VendorReturnRequests = lazy(() => import("./modules/products/vendor/ReturnRequests"));
const OrderSummary = lazy(() => import("./modules/products/vendor/OrderSummary.tsx"));
const OrderDetail = lazy(() => import("./modules/products/vendor/OrderDetail.tsx"));
const VendorReportPage = lazy(() => import("./modules/products/vendor/reports/VendorReportPage.tsx"));
const VendorTutorialsFaq = lazy(() => import("./modules/products/vendor/tutorials/VendorTutorialsFaq.tsx"));

// Manager Order
const OrderList = lazy(() => import("./modules/products/vendorManager/order/OrderList.tsx"));
const OrderView = lazy(() => import("./modules/products/vendorManager/order/OrderView.tsx"));
const ManagerReportPage = lazy(() => import("./modules/products/vendorManager/reports/ManagerReportPage.tsx"));

// Service
const ServiceEnquiries = lazy(() => import("./modules/products/inHouseServices/ServiceEnquiries.tsx"));
const ServiceDetails = lazy(() => import("./modules/products/inHouseServices/ServiceDetails.tsx"));
const ServiceOrderList = lazy(() => import("./modules/products/inHouseServices/ServiceOrderList.tsx"));
const ServiceOrderView = lazy(() => import("./modules/products/inHouseServices/ServiceOrderView.tsx"));
const ServiceCancellationRequest = lazy(
  () => import("./modules/products/inHouseServices/ServiceCancellationRequest.tsx"),
);
const ServiceCancellationDetail = lazy(
  () => import("./modules/products/inHouseServices/ServiceCancellationDetail.tsx"),
);

// Manage Rewards
const RewardRule = lazy(() => import("./modules/products/vendorManager/reward/RewardRule.tsx"));
const TransactionRewardRanges = lazy(() => import("./modules/products/vendorManager/reward/TransactionRewardRanges.tsx"));
const RewardForm = lazy(() => import("./modules/products/vendorManager/reward/RewardForm.tsx"));
const ProductRewardMapping = lazy(() => import("./modules/products/vendorManager/reward/ProductRewardMapping.tsx"));

/* Attribute */
const AttributeManagement = lazy(() => import("./modules/products/vendorManager/attribute/attributes.tsx"));
const FlashSaleList = lazy(() => import("./modules/products/vendorManager/flashSale/FlashSaleList.tsx"));
const FlashSaleEditor = lazy(() => import("./modules/products/vendorManager/flashSale/FlashSaleEditor.tsx"));
const PosterList = lazy(() => import("./modules/products/vendorManager/poster/PosterList.tsx"));
const PosterEditor = lazy(() => import("./modules/products/vendorManager/poster/PosterEditor.tsx"));
const FeaturedCampaignList = lazy(() => import("./modules/products/vendorManager/featuredProducts/FeaturedCampaignList.tsx"));
const FeaturedCampaignEditor = lazy(() => import("./modules/products/vendorManager/featuredProducts/FeaturedCampaignEditor.tsx"));
const BbpsLogoUpload = lazy(() => import("./modules/products/vendorManager/bbps/BbpsLogoUpload.tsx"));
const QuizScheduler = lazy(() => import("./modules/products/vendorManager/quiz/QuizScheduler.tsx"));

/* Sales */
// import FlashSaleCreate from "./vendor/components/feature/manager/flashSale/FlashSaleCreate";
// import FlashSaleList from "./vendor/components/feature/manager/flashSale/FlashSaleList";
// import FlashSaleVariant from "./vendor/components/feature/manager/flashSale/FlashSaleVariant";

/* Order */
const CancellationRequest = lazy(() => import("./modules/products/vendorManager/order/CancellationRequest.tsx"));
const CancellationDetail = lazy(() => import("./modules/products/vendorManager/order/CancellationDetail.tsx"));
const ManageRewards = lazy(() => import("./modules/hr/rewards/ManageRewards.tsx"));
const PollManagement = lazy(() => import("./modules/hr/polls/PollManagement.tsx"));
const DepartmentManagement = lazy(() => import("./modules/hr/departments/DepartmentManagement.tsx"));
const AccessControl = lazy(() => import("./modules/hr/access/AccessControl.tsx"));

// Service Partners (Services vertical)
const ServiceDashboard = lazy(() => import("./modules/service/serviceManager/dashboard/pages/ServiceDashboard.tsx"));
const ServiceReportsPage = lazy(() => import("./modules/service/serviceManager/reports/pages/ServiceReportsPage.tsx"));
const LegacyMasterRoute = lazy(() => import('./modules/service/serviceManager/master/LegacyMasterRoute'));
const ServiceActivityPage = lazy(() => import('./modules/service/serviceManager/CommercialPage').then(module => ({ default: module.ActivityPage })));
const WorkspaceFoundationPage = lazy(() => import('./modules/service/serviceManager/WorkspaceFoundationPage'));
const ServiceDocumentsPage = lazy(() => import('./modules/service/serviceManager/ServiceDocumentsPage'));
const ServiceCatalogPage = lazy(() => import("./modules/service/serviceManager/serviceListings/pages/ServiceCatalogPage.tsx"));
const ServiceMasterPage = lazy(() => import('./modules/service/serviceManager/master/ServiceMasterPage'));
const ServiceMasterEditor = lazy(() => import('./modules/service/serviceManager/master/ServiceMasterEditor'));
const ServiceImportPage = lazy(() => import('./modules/service/serviceManager/master/ServiceImportPage'));
const PricingHistoryPage = lazy(() => import('./modules/service/serviceManager/master/PricingHistoryPage'));
const PricingAuditPage = lazy(() => import('./modules/service/serviceManager/master/PricingAuditPage'));
const ContentDiagnosticsPage = lazy(() => import('./modules/service/serviceManager/master/ContentDiagnostics'));
const SupportTrustPage = lazy(() => import('./modules/service/serviceManager/settings/SupportTrustPage'));
const UnpaidOrdersPage = lazy(() => import('./modules/service/serviceManager/master/UnpaidOrdersPage'));
const HomeScreenPage = lazy(() => import('./modules/service/serviceManager/home/HomeScreenPage'));
const BundlePricingPage = lazy(() => import('./modules/service/serviceManager/bundles/BundlePricingPage'));

// Service Partner self-service portal
const PartnerDashboard = lazy(() => import("./modules/service/servicePartner/portal/PartnerDashboard.tsx"));
const PartnerOrders = lazy(() => import("./modules/service/servicePartner/portal/PartnerOrders.tsx"));
const PartnerOrderDetail = lazy(() => import("./modules/service/servicePartner/portal/PartnerOrderDetail.tsx"));
const PartnerEarnings = lazy(() => import("./modules/service/servicePartner/portal/PartnerEarnings.tsx"));
const PartnerProfile = lazy(() => import("./modules/service/servicePartner/portal/PartnerProfile.tsx"));
const PartnerAccounts = lazy(() => import("./modules/service/serviceManager/partnerAccounts/PartnerAccounts.tsx"));

function RouteFallback() {
  return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="w-12 h-12 border-[3px] border-transparent border-t-[#852BAF] border-r-[#FC3F78] rounded-full animate-spin" />
    </div>
  );
}

function resolveDashboardPath(role?: string) {
  switch (role) {
    case "vendor":
      return routes.vendor.dashboard;
    case "marketing_manager":
      return "/marketing/dashboard";
    case "vendor_manager":
      return routes.manager.dashboard;
    case "warehouse_manager":
      return routes.warehouse.dashboard;
    case "hr":
      return routes.hr.dashboard;
    case "admin":
      return routes.admin.dashboard;
    case "service_manager":
      return routes.service.dashboard;
    case "service_partner":
      return routes.servicePartner.dashboard;
    case "flea_market_manager":
      return routes.fleaMarket.dashboard;
    case "rm":
      return routes.rm.dashboard;
    default:
      return "/login";
  }
}

export default function App() {
  // const { user, loading } = useAuth();
  const { user, initializing } = useAuth();

  // if (loading ) {
  //   return null;
  // }

  if (initializing) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-tr from-[#38bdf8] via-[#a855f7] to-[#ec4899]">
        <div className="px-8 py-6 text-center bg-white shadow-xl rounded-2xl">
          <div className="animate-spin h-8 w-8 mx-auto mb-3 rounded-full border-4 border-[#852BAF] border-t-transparent" />
          <p className="text-sm font-semibold text-gray-600">
            Preparing application...
          </p>
        </div>
      </div>
    );
  }
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
      {/* ========== ROOT ========== */}
      <Route
        path="/"
        element={
          <Navigate
            to={user ? resolveDashboardPath(user.role) : "/login"}
            replace
          />
        }
      />

      {/* ========== AUTH ========== */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/verify-otp" element={<VerifyOtpPage />} />
        <Route path="/client-onboarding" element={<ClientOnboarding />} />
      </Route>

      {/* ========== VENDOR ========== */}
      <Route element={<VendorLayout />}>
        <Route path={routes.vendor.dashboard} element={<VendorDashboard />} />

        <Route path={routes.vendor.onboarding} element={<Onboarding />} />

        <Route
          path={routes.vendor.changePassword}
          element={<ChangePasswordPage />}
        />

        <Route path={routes.vendor.profile} element={<EditProfilePage />} />

        <Route
          path={routes.vendor.products.add}
          element={<ProductListingDynamic />}
        />

        <Route
          path={routes.vendor.products.list}
          element={<ProductManagerList />}
        />

        <Route
          path={routes.vendor.products.review}
          element={<ReviewProductPage />}
        />

        <Route
          path={routes.vendor.products.edit}
          element={<EditProductPage />}
        />

        {/* Manage Product page */}
        <Route
          path={routes.vendor.products.manageProduct}
          element={<ProductManage />}
        />

        {/* Variant Edit */}
        <Route
          path={routes.vendor.products.variantEdit}
          element={<ProductVariantEdit />}
        />

        {/* Variant Image */}
        <Route
          path={routes.vendor.products.variantImage}
          element={<ProductVariantImages />}
        />

        <Route
          path={routes.vendor.productManagerList}
          element={<ProductManagerList />}
        />

        {/* Orders */}
        <Route path={routes.vendor.orders.summary} element={<OrderSummary />} />
        <Route path={routes.vendor.orders.returns} element={<VendorReturnRequests />} />

        <Route path={routes.vendor.orders.details} element={<OrderDetail />} />
        <Route path={routes.vendor.reports.stock} element={<VendorReportPage type="stock" />} />
        <Route path={routes.vendor.reports.products} element={<VendorReportPage type="products" />} />
        <Route path={routes.vendor.reports.orders} element={<VendorReportPage type="orders" />} />
        <Route path={routes.vendor.tutorialsFaq} element={<VendorTutorialsFaq />} />

        <Route
          path={routes.vendor.fleaMarketPurchases}
          element={<Navigate to={`${routes.vendor.orders.summary}?tab=flea-market`} replace />}
        />
      </Route>

      {/* ========== MANAGER ========== */}
      <Route element={<MarketingLayout />}>
        <Route path="/marketing/dashboard" element={<MarketingHome />} />
        <Route path="/marketing/mobile-ads" element={<MobileAds />} />
        <Route path="/marketing/flea-market" element={<Markets />} />
        <Route path="/marketing/offer-pages" element={<MarketingFestivals promotion />} />
        <Route path="/marketing/festival-collections" element={<MarketingFestivals />} />
        <Route path="/marketing/calendar" element={<MarketingHome view="calendar" />} />
        <Route path="/marketing/advertisements" element={<MarketingHome view="ads" />} />
        <Route path="/marketing/notifications" element={<NotificationManager />} />
        <Route path="/marketing/email" element={<RmPromotions />} />
      </Route>
      <Route element={user?.role === "marketing_manager" ? <MarketingLayout /> : <ManagerLayout />}>
        {/* Content */}
        <Route path={routes.manager.content.product} element={<ContentManagement module="product" />} />
        <Route path={routes.manager.content.service} element={<ContentManagement module="service" />} />
        <Route path={routes.manager.content.payment} element={<ContentManagement module="payment" />} />
        <Route path={routes.manager.content.busBooking} element={<ContentManagement module="bus_booking" />} />
        <Route path={routes.manager.content.mobileDashboard} element={<ContentManagement module="mobile_dashboard" />} />
        <Route path={routes.manager.content.moduleIcons} element={<ModuleIcon />} />
        <Route path={routes.manager.content.appIcons} element={<AppIcons />} />
        <Route path={routes.manager.content.splashscreens} element={<SplashScreens />} />

        <Route path={routes.manager.posters.list} element={<PosterList />} />
        <Route path={routes.manager.posters.create} element={<PosterEditor />} />
        <Route path={routes.manager.posters.edit} element={<PosterEditor />} />
        <Route path={routes.manager.flashSales.list} element={<FlashSaleList />} />
        <Route path={routes.manager.flashSales.create} element={<FlashSaleEditor />} />
        <Route path={routes.manager.flashSales.edit} element={<FlashSaleEditor />} />
        <Route path={routes.manager.featuredProducts.list} element={<FeaturedCampaignList />} />
        <Route path={routes.manager.featuredProducts.create} element={<FeaturedCampaignEditor />} />
        <Route path={routes.manager.featuredProducts.edit} element={<FeaturedCampaignEditor />} />
        <Route path={routes.manager.bbpsLogos} element={<BbpsLogoUpload />} />
        <Route path={routes.manager.quizSchedule} element={<QuizScheduler />} />

      </Route>
      <Route element={<ManagerLayout />}>
        <Route path={routes.manager.corporateGifting} element={<GiftingEnquiries manager />} />
        <Route path={routes.manager.celebration} element={<CelebrationRequests manager />} />
        <Route path={routes.manager.dashboard} element={<ManagerDashboard />} />
        <Route path={routes.manager.vendors} element={<VendorApprovalList />} />
        <Route
          path={routes.manager.changePassword}
          element={<ChangePasswordPage />}
        />
        <Route path={routes.manager.profile} element={<EditProfilePage />} />
        <Route
          path={routes.manager.products}
          element={<ProductApprovalList />}
        />
        <Route
          path={routes.manager.productView}
          element={<ProductViewPage />}
        />
        <Route
          path={routes.manager.vendorReview}
          element={<VendorApprovalForm />}
        />

        {/* Category */}
        <Route
          path={routes.manager.categories}
          element={<CategoryManagement />}
        />
        <Route
          path={routes.manager.subcategories}
          element={<SubcategoryManagement />}
        />
        <Route
          path={routes.manager.subsubcategories}
          element={<SubSubCategoryManagement />}
        />

        {/* Document */}
        <Route
          path={routes.manager.addDocument}
          element={<DocumentManagement />}
        />

        <Route
          path={routes.manager.linkDocument}
          element={<DocumentCategoryManagement />}
        />

        {/* Attribute */}
        <Route
          path={routes.manager.attributes}
          element={<AttributeManagement />}
        />

        {/* Orders */}
        <Route path={routes.manager.orders.orderList} element={<OrderList />} />
        <Route path={routes.manager.orders.returns} element={<VendorReturnRequests manager />} />

        <Route path={routes.manager.orders.details} element={<OrderView />} />
        <Route path={routes.manager.reports.stock} element={<ManagerReportPage type="stock" />} />
        <Route path={routes.manager.reports.orders} element={<ManagerReportPage type="orders" />} />

        <Route
          path={routes.manager.orders.cancellationRequest}
          element={<CancellationRequest />}
        />

        <Route
          path={routes.manager.orders.cancellationDetail}
          element={<CancellationDetail />}
        />

        {/* Rewards */}
        <Route path={routes.manager.rewards.transactionRanges} element={<TransactionRewardRanges />} />
        <Route
          path={routes.manager.rewards.rewardRule}
          element={<RewardRule />}
        />

        <Route
          path={routes.manager.rewards.rewardRule}
          element={<RewardRule />}
        />

        <Route path={routes.manager.rewards.create} element={<RewardForm />} />

        <Route path={routes.manager.rewards.edit} element={<RewardForm />} />

        <Route
          path={routes.manager.rewards.mapping}
          element={<ProductRewardMapping />}
        />

      </Route>

      {/* ========== ADMIN ========== */}
      <Route element={<AdminLayout />}>
        <Route path="/admin/marketing" element={<MarketingAccess />} />
        <Route path={routes.admin.dashboard} element={<AdminDashboard />} />
        {/* Push notifications are RM-only; an old admin link shows Access denied. */}
        <Route path={routes.admin.notifications} element={<NotificationAccessDenied />} />
        <Route
          path={routes.admin.vendors}
          element={<AdminVendorApprovalList />}
        />
        <Route
          path={routes.admin.changePassword}
          element={<ChangePasswordPage />}
        />
        <Route path={routes.admin.profile} element={<EditProfilePage />} />
        <Route
          path={routes.admin.products}
          element={<AdminProductApprovalList />}
        />
        <Route
          path={routes.admin.productView}
          element={<AdminProductViewPage />}
        />
        <Route
          path={routes.admin.vendorReview}
          element={<AdminVendorApprovalForm />}
        />
        <Route path={routes.admin.services} element={<AdminServicesPage />} />
        <Route path={routes.admin.content.product} element={<ContentManagement module="product" />} />
        <Route path={routes.admin.content.service} element={<ContentManagement module="service" />} />
        <Route path={routes.admin.content.payment} element={<ContentManagement module="payment" />} />
        <Route path={routes.admin.content.busBooking} element={<ContentManagement module="bus_booking" />} />
        <Route path={routes.admin.content.mobileDashboard} element={<ContentManagement module="mobile_dashboard" />} />
        <Route path={routes.admin.content.appIcons} element={<AppIcons />} />
      </Route>

      {/* ========== SERVICES ========== */}
      <Route element={<ServiceLayout />}>
        <Route path={routes.service.dashboard} element={<ServiceDashboard />} />
        <Route path="/service/external-enquiries/*" element={<LegacyEnquiryRedirect />} />
        <Route path="/service/essential/clean-and-restoration/enquiries" element={<CleanAndRestorationEnquiryList />} />
        <Route path="/service/essential/clean-and-restoration/enquiries/:id" element={<CleanAndRestorationEnquiryDetail />} />
        <Route path="/service/in-house" element={<ServiceDashboard inHouse />} />
        <Route path="/service/master" element={<ServiceMasterPage />} />
        <Route path="/service/master/new" element={<ServiceMasterEditor />} />
        <Route path="/service/master/:serviceId" element={<ServiceMasterEditor />} />
        <Route path="/service/master-import" element={<ServiceImportPage />} />
        <Route path="/service/master-history" element={<PricingHistoryPage />} />
        <Route path="/service/pricing-audit" element={<PricingAuditPage />} />
        <Route path="/service/content-check" element={<ContentDiagnosticsPage />} />
        <Route path="/service/support-trust" element={<SupportTrustPage />} />
        <Route path="/service/unpaid-orders" element={<UnpaidOrdersPage />} />
        <Route path="/service/home" element={<Navigate to="/service/home/layout" replace />} />
        <Route path="/service/home/:tab" element={<HomeScreenPage />} />
        <Route path="/service/bundles/pricing" element={<BundlePricingPage />} />
        <Route path="/service/pricing" element={<LegacyMasterRoute section="pricing" />} />
        <Route path="/service/rewards" element={<LegacyMasterRoute section="pricing" />} />
        <Route path="/service/activity" element={<ServiceActivityPage />} />
        <Route path="/service/classification" element={<ServiceCatalogPage classification />} />
        <Route path="/service/documents/:serviceId" element={<ServiceDocumentsPage />} />
        <Route path="/service/partners/:section" element={<WorkspaceFoundationPage />} />
        <Route path={routes.service.profile} element={<EditProfilePage />} />
        <Route path={routes.service.changePassword} element={<ChangePasswordPage />} />
        <Route path="/service/catalog/services/:id?" element={<LegacyMasterRoute section="basic" />} />
        <Route path="/service/catalog/variants/:id?" element={<LegacyMasterRoute section="variants" />} />
        <Route path={routes.service.catalog} element={<ServiceCatalogPage />} />
        <Route path={routes.service.enquiries} element={<ServiceEnquiries />} />
        <Route path={routes.service.enquiryDetail} element={<ServiceDetails />} />
        <Route path={routes.service.orders} element={<ServiceOrderList />} />
        <Route path={routes.service.orderDetail} element={<ServiceOrderView />} />
        <Route path={routes.service.cancellations} element={<ServiceCancellationRequest />} />
        <Route path={routes.service.cancellationDetail} element={<ServiceCancellationDetail />} />

        {/* Service Partners */}
        <Route
          path={routes.service.servicePartners.list}
          element={<Navigate to="/service/partners/catalogue" replace />}
        />
        <Route
          path={routes.service.servicePartners.onboard}
          element={<Navigate to="/service/partners/catalogue" replace />}
        />
        <Route
          path={routes.service.servicePartners.edit}
          element={<Navigate to="/service/partners/catalogue" replace />}
        />
        <Route
          path={routes.service.servicePartners.profile}
          element={<Navigate to="/service/partners/catalogue" replace />}
        />

        {/* Service partner logins (all Essential verticals) */}
        <Route path={routes.service.partnerAccounts} element={<PartnerAccounts />} />

        {/* Partner Managers */}
        <Route
          path={routes.service.partnerManagers.list}
          element={<Navigate to="/service/partners/assignments" replace />}
        />
        <Route
          path={routes.service.partnerManagers.onboard}
          element={<Navigate to="/service/partners/assignments" replace />}
        />
        <Route
          path={routes.service.partnerManagers.edit}
          element={<Navigate to="/service/partners/assignments" replace />}
        />

        <Route path={routes.service.serviceListings} element={<Navigate to="/service/catalog/services" replace />} />
        <Route path={routes.service.bookings} element={<Navigate to="/service/orders" replace />} />
        <Route path={routes.service.reports} element={<ServiceReportsPage />} />
        <Route path={routes.service.settings} element={<WorkspaceFoundationPage settings />} />
      </Route>

      {/* ========== SERVICE PARTNER (self-service portal) ========== */}
      <Route element={<ServicePartnerLayout />}>
        <Route path={routes.servicePartner.dashboard} element={<PartnerDashboard />} />
        <Route path={routes.servicePartner.orders.list} element={<PartnerOrders />} />
        <Route path={routes.servicePartner.orders.details} element={<PartnerOrderDetail />} />
        <Route path={routes.servicePartner.earnings} element={<PartnerEarnings />} />
        <Route path={routes.servicePartner.profile} element={<PartnerProfile />} />
        <Route path={routes.servicePartner.changePassword} element={<ChangePasswordPage />} />
        {/* Earlier mock-data pages now lead to the live portal. */}
        {[routes.servicePartner.onboarding, routes.servicePartner.services.list, routes.servicePartner.services.add,
          routes.servicePartner.services.edit, routes.servicePartner.rateCard, routes.servicePartner.reviews,
          routes.servicePartner.documents, routes.servicePartner.settings].map((path) => (
          <Route key={path} path={path} element={<Navigate to={routes.servicePartner.dashboard} replace />} />
        ))}
        <Route path={routes.servicePartner.bookings.list} element={<Navigate to={routes.servicePartner.orders.list} replace />} />
        <Route path={routes.servicePartner.bookings.details} element={<Navigate to={routes.servicePartner.orders.list} replace />} />
      </Route>

      {/* ========== WAREHOUSE ========== */}
      <Route element={<WarehouseLayout />}>
        <Route
          path={routes.warehouse.dashboard}
          element={<WarehouseDashboard />}
        />
        <Route
          path={routes.warehouse.changePassword}
          element={<ChangePasswordPage />}
        />
        <Route path={routes.warehouse.profile} element={<EditProfilePage />} />
      </Route>

      {/* ========== FLEA MARKET ========== */}
      <Route element={<FleaMarketLayout />}>
        <Route
          path={routes.fleaMarket.dashboard}
          element={<FleaMarketDashboard />}
        />
        <Route
          path={routes.fleaMarket.changePassword}
          element={<ChangePasswordPage />}
        />
        <Route path={routes.fleaMarket.profile} element={<EditProfilePage />} />
        <Route
          path={routes.fleaMarket.manageEvent}
          element={<FleaMarketSchedulePage />}
        />
        <Route
          path={routes.fleaMarket.billing.page}
          element={<FleaMarketBillingPage />}
        />
        <Route
          path={routes.fleaMarket.stock}
          element={<FleaMarketStockPage />}
        />
        <Route
          path={routes.fleaMarket.allProducts}
          element={<FleaMarketAllProductsPage />}
        />
        <Route
          path={routes.fleaMarket.reports.vendorSales}
          element={<FleaMarketVendorSalesReportPage />}
        />
        <Route
          path={routes.fleaMarket.reports.purchaseHistory}
          element={<FleaMarketPurchaseHistoryPage />}
        />
        <Route
          path={routes.fleaMarket.invoices.detail}
          element={<FleaMarketInvoiceDetailPage />}
        />
      </Route>

      {/* ========== HR ========== */}
      <Route element={<HrLayout />}>
        <Route path={routes.hr.corporateGifting} element={<CorporateGifting />} />
        <Route path={routes.hr.celebration} element={<Celebration />} />
        <Route path={routes.hr.dashboard} element={<HrDashboard />} />
        <Route path={routes.hr.onboarding} element={<EmployeeOnboarding />} />
        <Route path={routes.hr.employees} element={<EmployeeList />} />
        <Route
          path={routes.hr.changePassword}
          element={<ChangePasswordPage />}
        />
        <Route path={routes.hr.profile} element={<EditProfilePage />} />
        <Route path={routes.hr.rewards} element={<ManageRewards />} />
        <Route path={routes.hr.polls} element={<PollManagement />} />
        <Route path={routes.hr.departments} element={<DepartmentManagement />} />
        <Route path={routes.hr.accessControl} element={<AccessControl />} />
      </Route>

      {/* ========== RM ========== */}
      <Route element={<RmLayout />}>
        <Route path={routes.rm.dashboard} element={<RmDashboard />} />
        <Route path={routes.rm.settings} element={<RmSettings />} />
        <Route path={routes.rm.promotions} element={<RmPromotions />} />
        <Route path={routes.rm.employees} element={<RmEmployeeDirectory />} />
        <Route path={routes.rm.companyEmployees} element={<RmCompanyEmployees />} />
        <Route path={routes.rm.reports.usage} element={<RmReportPage />} />
        <Route path={routes.rm.reports.usageUsers} element={<ModuleUsersReportPage />} />
        <Route path={routes.rm.reports.inactiveUsers} element={<InactiveUsersReportPage />} />
        <Route path={routes.rm.supportTickets} element={<RmSupportTickets />} />
        <Route path={routes.rm.clientApprovals} element={<RmClientApprovals />} />
        <Route path={routes.rm.notifications} element={<NotificationManager />} />
        <Route path={routes.rm.changePassword} element={<ChangePasswordPage />} />
        <Route path={routes.rm.profile} element={<EditProfilePage />} />
      </Route>

      {/* ========== FALLBACK ========== */}
      <Route
        path="*"
        element={user ? <NotFoundPage /> : <Navigate to="/login" replace />}
      />
      </Routes>
    </Suspense>

);
}
