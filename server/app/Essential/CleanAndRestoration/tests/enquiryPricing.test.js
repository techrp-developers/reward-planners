const test = require("node:test");
const assert = require("node:assert/strict");

const enquiryModel = require("../models/enquiryModel");
const pricingModel = require("../models/pricingModel");
const catalogue = require("../models/catalogueModel");
const service = require("../services/enquiryService");
const whatsapp = require("../services/enquiryWhatsApp");

const REF = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const shoe = {
  id: "1", version: 4, provider_id: "1", provider_name: "United Shine", service_code: "SHOE_CLEANING", service_name: "Shoe Cleaning",
  price_role: "BASE", pricing_type: "FIXED", unit: "PAIR", rp_price_mode: "DIRECT", standard_price: "399.00", rp_price: "300.00",
  can_redeem_reward: 1, redemption_type: "percentage", redemption_value: "12.00", max_redemption_amount: null,
  category_id: "1", treatment_code: null, is_default: 1, sort_order: 0,
};

/** Fake connection recording every statement; fail optionally throws on a matching SQL. */
function setup({ ready = true, options = [shoe], failOn = null, balance = 50 } = {}) {
  const statements = [];
  const state = { committed: false, rolledBack: false };
  whatsapp.received = async () => { assert.equal(state.committed, true); };
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { state.committed = true; },
    rollback: async () => { state.rolledBack = true; },
    release: () => {},
    query: async (sql) => { statements.push({ sql }); return [[{ id: String(statements.length) }]]; },
    execute: async (sql, params) => {
      statements.push({ sql, params });
      if (failOn && failOn.test(sql)) throw Object.assign(new Error("boom"), { code: "ER_LOCK_DEADLOCK" });
      if (/FROM essential_clean_restoration_enquiry_photo_uploads/.test(sql)) return [[{ referenceId: REF, storageKey: "external-services/uploads/x.jpg" }]];
      if (/UPDATE essential_clean_restoration_enquiry_photo_uploads/.test(sql)) return [{ affectedRows: 1 }];
      if (/SELECT created_at/.test(sql)) return [[{ createdAt: "2026-12-18 10:00:00" }]];
      return [{ affectedRows: 1 }];
    },
  };
  enquiryModel.db.getConnection = async () => connection;
  Object.assign(pricingModel, {
    schemaReady: async () => ready,
    liveOptions: async () => options,
    liveFee: async () => null,
    walletBalance: async () => balance,
  });
  Object.assign(catalogue, {
    providers: async () => [{ id: "1", name: "United Shine", isAcceptingEnquiries: true }],
    category: async () => ({ id: "1", name: "Sports Shoe" }),
    fields: async () => [],
    matchingProviders: async () => [{ id: "1", name: "United Shine" }],
    serviceTypeName: async () => "Cleaning",
  });
  return { statements, state };
}
const body = (item = {}) => ({
  serviceTypeId: "1", customerName: "Asha", customerMobile: "9876543210", cityArea: "Baner", pincode: "411045", pickupRequired: false,
  items: [{ categoryId: "1", itemName: "Sneakers", quantity: 1, answers: {}, photos: [REF], ...item }],
});

test("24. enquiry with a photo still claims the upload and now stores a pricing snapshot", async () => {
  const { statements, state } = setup();
  const result = await service.create(body(), 7);
  assert.equal(state.committed, true);
  assert.ok(statements.some((s) => /UPDATE essential_clean_restoration_enquiry_photo_uploads SET claimed_item_id/.test(s.sql)), "photo claimed");
  const enquiry = statements.find((s) => /INSERT INTO essential_clean_restoration_enquiries/.test(s.sql));
  assert.match(enquiry.sql, /pricing_summary_snapshot/);
  const summary = JSON.parse(enquiry.params.at(-1));
  assert.deepEqual([summary.rpSubtotal, summary.maxRedemption, summary.applicableCoins, summary.estimatedEmployeePayable, summary.coinsDeducted], [300, 36, 36, 264, false]);
  const item = statements.find((s) => /INSERT INTO essential_clean_restoration_enquiry_items/.test(s.sql));
  const snap = JSON.parse(item.params.at(-1));
  assert.deepEqual([snap.pricingStatus, snap.lines[0].serviceCode, snap.lines[0].pricingVersion], ["PRICED", "SHOE_CLEANING", 4]);
  assert.equal(result.status, "NEW", "status workflow unchanged");
  assert.equal(result.pricing.estimatedEmployeePayable, 264);
});

