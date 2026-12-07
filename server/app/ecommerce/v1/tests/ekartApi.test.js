// Every Ekart endpoint we call, checked against the method, path and body in the
// API document. HTTP is faked; nothing leaves the machine.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.EKART_BASE_URL = "https://ekart.test";
process.env.EKART_CLIENT_ID = "client";
process.env.EKART_USERNAME = "user";
process.env.EKART_PASSWORD = "secret";

const calls = [];
let reply = () => ({});
const fakeAxios = async (config) => {
  calls.push(config);
  return { data: reply(config) };
};
fakeAxios.post = async (url, data) => fakeAxios({ method: "post", url, data, auth: true });
fakeAxios.get = async (url) => fakeAxios({ method: "get", url, open: true });
const axiosPath = require.resolve("axios");
require.cache[axiosPath] = { id: axiosPath, filename: axiosPath, loaded: true, exports: fakeAxios };

const ekart = require("../../../../services/Ekart/ekart_service");
const {
  buildEkartReversePayload,
  normalizeEkartTracking,
  verifyEkartWebhookSignature,
} = require("../../../../services/Ekart/ekart_policy");

const context = {
  vendorId: 7,
  orderNumber: "ORD-1-V7-R3",
  order: { contact_name: "Asha", address1: "12 Road", address2: "", city: "Pune", state_name: "Maharashtra", zipcode: "411048", contact_phone: "9876543210" },
  shipment: { weight: 500, length: 10, breadth: 8, height: 4 },
  vendorAddress: { company_name: "Acme", gstin: "27ABCDE1234F1Z5", primary_contact: "9123456780", line1: "Unit 4", city: "Delhi", pincode: "110046", state_name: "Delhi" },
  invoice: { invoice_number: "INV-1-7", invoice_date: "2026-10-31 10:00:00" },
  items: [{ quantity: 1, final_price: "399.00", product_name: "Mug", sku: "MUG-1" }],
};

async function lastCall(run, response = {}) {
  reply = (config) => (config.auth ? { access_token: "token", expires_in: 3600 } : response);
  const result = await run();
  return { result, call: calls.at(-1) };
}

const expectCall = (call, method, path) => {
  assert.equal(call.method, method);
  assert.equal(call.url, `https://ekart.test${path}`);
  assert.equal(call.headers.Authorization, "Bearer token");
};

test("reverse pickup is sent as a Pickup shipment with the reason", () => {
  const payload = buildEkartReversePayload(context, "SURFACE", { reason: "Broken handle" });
  assert.equal(payload.payment_mode, "Pickup");
  assert.equal(payload.return_reason, "Broken handle");
  assert.equal(payload.drop_location.pin, 411048);
  assert.equal(payload.pickup_location.pin, 110046);
  assert.equal(payload.cod_amount, 0);
  assert.equal(payload.qc_details, undefined);

  const checked = buildEkartReversePayload(context, "SURFACE", { reason: "x", qcEnabled: true });
  assert.equal(checked.qc_details.qc_shipment, true);
  assert.equal(checked.qc_details.product_name, "Mug");
});

test("labels are downloaded as a PDF buffer", async () => {
  const { result, call } = await lastCall(() => ekart.downloadLabels(["A1", "A2"]), "%PDF");
  expectCall(call, "post", "/api/v1/package/label");
  assert.deepEqual(call.data, { ids: ["A1", "A2"] });
  assert.equal(call.params.json_only, false);
  assert.equal(call.responseType, "arraybuffer");
  assert.ok(Buffer.isBuffer(result));
});

test("manifest, dispatch date and e-way bill follow the document", async () => {
  let { call } = await lastCall(() => ekart.generateManifest(["A1"]), { manifestNumber: 1 });
  expectCall(call, "post", "/data/v2/generate/manifest");

  ({ call } = await lastCall(() => ekart.setDispatchDate(["A1"], "2026-12-05"), { data: [{ status: true }] }));
  expectCall(call, "post", "/data/shipment/dispatch-date");
  assert.deepEqual(call.data, { ids: ["A1"], dispatchDate: "2026-12-05" });

  ({ call } = await lastCall(() => ekart.updateEwbn("A1", "412345678901"), { status: true }));
  expectCall(call, "post", "/data/shipment/ewbn");
  assert.deepEqual(call.data, { id: "A1", ewbn: "412345678901" });
});

test("a refused acknowledgement is an error, not a success", async () => {
  reply = (config) => (config.auth ? { access_token: "token", expires_in: 3600 } : { data: [{ status: true }, { status: false, remark: "Already dispatched" }] });
  await assert.rejects(ekart.setDispatchDate(["A1", "A2"], "2026-12-05"), { message: "Already dispatched" });
});

test("serviceability, tracking, estimate, address and webhook endpoints", async () => {
  const cases = [
    [() => ekart.checkPincode("411048"), "get", "/api/v2/serviceability/411048"],
    [() => ekart.getBulkServiceability("LARGE"), "get", "/data/serviceability/bulk/LARGE"],
    [() => ekart.getDetailedTracking("A1"), "get", "/data/v1/elite/track/A1"],
    [() => ekart.getEstimate({ pickupPincode: "110046", dropPincode: "411048", weight: 500, length: 1, width: 1, height: 1 }), "post", "/data/pricing/estimate"],
    [() => ekart.listAddresses(), "get", "/api/v2/addresses"],
    [() => ekart.listWebhooks(), "get", "/api/v2/webhook"],
    [() => ekart.addWebhook({ url: "https://x" }), "post", "/api/v2/webhook"],
    [() => ekart.updateWebhook("w1", { active: false }), "put", "/api/v2/webhook/w1"],
  ];
  for (const [run, method, path] of cases) {
    const { call } = await lastCall(run);
    expectCall(call, method, path);
  }
});

test("lost, damaged and failed-return parcels are flagged for a person", () => {
  for (const status of ["Lost", "Damaged", "Not Serviceable", "RTO Failed"]) {
    assert.equal(normalizeEkartTracking({ track: { status } }).data.exception, status);
  }
  assert.equal(normalizeEkartTracking({ track: { status: "In Transit" } }).data.exception, null);
});

test("webhook bodies must carry a valid HMAC", () => {
  const body = Buffer.from('{"id":"A1"}');
  const sign = (secret, encoding) => crypto.createHmac("sha256", secret).update(body).digest(encoding);

  assert.equal(verifyEkartWebhookSignature(body, { "x-sig": sign("s3cret", "hex") }, "s3cret"), true);
  assert.equal(verifyEkartWebhookSignature(body, { "x-sig": `sha256=${sign("s3cret", "hex")}` }, "s3cret"), true);
  assert.equal(verifyEkartWebhookSignature(body, { other: sign("s3cret", "base64") }, "s3cret"), true);
  assert.equal(verifyEkartWebhookSignature(body, { "x-sig": sign("wrong", "hex") }, "s3cret"), false);
  assert.equal(verifyEkartWebhookSignature(Buffer.from('{"id":"A2"}'), { "x-sig": sign("s3cret", "hex") }, "s3cret"), false);
  assert.equal(verifyEkartWebhookSignature(body, {}, "s3cret"), false);
  assert.equal(verifyEkartWebhookSignature(body, { "x-sig": sign("", "hex") }, ""), false);
});
