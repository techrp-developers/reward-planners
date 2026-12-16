const test = require("node:test");
const assert = require("node:assert/strict");
const { SSO_ENV, createFakeSsoModel, createRes, stubDatabase, withEnv } = require("./helpers/ssoFakes");

stubDatabase();
const admin = require("../app/common/services/companySsoAdminService");
const controller = require("../controllers/companySsoController");

const ADMIN = { user_id: 1, role: "admin" };
const RM = { user_id: 18, role: "rm" };
const TENANT = "11111111-2222-3333-4444-555555555555";

function setup(t, env = SSO_ENV) {
  withEnv(t, env);
  const model = createFakeSsoModel();
  const txt = new Map();
  const original = { ...admin._deps };
  Object.assign(admin._deps, {
    model,
    resolveTxt: async (domain) => {
      if (!txt.has(domain)) throw Object.assign(new Error("no data"), { code: "ENODATA" });
      return txt.get(domain);
    },
  });
  t.after(() => Object.assign(admin._deps, original));
  return { model, txt };
}

async function rejects(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

test("company access: admin everywhere, rm only on assigned companies, others never", async (t) => {
  const { model } = setup(t);
  model.db.rmAssignments.push({ rm_user_id: 18, company_id: 10 });
  assert.equal(await admin.canManageCompany(ADMIN, 30), true);
  assert.equal(await admin.canManageCompany(RM, 10), true);
  assert.equal(await admin.canManageCompany(RM, 30), false);
  assert.equal(await admin.canManageCompany({ user_id: 5, role: "hr" }, 10), false);

  const res = createRes();
  let nextCalled = false;
  await controller.authorizeCompany({ params: { id: "30" }, user: RM }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, "SSO_COMPANY_FORBIDDEN");
});

test("domains: added with a DNS token, consumer domains refused, duplicates rejected", async (t) => {
  setup(t);
  const overview = await admin.addDomain(10, " Acme.TEST. ", ADMIN);
  const [domain] = overview.domains;
  assert.equal(domain.domain, "acme.test");
  assert.equal(domain.verified, false);
  assert.match(domain.dns_record.value, /^rewardplanners-sso-verification=[0-9a-f]{48}$/);
  assert.equal(domain.dns_record.host, "acme.test");
  await rejects(admin.addDomain(10, "acme.test", ADMIN), "SSO_DOMAIN_EXISTS");
  await rejects(admin.addDomain(10, "gmail.com", ADMIN), "SSO_DOMAIN_NOT_ALLOWED");
  await rejects(admin.addDomain(10, "not a domain", ADMIN), "SSO_DOMAIN_INVALID");
  await rejects(admin.addDomain(999, "x.test", ADMIN), "SSO_COMPANY_NOT_FOUND");
});

test("DNS verification needs the exact TXT record; manual verification is admin-only", async (t) => {
  const { txt } = setup(t);
  let overview = await admin.addDomain(10, "acme.test", ADMIN);
  const { id, dns_record: record } = overview.domains[0];
  await rejects(admin.verifyDomain(10, id, "dns", ADMIN), "SSO_DOMAIN_DNS_NOT_FOUND");
  txt.set("acme.test", [["v=spf1 -all"], ["rewardplanners-sso-verification=wrong"]]);
  await rejects(admin.verifyDomain(10, id, "dns", ADMIN), "SSO_DOMAIN_DNS_NOT_FOUND");
  // Long TXT values arrive split into chunks.
  txt.set("acme.test", [[record.value.slice(0, 20), record.value.slice(20)]]);
  overview = await admin.verifyDomain(10, id, "dns", RM);
  assert.equal(overview.domains[0].verified, true);
  assert.equal(overview.domains[0].verification_method, "dns");

  overview = await admin.addDomain(10, "acme2.test", ADMIN);
  const second = overview.domains.find((d) => d.domain === "acme2.test");
  await rejects(admin.verifyDomain(10, second.id, "manual", RM), "SSO_MANUAL_VERIFY_FORBIDDEN");
  await rejects(admin.verifyDomain(10, second.id, "email", ADMIN), "SSO_VERIFY_METHOD_INVALID");
  overview = await admin.verifyDomain(10, second.id, "manual", ADMIN);
  assert.equal(overview.domains.find((d) => d.domain === "acme2.test").verification_method, "manual");
});

test("settings: enabling needs a configured provider and a verified domain", async (t) => {
  const { model } = setup(t, { ...SSO_ENV, SSO_MICROSOFT_CLIENT_SECRET: "" });
  await rejects(admin.saveSettings(10, { provider: "google", enabled: true }, ADMIN), "SSO_DOMAIN_REQUIRED");
  model.db.domains.push({ id: 50, company_id: 10, domain: "acme.test", verified_at: "2026-12-01", verification_token: "t" });
  const overview = await admin.saveSettings(10, { provider: "google", enabled: true }, ADMIN);
  assert.deepEqual(overview.settings, { provider: "google", enabled: true, microsoft_tenant_id: null, updated_at: undefined });
  assert.deepEqual(overview.providers, { google: { configured: true }, microsoft: { configured: false } });
  assert.equal(overview.callback_urls.microsoft, "http://localhost:5000/api/crm/v1/auth/sso/microsoft/callback");
  await rejects(admin.saveSettings(10, { provider: "microsoft", enabled: true, microsoft_tenant_id: TENANT }, ADMIN), "SSO_PROVIDER_NOT_CONFIGURED");
  await rejects(admin.saveSettings(10, { provider: "okta", enabled: false }, ADMIN), "SSO_SETTINGS_INVALID");
  await rejects(admin.saveSettings(10, { provider: "google", enabled: "maybe" }, ADMIN), "SSO_SETTINGS_INVALID");
});

test("settings: Microsoft requires a tenant GUID and refuses common/organizations/consumers", async (t) => {
  const { model } = setup(t);
  model.db.domains.push({ id: 51, company_id: 30, domain: "contoso.test", verified_at: "2026-12-01", verification_token: "t" });
  for (const tenant of ["common", "organizations", "consumers", "", "contoso.onmicrosoft.com", undefined]) {
    await rejects(admin.saveSettings(30, { provider: "microsoft", enabled: true, microsoft_tenant_id: tenant }, ADMIN), "SSO_TENANT_INVALID");
  }
  const overview = await admin.saveSettings(30, { provider: "microsoft", enabled: true, microsoft_tenant_id: TENANT.toUpperCase() }, ADMIN);
  assert.equal(overview.settings.microsoft_tenant_id, TENANT);
});

test("removing the last verified domain turns SSO off; shared domains are reported", async (t) => {
  const { model } = setup(t);
  model.enable(10, { provider: "google", domains: ["acme.test"] });
  model.enable(20, { provider: "google", domains: ["acme.test"] });
  let overview = await admin.getOverview(10);
  assert.deepEqual(overview.domain_conflicts.map((c) => [c.domain, c.company_id]), [["acme.test", 20]]);

  const domainId = overview.domains[0].id;
  overview = await admin.deleteDomain(10, domainId, ADMIN);
  assert.equal(overview.sso_disabled, true);
  assert.equal(overview.settings.enabled, false);
  assert.equal(model.db.settings.get(20).enabled, true, "the other company is untouched");
  await rejects(admin.deleteDomain(10, domainId, ADMIN), "SSO_DOMAIN_NOT_FOUND");
});