test("27-28. creating an enquiry never touches the wallet or reward ledger", async () => {
  const { statements } = setup();
  await service.create(body(), 7);
  const writes = statements.filter((s) => /customer_wallet|wallet_reservation|reward|ledger|transaction/i.test(s.sql) && /INSERT|UPDATE|DELETE/i.test(s.sql));
  assert.deepEqual(writes, []);
  const source = require("fs").readFileSync(require.resolve("../models/pricingModel"), "utf8");
  assert.match(source, /SELECT balance FROM customer_wallet WHERE user_id=\?/, "wallet read is a plain SELECT");
  assert.doesNotMatch(source, /UPDATE customer_wallet|INSERT INTO customer_wallet|FOR UPDATE"\s*:\s*""\)\}.*customer_wallet/);
});

test("25. a failure after the snapshot insert rolls the whole enquiry back", async () => {
  const { state } = setup({ failOn: /INSERT INTO essential_clean_restoration_enquiry_photos/ });
  await assert.rejects(service.create(body(), 7), { code: "ER_LOCK_DEADLOCK" });
  assert.equal(state.rolledBack, true);
  assert.equal(state.committed, false);
});

test("staged rollout: before the migration the old INSERTs are used unchanged", async () => {
  const { statements } = setup({ ready: false });
  const result = await service.create(body(), 7);
  assert.doesNotMatch(statements.find((s) => /INSERT INTO essential_clean_restoration_enquiries/.test(s.sql)).sql, /pricing/);
  assert.doesNotMatch(statements.find((s) => /INSERT INTO essential_clean_restoration_enquiry_items/.test(s.sql)).sql, /pricing/);
  assert.equal(result.pricing, null);
});

test("an ambiguous category keeps the enquiry and marks pricing pending", async () => {
  const { statements, state } = setup({ options: [{ ...shoe, is_default: 0 }, { ...shoe, id: "2", service_code: "PREMIUM_SNEAKER_LAUNDRY", is_default: 0 }] });
  await service.create(body(), 7);
  assert.equal(state.committed, true);
  const snap = JSON.parse(statements.find((s) => /INSERT INTO essential_clean_restoration_enquiry_items/.test(s.sql)).params.at(-1));
  assert.equal(snap.pricingStatus, "PENDING_SELECTION");
});

test("an unknown service option is rejected before anything is written", async () => {
  const { statements } = setup();
  await assert.rejects(service.create(body({ serviceCode: "MADE_UP" }), 7), { status: 400 });
  assert.equal(statements.length, 0);
});

test("20-21. detail shows the stored snapshot; old enquiries show 'Price on enquiry'", async () => {
  const stored = { rpSubtotal: 300, estimatedEmployeePayable: 264 };
  enquiryModel.detail = async () => ({ id: "9", status: "NEW", pickupRequired: 0, addressSnapshot: null, pricingSummary: JSON.stringify(stored) });
  enquiryModel.items = async () => [{ id: "1", answers: "{}", pricingSnapshot: JSON.stringify({ lines: [{ rpPrice: 300 }] }) }];
  enquiryModel.photos = async () => [];
  enquiryModel.activities = async () => [];
  pricingModel.liveOptions = async () => { throw new Error("detail must not re-price from the live catalogue"); };
  const detail = await service.detail("9", null);
  assert.deepEqual(detail.pricingSummary, stored);
  assert.equal(detail.items[0].pricingSnapshot.lines[0].rpPrice, 300);

  enquiryModel.detail = async () => ({ id: "8", status: "CLOSED", pickupRequired: 0, addressSnapshot: null });
  enquiryModel.items = async () => [{ id: "2", answers: "{}" }];
  const old = await service.detail("8", 7);
  assert.equal(old.pricingSummary, null);
  assert.equal(old.pricingDisplayText, "Price on enquiry");
  assert.equal(old.items[0].pricingSnapshot, null);
});

test("30. status transitions are unchanged (CLOSED is terminal)", async () => {
  const connection = {
    beginTransaction: async () => {}, rollback: async () => {}, release: () => {}, commit: async () => {},
    execute: async () => [[{ status: "CLOSED", next_follow_up_at: null }]],
  };
  enquiryModel.db.getConnection = async () => connection;
  await assert.rejects(service.status("9", 1, { status: "CONTACTED" }), { status: 409 });
});

test("22. pricing routes are limited to service_manager and admin", async () => {
  const router = require("../routes/adminRoutes");
  const guard = router.stack[1].handle; // [0] authenticateToken, [1] authorizeRoles
  const run = (role) => new Promise((resolve) => {
    const res = { status(code) { this.code = code; return this; }, json() { resolve(this.code); } };
    guard({ user: { role } }, res, () => resolve(200));
  });
  assert.equal(await run("employee"), 403);
  assert.equal(await run("rm"), 403);
  assert.equal(await run("service_manager"), 200);
  assert.ok(router.stack.some((layer) => layer.route?.path === "/pricing/:pricingId" && layer.route.methods.patch));
});
