// Employee auth endpoints used by the web employee app.
//
// SSO: provider callbacks are registered as <SSO_PUBLIC_API_BASE_URL>/v1/auth/sso/...
// with the base ending in /api/crm, so the router is served at
// /api/crm/v1/auth/sso. /v1/auth/sso serves the same router for a proxy that
// strips /api/crm before forwarding.
//
// The employee auth router (verify-otp, refresh, ...) is mounted at /v1/auth
// by the common router; the web employee app calls it through /api/crm/v1, so
// the same router object is also served at /api/crm/v1/auth (an alias, not a
// second set of handlers).
module.exports = function mountSsoRoutes(app, { ssoRoutes, employeeAuthRoutes }) {
  app.use("/api/crm/v1/auth/sso", ssoRoutes);
  app.use("/v1/auth/sso", ssoRoutes);
  if (employeeAuthRoutes) app.use("/api/crm/v1/auth", employeeAuthRoutes);
};
