# Service module — API contract for mobile (pricing, documents, support, wallet, payment)

Audience: mobile app developers and backend reviewers. Status: implemented on branch
`sahil-code`, **not deployed**. Local base path `/v1`; production `/api/crm/v1`.
All examples below are real local responses (2026-12-04) with personal data, wallet
balances and credentials redacted.

Legend used in tables: **NEW** = field/endpoint added, **CHANGED** = value semantics changed,
**LEGACY** = kept only for installed apps (do not use in new code), **REQUIRED (mobile)** = the
app must use it for correct behaviour.

Related guides: [service-booking-flow-integration.md](service-booking-flow-integration.md)
(booking, checkout, payment, documents) and
[service-home-mobile-integration.md](service-home-mobile-integration.md) (Home layout).

---

## 1. One pricing object everywhere — `customer_pricing` (contract `customer_pricing.v1`)

Every catalogue response that shows a price now carries the same object, built by the same
engine checkout uses (published variant configuration + the live campaign/CMS offer +
GST/fees + wallet capability). The same variant, offer, quantity and redemption give the same
amount on Home, Home sections, category, details, related, top picks, value-added, campaigns,
cart, checkout preview and buy-now preview.

| Endpoint | Where the object is |
|---|---|
| `GET /service/home`, `GET /service/home/sections/:sectionKey` | each service/variant item: `customer_pricing` (resolver-built) |
| `GET /service/by-category/:categoryId` (list) | each service: `customer_pricing` of the starting variant + `starting_price` |
| `GET /service/by-category/:categoryId` (direct) and `GET /service/details/:id` | each variant: `customer_pricing`; service: `starting_price` |
| `GET /service/all-services`, `/service/related/:serviceId`, `/service/top-picks`, `/service/value-added/:serviceId` | each row |
| `GET /service-cart/cart-items`, checkout and buy-now previews | lines priced by the same engine (§3) |
| Campaign service lists | each row: `customer_pricing`; `sale_price`/`original_price` now follow it |

### 1.1 Fields

| Field | Type | Notes |
|---|---|---|
| `contract` | string | `"customer_pricing.v1"` |
| `variant_id`, `service_id` | number | |
| `pricing_mode` | `legacy` \| `fixed_price` \| `enquiry_only` | a zero/missing price is reported as `enquiry_only` (`configured_pricing_mode` keeps the stored mode) |
| `pricing_version` | number \| null | increments on every published price change |
| `available` | boolean | variant, service and category live and published |
| `purchasable` | boolean | **REQUIRED (mobile)**: show Add to Cart / Book only when `true` |
| `enquiry_only` | boolean | **REQUIRED (mobile)**: show Enquire Now, no price |
| `cta` | `book` \| `enquire` | |
| `unavailable_reason` | string \| null | customer-safe text |
| `payable` | decimal string \| null | **REQUIRED (mobile)** — the amount to show; what checkout charges before coins |
| `regular_payable` | decimal string \| null | payable without any offer |
| `offer_payable` | decimal string \| null | only with a live offer |
| `has_offer` | boolean | **REQUIRED (mobile)**: strike-through only when `true` |
| `compare_at_price` | decimal string \| null | the strike-through amount (only with an offer) |
| `discount_percent` | integer \| null | whole percent, rounded down; null without an offer |
| `offer` | `{content_id, campaign_id}` \| null | |
| `professional_fee`, `mrp_excl_gst` | decimal string \| null | |
| `tax_inclusive`, `gst_rate`, `gst_amount`, `taxable_amount` | | GST is already inside `payable` |
| `govt_fee_type`, `govt_fee`, `follow_up_fee_type`, `follow_up_fee` | | `none` \| `fixed` \| `at_actual` \| `enquiry` |
| `has_additional_fees`, `additional_fee_notice` | | show the notice under the price when present |
| `payable_with_max_redemption`, `max_reward_redemption`, `reward_gain` | decimal string | equal to `payable` / `"0.00"` while the wallet capability is off |
| `rewards.configured_earn_coins`, `rewards.configured_max_redeem_coins` | number | **NEW** — what the variant is configured with (do not advertise) |
| `rewards.earn_coins`, `rewards.max_redeem_coins` | number | what the customer can actually get now (0 while disabled) |
| `rewards.can_earn`, `rewards.can_redeem`, `rewards.earning_enabled`, `rewards.redemption_enabled` | boolean | |
| `rewards.max_redemption_is_conditional` | boolean | needs enough coins in the wallet |
| `rewards.redemption_blocked_by_offer` | boolean | live offers disable redemption |
| `rewards.reward_fraction_pending` | boolean | a fractional reward is not rounded silently; it is reported |
| `rewards.unavailable_reason` | string \| null | |

Money is a 2-decimal string in rupees (decimal-safe, computed in paise). Never add GST or fees
on the device.

### 1.2 Service-level fields (category list, details)

