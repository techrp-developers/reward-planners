# Service booking, cart and checkout journey — integration guide

For: React Native developers wiring the new Booking Details, Review & Pay and Upload Documents screens, and the backend/DevOps engineer deploying migration `20261203_01`.

All examples below are **real responses** captured from the local server by `npm run test:service-booking:db` with `SERVICE_BOOKING_CAPTURE=<file>`. Names, mobiles and e-mails are test data (`example.invalid`). IDs and UUIDs will differ in your environment.

Base path: `/v1` locally, `/api/crm/v1` in production. Every customer endpoint needs the customer `Authorization: Bearer <token>`.

---

## 1. Journeys

| Journey | Screens | API calls |
|---|---|---|
| **Single service** | Service Details → *Book Now* → **Booking Details** → **Review & Pay** → Razorpay → **Booking Successful** → **Upload Documents** → Document Submission Success → Track Service | `GET /service-booking/form` → `POST /service-booking/details` → `GET /service-checkout/buy-now-preview?…&booking_ref=` → `POST /service-checkout/buy-now` → `POST /service-orders/create-order` → Razorpay SDK → `POST /service-orders/verify-payment` → `GET /service-order-documents/parent-documents/:id` → `POST /service-orders/submit-documents/:id` |
| **Multiple services (cart)** | Cart → *Continue Booking* → **Booking Details** for each item → Review & Pay → … | `GET /service-booking/summary?source=cart` → for each item `GET /service-booking/form` + `POST /service-booking/details` (`source: "cart"`) → `GET /service-checkout/checkout-preview` → `POST /service-checkout/cart` → payment as above |
| **Custom bundle** | Bundle → select services → Booking Details for each selected service → Review & Pay → … | `POST /service-booking/details` (`source: "bundle"`) per item → `GET /service-checkout/buy-now-bundle-preview?…&booking_refs=a,b` → `POST /service-checkout/buy-now-bundle` |
| **Enquiry-only service** | Unchanged: Enquire Now form, no payment | Existing `/service-enquiry` APIs. Booking endpoints refuse these services with `409 SERVICE_ENQUIRY_ONLY`. |

Nothing in this guide replaces an existing endpoint. Cart, previews, place order, Razorpay, verify-payment and the document upload endpoints keep their current request formats. The booking fields described here are **additions**.

---

## 2. Booking Details

### 2.1 Load the form — `GET /service-booking/form?service_id=&variant_id=`

Returns the fields to render for this variant, the applicant options, prefill values for **this customer only**, and a preview of the documents that will be requested after payment.

```json
{
  "success": true,
  "data": {
    "service_id": 1, "variant_id": 14,
    "service_name": "PAN Card Services", "variant_title": "New PAN Card",
    "form_version": 1,
    "settings": { "address_requirement": "billing", "allow_someone_else": true },
    "applicant": {
      "options": ["self", "someone_else"],
      "relationships": ["spouse", "parent", "child", "sibling", "relative", "friend", "colleague", "other"],
      "self": { "name": "Booking Test Customer", "mobile": "9999912345", "email": "booking-test-…@example.invalid" }
    },
    "fields": [
      { "key": "income_source", "label": "Main income source", "input_type": "radio",
        "options": [{ "value": "salary", "label": "Salary" }, { "value": "business", "label": "Business" }],
        "is_required": true, "visible_when": null, "required_when": null, "validation": {},
        "placeholder": null, "help_text": null, "prefill": null, "sort_order": 0 },
      { "key": "employer_name", "label": "Employer name", "input_type": "text", "is_required": true,
        "visible_when": { "field": "income_source", "op": "equals", "value": "salary" }, "…": "…" },
      { "key": "gstin", "label": "GSTIN", "input_type": "text", "validation": { "format": "gstin" },
        "required_when": { "field": "income_source", "op": "equals", "value": "business" }, "…": "…" },
      { "key": "contact_email", "label": "Contact e-mail", "input_type": "email", "prefill": "email", "…": "…" }
    ],
    "prefill": { "contact_email": "booking-test-…@example.invalid" },
    "documents_preview": [
      { "document_key": "aadhaar_card", "document_name": "Aadhaar Card", "requirement": "mandatory", "…": "…" },
      { "document_key": "bank_statement", "document_name": "Bank Statement", "requirement": "optional", "…": "…" },
      { "document_key": "bt_form16", "document_name": "Test Form 16", "requirement": "conditional", "condition_note": null }
    ]
  }
}
```

