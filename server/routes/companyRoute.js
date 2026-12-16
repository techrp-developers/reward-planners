const express = require("express");
const router = express.Router();
const upload = require("../middleware/mediaUpload/serviceCategoryUpload");
const companyController = require("../controllers/companyController");
const companySsoController = require("../controllers/companySsoController");
const { authenticateToken, authorizeRoles } = require("../middleware/auth");

const companyWriteGuard = [
  authenticateToken,
  authorizeRoles("admin", "rm"),
];

router.post(
  "/create-company",
  ...companyWriteGuard,
  upload.single("company_logo"),
  companyController.createCompany,
);

router.put(
  "/update-company/:id",
  ...companyWriteGuard,
  upload.single("company_logo"),
  companyController.updateCompany,
);

router.delete(
  "/delete-company/:id",
  ...companyWriteGuard,
  companyController.deleteCompany,
);

// Company SSO administration: admin for any company, rm for assigned companies.
const ssoAdminGuard = [...companyWriteGuard, companySsoController.authorizeCompany];
router.get("/:id/sso", ...ssoAdminGuard, companySsoController.get);
router.put("/:id/sso", ...ssoAdminGuard, companySsoController.update);
router.post("/:id/sso/domains", ...ssoAdminGuard, companySsoController.addDomain);
router.post("/:id/sso/domains/:domainId/verify", ...ssoAdminGuard, companySsoController.verifyDomain);
router.delete("/:id/sso/domains/:domainId", ...ssoAdminGuard, companySsoController.deleteDomain);

router.get("/", companyController.getCompanies);

router.get("/:id", companyController.getCompanyById);

module.exports = router;