| Field | Status | Notes |
|---|---|---|
| `starting_price` | NEW | lowest purchasable `payable` among the service's live variants |
| `starting_variant_id` | NEW | |
| `is_starting_price` | NEW | `true` when variants differ → show "From ₹…" |
| `enquiry_only` | NEW | every variant is enquiry-only |
| `price` | CHANGED | was the stale `services.price` column (PAN showed ₹350 while checkout charged ₹250); now the starting price. Keeps its JSON type |
| `listed_price_legacy` | NEW (diagnostic) | the old `services.price` value; do not display |

### 1.3 Legacy display fields (kept for installed apps)

`price`, `mrp`, `original_price`, `discount_percent` and `coins` on listing/variant rows now
follow `customer_pricing`: strike-through (`mrp`/`original_price` > `price`) only with a live
offer, and `coins` = coins the customer can actually earn now (0 while disabled). Their JSON
types are unchanged (decimal strings stay strings, numbers stay numbers). New code should read
`customer_pricing` only.

### 1.4 Example — `GET /v1/service/details/1` (PAN), variant 14

```json
{
  "service": { "id": 1, "name": "PAN Card Services", "price": "250.00", "listed_price_legacy": "350.00",
               "starting_price": "250.00", "starting_variant_id": 14, "is_starting_price": false, "enquiry_only": false },
  "variant": {
    "id": 14, "title": "New PAN Card", "price": "250.00", "original_price": "250.00",
    "customer_pricing": {
      "contract": "customer_pricing.v1", "variant_id": 14, "service_id": 1,
      "pricing_mode": "legacy", "pricing_version": 1, "available": true, "enquiry_only": false,
      "purchasable": true, "unavailable_reason": null, "cta": "book",
      "payable": "250.00", "regular_payable": "250.00", "offer_payable": null, "has_offer": false,
      "discount_percent": null, "compare_at_price": null, "offer": null,
      "professional_fee": "250.00", "mrp_excl_gst": null, "tax_inclusive": true,
      "gst_rate": null, "gst_amount": null, "taxable_amount": null,
      "govt_fee_type": "none", "govt_fee": null, "follow_up_fee_type": "none", "follow_up_fee": null,
      "has_additional_fees": false, "additional_fee_notice": null,
      "payable_with_max_redemption": "250.00", "max_reward_redemption": "0.00", "reward_gain": "0.00",
      "rewards": {
        "configured_earn_coins": 50, "configured_max_redeem_coins": 50,
        "earn_coins": 0, "max_redeem_coins": 0, "can_earn": false, "can_redeem": false,
        "earning_enabled": false, "redemption_enabled": false,
        "max_redemption_is_conditional": false, "redemption_blocked_by_offer": false,
        "reward_fraction_pending": false,
        "unavailable_reason": "Reward points are not available for services right now."
      }
    }
  }
}
```

Enquiry / zero-priced variant (Super Top-up, variant 24 — stored price 0.00):

```json
{ "price": "0.00",
  "customer_pricing": { "contract": "customer_pricing.v1", "variant_id": 24, "service_id": 18,
    "pricing_mode": "enquiry_only", "configured_pricing_mode": "legacy", "pricing_version": 1,
    "available": true, "enquiry_only": true, "purchasable": false, "cta": "enquire",
    "unavailable_reason": "Price on enquiry.", "payable": null, "regular_payable": null,
    "offer_payable": null, "has_offer": false, "discount_percent": null, "compare_at_price": null } }
```

Cart and buy-now now refuse such a variant: `409 {"success":false,"code":"SERVICE_ENQUIRY_ONLY","message":"Super Top-up is available on enquiry only. Submit an enquiry instead."}`
(previously it could be quoted at ₹0.00).

### 1.5 MRP, Service Price and RP Price — same display as the Product module (NEW)

Every `customer_pricing` object (Home, Home sections, category, details, related, top picks,
value-added, campaigns, cart lines) now also carries `customer_pricing.price_display`. It is
derived from the same engine values above — no separate calculation, no extra table — and
maps one-to-one onto the fields the app already renders for products:

| Product module field (`productController`) | Service field (`customer_pricing.price_display.*`) | Meaning |
|---|---|---|
| `originalPrice` (MRP) | `mrp` | approved comparison price (see "MRP source" below) |
| `price` (sale price) | `service_price` | payable before RP redemption, GST and fees included (= `customer_pricing.payable`) |
| `discount` | `discount_percent` | whole percent, only with a live offer, else `null` |
| — | `has_strike_through` | draw MRP struck through only when `true` |
| `rp_price` | `rp_price` | payable with the maximum eligible RP redemption; `null` when `rp_available=false` |
| `redeem_coins` | `rp_redeem_coins` | coins needed for the RP price |
| — | `rp_benefit` | rupee value of those coins (`service_price − rp_price`) |
| `rewardCoins` | `earn_coins` | coins the customer earns on this purchase |

All fields:

| Field | Type | Notes |
|---|---|---|
| `mrp` | decimal string | approved MRP when valid, else the regular payable |
| `mrp_source` | `"approved_mrp"` \| `"regular_price"` | see "MRP source" below |
| `mrp_basis` | `"payable_incl_gst_and_fixed_fees"` | NEW (2026-12-05) — MRP is on the same basis as `service_price` / `rp_price` |
| `regular_price` | decimal string | NEW — payable without offer and without coins |
| `service_price` | decimal string | the price to show and charge (before coins) |
| `has_strike_through` | boolean | `true` when `mrp > service_price` (approved MRP or live offer) |
| `discount_percent`, `discount_source` | integer \| null, `"offer"` \| `"approved_mrp"` \| null | |
| `price_comparison` | object | NEW — `{type: "promotional_offer" \| "approved_mrp" \| "none", compare_price, sale_price, saving, is_promotion}`; only `promotional_offer` is a promotion |
| `rp_comparison` | object \| null | NEW — `{type: "conditional_reward_redemption", is_promotion: false, base_price, rp_price, saving, coins, condition: "wallet_balance"}`; `null` when `rp_available=false`. **Never label the RP benefit as a discount/offer** |
| `coin_value` | `"1.00"` | NEW — rupees per coin |
| `rp_available` | boolean | **REQUIRED (mobile)**: show the RP price only when `true` |
| `rp_price` | decimal string \| null | catalogue RP price (assumes enough coins) |
| `rp_redeem_coins` | number | 0 when unavailable |
| `rp_benefit` | decimal string | `"0.00"` when unavailable |
| `rp_unavailable_reason` | string \| null | customer-safe; e.g. wallet disabled, offer active, not redeemable |
| `rp_requires_wallet_balance` | boolean | catalogue RP price needs that many coins; Cart/Review & Pay give the customer's real value (§3.1) |
| `earn_available`, `earn_coins` | boolean, number | |
| `configured.{rp_price, rp_redeem_coins, rp_benefit, earn_coins, approved_mrp}` | | what the variant is configured with — **never display**; for diagnostics only |

Rules applied by the server:

- **RP price is never advertised while wallet settlement is disabled** (current state):
  `rp_available=false`, `rp_price=null`, `earn_coins=0`.
- A live offer disables redemption (`rp_unavailable_reason: "Reward points cannot be used with this offer."`).
- Enquiry-only variants have `price_display: null`.
- **MRP source (updated 2026-12-05).** A variant can now carry an **approved MRP**
  (`service_variants.approved_mrp`, migration 20261205_01), set only in Service Master by a
  manager who confirms the approval (recorded with approver and time). It is used only when it
  is ≥ the regular payable on the same basis (GST and fixed fees included); otherwise it is
  ignored and `mrp = regular payable` (`mrp_source: "regular_price"`). The legacy
  `original_price` is **never** promoted to MRP — no variant has an approved MRP today, so every
  live variant still shows `mrp_source: "regular_price"` and no strike-through.
- **RP is not a promotion.** The RP benefit is a conditional wallet redemption
  (`rp_comparison.is_promotion: false`); it is never counted in `discount_percent` or
  `price_comparison`.

#### The approved example — MRP ₹300, regular ₹300, RP Price ₹250

Engine output (`npm run test:service-pricing-model`, `test:service-rp-example:db`) for a
variant with price ₹300, approved MRP ₹300, fixed redemption 50, fixed earn 15, settlement
enabled in the test process only:

```json
{ "mrp": "300.00", "mrp_source": "approved_mrp", "mrp_basis": "payable_incl_gst_and_fixed_fees",
  "regular_price": "300.00", "service_price": "300.00",
  "has_strike_through": false, "discount_percent": null, "discount_source": null,
  "price_comparison": { "type": "none", "compare_price": null, "sale_price": "300.00", "saving": "0.00", "is_promotion": false },
  "rp_available": true, "rp_price": "250.00", "rp_redeem_coins": 50, "rp_benefit": "50.00",
  "rp_unavailable_reason": null, "rp_requires_wallet_balance": true,
  "rp_comparison": { "type": "conditional_reward_redemption", "is_promotion": false, "base_price": "300.00",
    "rp_price": "250.00", "saving": "50.00", "coins": 50, "condition": "wallet_balance" },
  "coin_value": "1.00", "earn_available": true, "earn_coins": 15,
  "configured": { "rp_price": "250.00", "rp_redeem_coins": 50, "rp_benefit": "50.00", "earn_coins": 15, "approved_mrp": "300.00" } }
```

With approved MRP ₹350 instead: `has_strike_through: true`, `discount_percent: 14`,
`discount_source: "approved_mrp"`, `price_comparison: {"type":"approved_mrp","compare_price":"350.00","sale_price":"300.00","saving":"50.00","is_promotion":false}`;
RP Price stays ₹250. Render: ~~₹350~~ **₹300** · "RP Price ₹250 with 50 coins" · "Earn 15 coins".