If a service has no published booking form, `fields` is `[]` and `form_version` is `null`. You still show the Booking Details screen with only the applicant section.

**Rendering rules (the server applies the same rules again):**

- `input_type`: `text | number | email | mobile | date | dropdown | radio | checkbox | textarea`. A `checkbox` with no `options` is a single yes/no tick box (value `true`/`false`). With `options` it is multi-select (value: an array of option values).
- `visible_when` / `required_when`: `{ field, op, value }` with `op` one of `equals | not_equals | in | not_in | filled | empty`. Evaluate them against the current answers. Hide a field whose `visible_when` does not match; the server drops answers to hidden fields. A field is mandatory if `is_required` is true, or if `required_when` matches.
- `validation`: `min`/`max` (number), `min_length`/`max_length` (text), `format` (`pincode | pan | gstin | vehicle_number`; the server upper-cases and strips spaces), `min_date`/`max_date` (`YYYY-MM-DD` or `"today"`, IST).
- Applicant: **Myself** uses the account's name, mobile and e-mail. Show them read-only; the server ignores edits to them. **Someone else** needs `name`, a 10-digit Indian `mobile` and a `relationship` from the list; `email` is optional. Hide *Someone else* when it is not in `applicant.options`. The signed-in customer always remains the order owner. Family-member profiles do not exist in the app yet, so there is no family picker.

### 2.2 Save — `POST /service-booking/details` (create) · `PUT /service-booking/details/:booking_ref` (edit)

Saving never creates an order. Incomplete or invalid details are still saved, with `status: "invalid"` and per-field `errors`, so the customer can come back later. Drafts expire after `SERVICE_BOOKING_DRAFT_HOURS` (default 24). Each save extends the expiry.

