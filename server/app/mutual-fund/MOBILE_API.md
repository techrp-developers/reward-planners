# Mutual funds: screen-by-screen guide for app developers

Everything is under **`/v1/mf`**. This guide says which call each screen makes and what to show. Request fields, the full onboarding body and status tables are in [README.md](README.md). Examples below use real field names; values are illustrative.

## 0. Basics

- **Auth:** `Authorization: Bearer <customer token>` on every call. A missing or expired token is `401`.
- **Envelope:** `{ "success": true, "message": "OK", "data": ... }`. Failures: `{ "success": false, "code": "...", "message": "...", "details": { "field": "..." } }`. `message` is safe to show to the user.
- **Formats:** dates `YYYY-MM-DD`. Money and units in requests are strings (`"5000.50"`). Responses use numbers for amounts and returns.
- **Never send** a client code, ARN, EUIN or NSE order number. Use the `id` values these APIs return.
- **`Idempotency-Key` header** (8 to 64 characters) is required on creating orders, payments, mandates and plans. Make one key per user tap, and reuse it only when retrying that same tap.
- **`202` with `pending: true`** means NSE's answer was lost. Show "processing", call that item's `refresh`, and **never** submit again with a new key.
- **Rate limits:** KYC check 5 a minute; other writes 30 a minute. A `429` shows "please wait a minute".
- **Until NSE is configured** every call answers `503 MF_NOT_CONFIGURED`. Show a "coming soon" state.

## 0a. Build without NSE: the mock server

You do not have to wait for NSE. `npm run mf:mock` (in `server/`) starts a pretend backend at **`http://127.0.0.1:4010/v1/mf`** (`-- --port 5000` to change it, `-- --lan` to reach it from a phone on your Wi-Fi at `http://<PC-ip>:4010/v1/mf`; the default port is 4010).

- It serves the **real routes and rules**, so requests, responses, error codes and validation are identical to production. Only the back end is pretend: an in-memory database (restart = reset) and a stand-in for NSE that says yes.
- **No login.** Every call is user 1; send `x-user: 2` to be someone else. The `Authorization` header is ignored.
- It has 12 made-up "Demo" funds (ELSS, flexi cap, large cap, multi cap, Nifty 50 index, hybrid, liquid, money market) with five years of prices, so Explore, Recommended, charts, calculators and SIP rules all show data. Terms are switched on (`mock-1`), so you can build the accept-terms screen.
- You can walk the whole journey: register (`POST /onboarding/ucc`, `/onboarding/fatca`, `/onboarding/refresh` makes the account active), accept terms, buy, add a mandate, start a SIP, sell.
- Things NSE does later are triggered by hand, then you call the usual `refresh`: `POST /__mock/approve-mandate {"mandate_id":1}`, `POST /__mock/pay-order {"order_id":1}`, `POST /__mock/allot-order {"order_id":1,"units":"9.5","nav":"10.5","folio":"7712345"}`. `GET /__mock` lists them.
- **Not real:** the payment page and authorisation links (`https://nse.test/...`), UPI, push notifications, and anything about money. Use it to build and test screens, never to judge NSE's behaviour.

## 1. App launch: which screen?

`GET /journey`

```json
{ "account": { "client_code": "RP00000054", "status": "REGISTERED", "fatca_status": "SUBMITTED", "consent_status": "SUBMITTED" },
  "ready_to_invest": false,
  "next_step": { "key": "AUTHORIZATION", "action": "POST /links then POST /onboarding/refresh" },
  "steps": [ { "key": "UCC_REGISTRATION", "state": "DONE" }, { "key": "FATCA", "state": "DONE" },
             { "key": "CONSENT", "state": "DONE" }, { "key": "AUTHORIZATION", "state": "PENDING" } ] }
```

| `steps[].state` | Show |
|---|---|
| `INCLUDED` | nothing to do on its own: CONSENT happens during authorisation, and FATCA is not needed for a demat account. Do not show it as a separate step |
| `IN_PROGRESS` | the investor has done everything; NSE is checking (the ACTIVATION step). Show the account's `status_remark` as the reason, for example "KYC Check is pending", and a Refresh button |
| `DONE` | tick |
| `PENDING` | the current step: take the user there |
| `LOCKED` | greyed, an earlier step is first |
| `VERIFYING` | "Checking with the exchange…" (call `POST /onboarding/ucc/reconcile`) |
| `FAILED` | retry button and `account.status_remark` |

