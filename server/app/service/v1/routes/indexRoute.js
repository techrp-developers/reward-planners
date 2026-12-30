const express = require("express");
const router = express.Router();
const { onWrite } = require("../../../../services/catalogCache");
router.use(["/service-manager", "/category", "/service-banner", "/service-campaign", "/service", "/service-variant", "/service-document", "/service-bundle", "/service-form"], onWrite("services", "documents", "support", "categories", "banners", "campaigns"));
router.use('/service-manager', require('./serviceManagerRoute'));

const serviceCategoryRoute = require("./serviceCategoryRoute");
const serviceRoute = require("./serviceRoute");
const serviceDocumentRoute = require("./serviceDocumentRoute");
const serviceEnquiryRoute = require("./serviceEnquiryRoute");
const serviceVariantRoute = require("./serviceVariantRoute");
const serviceFormRoute = require("./serviceFormRoute");
const serviceOrderRoute = require("./serviceOrderRoute");
const serviceOrderDocumentRoute = require("./serviceOrderDocumentRoute");
const serviceCartRoute = require("./serviceCartRoute");
const serviceCheckoutRoute = require("./serviceCheckoutRoute");
const serviceBundleRoute = require("./serviceBundleRoute");
const serviceBannerRoute = require("./serviceBannerRoute");
const serviceCampaignRoute = require("./serviceCampaignRoute");
const insuranceRoute = require("./insuranceRoute");
const mfRoute = require("./mfRoute");

// Catalogue writes outside Service Manager (legacy admin routes) also clear the Service
// Home cache. Cart, checkout and order routes are deliberately excluded.
const { invalidateOnWrite: clearServiceHome } = require("../utils/serviceHomeCache");
for (const path of ["/category", "/service", "/service-variant", "/service-bundle", "/service-banner", "/service-campaign"]) router.use(path, clearServiceHome(`catalogue ${path}`));

router.use("/category", serviceCategoryRoute);
router.use("/service", serviceRoute);
router.use("/service-document",serviceDocumentRoute)
router.use("/service-enquiry",serviceEnquiryRoute)
router.use("/insurance",insuranceRoute)
router.use("/service-cart",serviceCartRoute)
router.use("/service-checkout",serviceCheckoutRoute)
router.use("/service-variant",serviceVariantRoute)
router.use("/service-form",serviceFormRoute)
router.use("/service-orders",serviceOrderRoute)
router.use('/service-bundle',serviceBundleRoute)
router.use('/service-banner',serviceBannerRoute)
router.use('/service-campaign',serviceCampaignRoute)
router.use("/service-order-documents",serviceOrderDocumentRoute)
router.use("/service-booking",require("./serviceBookingRoute"))
router.use("/mutual-fund",mfRoute)

module.exports = router;
