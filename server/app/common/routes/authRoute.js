const express = require("express");
const router = express.Router();
const authController = require("../controller/authController");
const ssoController = require("../controller/ssoController");
const personalGoogleController = require("../controller/personalGoogleController");
const auth = require("../middlewares/auth");
const optionalAuth = require("../middlewares/optionalAuth");
const upload = require("../../../middleware/mediaUpload/serviceCategoryUpload");
const { authLimiter } = require("../middlewares/rateLimiter");

/*============================================Profile=================================================*/
// Activate account
router.post("/activate-account", authLimiter, authController.activateAccount);

// Passwordless login: request a code for a preloaded employee.
router.post("/request-otp", authLimiter, authController.activateAccount);

//resend activation otp
router.post(
  "/resend-activation-otp",
  authLimiter,
  authController.resendActivationOTP,
);

// verify OTP
router.post(
  "/verify-activation-otp",
  authLimiter,
  authController.verifyActivationOTP,
);

// Passwordless login: verify the code, activate on first use, and create a session.
router.post(
  "/verify-otp",
  authLimiter,
  authController.verifyActivationOTP,
);

// set the password
router.post("/set-password", authLimiter, authController.setPassword);

//Login user
router.post("/login", authLimiter, authController.loginUser);

// Company SSO (Google Workspace / Microsoft Entra ID) for employees.
router.post("/sso/discover", authLimiter, ssoController.discover);
router.get("/sso/start", authLimiter, ssoController.start);
router.get("/sso/:provider(google|microsoft)/callback", authLimiter, ssoController.callback);
router.post("/sso/exchange", authLimiter, ssoController.exchange);

// Personal Gmail sign-in for already-linked employees (off unless
// SSO_PERSONAL_GOOGLE_ENABLED=true; every route answers 404 while off).
router.get("/sso/personal-google/config", personalGoogleController.config);
router.post("/sso/personal-google/link/start", authLimiter, personalGoogleController.linkStart);
router.get("/sso/personal-google/start", authLimiter, personalGoogleController.start);
router.get("/sso/personal-google/callback", authLimiter, personalGoogleController.callback);
router.post("/sso/personal-google/exchange", authLimiter, personalGoogleController.exchange);

// refresh(not updated)
router.post("/refresh", authLimiter, authController.refreshAccessToken);

// Fcm token(not updated)
router.post("/update-fcm-token", auth, authController.updateFcmToken);

// Logout user
router.post("/logout", optionalAuth, authController.logoutUser);

// Forgot password
router.post("/forgot-password", authLimiter, authController.forgotPassword);

//resend  otp
router.post("/resend-otp", authLimiter, authController.resendOTP);

// verify forgot password OTP
router.post(
  "/verify-forgot-password-otp",
  authLimiter,
  authController.verifyForgotPasswordOTP,
);

// Reset password
router.post("/reset-password", authLimiter, authController.resetPassword);

// change password
router.put("/change-password", auth, authController.changePassword);

/*=============================================Address================================================*/
// Fetch all the countries
// router.get("/countries", authController.getCountries);

// fetch all the state of the country
// router.get("/states/:country_id", authController.getStatesByCountry);

// Fetch all the states
router.get("/states", authController.getStates);

// add address
router.post("/address", auth, authController.addAddress);

// update address
router.put("/address/:address_id", auth, authController.updateAddress);

// delete address
router.delete("/address/:address_id", auth, authController.deleteAddress);

// fetch addresses
router.get("/addresses", auth, authController.getMyAddresses);

// Get address By ID
router.get("/address/:address_id", auth, authController.getAddressById);

/*===================================================User Information===========================================*/
// user information overall
router.get("/user-info", auth, authController.getUserInfo);

// Company Birthdays & Wishes
router.get("/birthdays", auth, authController.getCompanyBirthdays);
router.post("/birthdays/wish", auth, authController.sendBirthdayWish);

router.get("/visit-card/qr", auth, authController.getVisitCardQr);

// update profile information
router.put(
  "/profile",
  auth,
  upload.single("user_image"),
  authController.updateProfile,
);

// delete customer record
router.delete("/delete-customer", auth, authController.deleteCustomer);

/*=========================================Device change verification==================================*/
// Opened directly in a browser from the approval email — no app auth token.
router.get("/device-change/allow", authController.allowDeviceChange);

router.get("/device-change/deny", authController.denyDeviceChange);

module.exports = router;