**Explore first, register when they invest** (the pattern of Groww and similar apps). Do not force onboarding at launch. Open the MF home tabs for everyone who is signed in, and use `/journey` for two things only:

1. **A banner** on the home screen while `ready_to_invest` is `false`: "Finish setting up your investment account" (or NSE's reason when `next_step.key` is `ACTIVATION`), which opens the screen for `next_step.key`.
2. **The Invest, SIP and Buy buttons.** When the investor taps one and `ready_to_invest` is `false`, open the onboarding screen for `next_step.key` instead, then bring them back to the fund they were looking at.

These work for a signed-in user who has **no MF account at all** (checked against the live backend): fund list, categories, collections, fund page, compare, **Recommended**, **Due** (empty), market status, watchlist, calculators, terms, an empty portfolio and activity, and `/journey` itself. Only orders, payments, mandates and plans are refused, with `409 UCC_NOT_REGISTERED` ("Complete investor account registration first"): treat that code as "start onboarding" and not as an error message to show.

Every `/v1/mf` call needs the app's normal sign-in token. If you want browsing before the user signs in to the app at all, that is a separate decision: the explore calls contain only public fund data and could be exposed without a token, but today they are not.

## 2. Onboarding screens

1. **PAN and KYC** `POST /onboarding/kyc/status` `{pan}` → `kyc_status`, `remark`. If the user has no KYC, `POST /onboarding/kyc/register` returns a `link` to open in a browser.
2. **Account details form** `POST /onboarding/ucc`. **Build every dropdown from `GET /masters`**: each group has `options: [{ code, label, verified }]` and `complete`. Show only options with a label. `ready_for_launch` is `true`: every list below was copied from NSE's own Member Desk dropdowns. One long form in sections: personal, address, bank, nominee. A `400` names the missing field in `details.field`, so highlight that field. Nominee relationship is a **code `01` to `23`** (the API rejects a word such as "MOTHER"), so use the `nominee_relationship` dropdown. Tax status offers NSE's full list, but only options with `supported: true` (Individual) can be registered. In the `state` list a few states appear twice (for example Telangana as `TS` and `TG`): show one. **Nominees:** `nomination_opt` is `Y` or `N`; with `Y`, send 1 to 3 nominees whose `applicable` shares add up to 100. A minor nominee also needs `dob` and `guardian`. The nominee ID type uses `nominee_identity_type`.
   - `201` registered. `409 UCC_EXISTS` already registered. `409 PAN_ALREADY_REGISTERED` show "contact support".
   - **Fix a mistake before activation** with `POST /onboarding/ucc/modify` (same body, PAN cannot change). The user must then authorise again (step 4).
3. **FATCA declaration** `POST /onboarding/fatca`: place of birth, residency, income range, source of wealth, PEP. Show it as a short declaration screen.
4. **Consent and authorisation.**
   - **Normally there is no consent screen of your own.** The journey marks CONSENT as `INCLUDED` and the investor consents on NSE's authorisation page (next bullet). `POST /onboarding/consent` is only for members NSE has enabled for it, and otherwise answers `409 CONSENT_ON_NSE_PAGE`. Follow `journey.steps[].action`, not a fixed order.
   - If `CONSENT.action` is `POST /onboarding/consent`: send `{ "consent": true }` after the user ticks the consent box. The server records IP and time.
   - Then `POST /links` `{ "target": "ACCOUNT" }` returns a link to NSE's authorisation page. **Open it in an in-app browser or webview.** The user ticks "I Agree" and enters an OTP. Offer "Resend link" with `resend: true`.
   - When the user returns to the app call `POST /onboarding/refresh`. It reads NSE's own record and also picks up FATCA or consent finished on NSE's page.
5. **Waiting for activation (the ACTIVATION step).** NSE runs its own checks, and for companies a due-diligence review (done by your operations team in Member Desk; see the README). The app only waits: call refresh, and show `account.status_remark` / `nse.remediation` (NSE's own words, such as "KYC Check is pending") so the user knows why. Once NSE reports the account active it can invest within a few minutes.
   `refresh` returns `status` (`REGISTERED` or `ACTIVE`) and `nse.remediation`. Poll on app resume or with a "Check status" button, not in a tight loop. Show `status_remark` if present.

## 3. Explore tab

All of these read-only calls work before the user is active. They show **Regular plans by default**, since the app sells through a distributor member. Pass `plan=DIRECT` or `plan=ALL` to widen.

**Home shelves** `GET /funds/collections`

```json
[ { "key": "equity_1y", "title": "Top equity funds, 1 year", "sort": "return_1y", "funds": [ /* fund cards */ ] } ]
```

**Filter chips** `GET /funds/categories` → `[{ "scheme_class": "EQUITY", "funds": 567, "categories": [{ "category": "Large Cap Fund", "funds": 34 }] }]`

**Fund list and search** `GET /funds?search=parag&class=EQUITY&category=Large%20Cap%20Fund&sort=return_3y&limit=20&offset=0`

```json
{ "total": 34, "limit": 20, "offset": 0, "funds": [ {
  "scheme_code": "IIIFCRG-GR", "name": "360 ONE Flexicap Fund", "fund_house": "360 ONE Mutual Fund",
  "category": "Flexi Cap Fund", "scheme_class": "EQUITY", "plan": "REGULAR", "option": "GROWTH",
  "min_purchase_amount": 1000, "purchase_allowed": true,
  "nav": 16.7567, "nav_date": "2026-12-17",
  "returns": { "1m": -0.03, "3m": 4.12, "6m": 8.45, "1y": 11.48, "3y": 12.9, "5y": null }, "history_start": "2023-07-06" } ] }
```

- `returns.*` is **`null` when there is not enough history**. Show "NA" or "-", never `0`. Up to `1y` is a plain change; `3y` and `5y` are per year (CAGR). A just-loaded fund may show `nav: null` until its history loads.
- Pagination: `limit` up to 50. Sort by `name` or `return_1m/3m/6m/1y/3y/5y`.

**Fund page** `GET /funds/:code`: the card above plus `variants` (other plans/options of the same fund, with their own `scheme_code`), `has_history` and `unavailable`. The **first open of a fund can take around a second** while its history loads, so show a skeleton. Then call `GET /schemes/:code/nav?range=1Y` for the chart.

- **Rules for the buy and SIP forms** come with the fund page: `rules.purchase` (`min_new`, `min_additional`, `max_additional`, `multiple`, `cutoff`), `rules.redemption` (`min_units`, `min_amount`, ...), `rules.settlement` (for example `T2`), `rules.lock_in_days`, `rules.has_exit_load`, and `sip`: one entry per frequency with `days_of_month` (null when it does not apply), `min_amount`, `max_amount`, `multiple`, `min_installments`, `max_installments`, `account_types`. Use them to validate as the user types and to show only the frequencies the fund offers. Show `rules.purchase.cutoff` as "Orders placed after this time get the next working day's NAV". `null` means no limit or not known; the server checks the same rules and answers `400` (with `details.field`) or `409 SIP_NOT_AVAILABLE` with a message you can show.
- **Chart** `GET /schemes/:code/nav?range=1M|3M|6M|1Y|3Y|5Y|ALL` → `{ latest, change: { absolute, percent, from_date }, points: [{ date, nav }], coverage }`. Up to 366 points. If `points.length < 2` show "History is being built".
- **When will my order be processed?** `GET /market/status?scheme_code=CODE` → `is_trading_day`, `next_trading_day`, `purchase: { cutoff, before_cutoff, processed_on }`, `redemption: { cutoff, before_cutoff, processed_on, expected_payout_date }`, `settlement_type`. Show it next to the Buy and Sell buttons, for example "Order before 2:30 PM today and it is processed today; later it is processed on Monday 21 Dec". Show `expected_payout_date` as "expected", never as a guarantee, and do not call `processed_on` the NAV date. When `available` is false, show nothing rather than guess.
- **Not available, do not draw them:** expense ratio, AUM, risk level, fund manager, holdings (see `unavailable`). Leave these rows out until a data source is added.

**Compare** `GET /funds/compare?codes=A,B,C` (2 to 4) → an array of fund cards, in the order requested.

**Watchlist** `GET /watchlist` (fund cards), `POST /watchlist` `{ "scheme_code" }` (heart icon; saving twice is harmless), `DELETE /watchlist/:code`.

**Calculators** (no login state needed; show the `note` text under the result)

| Call | Parameters |
|---|---|
| `GET /tools/sip` | `monthly_amount` (100+), `annual_return` (0 to 50), `years` (1 to 50, whole) → `invested, value, gain, yearly[]` |
| `GET /tools/lumpsum` | `amount` (500+), `annual_return`, `years` |
| `GET /tools/goal` | `target_amount`, `annual_return`, `years`, optional `current_savings` → `monthly_sip_needed` |

`yearly` is `[{ year, invested, value }]`, ready for a chart. Invalid input is a `400` with the field name.

## 3a. Home sections: Recommended and Due

Two sections for the top of the MF home screen. Both are read-only and cheap (our own records, no call to NSE).

**Due** `GET /due?days=30` (`days` 1 to 90, default 30). Show it first, with a badge from `counts.total`; hide a part that is empty.

```json
{ "as_of": "2026-12-25", "days": 30,
  "counts": { "actions": 2, "sips": 1, "mandates_expiring": 0, "total": 3 },
  "actions": [ { "type": "ORDER_AUTHORISE", "priority": 2, "title": "Authorise your order",
                 "message": "Bandhan Liquid Fund: ₹100", "reference_type": "order", "reference_id": 4,
                 "action": { "label": "Authorise", "method": "POST", "path": "/links", "body": { "target": "ORDER", "id": 4 } } } ],
  "sips": [ { "plan_id": 21, "plan_type": "SIP", "scheme_name": "...", "amount": "500.00", "due_date": "2026-12-28", "days_left": 3, "warning": null } ],
  "mandates_expiring": [ { "mandate_id": 11, "amount": "10000.00", "end_date": "2027-01-05", "days_left": 11 } ] }
```

- `actions[].type`: `TERMS`, `ORDER_AUTHORISE`, `ORDER_PAY`, `MANDATE_AUTHORISE`. Each carries the exact call to make in `action`; for `/links` open the returned `first_holder_link` in an in-app browser. A `TERMS` action opens `action.url` when present. Show `priority` 1 first.
- An order that NSE has marked `INVALID` or cancelled, a paid order, and one older than 7 days are not listed.
- `sips[].warning` is set when the autopay mandate ends before that instalment: show it in amber and offer `POST /mandates`.
- After the investor acts, call `GET /due` again (and `POST /orders/:id/refresh` if you want the order state sooner).

**Recommended** `GET /recommended` → `{ shelves: [{ key, title, note, ranked_by, funds: [fund + rank + reason] }], basis, disclaimer }`.

- Shelves: tax saving (ELSS), core equity, Nifty 50 index funds, hybrid, and "for money you need soon". A shelf with no ranked funds is omitted.
- Each fund is the usual fund object (open it with `GET /funds/:code`), plus `rank` and a plain-language `reason`.
- **Always show `disclaimer` on the screen**, under the shelves, and show `ranked_by`. This is a ranking by past returns, not personal advice, and the app must not call it a "best" or "guaranteed" pick.
- Only Regular, Growth, purchasable funds with enough price history are ranked, so coverage grows as history is loaded (`mf:sync-funds -- --backfill N`).

## 3b. Terms and risk disclosure

`GET /terms` (also inside `GET /journey` as `terms`) → `{ required, accepted, version, url }`. When `required` is true and `accepted` is false, show the terms (open `url`, or your own text for that `version`) before the user's first purchase, SIP or autopay, and send `POST /terms/accept` `{ "version": "<the version you showed>" }`. The server records the time and IP. `409 TERMS_VERSION_CHANGED` means the text you showed is out of date: reload `GET /terms` and show the new one. `409 TERMS_REQUIRED` from a buy, SIP or mandate means the user has not accepted yet. Selling is never blocked by terms.

## 4. Invest

Only when `ready_to_invest` is true. Until then show "Complete your account" on any Invest button.

1. **Lumpsum** `POST /orders/purchase` `{ "scheme_code", "amount" }` (+ `Idempotency-Key`). Validate the amount in the UI from the fund page's `rules.purchase`. For a fund the user already holds, send `"buy_sell_type": "ADDITIONAL"` and that holding's `folio_no` from `GET /portfolio`. For a first purchase omit both. A `400` with `details.field: "amount"` carries a message to show. `422 NSE_REJECTED` shows NSE's reason (for example "Client status is inactive").
> **Verified on UAT (28 Dec):** `payment_mode: MANDATE` is accepted by `POST /payments`. The response has a `payment_url`; the order stays `2FA PENDING` until the investor authorises it there, so open `payment_url` in an in-app browser and then poll `GET /orders/:id`.

> **Until NSE makes the member "trusted", `POST /payments` answers `422 NSE_REJECTED` ("Payment can not be done through API for non-trusted members").** In that case send the investor to NSE's page instead: `POST /links` `{ "target": "ORDER", "id": orderId }` returns `first_holder_link`. Open it in an in-app browser: the investor authorises with an OTP and pays there, then poll `GET /orders/:id` until `payment_status` is `SUCCESS`. Build the screen so either route can be switched on without an app release.

2. **Pay** `POST /payments` `{ "payment_mode": "UPI", "order_ids": [id], "bank_id", "vpa" }`. `UPI` needs `bank_id, vpa`; `NETBANKING` needs `bank_id`; `MANDATE` needs `mandate_id`. Open `payment_url` if one is returned.
   - **`INITIATED` does not mean paid.** Show "Waiting for payment confirmation" and poll `GET /payments/:id`.
   - Never mark an order paid in the UI from a payment-app redirect alone.
3. **Order status** `POST /orders/:id/refresh` → status, allotted units and NAV. Show "Units allotted" when `allotted_units` is set.
4. **Autopay (mandate) and SIP:** `POST /mandates` → authorise with `POST /links` `{ target: "MANDATE", id }` → `POST /mandates/:id/refresh` until `APPROVED`. Then `POST /plans/sip` or `/plans/xsip`, authorise with `POST /links` `{ target: "PLAN", id, action: "REGISTER" }`. Manage with `pause`, `topup`, `modify`, `cancel` under `/plans/:id/...`.
5. **Sell and switch:** `POST /orders/redeem`, `POST /orders/switch` (then authorise with `POST /links` `{ target: "ORDER", id }`).

## 5. Portfolio tab

**Summary** `GET /portfolio`

```json
{ "totals": { "invested": 1280, "current_value": 1800, "gain": 520, "gain_percent": 40.63, "holdings": 1 },
  "allocation": [ { "scheme_type": "EQUITY", "value": 1800, "percent": 100 } ],
  "holdings": [ { "scheme_code": "IIIFCRG-GR", "scheme_name": "...", "folio_no": null, "units": 120, "invested": 1280,
                  "average_nav": 10.67, "current_nav": 15, "nav_date": "2026-12-17", "nav_source": "NSE_NAV",
                  "current_value": 1800, "gain": 520, "gain_percent": 40.63, "needs_review": false } ],
  "notes": [] }
```

- **Empty state:** `holdings: []` means "You have no investments yet", with an Explore button.
- `needs_review: true` or a non-empty `notes` list: show a small "check this holding" badge.
- `nav_source: "ORDER"` means no recent price, so the value uses the last allotment price. Show "Price as of last purchase".
- Tapping a holding opens that fund's page (`GET /funds/:code`) with Buy more and Sell buttons.

**Value chart** `GET /portfolio/history?range=1Y` → `{ points: [{ date, invested, value }], note }`. Draw two lines (invested and value). It is approximate around allotment days, so show the `note` text in small print. An empty `points` list means no chart yet.

## 6. Activity tab

`GET /activity?limit=30` → `{ "events": [...], "next_before": "2026-12-17 10:00:00" }`

```json
{ "type": "ORDER", "id": 12, "at": "2026-12-17 10:00:00", "title": "Purchase: 360 ONE Flexicap Fund",
  "subtitle": null, "amount": 1000, "units": 59.676, "status": "SUBMITTED", "status_group": "DONE", "detail": "Units allotted" }
```

- `type` is `ORDER`, `PLAN`, `MANDATE` or `PAYMENT`. Colour by **`status_group`**: `DONE` green, `IN_PROGRESS` amber, `FAILED` red. Show `detail` and `subtitle` as the second line.
- **Infinite scroll:** pass `next_before` back as `before`. When it is `null` there is nothing more.
- Tapping an item opens the matching detail call: `GET /orders/:id`, `/payments/:id`, `/plans/:id`.

## 7. Statements and tax reports

All three work as JSON (to show on screen) or as a file with `&format=csv` (to share or save). Open the file with the system share sheet; the name is fixed and holds no personal detail.

| Screen | Call |
|---|---|
| Transaction history | `GET /statements/transactions?from=2026-04-01&to=2026-12-18` → `rows: [{ date, type, scheme_name, units, amount, nav, folio_no, order_id }]`. `type` is `PURCHASE, REDEMPTION, SWITCH_IN, SWITCH_OUT` |
| Holdings statement | `GET /statements/holdings` |
| Realised gains (for tax time) | `GET /statements/gains?fy=2026-27` → `summary` per financial year and `rows` per sale (buy date, sell date, cost, proceeds, gain, `holding_days`, `period`) |

- **Show the `note` field on every statement screen** ("Not tax advice. Dates are order dates...").
- `period` is `SHORT` or `LONG` only for equity funds. For other funds it is `null`: show "depends on the fund type" or leave the column empty. Never colour or total it as a tax figure.
- If `warnings` is not empty, show "Some sales could not be matched to purchases. Figures may be incomplete."
- Dates are the day the order was placed, not the allotment date.

## 8. Notifications and deep links

The server sends push notifications and in-app inbox entries through the app's normal notification system. Nothing new to register on the device; the app only has to open the right screen. Each notification carries:

| Field | Example | Use |
|---|---|---|
| `module` | `mutual_fund` | group them under Mutual funds in the inbox |
| `type` | `mf_order_allotted` | icon and wording |
| `screen` | `MfOrderDetails` | the screen to open |
| `reference_type`, `reference_id` | `mf_order`, `12` | the item to load (`GET /orders/12`) |
| `action_url` | `/mutual-funds/orders/12` | web-style fallback link |

| `screen` | Open | Load with |
|---|---|---|
| `MfOrderDetails` | order details | `GET /orders/:id` |
| `MfPaymentDetails` | payment details | `GET /payments/:id` |
| `MfMandateDetails` | autopay details | `GET /mandates` and pick the id |
| `MfPlanDetails` | SIP details | `GET /plans/:id` |
| `MfHome` | the Mutual funds home (also "account ready") | `GET /journey` |

Types: `mf_order_allotted`, `mf_redemption_processed`, `mf_switch_completed`, `mf_order_cancelled`, `mf_payment_success`, `mf_payment_failed`, `mf_mandate_approved`, `mf_mandate_failed`, `mf_plan_registered`, `mf_plan_cancelled`, `mf_plan_paused`, `mf_account_active`, `mf_sip_due` (day before), `mf_mandate_expiring` (15 days before). Always re-read the item from the API when the user taps; never trust the notification text as the current status.

## 9. Profile

- **Bank accounts** `GET /banks` (shows `XXXX1234` only). Add or remove with `POST /banks` and `DELETE /banks/:id` (only for active accounts; before activation use `POST /onboarding/ucc/modify`). The default bank cannot be removed.
- **Account status** `GET /journey` as in section 1.

## 10. Things the app must not do

- Show a payment or order as successful before the server says so.
- Retry a `202` or a timed-out order with a new `Idempotency-Key`.
- Store PAN or bank numbers on the device. Responses only ever return masked values.
- Draw returns of `null` as 0, or invent figures for the unavailable fields.
- Present calculator results as promises of return.

## 11. Not built yet (plan screens without these)

A consolidated account statement (CAS) from the registrars, a tax-ready capital gains report (the current one is FIFO by order date and not tax advice), non-individual (company) accounts, nominee and contact changes after registration, and fund risk, expense-ratio and AUM data.

## 12. What has and has not been proven against NSE

| Proven live on NSE's test system | Cannot be proven on it (NSE does not simulate it) |
|---|---|
| Sign-up, activation, FATCA, authorisation | Money actually leaving the bank |
| Placing a purchase order | Payment confirmation and allotment (units, NAV, folio) |
| Investor authorising the order on NSE's page | Selling (redemption) and switching, which need units |
| Registering and approving an autopay mandate | SIP and XSIP instalments actually running |
| Paying by mandate (accepted) | Payment by UPI or NEFT through our API (needs NSE's "trusted member" switch) |

Build every screen, including holdings and the "units allotted" notification: the code for the right-hand column is complete and unit-tested, but it first runs for real on production with a small amount. See [GO_LIVE.md](GO_LIVE.md).