GST basis: a fixed-price variant can be **GST-inclusive** (`price_includes_gst`, NEW) — ₹300
incl. 18% → 50 coins lower the payable to exactly ₹250 (taxable 211.86 + GST 38.14). With a
GST-**exclusive** price and the `discount` redemption treatment, 50 coins lower the taxable value
and therefore remove ₹59 at 18%; this treatment needs finance approval (see the readiness report).

Category list rows also carry (service level):

| Field | Status | Notes |
|---|---|---|
| `representative_variant` | NEW | `{variant_id, title, is_starting_price_variant}` — the variant whose `customer_pricing`/`price_display` the row shows (the cheapest purchasable one) |
| `purchasable_variant_count` | NEW | 0 → show Enquire Now; >1 with `is_starting_price=true` → "From ₹…" |

#### Real examples (local, 2026-12-04)

`GET /v1/service/details/1` → `data.variants[id=14].customer_pricing.price_display` — current state (settlement **disabled**):

```json
{ "mrp": "250.00", "mrp_source": "regular_price", "service_price": "250.00",
  "has_strike_through": false, "discount_percent": null, "discount_source": null,
  "rp_available": false, "rp_price": null, "rp_redeem_coins": 0, "rp_benefit": "0.00",
  "rp_unavailable_reason": "Reward points are not available for services right now.",
  "rp_requires_wallet_balance": false, "earn_available": false, "earn_coins": 0,
  "configured": { "rp_price": "200.00", "rp_redeem_coins": 50, "rp_benefit": "50.00", "earn_coins": 50 } }
```

The same variant with settlement enabled **inside a test process only** (not enabled anywhere;
shown so the app can be built against the final shape):

```json
{ "mrp": "250.00", "mrp_source": "regular_price", "service_price": "250.00",
  "has_strike_through": false, "discount_percent": null, "discount_source": null,
  "rp_available": true, "rp_price": "200.00", "rp_redeem_coins": 50, "rp_benefit": "50.00",
  "rp_unavailable_reason": null, "rp_requires_wallet_balance": true,
  "earn_available": true, "earn_coins": 50,
  "configured": { "rp_price": "200.00", "rp_redeem_coins": 50, "rp_benefit": "50.00", "earn_coins": 50 } }
```

`GET /v1/service/by-category/:categoryId` → service rows (PAN, then ITR):

```json
{ "id": 1, "name": "PAN Card Services", "price": "250.00", "starting_price": "250.00",
  "starting_variant_id": 14, "is_starting_price": false,
  "representative_variant": { "variant_id": 14, "title": "New PAN Card", "is_starting_price_variant": true },
  "purchasable_variant_count": 3,
  "customer_pricing": { "...": "as §1.4", "price_display": { "mrp": "250.00", "service_price": "250.00", "rp_available": false, "...": "as above" } } }

{ "id": 13, "starting_price": "850.00", "is_starting_price": true,
  "representative_variant": { "variant_id": 1, "title": "Salary and / or House Rent Income", "is_starting_price_variant": true },
  "purchasable_variant_count": 4 }
```

Rendering (same as a product card):

```
service_price            ← big   ("From ₹850" when is_starting_price)
mrp (struck)             ← only when has_strike_through, with "discount_percent% off"
RP Price ₹rp_price       ← only when rp_available; "use rp_redeem_coins coins"
Earn earn_coins coins    ← only when earn_available
```

---

## 2. Details additions — `GET /service/details/:id` and direct `GET /service/by-category/:id`

| Field | Status | Notes |
|---|---|---|
| `data.variants[].customer_pricing` | NEW | §1 |
| `data.variants[].effective_documents` | NEW | documents requested **after payment** for this variant with no booking answers (live published configuration only, never drafts) |
| `data.variants[].conditional_documents` | NEW | `[{document_key, document_name, condition_note}]` — may be requested depending on booking answers |
| `data.variants[].trust_stats` | CHANGED | approved statistics only (was unverified free text). Empty → hide the section |
| `data.variants[].features/details/when_required/journey/paragraphs` | CHANGED | identical repeated entries removed (first kept) |
| `data.service_sections` | CHANGED | identical sections and repeated FAQ questions removed |
| `data.support` | NEW | §4 (null when no approved contact) |
| `data.trust_stats` | NEW | §5 |
| `data.wallet_capabilities` | NEW | §6 |
| `data.documents` | LEGACY | raw active service documents (no variant scoping) — use `effective_documents` |

`effective_documents[]` item (real, PAN variant 14 — note: the live PAN documents are the
known wrong mapping, corrected by a staged draft that awaits approval, see §7):

```json
{ "document_key": "pan_card", "document_name": "PAN Card", "requirement": "mandatory",
  "requirement_type": "mandatory", "condition_note": null, "instructions": null,
  "is_expirable": true, "requires_document_number": false, "number_label": null,
  "sort_order": 0, "subject": "applicant", "document_type": null }
```

---

## 3. Checkout previews — wallet capabilities (cart, checkout preview, buy-now, bundle)

