const express = require("express");
const router = express.Router();
const upload = require("../middleware/mediaUpload/serviceCategoryUpload");
const companyController = require("../controllers/companyController");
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

// Company SSO settings: security-sensitive, so RP admins only.
const companySso = require("../controllers/companySsoController");
const ssoAdminGuard = [authenticateToken, authorizeRoles("admin")];
router.get("/:id/sso", ...ssoAdminGuard, companySso.get);
router.put("/:id/sso", ...ssoAdminGuard, companySso.save);
router.post("/:id/sso/domains", ...ssoAdminGuard, companySso.addDomain);
router.post("/:id/sso/domains/:domainId/verify", ...ssoAdminGuard, companySso.verifyDomain);
router.delete("/:id/sso/domains/:domainId", ...ssoAdminGuard, companySso.deleteDomain);

router.get("/", companyController.getCompanies);

router.get("/:id", companyController.getCompanyById);

module.exports = router;
