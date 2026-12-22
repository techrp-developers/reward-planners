const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');

// Read real route registrations without starting jobs, database connections or
// executing controllers. Authentication behavior has separate managerRoute tests.
function registeredRoutes(relative) {
  const filename = path.join(__dirname, '..', relative);
  let stub;
  stub = new Proxy(function () { return stub; }, { get: () => stub });
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, exports: module.exports, console,
    require: name => name === 'express' ? express : stub,
  }, { filename });
  return module.exports.stack.filter(layer => layer.route).flatMap(layer =>
    Object.keys(layer.route.methods).map(method => `${method.toUpperCase()} ${layer.route.path}`));
}

test('standalone app mounts service APIs at both the CRM and customer prefixes', () => {
  const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  assert.match(source, /^require\(['"]\.\/routes\/mountServiceRoutes['"]\)\(app,\s*serviceRoute\);/m);
  assert.doesNotMatch(source, /^\s*require\(['"]\/v1['"],/m);
});

const contracts = {
  'app/Essential/CleanAndRestoration/routes/customerRoutes.js': [
    'GET /providers', 'GET /providers/:providerId/types',
    'GET /providers/:providerId/types/:typeId/categories', 'GET /types',
    'GET /types/:typeId/categories', 'GET /categories/:categoryId/form',
    'POST /photos', 'POST /enquiries', 'GET /enquiries', 'GET /enquiries/:enquiryId',
  ],
  'app/service/v1/routes/serviceManagerRoute.js': [
    'GET /dashboard/summary', 'GET /in-house/summary', 'GET /audit-logs',
    'GET /catalog/:kind', 'POST /catalog/:kind', 'PATCH /catalog/:kind/:id',
    'PATCH /pricing/:id', 'PATCH /reward-rules/:id', 'POST /reward-rules/preview',
    'GET /services/:id/documents', 'POST /services/:id/documents',
    'PATCH /services/:id/documents/:documentId',
  ],
  'app/service/v1/routes/serviceEnquiryRoute.js': [
    'GET /', 'GET /:id', 'PUT /:id/status',
  ],
  'app/service/v1/routes/serviceOrderRoute.js': [
    'GET /admin-orders', 'GET /admin-order-details/:parentOrderId', 'PUT /status/:id',
  ],
  'routes/orderRoutes.js': [
    'GET /service-cancellation-requests', 'GET /service-cancellation-request/:serviceOrderId',
    'POST /approve-service-cancellation/:serviceOrderId', 'POST /reject-service-cancellation/:serviceOrderId',
    'POST /cancel-service/:serviceOrderId',
  ],
  'app/Essential/CleanAndRestoration/routes/adminRoutes.js': [
    'GET /enquiries', 'GET /enquiries/:enquiryId',
    'PATCH /enquiries/:enquiryId/status', 'POST /enquiries/:enquiryId/activities',
  ],
  'routes/auth.js': ['GET /me', 'PUT /profile', 'POST /password/reset', 'POST /login', 'POST /refresh', 'POST /logout'],
};
for (const [file, expected] of Object.entries(contracts)) {
  test(`Service Manager client methods and paths are registered in ${file}`, () => {
    const actual = registeredRoutes(file);
    for (const route of expected) assert.ok(actual.includes(route), `Missing route: ${route}`);
  });
}