`GET /service-checkout/checkout-preview`, `GET /service-checkout/buy-now-preview`,
`GET /service-checkout/buy-now-bundle-preview` — `data.summary`. Cart lines from
`GET /service-cart/cart-items` use the same line calculation:

| Field | Status | Notes |
|---|---|---|
| `wallet_capabilities` | NEW | `{settlement_enabled, redemption_enabled, earning_enabled, unavailable_reason, available_coins, max_redeem_coins, applied_redeem_coins, earn_coins}` — **REQUIRED (mobile)**: hide the coin slider when `redemption_enabled=false` |
| `redeem_coins`, `reward_discount` | CHANGED | always 0 while redemption is disabled (previously the preview applied coins that Place Order then refused) |
| `requested_redeem_coins` | unchanged | echoes the request |
| `redemption_refused_reason` | NEW | text when coins were requested but redemption is unavailable |
| `earn_coins`, `max_redeem_coins` | CHANGED | usable values (0 while disabled) |
| `configured_earn_coins`, `configured_max_redeem_coins` | NEW | configuration only — do not advertise |
| `final_payable_amount` | unchanged | send it back as `expected_payable` on Place Order |

Real buy-now preview for PAN with `redeem_coins=50` while settlement is disabled:

```json
{ "item_total": 250, "total": 250, "final_payable_amount": 250,
  "redeem_coins": 0, "reward_discount": 0, "requested_redeem_coins": 50,
  "redemption_refused_reason": "Reward points are not available for services right now.",
  "earn_coins": 0, "max_redeem_coins": 0, "configured_earn_coins": 50, "configured_max_redeem_coins": 50,
  "wallet_capabilities": { "settlement_enabled": false, "redemption_enabled": false, "earning_enabled": false,
    "unavailable_reason": "Reward points are not available for services right now.",
    "available_coins": "<redacted>", "max_redeem_coins": 0, "applied_redeem_coins": 0, "earn_coins": 0 },
  "wallet_balance": "<redacted>", "tax_breakdown": null, "has_additional_fees": false, "additional_fee_notices": [] }
```

Place Order (`POST /service-checkout/cart`, `POST /service-checkout/buy-now`, `POST /service-checkout/buy-now-bundle`) with
`redeem_coins > 0` while disabled is refused **before** anything is priced or written:
`503 {"success":false,"code":"SERVICE_SETTLEMENT_DISABLED","message":"Service wallet settlement is disabled pending compatibility approval."}`.
Price changes keep the existing guard: `409 SERVICE_PRICE_CHANGED` with `data.payable` — show
the new amount and ask the customer to confirm; never charge more silently.

### 3.1 Customer-specific RP price — Cart and Review & Pay (NEW)

The catalogue RP price assumes the customer has enough coins. Cart and Review & Pay return the
customer's **real** values, computed by re-running the Place Order quote
(`allocateRedeemedCoins` → `finalizeLines` → `pricingSummary`) once without coins and once with
the most coins this customer can use (eligibility × wallet balance):

| Where | Field |
|---|---|
| `GET /service-cart/cart-items` | `data.pricing` (no coins applied yet), `data.wallet_capabilities`, and on each standalone line `customer_pricing` + `price_matches_catalogue` |
| checkout / buy-now / bundle previews | `data.summary.rp` |

| Field | Notes |
|---|---|
| `payable_without_redemption` | = Σ line `service_price` (+ GST/fees), decimal string |
| `wallet_coins` | this customer's balance |
| `configured_rp_redeem_coins` | configuration only — do not display |
| `rp_available` | show "Pay ₹rp_price with rp_redeem_coins coins" only when `true` |
| `rp_price` | total payable with the maximum usable coins, `null` when unavailable |
| `rp_redeem_coins`, `rp_benefit` | coins to send as `redeem_coins`; rupee value |
| `rp_limited_by_wallet` | `true` when the wallet has fewer coins than the services allow |
| `rp_unavailable_reason` | settlement disabled / "Reward points cannot be used for these services." / "Not enough reward points in your wallet." |
| `price_matches_catalogue` (cart line) | `false` means the line amount differs from the catalogue — refresh the cart |

Real `GET /v1/service-checkout/buy-now-preview?service_id=1&variant_id=14` → `data.summary.rp`,
current state:

```json
{ "payable_without_redemption": "250.00", "wallet_coins": "<redacted>", "configured_rp_redeem_coins": 50,
  "rp_available": false, "rp_price": null, "rp_redeem_coins": 0, "rp_benefit": "0.00",
  "rp_unavailable_reason": "Reward points are not available for services right now." }
```

Same request with settlement enabled in a test process only:

```json
{ "payable_without_redemption": "250.00", "wallet_coins": "<redacted>", "configured_rp_redeem_coins": 50,
  "rp_available": true, "rp_price": "200.00", "rp_redeem_coins": 50, "rp_benefit": "50.00",
  "rp_unavailable_reason": null, "rp_limited_by_wallet": false }
```

