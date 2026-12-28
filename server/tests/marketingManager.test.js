const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../app/common/utils/campaignRules");
const dbPath = require.resolve("../config/database");
const db = {};
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
const audiences = require("../app/common/models/notificationAudienceModel");
const manager = { role: "marketing_manager", user_id: 23 };

test("marketing managers manage campaigns without RM assignment powers", () => {
  assert.equal(rules.canManagePushNotifications(manager), true);
  assert.equal(rules.canManageRmCompanyAssignments(manager), false);
  assert.equal(rules.notificationPermissionsFor(manager).manageCompanyAssignments, false);
  assert.equal(rules.canManageRmCompanyAssignments({ role: "rm" }), true);
  assert.equal(rules.canManagePushNotifications({ role: "admin" }), false);
});

test("marketing campaigns can only reach assigned active companies", async () => {
  db.execute = async (sql, values) => {
    assert.match(sql, /marketing_company_access/);
    assert.match(sql, /c.status=1/);
    assert.deepEqual(values, [23]);
    return [[{ company_id: 4 }]];
  };
  const scope = await audiences.getScope(manager);
  assert.equal(scope.global, false);
  assert.equal(rules.checkAudiencePermission("company", { company_ids: [4] }, scope).allowed, true);
  assert.equal(rules.checkAudiencePermission("company", { company_ids: [4, 5] }, scope).allowed, false);
  assert.equal(rules.checkAudiencePermission("all_companies", {}, scope).allowed, false);
  db.execute = async () => [[]];
  assert.equal(rules.checkAudiencePermission("assigned_companies", {}, await audiences.getScope(manager)).allowed, false);
});