| `source` | Required identifiers |
|---|---|
| `buy_now` | `service_id`, `variant_id` |
| `cart` | `service_id`, `variant_id`, `cart_item_id` (must be in the customer's cart). Saving again for the same `cart_item_id` updates the existing draft. |
| `bundle` | `service_id`, `variant_id`, `bundle_id`, `bundle_item_id` |

Request with a missing conditional field:

```json
{ "source": "buy_now", "service_id": 1, "variant_id": 14, "applicant_type": "self", "answers": { "income_source": "salary" } }
```

```json
{
  "success": true,
  "data": {
    "booking_ref": "6bde037a-ad26-4a8b-94ad-85e48e0add60",
    "source": "buy_now", "service_id": 1, "variant_id": 14,
    "cart_item_id": null, "bundle_id": null, "bundle_item_id": null,
    "status": "invalid",
    "errors": { "employer_name": "Employer name is required." },
    "applicant": { "applicant_type": "self", "name": "Booking Test Customer", "mobile": "9999912345", "email": "booking-test-…@example.invalid", "relationship": null },
    "answers": { "income_source": "salary" },
    "expires_at": "2026-12-04 11:27:11",
    "form_version": 1
  }
}
```

Edit (going back from Review & Pay), booking for someone else — `PUT /service-booking/details/6bde037a-…`:

```json
{ "source": "buy_now", "service_id": 1, "variant_id": 14, "applicant_type": "someone_else",
  "applicant": { "name": "Applicant Person", "mobile": "9876500001", "relationship": "parent" },
  "answers": { "income_source": "salary", "employer_name": "Acme Ltd" } }
```

```json
{
  "success": true,
  "data": {
    "booking_ref": "6bde037a-ad26-4a8b-94ad-85e48e0add60",
    "status": "complete", "errors": {},
    "applicant": { "applicant_type": "someone_else", "name": "Applicant Person", "mobile": "9876500001", "email": null, "relationship": "parent" },
    "answers": { "income_source": "salary", "employer_name": "Acme Ltd" },
    "expires_at": "2026-12-04 11:27:11", "form_version": 1, "…": "…"
  }
}
```

Error keys: field keys (`employer_name`), `applicant.name`, `applicant.mobile`, `applicant.email`, `applicant.relationship`, `applicant_type`, plus `variant_id` / `service` from revalidation.

Other endpoints:

- `GET /service-booking/details/:ref` — reload a draft (full values; owner only).
- `DELETE /service-booking/details/:ref`.
- `POST /service-booking/details/:ref/validate` — recheck against the **current** published form, variant and availability. Returns `{ booking_ref, valid, status, errors, code, form_version }`.
- `GET /service-booking/summary?source=cart` or `?booking_refs=a,b` — the status of every line (`missing | complete | invalid`), with masked applicant data. Use it to drive the Booking Details stepper.

Refusals: `404` if the service or variant is not live or the cart/bundle item is not the customer's; `409 SERVICE_ENQUIRY_ONLY` if the service is enquiry-only; `409 BOOKING_VARIANT_CHANGED` if the cart item's variant no longer matches.

---

## 3. Review & Pay

Use the existing preview endpoints and pass the booking reference(s):

- `GET /service-checkout/buy-now-preview?service_id=&variant_id=&booking_ref=`
- `GET /service-checkout/checkout-preview` (cart drafts are found by `cart_item_id`; no reference needed)
- `GET /service-checkout/buy-now-bundle-preview?bundle_id=&selected_items=&booking_refs=a,b`

Every preview now also returns `data.booking` alongside the existing `summary`. The fields `item_total, discount, reward_discount, total, earn_coins, max_redeem_coins, wallet_balance, redeem_coins, final_payable_amount, tax_breakdown, has_additional_fees, additional_fee_notices` are unchanged.

```json
"booking": {
  "available": true, "enforced": false, "ready": true,
  "required_address_type": "billing",
  "items": [
    { "key": "variant:14", "service_id": 1, "variant_id": 14, "cart_item_id": null, "bundle_item_id": null,
      "service_name": "PAN Card Services", "form_version": 1, "has_form_fields": true,
      "status": "complete", "booking_ref": "6bde037a-ad26-4a8b-94ad-85e48e0add60",
      "applicant": { "applicant_type": "someone_else", "name": "Applicant Person", "mobile": "••••••0001", "email": null, "relationship": "parent" },
      "errors": {}, "code": null }
  ]
}
```

- Show the applicant summary from `booking.items[].applicant`. It is masked on purpose.
- `required_address_type`: `billing` (default) or `service_location`, when at least one service needs a visit, inspection or delivery address. Label the address picker accordingly. The existing `address_id` is still sent.
- Disable **Pay** when `booking.ready` is false. Send the customer back to the item whose `status` is `missing`/`invalid`. When `code` is `BOOKING_VARIANT_CHANGED`, ask them to review that item's details again.
- At-actual fees and rewards: use the existing `summary.additional_fee_notices`, `earn_coins` and `redeem_coins`.
- **CHANGED (2026-12-04)** — wallet capabilities: every preview's `summary` now carries `wallet_capabilities {settlement_enabled, redemption_enabled, earning_enabled, unavailable_reason, available_coins, max_redeem_coins, applied_redeem_coins, earn_coins}`. While service settlement is disabled (current state) the preview applies **no** coins (`redeem_coins: 0`, `redemption_refused_reason` set), and `earn_coins` / `max_redeem_coins` are 0; the configured values move to `configured_earn_coins` / `configured_max_redeem_coins`. Hide the coin slider when `redemption_enabled` is false. Real example: [service-module-api-integration.md §3](service-module-api-integration.md#3-checkout-previews--wallet-capabilities-cart-checkout-preview-buy-now-bundle).
- **CHANGED** — a legacy variant with no price (₹0.00) is now refused like enquiry-only (`409 SERVICE_ENQUIRY_ONLY`) instead of being quoted at ₹0.

---

## 4. Place Order

The existing calls (`POST /service-checkout/buy-now`, `/cart`, `/buy-now-bundle`) accept two new optional body fields:

- `booking_ref` (one) or `booking_refs` (array or comma-separated). For cart checkout these are optional; cart drafts are matched by item.
- `expected_payable`: the `final_payable_amount` the customer accepted on Review & Pay. Always send it. The bundle checkout now enforces it too.

At Place Order the server revalidates prices, offers, coins, availability and every booking detail. It then writes an **immutable booking snapshot** per order (applicant, answers, form version, and the document requirements in force at that moment), consumes the drafts, and clears the cart (cart path only).

Success (unchanged shape):

```json
{ "success": true, "message": "Order created successfully",
  "data": { "orders": [{ "id": 153, "order_ref": "SP-ORD-1153", "reward_coins_earned": 50, "reward_coins_used": 0,
                         "pricing": { "final_payable_amount": "250.00", "gst_amount": null, "pricing_mode": "legacy" } }],
            "parent_order_id": "efa4e94c-7abe-411c-8585-982f8bf35976", "final_payable_amount": 250,
            "rewards": { "earn_coins": 50, "redeem_coins": 0, "wallet_balance_after": 500 } } }
```

Errors. No order is created for any of these, and the cart and drafts are kept:

| Status / code | Meaning | App action |
|---|---|---|
| `409 BOOKING_DETAILS_INVALID` | A booking detail fails current validation. `data.items[]` lists the items and their `errors`. | Reopen Booking Details for those items. |
| `409 BOOKING_DETAILS_REQUIRED` | Only when `SERVICE_BOOKING_REQUIRED=true`: an item has no details. | Same. |
| `409 SERVICE_PRICE_CHANGED` | The payable amount changed. `data.payable` holds the new amount. | Show the new total, ask the customer to accept, and resend with the new `expected_payable`. |
| `409 SERVICE_ENQUIRY_ONLY` | The service became enquiry-only. | Remove it and offer the enquiry. |
| `503 SERVICE_SETTLEMENT_DISABLED` | Coin redemption at Place Order is turned off on this server (existing `SERVICE_WALLET_SETTLEMENT_ENABLED` gate). Now checked first, before pricing. | Retry with `redeem_coins: 0` after the customer confirms the new total. |
| `503 RAZORPAY_LIVE_BLOCKED` | (create-order) live Razorpay keys on a non-production server. | Show the message; the order stays unpaid. |

Real examples:

```json
{ "success": false, "code": "BOOKING_DETAILS_INVALID", "message": "Some booking details need attention. Review them before paying.",
  "data": { "items": [ { "key": "variant:14", "service_id": 1, "variant_id": 14, "cart_item_id": null, "bundle_item_id": null,
    "service_name": "PAN Card Services", "booking_ref": "6bde037a-…", "status": "invalid",
    "errors": { "employer_name": "Employer name is required." } } ] } }
```

```json
{ "success": false, "code": "SERVICE_PRICE_CHANGED",
  "message": "The payable amount changed to ₹250.00. Review the updated price and confirm to continue.", "data": { "payable": 250 } }
```

---

## 5. Payment

The Razorpay flow is unchanged: `POST /service-orders/create-order` → Razorpay SDK → `POST /service-orders/verify-payment`. The server verifies the HMAC signature. A webhook also finalizes payment, so treat the SDK callback as a hint only, and if verification is interrupted, poll `GET /service-orders/payment-status/:parentOrderId`. A repeated verify is idempotent: the order is finalized, notified and charged once.

Pending (`payment-status`):

```json
{ "success": true, "payment_status": "pending", "parent_order_id": "efa4e94c-…", "order_id": 153 }
```

Failed signature (`verify-payment`): `400 { "success": false, "message": "Payment verification failed" }`. The order stays `pending_payment`.

Verified. The response now also says what to show next:

```json
{
  "success": true, "message": "Payment successful",
  "data": {
    "redirect_to": "/service-order-documents/parent-documents/efa4e94c-7abe-411c-8585-982f8bf35976",
    "parent_order_id": "efa4e94c-7abe-411c-8585-982f8bf35976",
    "booking_references": ["SP-ORD-1153"],
    "status": "documents_pending",
    "next_action": "upload_documents",
    "documents_required": 5,
    "documents_optional": 1
  }
}
```

| `next_action` | Order status | Booking Successful screen |
|---|---|---|
| `upload_documents` | `documents_pending` | Primary button **Upload Documents**, secondary **Upload later**. |
| `upload_optional_documents_or_track` | `payment_done` | **Track Service**, with an optional *Add documents*. |
| `track_service` | `payment_done` | **Track Service**. |

`payment_done` is new for orders placed after this release that need no mandatory documents. Managers can move these straight to In Progress. Existing orders keep their current statuses.

### 5.1 Payment behaviour verified by tests (2026-12-04)

`npm run test:service-payments:db` (local DB, no Razorpay API call; callbacks are **simulated** with signatures computed locally from the test secret — not a real Razorpay test-mode transaction, because the configured test key id is not a valid `rzp_test_` key):

| Case | Result |
|---|---|
| App retry of create-order | returns the same open Razorpay order; no second order is created |
| Customer cancels the Razorpay sheet / payment pending | order stays `pending_payment`, `payment-status` = pending, retry possible |
| Failed (bad) signature | `400`, nothing changes, Razorpay row stays `created` |
| Verification interrupted mid-transaction | full rollback; the retry finalises once |
| Duplicate / concurrent callbacks (app + webhook-style) | exactly one finalisation and one `payment_verified` event |
| Invoice | total equals the saved order amount |
| Zero-payable (isolated config) | settled once, no Razorpay order, no payment id, coins consumed once, ₹0 invoice |

Wallet on a failed payment attempt: the `payment.failed` webhook now only marks the attempt failed (`payment_status=failed`); it **no longer releases reserved coins**, because the same Razorpay order stays payable and a retry would otherwise capture the discounted amount without coins (verified by `test:service-payments:db`). Coins are released only when the order is cancelled. With settlement disabled no coins are reserved at all.

**Unpaid orders (updated 2026-12-05).** A new service-only job (`serviceUnpaidExpiryCron`, every 5 minutes) closes abandoned unpaid orders — but only when `SERVICE_UNPAID_EXPIRY_ENABLED=true` with an approved `SERVICE_UNPAID_EXPIRY_MINUTES` and `SERVICE_UNPAID_EXPIRY_FROM` (orders placed earlier are never closed automatically). It is **off** today. Each closure is recorded in `service_payment_closures` and runs: claim → Razorpay reconciliation → (captured payment → confirm as paid) / (authorized, recent attempt or provider unreachable → stay open, retry, then manual review) / (nothing payable → cancel items and return reserved coins exactly once). Orders are never deleted. While closing or after closure, create-order returns `409 SERVICE_PAYMENT_CLOSED` / `SERVICE_ORDER_EXPIRED`. A payment arriving after closure is accepted and the order reopened when the coins can be reserved again; otherwise it is held for review (`409 SERVICE_LATE_PAYMENT_REVIEW` on verify) — the payment is recorded, never lost. Managers use **Service Manager → Unpaid Orders** (check Razorpay, close with a reason). Verified by `npm run test:service-payment-closure:db` (12 cases, including concurrent close + callback).

### 5.2 Zero-payable orders (disabled)

`POST /service-orders/settle-zero-payable { parent_order_id }` confirms an order whose payable is exactly ₹0.00 without Razorpay. It is off (`SERVICE_ZERO_PAYABLE_ENABLED=false`) and also requires wallet settlement. Contract and error codes: [service-module-api-integration.md §8](service-module-api-integration.md#8-zero-payable-settlement--post-service-orderssettle-zero-payable-new-disabled).

---

## 6. Upload Documents

The existing endpoints, with additive fields:

`GET /service-order-documents/parent-documents/:parentOrderId` (owner only; any other customer gets 404)

```json
{
  "success": true,
  "data": {
    "parent_order_id": "efa4e94c-…",
    "can_submit": false,
    "outstanding_mandatory": ["aadhaar_card", "form16_income_proof", "pan_card", "bt_form16", "bt_pan"],
    "documents": [
      { "document_key": "aadhaar_card", "document_name": "Aadhaar Card", "is_mandatory": true, "is_expirable": false,
        "uploaded": false, "expiry_date": null, "document_number": null, "file_url": null,
        "requirement": "mandatory", "instructions": null, "condition_note": null,
        "requires_document_number": false, "number_label": null,
        "for_services": ["PAN Card Services"], "verification_status": null, "rejection_reason": null }
    ]
  }
}
```

- Requirements come from the order's frozen snapshot. A conditional document appears only if the customer's answers triggered it, and later Service Master edits never change an existing order's list. Orders placed before this release use the live list, as before.
- `verification_status`: `pending | verified | rejected`. For `rejected`, show `rejection_reason` and ask the customer to upload again. A rejected mandatory document counts as missing.
- `requires_document_number`: show an input labelled `number_label`. `is_expirable`: ask for an expiry date.

`POST /service-orders/submit-documents/:parentOrderId` (multipart; the field name is the `document_key`):

- Extra body fields: `document_number_<key>`, `expiry_date_<key>` (`YYYY-MM-DD`, not in the past).
- **Upload later / partial save**: send `partial=true` with any subset. Files are saved and the order stays `documents_pending`:

```json
{ "success": true, "message": "Documents saved. Upload the remaining required documents to start your service.",
  "data": { "status": "documents_pending", "saved_documents": ["bt_form16"],
            "missing_documents": [ { "document_key": "aadhaar_card", "document_name": "Aadhaar Card" },
                                   { "document_key": "bt_pan", "document_name": "Test PAN copy" } ] } }
```

- Missing document number: `400 { "success": false, "message": "Enter the PAN number.", "document_key": "bt_pan" }`
- Final submission (all mandatory present):

```json
{ "success": true, "message": "Documents submitted successfully",
  "data": { "status": "documents_uploaded", "saved_documents": ["aadhaar_card", "form16_income_proof", "pan_card", "bt_pan"] } }
```

Without `partial=true` the endpoint behaves as before: it returns `400 "<Document> is required"` if a mandatory document is missing.

---

## 7. Notifications (customer)

| Event | `type` | When |
|---|---|---|
| Booking confirmed / payment successful | `service_order_paid` | Once per order, after server verification. The message says whether documents are needed. |
| Documents received | `service_documents_submitted` | After a submission that changed something. |
| Additional documents required | `service_documents_required` | A manager rejected a document; the message includes the reason. |
| In progress / completed | `service_order_in_progress` / `service_order_completed` | Once per order and status (stable idempotency key). |

All notifications go through `notifyUser`, so the customer's notification preferences and delivery policy apply. `reference_id` is the `parent_order_id`.

---

## 8. Service Manager dashboard

- **Service Master → service → Booking form** tab: fields (label, stable key, placeholder, input type, options, mandatory, conditional visibility and requirement, order, help text, profile prefill, active, variant overrides), plus address requirement and the *Someone else* toggle. Changes are saved as a draft and published with a reason; version history can restore a version as a new draft. Passwords, OTPs, PINs and card details are refused. Identity or bank data is allowed with a warning. The **Post-payment documents** panel sets requirement, variant scope, the conditional rule on an answer, instructions and the document-number requirement.
- **Order view** (`/v1/service-orders/admin-order-details/:id`, new `data.booking`): applicant and answers per service, document verification (verify / reject with a reason), assignment, internal notes and a timeline.
- Manager APIs, behind the existing admin/vendor_manager/service_manager guards and the In-House scope:
  - `POST /service-orders/admin-orders/:parentOrderId/documents/:documentKey/verify` with `{ "decision": "verified" | "rejected", "reason" }`
  - `POST /service-orders/admin-orders/:parentOrderId/notes` with `{ "note" }`
  - `PUT /service-orders/admin-orders/item/:id/assignee` with `{ "user_id" | null }`
  - `GET /service-orders/admin-orders/assignable-staff`
  - Booking form: `GET|PUT|POST /service-manager/master/services/:id/booking-form[/draft|/publish|/discard|/versions|/versions/:versionId/restore]`, and `PATCH /service-manager/master/documents/:id/booking-rules`.

---

## 9. Mobile handoff checklist

1. **Book Now / Continue Booking** opens Booking Details. Load `GET /service-booking/form` for each line (cart: each `cart_item_id`; bundle: each selected `bundle_item_id`).
2. Render the fields with the visibility and requirement rules in §2.1. Prefill from `prefill` and `applicant.self`.
3. Save with `POST` the first time and `PUT /details/:booking_ref` on every later edit. Keep the `booking_ref` per line. Show `errors` inline.
4. On Review & Pay, call the preview with the reference(s). Show `booking.items[].applicant`, the address label from `required_address_type`, and the existing price breakdown. Block Pay until `booking.ready`.
5. Place Order with `booking_ref(s)` and `expected_payable`. Handle the codes in §4.
6. After verify-payment, route by `next_action`, and show `booking_references` on Booking Successful.
7. Upload Documents: show `requirement`, `instructions`, `number_label`, expiry, and `verification_status` / `rejection_reason`. Support **Upload later** (`partial=true`) and resume from the order screen when the status is `documents_pending`.
8. Keep the enquiry flow for `pricing_mode = enquiry_only` exactly as today.
9. Release order: ship the app, and only then turn on `SERVICE_BOOKING_REQUIRED=true` (§10). Older app versions keep working while it is `false`.
10. (2026-12-04) Pricing, wallet, support, trust and document-preview changes: follow the checklist in [service-module-api-integration.md §11](service-module-api-integration.md#11-mobile-handoff-checklist).

---

## 10. Deployment

Prerequisites: Service Master migration (`20261201_01`) and Service Home migration applied.

1. Back up first: `mysqldump --single-transaction <db> service_documents parent_order_documents service_orders > pre-20261203.sql`.
2. Deploy the server code. Until the migration runs, every booking feature reports itself unavailable and existing behaviour is unchanged.
3. Review, then apply `server/migrations/20261203_01_service_booking.sql`. Locally: `npm run migrate:service-booking` (preview) then `npm run migrate:service-booking -- --apply`. The migration is additive only:
   - New tables `service_booking_form_versions`, `service_booking_drafts`, `service_order_booking_details` and `service_order_events`.
   - New nullable or defaulted columns on `service_documents`, `parent_order_documents` (`verification_status`, default `pending`) and `service_orders` (`assigned_to`).
4. Set the environment: `SERVICE_BOOKING_REQUIRED=false`, `SERVICE_BOOKING_DRAFT_HOURS=24`.
5. Restart PM2 workers (the schema check is cached per process).
6. Deploy the dashboard. Build and publish booking forms per service as content is ready. Services without a published form ask only for applicant details.
7. After the mobile release reaches users: `SERVICE_BOOKING_REQUIRED=true` and restart.

Verification: `npm test`, `npm run test:service-booking`, `npm run test:service-manager`, `npm run test:service-master`, `npm run test:service-home`; on a non-production database, `SERVICE_BOOKING_DB_TEST=true npm run test:service-booking:db` (needs `RAZORPAY_TEST_API_KEY` and `RAZORPAY_TEST_SECRET_KEY`; makes no Razorpay API call).

### 10.1 Service readiness release (2026-12-04)

1. Back up: `mysqldump --single-transaction <db> service_documents service_document_versions service_support_contacts service_trust_claims > pre-20261204.sql`.
2. Apply the additive migrations `server/migrations/20261204_01_*.sql` and `20261204_02_service_document_approval.sql` (locally: `npm run migrate:service-readiness` to preview, then `npm run migrate:service-readiness -- --apply`; staging/production: run the two reviewed SQL files in order through the release process). They add document versioning/approval, `is_active` on documents, support contacts and trust claims.
3. Environment: keep `SERVICE_WALLET_SETTLEMENT_ENABLED=false`, `SERVICE_ZERO_PAYABLE_ENABLED=false`; production must use live keys with `NODE_ENV=production`; every other environment must use real `rzp_test_` keys (`RAZORPAY_ALLOW_LIVE_OUTSIDE_PRODUCTION` unset).
4. Restart PM2 (schema checks are cached per process). Deploy the dashboard.
5. Staged document drafts (services 1–9, 13, 14, 16, 25) are **not** live; each needs submit → approval → publish in Service Master → Documents.

Rollback: redeploy the previous build; the new tables/columns are ignored by old code. Documents retired by a publication keep `is_active=0` rows; to restore, roll back in the Documents tab (creates a draft) and publish, or with the old build set `is_active=1`. Never delete `service_document_versions` — it holds the before/after history.

### 10.2 Approved MRP and unpaid-order closure release (2026-12-05)

1. Apply `server/migrations/20261205_01_service_pricing_mrp_payment_closure.sql` (additive: `service_variants.approved_mrp`, `mrp_approved_by`, `mrp_approved_at`, `price_includes_gst`; new table `service_payment_closures`). Locally: `npm run migrate:service-readiness -- --apply`. Then the independent index cleanups `20261205_02_service_duplicate_indexes.js` and `20261205_03_service_prefix_indexes.sql` (idempotent; each file states its own rollback).
2. Deploy the server, restart PM2, deploy the dashboard. The expiry job is registered but does nothing until `SERVICE_UNPAID_EXPIRY_ENABLED=true` **and** approved `SERVICE_UNPAID_EXPIRY_MINUTES` / `SERVICE_UNPAID_EXPIRY_FROM` are set.
3. Rollback: redeploy the previous build; the new columns and table are ignored. Do not drop `service_payment_closures` — it is the closure history.

## 11. Rollback

- **Behaviour only**: set `SERVICE_BOOKING_REQUIRED=false`. Customers can pay without booking details; invalid details are still refused.
- **Code**: redeploy the previous build. The new tables and columns are ignored by the old code, and old orders are unaffected. Orders placed in the meantime keep their snapshots. Their `payment_done` status (orders with no mandatory documents) is shown as a status by the old dashboard; managers can move it on after redeploying, or run `UPDATE service_orders SET status='documents_uploaded' WHERE status='payment_done'` to fit the old workflow.
- **Schema**: not normally needed. If required, drop the four new tables and the added columns only after exporting `service_order_booking_details` and `service_order_events`, because they hold the order-time booking records. Never delete enquiry data or historical orders.

## 12. Privacy and limits

- Applicant data and answers are returned only to the owning customer (in full on their own draft, masked on Review & Pay) and to authorised managers in the order view. They are never written to audit logs, order events, notifications or application logs; route errors log only codes.
- Prices do not depend on booking answers (the pricing engine prices by variant). A variant change triggers revalidation of the booking details.
- Family-member profiles are not available in the app, so applicants are *Myself* or *Someone else*.
- Coin redemption at Place Order stays behind the existing `SERVICE_WALLET_SETTLEMENT_ENABLED` gate.