`data.pricing` in the cart has the same shape. To pay the RP price, call the preview with
`redeem_coins=rp_redeem_coins`; its `final_payable_amount` then equals `rp_price`, and Place
Order with that `expected_payable` charges exactly that (verified by
`npm run test:service-customer-pricing:db`: a customer with 45 coins on a 50-coin variant gets
the same 45-coin RP total in the cart, the preview and the placed order).

### 3.2 Full bill breakdown — `bill` (NEW, additive, 2026-12-05)

`GET /service-cart/cart-items` → `data.bill` (no coins applied) and every checkout / buy-now /
bundle preview → `data.summary.bill` (with the coins actually applied). Previews accept an
optional `address_id` query (must belong to the caller) to split GST into CGST+SGST or IGST;
without it, or until `SERVICE_SUPPLIER_STATE` is configured, only total GST is shown.

| `bill.totals` field | Meaning |
|---|---|
| `regular_price` | payable before offer and coins |
| `promo_discount` | live offer only |
| `service_price` | payable before coins |
| `rp_coins`, `rp_benefit` | coins applied and their rupee value (not a promotion: `rp_is_promotion: false`) |
| `taxable_amount`, `gst_amount`, `cgst_amount`, `sgst_amount`, `igst_amount` | tax breakdown (GST added once; inclusive prices are back-calculated) |
| `govt_fee`, `follow_up_fee` | fixed fees only; "at actuals" fees appear in `additional_fee_notices` |
| `final_payable` | = `summary.final_payable_amount` = Razorpay amount |
| `earn_coins` (previews) | coins credited after the service is completed |

`bill.lines[]` repeats these per line plus `professional_fee`, `gst_rate`, `gst_inclusive`,
`gst_configured`. `tax_complete: false` with `missing_tax_configuration[]` means a line (legacy
GST-inclusive variant without a rate, or a bundle) has no GST setting — **show no GST figures for
it**; the server never invents them.

Engine example — fixed price ₹300 incl. 18% GST + ₹107 government fee, 50 coins, intra-state:

```json
{ "totals": { "regular_price": "407.00", "promo_discount": "0.00", "service_price": "407.00",
    "rp_coins": 50, "rp_benefit": "50.00", "taxable_amount": "211.86", "gst_amount": "38.14",
    "cgst_amount": "19.07", "sgst_amount": "19.07", "igst_amount": "0.00",
    "govt_fee": "107.00", "follow_up_fee": "0.00", "final_payable": "357.00" },
  "gst_rates": ["18.00"], "tax_complete": true, "supply_type": "intra_state",
  "missing_tax_configuration": [], "additional_fee_notices": [], "coin_value": "1.00", "rp_is_promotion": false }
```

Checkout rules (verified by `test:service-rp-example:db`): ₹300 without coins, ₹250 with 50
coins; 20 coins → ₹280; 0 coins → `rp_unavailable_reason`; a two-service cart uses the wallet
once across lines (never the sum of per-service maxima); Place Order and the Razorpay order use
exactly `final_payable_amount`. A ₹0 payable never creates a Razorpay order (§8).

### 3.3 Unpaid orders — expiry and late payments (NEW)

An unpaid order may be closed (automatically after the approved expiry time, or by a manager).
Razorpay is always checked first; reserved coins are returned only when nothing can still be
paid. New errors on `POST /service-orders/create-order` and verify:

| Response | When | App action |
|---|---|---|
| `409 SERVICE_PAYMENT_CLOSED` | the order is being closed / was closed / is under review | show the message; offer to book again |
| `409 SERVICE_ORDER_EXPIRED` | past the approved payment window | same |
| `409 SERVICE_LATE_PAYMENT_REVIEW` (verify) | the payment arrived after closure and needs manual review | "Payment received — our team will confirm shortly"; never re-pay |

A late payment for an expired order is accepted and the order reopened when its coins can be
taken again (`SERVICE_LATE_PAYMENT_POLICY=reopen`); otherwise it is held for review.

---

## 4. Support contact — `GET /service/support-config?service_id=&category_id=` (NEW)

Replaces the app's static `supportConfig.ts`. The contact is resolved service → category →
default and returned only when **approved and active** in the dashboard. No invented numbers:
with nothing approved, `support` is `null` and the app should show no contact card (or a
generic "Help" entry that opens the existing support request flow). There is no live
availability source, so `availability` is always `null` — never show "online".

```json
{ "success": true, "data": { "contract": "service_support_config.v1",
  "support": null, "trust_stats": [], "show_trust_section": false,
  "wallet_capabilities": { "settlement_enabled": false, "redemption_enabled": false, "earning_enabled": false,
    "unavailable_reason": "Reward points are not available for services right now." } } }
```

When a contact is approved, `support` is:

```json
{ "scope": "service", "heading": "Need help with this service?", "message": "…",
  "call_number": "+91XXXXXXXXXX", "whatsapp_number": "+91XXXXXXXXXX", "email": "support@…",
  "working_hours": "Mon–Sat, 10 AM – 7 PM",
  "channels": { "call": true, "whatsapp": true, "email": true }, "availability": null }
```

Mapping from `supportConfig.ts`: `heading`→title, `message`→subtitle, `call_number`→`tel:`,
`whatsapp_number`→`https://wa.me/<digits>`, `email`→`mailto:`, `working_hours`→hours line;
show a channel only when `channels.<x>` is true. The same object is in `/service/details/:id`.

## 5. Trust statistics (NEW semantics)

`trust_stats: [{id, label, value, scope}]` — approved, evidenced, unexpired statistics
(service, then category, then all-services), at most 6. **Hide the section when the list is
empty** (`show_trust_section=false`). Unverified success rates, customer counts and "100%
safe" claims are no longer returned; absolute guarantees cannot be approved.

## 6. Wallet capabilities

`wallet_capabilities {settlement_enabled, redemption_enabled, earning_enabled, unavailable_reason}`
appears in details, support-config and every preview. `SERVICE_WALLET_SETTLEMENT_ENABLED`
stays **false**: redemption and earning are both off for services, balances are not changed,
and the app must not advertise coins for services. Configured reward values remain visible
only as `configured_*`.

## 7. Documents — publication workflow (dashboard) and what the app sees

Document requirements changed only through **Draft → Preview → Submit → Approve → Publish**
(Service Master → Documents tab). Publishing affects future bookings only: orders placed
before publication keep (or are first frozen with) their order-time requirements. History and
rollback create a new draft that needs approval again. The old direct endpoints
(`POST/PATCH /service-manager/services/:id/documents`, document rules on the booking form,
`/service-documents` add/delete) now return
`409 {"code":"DOCUMENT_PUBLICATION_REQUIRED"}`.

Manager endpoints (`/v1/service-manager/master/services/:id/documents…`):
`GET` config, `PUT /draft`, `POST /preview`, `POST /submit`, `POST /approve`,
`POST /send-back`, `POST /publish`, `POST /discard`, `GET /versions`,
`POST /versions/:versionId/rollback`. Error codes: `DOCUMENT_DRAFT_CHANGED` (stale token),
`DOCUMENT_APPROVAL_REQUIRED`, `DOCUMENT_APPROVAL_SEPARATION` (403 — the submitter cannot
approve unless admin), `DOCUMENT_DRAFT_MISSING`, `DOCUMENT_DRAFT_NOT_SUBMITTED`.

Real preview of the staged Aadhaar draft for variant 11 (New Aadhaar Card) — shows why this
draft must not be published before business input (the approved sheet has rows only for the
update variant):

```json
{ "source": "draft", "variant_id": 11, "answers": {}, "documents": [],
  "excluded": [ { "document_key": "aadhaar_number", "document_name": "Aadhaar number", "reason": "Not used for this variant." },
                { "document_key": "uidai_accepted_supporting_document", "document_name": "UIDAI-accepted supporting document", "reason": "Not used for this variant." } ] }
```

The app needs no change for this: it keeps reading `effective_documents` (details) and the
post-payment document list (booking guide §6).

## 8. Zero-payable settlement — `POST /service-orders/settle-zero-payable` (NEW, disabled)

For an order whose server-computed payable is exactly ₹0.00 (fully covered by coins). Disabled
unless `SERVICE_ZERO_PAYABLE_ENABLED=true` **and** wallet settlement is enabled — neither is
set. Body `{ "parent_order_id": "<uuid>" }`. No Razorpay order and no payment id are created;
`payment_method='zero_payable'`; coins are consumed once; the invoice is generated; the
response carries the same `next_action` as verify-payment. Repeated calls return
`already_settled: true`.

| Response | When |
|---|---|
| `503 SERVICE_ZERO_PAYABLE_DISABLED` | switch off (current state — real response below) |
| `503 SERVICE_SETTLEMENT_DISABLED` | wallet settlement off |
| `404 SERVICE_ORDER_NOT_FOUND` | not the caller's order |
| `409 SERVICE_PAYABLE_NOT_ZERO` | payable > 0 → use create-order / verify-payment |
| `409 SERVICE_ORDER_NOT_PAYABLE`, `SERVICE_UNAVAILABLE`, `SERVICE_PAYMENT_IN_PROGRESS` | not pending / service withdrawn / a Razorpay order is open |
| `200 {data:{settlement:"zero_payable", payable:"0.00", already_settled, next_action, …}}` | settled |

```json
{ "success": false, "code": "SERVICE_ZERO_PAYABLE_DISABLED", "message": "Zero-payable settlement is not enabled." }
```

App rule: call this only when the preview's `final_payable_amount` is `0` and
`wallet_capabilities.settlement_enabled` is true; otherwise use the Razorpay flow.

## 9. Razorpay environment guard

Creating a payable Razorpay order or a refund with a **live** key outside
`NODE_ENV=production` is refused: `503 {"code":"RAZORPAY_LIVE_BLOCKED","message":"Online payments are disabled in this environment: …"}`
(override `RAZORPAY_ALLOW_LIVE_OUTSIDE_PRODUCTION=true` exists for emergencies only; never set
it locally). The server logs only the key mode, never key material. The app should show the
message and keep the order unpaid.

## 10. Dashboard diagnostics (manager only, read-only)

| Endpoint | Purpose |
|---|---|
| `GET /v1/service-manager/diagnostics/pricing?variant_id=` | Pricing Consistency Audit: Service Master engine vs Home, category, details, cart, checkout and buy-now (real handlers, in-process) |
| `GET /v1/service-manager/diagnostics/content-duplicates?service_id=` | repeated titles, descriptions, features, journey, FAQs, documents, recommendations, Home items |
| `GET/PUT /v1/service-manager/support-contacts`, `POST /support-contacts/:id/approve` | support settings (drafts until approved by another manager or an admin) |
| `GET/POST /v1/service-manager/trust-claims`, `PATCH /trust-claims/:id`, `POST /trust-claims/:id/approve\|reject\|retire` | trust statistics with evidence, scope and expiry |
| `GET /v1/service-manager/diagnostics/reward-fractions` | NEW — variants whose reward would be fractional (wallet holds whole coins) |
| `GET /v1/service-manager/diagnostics/tax-configuration` | NEW — active variants that cannot show a GST breakdown |
| `GET /v1/service-manager/unpaid-orders` | NEW — unpaid orders, reserved coins, expiry policy, closures (no personal data) |
| `GET /v1/service-manager/unpaid-orders/:parentOrderId/reconcile` | NEW — read-only Razorpay check |
| `POST /v1/service-manager/unpaid-orders/:parentOrderId/close` | NEW — body `{reason, confirm: true}`; reconciles first, never deletes, audit-logged |

The pricing audit (`/diagnostics/pricing`) now also returns `mrp: {approved_mrp, approved_at, regular_payable, shown_mrp, mrp_source, status: "not_approved" | "valid" | "below_regular_price", legacy_original_price}` (the legacy value is informational only).

Real audit result for PAN variant 14 (abridged):

```json
{ "expected_payable": "250.00", "result": "match", "campaign": null,
  "surfaces": [
    { "surface": "Service Master (engine)", "amount": "250.00", "status": "match" },
    { "surface": "Home", "endpoint": "/service/home (quick_services)", "amount": "250.00", "mrp": 250, "status": "match" },
    { "surface": "Category (starting price)", "endpoint": "/service/by-category/3", "amount": "250.00", "starting_variant_id": 14, "status": "match" },
    { "surface": "Service details", "amount": "250.00", "status": "match" },
    { "surface": "Cart item", "amount": "250.00", "status": "match" },
    { "surface": "Checkout preview", "amount": "250.00", "status": "match" },
    { "surface": "Buy-now preview", "amount": "250.00", "status": "match" } ] }
```

## 11. Mobile handoff checklist

1. Prices: read `customer_pricing.price_display` exactly like a product: `service_price`
   (= `payable`), `mrp` struck through only when `has_strike_through`, `discount_percent`,
   RP Price only when `rp_available`, earn only when `earn_available` (§1.5). "From" when
   `is_starting_price`; Enquire Now when `enquiry_only` / `purchasable=false` /
   `purchasable_variant_count=0`. In Cart and Review & Pay use `data.pricing` / `summary.rp` (§3.1).
2. Never show coins for services while `wallet_capabilities.redemption_enabled/earning_enabled`
   are false; hide the coin slider; ignore `configured_*` in UI.
3. Replace `supportConfig.ts` with `/service/support-config` (or `data.support` in details);
   hide the card when `support` is null; never show online status.
4. Trust section: render `trust_stats`; hide when empty.
5. Documents: show `effective_documents` (+ `conditional_documents` notes) before booking.
6. Handle `409 SERVICE_ENQUIRY_ONLY`, `503 SERVICE_SETTLEMENT_DISABLED`,
   `503 RAZORPAY_LIVE_BLOCKED`, `409 SERVICE_PRICE_CHANGED` (reconfirm),
   `409 SERVICE_PAYMENT_CLOSED`, `409 SERVICE_ORDER_EXPIRED`, `409 SERVICE_LATE_PAYMENT_REVIEW` (§3.3).
7. (2026-12-05) Strike-through: decide only from `has_strike_through`; label it from
   `price_comparison.type` ("Offer" only for `promotional_offer`). Show the RP Price as
   "RP Price ₹x with n coins" from `rp_comparison` — never as a discount or offer.
8. Bill screen: render `data.bill` (cart) / `summary.bill` (Review & Pay) rows as listed in §3.2;
   pass `address_id` to previews; hide GST rows for lines in `missing_tax_configuration`.
7. Zero-payable: do not call until the backend announces it is enabled.
