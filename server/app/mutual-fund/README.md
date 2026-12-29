# Mutual fund investing (NSE Invest)

Mobile APIs under **`/v1/mf`**, built on the NSE MF API spec v1.9.7. The article and education CMS is separate and stays at `/v1/mutual-fund`.

> **Verified against NSE UAT (December 2026):** API login, scheme master and NAV downloads, KYC status, UCC registration and modification, FATCA, client authorisation and activation, orders (accepted), investor authorisation, mandate registration and activation, and payment by mandate (accepted). **Cannot be verified on UAT, by NSE's own statement:** payment confirmation, allotment (units, NAV, folio), redemption, SIP/XSIP instalments, STP/SWP and switch, because UAT never debits money or allots units. Those paths are covered by unit tests only and get their first real run in production: see [GO_LIVE.md](GO_LIVE.md). Complete the [UAT checklist](#uat-checklist) before releasing. For a screen-by-screen guide for app developers see [MOBILE_API.md](MOBILE_API.md); to build screens before NSE is ready, run the mock server (`npm run mf:mock`, see MOBILE_API.md section 0a).

## Setup

1. Add the NSE variables to `server/.env` (see `.env.example`). Until they are set, `/v1/mf` answers `503 MF_NOT_CONFIGURED`.
2. Back up `MF_DATA_ENCRYPTION_KEY`. Without it, stored PAN, bank and KYC data cannot be read. Do not change it or `NSE_CLIENT_CODE_PREFIX` once investors exist.
3. Run `npm run migrate:mf`.
4. Ask NSE to whitelist the server's outbound IP and enable the APIs for your API user.
5. Run `npm run mf:sync-schemes`, then schedule it daily. It is not scheduled automatically.
6. Schedule `npm run mf:settle` every 10-15 minutes. It asks NSE about every pending account, order, mandate, plan and UPI payment, so statuses move without the app calling `refresh`.
7. **Scheduling, either way (not both):** set `MF_SCHEDULER=on` and the API process itself runs the three jobs on India time (settle and notify every 10 minutes, daily data at 18:30, reminders at 09:00; see `v1/scheduler.js`). It is **off by default, even in production**, because these jobs call NSE; several server processes are safe (they share the app's database lock). In local development it also needs `ENABLE_LOCAL_SCHEDULED_JOBS=true`. Or leave it off and run the scripts from an external scheduler, below.
   Schedule **`npm run mf:daily`** every evening. It runs the three daily data jobs in order and exits non-zero if one fails (safe to re-run): scheme master (what NSE lets you sell) → AMFI fund data (categories, plans, the day's NAV) → NSE NAV (values holdings). The individual jobs are still available: `mf:sync-schemes`, `mf:sync-funds`, `mf:sync-nav`.
   `npm run mf:settle` now also sends the notifications for whatever changed (see section 8). Run `npm run mf:remind` once a day in the morning (India time) for SIP-due and mandate-expiry reminders. Both take `-- --dry-run` to print instead of send.
8. Once, after the first `mf:sync-funds`: `npm run mf:sync-funds -- --backfill 300` loads full price history and returns for the 300 most likely funds (resumable; run it again with a bigger number for more). Without it a fund's history loads the first time someone opens it.

### Staging checklist (a server NSE UAT can reach, and that can receive NSE's callbacks)

Do these in order. `npm run mf:doctor` at the end tells you what is still wrong.

1. **Ask NSE to whitelist the staging server's outbound IP** for your API user. UAT calls fail from any other address, whatever the credentials. The IP that matters is the one the server uses to call out, not its public website address.
2. Copy the NSE settings and `MF_DATA_ENCRYPTION_KEY` into the server's `.env`. Use a **different** encryption key per environment: data sealed with one key cannot be read with another, so staging cannot read the test client from a developer machine, and that is fine. Also give staging its **own `NSE_CLIENT_CODE_PREFIX`** (for example `RS` instead of `RP`): a fresh database numbers clients from 1, and NSE already holds the codes your development machine used, so the same prefix would collide.
3. Set `MF_CALLBACK_BASE_URL=https://<staging API address>` (no trailing slash, no path), `TRUST_PROXY_HOPS` to the number of proxies in front of the app, and `NODE_ENV=production` only if staging should behave like production.
4. `npm run migrate:mf`, then `npm run mf:daily` once (scheme master, SIP rules, market calendar, fund data, NAV).
5. Scheduling: `MF_SCHEDULER=on`, or schedule `mf:settle`, `mf:daily` and `mf:remind` yourself. Not both.
6. Optional: `MF_TERMS_VERSION` and `MF_TERMS_URL` if you want to test the terms step.
7. `npm run mf:doctor`. The line "The callback address reaches this API from the internet" proves NSE can call back.
8. Register a **new** test investor on staging (a client code that does not exist on NSE yet, or ask NSE to activate it with the UAT activation file: member id, client code, purpose UCC and BANK). The existing client RP00000054 was registered from a development machine and has its details sealed with that machine's key.

**Check your setup at any time with `npm run mf:doctor`.** It only reads, and prints OK / WARN / FAIL for: settings, database tables, scheme master and NAV freshness, how many funds have history, stuck registrations or orders, whether NSE accepts the API login, and whether the code lists are complete.

Tests: `npm run test:mf` (no database or network) and `npm run test:mf:db` (local MySQL only; uses a temporary database and drops it).

## Rules for the app

- Send the usual customer `Authorization: Bearer <token>`.
- Dates are `YYYY-MM-DD`. Money and units are strings, such as `"5000.50"`.
- Never send a client code, EUIN, ARN, account number for payment, or NSE order number. Use the `id` values these APIs return; the server fills in the rest.
- Orders, plans, mandates and payments need an `Idempotency-Key` header (8-64 characters). Create one per user action and reuse it when retrying that same action.

| Response | Meaning | What the app does |
|---|---|---|
| 201 | NSE accepted it | Continue |
| 200 on a repeated key | Nothing was sent again; check `success` and `data.status` | Show the stored result |
| **202**, `pending: true` | NSE's answer was lost; it may or may not have happened | Call the item's `refresh`. **Do not submit again with a new key** |
| 400 | Invalid input (`details.field`) | Fix the form |
| 409 | Not allowed in the current state (`code`) | Show `message` |
| 422 `NSE_REJECTED` | NSE refused it; `message` is NSE's reason | Let the user correct it, then use a new key |
| 502 `NSE_UNAVAILABLE` | NSE could not be reached or gave no usable answer | Check status before retrying |

## Investor journey

`GET /journey` returns every step, `next_step` and `ready_to_invest`. Use it to choose the screen.

### 1. Onboarding

| Step | Call | Notes |
|---|---|---|
| KYC check | `POST /onboarding/kyc/status` `{pan}` | Returns only the verdict. 5 per minute |
| New KYC, if needed | `POST /onboarding/kyc/register` `{amc_code, pan, mobile, email}` | Open the returned `link` |
| Register account (UCC) | `POST /onboarding/ucc` | See below |
| If registration is `UCC_UNKNOWN` | `POST /onboarding/ucc/reconcile` | Asks NSE whether it exists |
| FATCA | `POST /onboarding/fatca` | **Non-demat accounts only** (NSE's instruction). For a demat account the journey shows the step as `INCLUDED` and readiness does not wait for it, because FATCA comes from the depository |
| Consent, paperless single holder | `POST /onboarding/consent` `{consent: true}` | **Only if `MF_ELOG_ENABLED=true`.** Otherwise the journey shows the step as `INCLUDED` and this call answers `409 CONSENT_ON_NSE_PAGE`: the investor consents on NSE's authorisation page (next row). Server records IP and time when enabled |
| Consent, paper or joint | `POST /onboarding/aof` `{file_extension, file_data}` | Base64, up to 5 MB |
| Authorisation | `POST /links` `{target: "ACCOUNT"}` | Open `first_holder_link`; add `resend: true` to resend by email/SMS |
| Activation | `POST /onboarding/refresh` | Until `status` is `ACTIVE`. **NSE decides:** the account is `ACTIVE` only when NSE's Client Detail report says `ucc_status = Active`. Until then `nse.remediation` (also `account.status_remark`) repeats NSE's own words for what is missing, for example `KYC Check is pending` or `FATCA Upload is pending`, and `nse.documents` shows what NSE holds (FATCA, FATCA image, AOF, consent). The journey's last step, `ACTIVATION`, is `IN_PROGRESS` while NSE finishes its checks |

Minimal UCC body for a single resident individual with a physical (non-demat) account. Code values come from NSE's code masters.

```json
{
  "primary_holder_first_name": "RAHUL", "primary_holder_last_name": "SHARMA",
  "primary_holder_dob": "1990-06-15", "primary_holder_pan": "ABCPS1234K", "primary_holder_kyc_type": "K",
  "tax_status": "01", "gender": "M", "occupation_code": "01", "holding_nature": "SI",
  "client_type": "P", "div_pay_mode": "04", "paperless_flag": "Z",
  "address_1": "FLAT 12", "city": "MUMBAI", "state": "MA", "pincode": "400001", "country": "INDIA",
  "email": "rahul@example.com", "indian_mobile_no": "9876543210", "communication_mode": "E",
  "mobile_declaration_flag": "SE", "email_declaration_flag": "SE",
  "nomination_opt": "Y", "nomination_authentication": "O",
  "banks": [{ "account_type": "SB", "account_no": "123456789012", "ifsc": "SBIN0000018" }],
  "nominees": [{ "name": "SUNITA SHARMA", "relationship": "02", "applicable": "100", "minor_flag": "N" }]
}
```

NSE UAT rejects a nominee relationship written as a word and accepts only the codes `01` to `23`. Which code means which relationship still has to come from NSE's code master. Setting `nomination_opt` to `N` still needs a `nomination_authentication` (`O` is fine). Fix a registration that is not active yet (for example a wrong bank account) with `POST /onboarding/ucc/modify`, which takes the same body.

Joint, minor and demat accounts need extra fields; the 400 response names each missing one. The full list is in `v1/payloads/ucc.js`.

FATCA body: `place_of_birth, country_of_birth, address_type, tax_res1, tpin1, id1_type, source_of_wealth, income_slab, pep_flag, occupation_code, occupation_type`.

Banks and documents: `GET|POST /banks`, `DELETE /banks/:id`, `POST /banks/:id/cancelled-cheque`, `POST /banks/:id/consent`, `POST /onboarding/poa`.

#### Non-individual accounts (companies, trusts, HUF and similar)

These need two extra documents and a due-diligence review by NSE. Most of it is done by your operations team in **NSE Member Desk**, not by the investor in the app. Steps, as NSE gave them:

1. **Register the client** (Master → Client Registration, or the API with that entity's tax status).
2. **AOF (account opening form):** Utilities → AOF Download → enter the client code or name → download the form. Have it filled and signed, then upload the image: Utilities → upload AOF. API equivalent: `POST /onboarding/aof` (`{file_extension, file_data}`).
3. **FATCA for the entity:** Utilities → FATCA pre-printed download. Then on the main Member Desk screen open Forms → FATCA Registration and enter it. Have the printed form signed and upload its image: Utilities → upload FATCA image. API equivalent for the image: `POST /onboarding/fatca-image` (the file is always filed under the account's own PAN; individuals are refused). The entity FATCA record itself (`FATCA_COMMON`) is **not** built in the API; use Forms → FATCA Registration.
4. **Wait for NSE's due diligence.** Check the client with `POST /onboarding/refresh` (it reads NSE's Client Detail report). When `ucc_status` becomes `Active` the client can transact within about 5 minutes. While it is not, `nse.remediation` and `nse.documents` (`aof`, `fatca_image`) show what NSE still lacks.

What is **not** ready for companies in the app: the account form still assumes an individual (gender is required, nominee and KYC fields are individual-oriented), and NSE's code for company tax status is not confirmed (get it with the dropdown extraction under Setup). Run company onboarding from Member Desk until that is done.

**Code lists for the form:** `GET /masters` returns each field's options with `verified` and `complete` flags (see `v1/masters.js`). NSE's own list of codes is a separate workbook that is not in the API spec, so only codes confirmed on UAT carry a label, and `ready_for_launch` stays `false` until NSE's masters are added. **Do not release the account form until it is `true`.**

**Why consent is usually on NSE's page:** the eLOG call (our app uploading the investor's consent) works only for members NSE has enabled; on UAT it answered "MEMBER IS NOT TRUSTED". The authorisation page records the investor's consent itself and works for every member, so `MF_ELOG_ENABLED` defaults to off. Turn it on only after NSE confirms the member is enabled.

### 2. Buy

1. `GET /schemes?search=&amc_code=&limit=&offset=`
2. `POST /orders/purchase` `{scheme_code, amount, buy_sell_type?, folio_no?, mandate_id?}`
3. `POST /payments` `{payment_mode, order_ids: [id], ...}`, then open `payment_url` if returned.

| `payment_mode` | Also send |
|---|---|
| `UPI` | `bank_id, vpa` |
| `NETBANKING` | `bank_id` |
| `MANDATE` | `mandate_id` |
| `NEFT` | `utr_no` |
| `CHEQUE` | `bank_id, cheque_no, cheque_date` |

4. `GET /payments/:id`. `INITIATED` does **not** mean paid.
5. `POST /orders/:id/refresh` for NSE's order status and allotted units.

`POST /orders/:id/utr` records a bank transfer reference. `POST /orders/:id/cancel` cancels an order.

### 3. Sell and switch

- `POST /orders/redeem` `{scheme_code, folio_no, amount | units | all_units: "Y"}`; demat also needs `bank_id`.
- `POST /orders/switch` `{from_scheme_code, to_scheme_code, folio_no, amount | units | all_units}`
- Then `POST /links` `{target: "ORDER", id}` for the investor to authorise it.

### 4. Mandates and systematic plans

- Mandate: `POST /mandates` `{bank_id, mandate_type: "E"|"X", amount, start_date, end_date}`. Authorise with `POST /links` `{target: "MANDATE", id}`, then `POST /mandates/:id/refresh` until `APPROVED`. Type `X` also needs `POST /mandates/:id/image`.
- XSIP: `POST /plans/xsip` `{scheme_code, amc_code, amount, frequency, start_date, installments, mandate_id}` (approved mandate required). `DAILY` needs `end_date` instead of `installments`.
- SIP: `POST /plans/sip`, same fields; the mandate is optional.
- STP: `POST /plans/stp` `{from_scheme_code, to_scheme_code, frequency, start_date, installments, amount | units, folio_no}`
- SWP: `POST /plans/swp` `{scheme_code, bank_id, frequency, start_date, installments, amount | units, folio_no}`
- Demat STP and SWP accept `units` only.
- Authorise with `POST /links` `{target: "PLAN", id, action: "REGISTER"|"CANCEL"|"TOPUP"|"STEPUP"}`.

| Action on `/plans/:id` | Body |
|---|---|
| `refresh` | none |
| `topup` (SIP, XSIP) | `{topup_amount, start_date, end_date}` |
| `cancel` | SIP/XSIP: `{reason_code: "01"-"13", remarks}` (remarks required for 13). Daily XSIP also `cancel_date`, at least 2 days ahead |
| `pause` (SIP, XSIP) | `{pause: "Y"|"N", effective_date}` |
| `amc-pause` (SIP) | `{modification_type: "PAUSE"|"UNPAUSE", installments, pause_from?}` |
| `modify` | any of `{amount, units, folio_no, email, mobile}` |
| `umrn` (SIP) | `{mandate_id}` |

A cancellation shows `CANCEL_REQUESTED` until `refresh` finds it in NSE's cancellation report.

### 5. Reports

`GET /reports` lists the names. `GET /reports/:name?from_date=&to_date=` returns only the signed-in investor's rows, in NSE's own field names. Date ranges are limited to 6, 7 or 30 days depending on the report.

### 6. My investments: holdings and charts

| Endpoint | Returns |
|---|---|
| `GET /portfolio` | `totals` (invested, current value, gain, gain %), `allocation` by scheme type, and `holdings` (units, average cost, current NAV and its date, value, gain, `needs_review`) |
| `GET /portfolio/history?range=` | `points: [{date, invested, value}]` for a value-over-time line chart |
| `GET /schemes/:code/nav?range=` | `points: [{date, nav}]`, `latest`, `change` over the range, and `coverage` for a price chart |

`range` is `1M, 3M, 6M, 1Y, 3Y, 5Y` or `ALL` (default `1Y`). Charts return at most 366 points.

- **Where the numbers come from:** holdings are computed from the user's own orders that have allotted units, with the average-cost method, and priced with the newest stored NAV. `nav_source: "ORDER"` means no stored NAV exists yet, so the last allotment NAV is used.
- **Price history is built by us.** NSE's NAV file holds only the latest NAV per scheme, so run `npm run mf:sync-nav` **once a day, in the evening** (schedule it like `mf:sync-schemes`). History starts on the first run; the chart's `coverage.note` says so when there are fewer than two points. About 31,000 rows are stored per day (roughly 11 million a year), so plan to prune very old rows or restrict to held schemes if storage matters. Apply the table with `npm run migrate:mf`.
- **Limits:** a switch placed by amount cannot tell how many units left the source scheme, so that holding is flagged `needs_review`. SIP/XSIP instalments show only once they exist as orders. The value chart dates each order by the day it was placed, so it is approximate around allotment days. Verified live: the NAV file download and parsing, and every SQL query. The holdings figures have been tested only with orders created by the tests, because no real order has been allotted on UAT yet.

### 7. Explore funds, watchlist, calculators, activity

| Endpoint | Returns |
|---|---|
| `GET /funds?search=&class=&category=&amc=&plan=&option=&sort=&order=&limit=&offset=` | Paged fund list with NAV and returns. `class` is `EQUITY, DEBT, HYBRID, SOLUTION, OTHER`. `sort` is `name` or `return_1m/3m/6m/1y/3y/5y` (funds with no history sort last) |
| `GET /funds/categories` | Classes and categories with fund counts, for filter chips |
| `GET /funds/collections` | Shelves such as "Top equity funds, 1 year", from funds that have returns |
| `GET /funds/:code` | Fund page: details, returns, other plans of the same fund (`variants`), `has_history`, and `unavailable` (what is not published) |
| `GET /funds/compare?codes=A,B,C` | 2 to 4 funds side by side |
| `GET /watchlist`, `POST /watchlist` `{scheme_code}`, `DELETE /watchlist/:code` | The user's saved funds (adding twice is harmless, max 100) |
| `GET /activity?limit=&before=` | One newest-first timeline of orders, payments, plans and mandates, each with `status_group` `DONE / IN_PROGRESS / FAILED`. Pass `next_before` as `before` for the next page |
| `GET /tools/sip`, `/tools/lumpsum`, `/tools/goal` | Calculators (see MOBILE_API.md for parameters). Illustrations at an assumed rate, not forecasts |

- **Regular plans by default.** This app is a distributor (NSE member type MFD), and NSE's master holds about 13,000 purchasable Regular plans but only 21 Direct Growth ones. Lists, categories and shelves default to `plan=REGULAR&option=GROWTH` and only purchasable funds; use `plan=DIRECT` or `plan=ALL` to widen. Funds hidden by default: the `-L1` style duplicate codes (higher-ticket copies of the same fund).
- **Where the data comes from.** NSE says what can be bought and the minimum amounts. AMFI's public NAV file adds the fund house, category, plan and option, matched to NSE by ISIN (14,320 of 15,642 UAT schemes matched). Price history comes from mfapi.in, one fund at a time. Only AMFI scheme codes are sent to these hosts, never investor data, and the client refuses any other host (see `v1/utils/publicHttp.js`).
- **What is not available:** expense ratio, AUM, risk level, fund manager and portfolio holdings are not in NSE's data or the free public files, so the fund page lists them under `unavailable` instead of inventing them. Adding them needs another data source or a paid provider.
- **If the public sources are down** funds still list and can still be bought; fund pages simply show no history until the source is back (a failed download is not retried for an hour).
- **Rankings only cover funds whose history is loaded.** Run the backfill (Setup step 8) so shelves and sorting are meaningful.
- Returns up to 1 year are the plain change; longer periods are annualised (CAGR). A period is `null` when the history does not reach back that far.

### 7b. Home sections: Recommended and Due

- `GET /due?days=30`: what needs the investor's attention. `actions` (authorise an order, pay, approve a mandate, accept terms, each with the exact call to make), `sips` (instalments coming up, with a warning when the mandate ends first) and `mandates_expiring`. It reads our own records only, so it is as fresh as the last `refresh` or `mf:settle`.
- `GET /recommended`: rule-based shelves (ELSS, core equity, Nifty 50 index funds, hybrid, short-term money), ranked by 3-year return (1-year for the short-term shelf) among Regular, Growth, purchasable funds that have enough history. Every response carries the rule (`basis`) and the risk warning (`disclaimer`). It is a ranking, not personal advice.
- NSE refuses an order for a fund house that is not mapped to the member (Axis and Bajaj were refused on UAT). Until the mapping is complete, set `MF_RECOMMEND_ONLY` (for example `Bandhan,SBI`) so the shelves only list funds you can actually sell.
- Coverage: a fund with no price history has no return and is not ranked. Run `npm run mf:sync-funds -- --backfill 2000` once before launch.

### 8. Notifications

Events go through the app's existing notification system (`notifyUserAndWait`: FCM push plus the in-app inbox, with its own consent and quiet-hours rules; these are all transactional types, which are always delivered). The module does not hook each status change. `mf:settle` reads the saved state after settling and emits one event per item and state, each with a fixed `idempotency_key` such as `mf:order:12:allotted`, and the inbox ignores a key it already has. So it is safe to run often, and it does not matter which code path (app refresh, settle job, payment callback, admin release) changed the status.

| Event | When | Key |
|---|---|---|
| Units allotted / redemption processed / switch completed | order has allotted units | `mf:order:ID:allotted` |
| Order cancelled | order status `CANCELLED` | `mf:order:ID:cancelled` |
| Payment received / did not go through | payment `SUCCESS`, or `FAILED` after NSE started it | `mf:payment:ID:success` / `:failed` |
| Autopay approved / setup failed | mandate `APPROVED`, or `FAILED` after NSE accepted it | `mf:mandate:ID:approved` / `:failed` |
| SIP registered / cancelled / paused | plan status | `mf:plan:ID:registered` / `:cancelled` / `:paused:DATE` |
| Account ready | investor `ACTIVE` | `mf:investor:ID:active` |
| SIP due tomorrow | `mf:remind`, from the plan's start date, frequency, instalments and end date (no daily-SIP reminders) | `mf:plan:ID:due:DATE` |
| Autopay expiring | `mf:remind`, mandate ends within 15 days | `mf:mandate:ID:expiring:DATE` |

- Failures the user already saw on screen (an order or payment refused at once) are not sent again as push notifications.
- Only changes in the last `MF_NOTIFY_WINDOW_HOURS` (default 24) are scanned, so keep `mf:settle` running. If it is down for longer than that window, events for that gap are not sent.
- Payload fields the app can rely on: `module: "mutual_fund"`, `type` (`mf_order_allotted`, `mf_payment_failed`, ...), `reference_type` (`mf_order`, `mf_payment`, `mf_mandate`, `mf_plan`, `mf_account`), `reference_id`, `screen` (`MfOrderDetails`, `MfPaymentDetails`, `MfMandateDetails`, `MfPlanDetails`, `MfHome`) and `action_url`.
- **Not verified live:** the dry run was checked against real data, but no real push has been sent, and the `screen` names are new, so the app must handle them.

### 9. Statements

| Endpoint | Returns |
|---|---|
| `GET /statements/transactions?from=&to=` | Allotted purchases, redemptions and switches (a switch is two rows) in the range (default last 12 months, at most 5 years) |
| `GET /statements/holdings` | Current holdings with value and gain |
| `GET /statements/gains?fy=2026-27` | Realised gains by financial year, FIFO, with a `summary` per year and any `warnings` |

Add `&format=csv` for a spreadsheet file (`Content-Disposition: attachment`, never cached; text cells that could run as spreadsheet formulas are defused).

- **Dates are the order date**, because NSE's allotment date is not stored.
- **FIFO**, per scheme and folio. A switch placed by amount cannot be matched to units, so it appears in `warnings` instead of being guessed.
- **Not tax advice.** `period` (`SHORT`/`LONG`, 12 months) is filled only for equity funds; it is `null` for debt, hybrid and others because the rules depend on the fund type and the law on the sale date. Show the `note` text with every statement.
- Gains from funds bought before the app existed (or in another folio) are not known, so selling units with no recorded purchase gives a warning.

### 10. Rules enforced before an order is sent

NSE's scheme master and SIP master carry each fund's rules. The server checks them **before** an order, redemption or SIP is saved or sent, so the investor gets a plain message at once (`400` with `details.field`, or `409 SIP_NOT_AVAILABLE`) instead of an NSE rejection afterwards, and nothing is written. The same rules are on the fund page (`GET /funds/:code` → `rules`, `sip`) so the form can validate as the user types.

- **Purchase:** minimum for a new or an additional purchase, maximum additional purchase, and multiples. A multiple of Re 1 or less is not enforced (NSE's treatment of paise is not documented); only real steps such as multiples of ₹500 are.
- **Redemption:** minimum and maximum units and amount. "Sell everything" skips the minimums.
- **SIP/XSIP:** the frequency must exist for the fund and the investor's account type (demat or physical), then minimum, maximum and multiple of the amount, instalment count, and the start day for monthly and longer plans. Weekly and fortnightly start dates are left to NSE because the numbers in NSE's file are not clearly days of the month.
- **Conservative by design:** a missing or zero rule is skipped, and a fund with no stored rules is never blocked. NSE still validates everything.
- The SIP master (about 50,000 rows) is loaded by `mf:daily`.

**Folios:** NSE assigns the folio when units are allotted. It is read from the allotment report (`foliono`) and saved on the order, so holdings, selling, switching and top-ups can use it. A folio the user typed is never overwritten.

**Terms and risk disclosure:** set `MF_TERMS_VERSION` (for example `2026-12-01`, and optionally `MF_TERMS_URL`) and a purchase, SIP, XSIP or autopay mandate needs that version accepted first (`409 TERMS_REQUIRED`). `GET /terms` returns the status (also in `GET /journey` as `terms`) and `POST /terms/accept {version}` records user, version, time and the server-seen IP. Changing the version asks everyone again. Selling is never blocked. Empty = off.

**Abuse limits:** signed-in reads are limited to 120 a minute per user, and fund pages, comparisons and price charts to 40 (opening a fund can make the server call a free public data source). The server also caps those outside downloads at 4 at once and 120 a minute in total; past that a fund page simply shows without history for now, and the paced backfill job is exempt.

**Retention:** `npm run mf:prune` (weekly) deletes stored NSE prices older than 90 days (`-- --days N`), always keeping each fund's newest. Charts use the full AMFI history, so only recent NSE prices are needed.

### 11. Market days and cut-offs

`GET /market/status` (optionally `?scheme_code=`) says whether the market is open today (India time), the next trading day, and for a fund: its purchase and redemption cut-off times, the trading day an order placed now is **processed on** (today before the cut-off on a trading day, otherwise the next trading day), and the **expected payout date** for a redemption (the calendar's funds pay-out date for the fund's settlement type, shown as expected, never as a promise). It comes from NSE's settlement calendar (`file_type SET`, loaded by `mf:daily`) and each fund's cut-off and settlement type from the scheme master. It does **not** say which day's NAV applies: that also depends on when the money is received. With no calendar loaded it answers `available: false`. `mf:doctor` warns when the stored calendar ends within two weeks.

### 12. Support view

`GET /admin/investors?status=&limit=&offset=` (dashboard login) returns counts per status and the investors in a status, with masked PAN only, so support can see who is stuck (`UCC_UNKNOWN`, `UCC_FAILED`, `REGISTERED` for days).

## Statuses

| Item | Values |
|---|---|
| Account | `UCC_SUBMITTING, UCC_UNKNOWN, UCC_FAILED, REGISTERED, ACTIVE` |
| Order | `SUBMITTING, UNKNOWN, SUBMITTED, FAILED, CANCELLING, CANCELLED` |
| Order payment | `PENDING, INITIATED, SUCCESS, FAILED, NOT_REQUIRED` |
| Payment | `SUBMITTING, UNKNOWN, INITIATED, AWAITING_CONFIRMATION, SUCCESS, FAILED` |
| Mandate | `SUBMITTING, UNKNOWN, REGISTERED, APPROVED, FAILED` |
| Plan | `SUBMITTING, UNKNOWN, REGISTERED, PAUSED, CANCELLING, CANCEL_REQUESTED, CANCELLED, FAILED` |

## Backend notes

Layout under `v1/`: `routes` → `controllers` → `services` → `nse` (transport), `payloads`, `models` (SQL).

- **Isolation:** the client code always comes from the signed-in user. Report rows that are not attributably theirs are dropped.
- **No blind retries:** the row is saved before NSE is called. A lost answer becomes `UNKNOWN`.
- **Data protection:** PAN, account numbers and the UCC form are AES-256-GCM encrypted. NSE request and response bodies are not logged.
- **Payment callbacks:** NSE documents no signature. UPI success is confirmed with the status API. A net banking success is never marked paid from the callback; a reported failure frees the order for another attempt. The app's request logger records URLs, including the secret callback token, so restrict log access.
- **Client IP:** set `TRUST_PROXY_HOPS` behind a proxy, or eLOG records the proxy's IP.

### Security

Reviewed in December 2026. What is in place, and where it is tested (`v1/tests/security.test.js` and the database test):

- **Access control:** every route needs a signed-in user except NSE's payment callback (identified by a 192-bit random token) and the admin routes (dashboard admin login). A test walks every declared route and fails by name if a new one is reachable without signing in. Records are looked up by id **and** user, so one user can never read, change or pay for another's order, payment, plan, mandate or bank account.
- **Personal data:** PAN, bank accounts and the registration form are AES-256-GCM encrypted with a fresh random IV each time; duplicates are found with a keyed HMAC, not a plain hash, so a leaked database cannot be brute-forced back to PANs. Responses carry masked values only; no NSE request or response body is logged.
- **Injection:** every query is parameterised; table names, columns and sort fields come from allow-lists, and LIKE wildcards are escaped. The database test throws `' OR '1'='1`, `UNION SELECT` and `DROP TABLE` at real MariaDB. Request bodies are copied through an allow-list, so `__proto__` and unknown fields are ignored. Query values must be single strings (arrays and repeated parameters get `400`).
- **Outbound calls:** the public data client refuses any host except AMFI and mfapi.in, including after redirects; a user can only cause a download for a validated, numeric scheme code, capped per minute.
- **Logs:** the payment callback token is removed from request logs (`utils/redactUrl.js`, applied in `app.js`). The `NSE_DEBUG_ERRORS` switch that prints NSE's raw error bodies is ignored against production.
- **Spreadsheets:** CSV cells that could run as formulas are defused; files are never cached.
- **Payments:** a callback is never trusted for money: UPI is confirmed with NSE's status API, and a net banking "success" is not treated as paid. A net banking "failed" does free the orders for another attempt, so keep the callback token out of logs and backups.
- **Open items, and what to do:**
  - **Rotate the NSE API secret and license key.** They were pasted into chat and email; ask NSE to reissue them before production.
  - **Back up `MF_DATA_ENCRYPTION_KEY` separately from the database.** Without it, stored PAN and bank data cannot be read; with it next to a database dump, it can.
  - **Dependencies:** `npm audit --omit=dev` reports 56 advisories across the whole app (3 critical, 33 high), most in packages other modules use (express, axios, mysql2, multer, nodemailer, ws, puppeteer, xlsx and others). None of this was changed here; plan a separate, tested upgrade.
  - The encryption key also keys the duplicate-detection HMAC. That is acceptable, but separate keys per purpose would be cleaner; changing it needs a data migration, so it was left.
  - Behind a proxy set `TRUST_PROXY_HOPS`, or rate limits and recorded IP addresses see only the proxy.

### Known gaps

- A net banking, mandate, NEFT or cheque payment becomes `SUCCESS` when NSE's order lifecycle report says so (or units are allotted), which happens on `refresh` or `mf:settle`.
- A payment stuck in `UNKNOWN` or `INITIATED` can be released by an admin with `POST /v1/mf/admin/payments/:id/release` `{confirm_not_paid: true, note}`. Check with NSE and the bank first: releasing lets the orders be paid again.
- A lost SIP/XSIP top-up answer is settled from NSE's top-up report on `refresh` or `mf:settle`, matching on the parent plan and top-up amount.
- A plan modification is submitted, and the stored amount or units change when `refresh` / `mf:settle` finds them changed in NSE's registration report (it may first need investor authorisation).
- NSE's bank API supports only `ADD` and `DEL`, so the default bank cannot be changed after registration.
- A consent document is only checked for a registrar rejection (eLOG / AOF upload report). A rejection resets consent to `PENDING` with the reason in `status_remark`; acceptance is not recorded.
- Statements use order dates (no allotment date is stored), and there is no consolidated account statement (CAS) from the registrars.
- The NAV file is parsed and stored daily (`mf:sync-nav`). The settlement calendar file (`SET`) is parsed and stored by `mf:daily` and drives the market-open and cut-off messages.
- The folio number is copied from NSE's allotment report (`foliono`) into the order when units are allotted. Until then (a first purchase) holdings show no folio. This has only been exercised with test data, because no UAT order has been allotted.
- An account stays `REGISTERED` until NSE's own report says `ucc_status` Active. `mf:settle` re-checks every waiting account (for up to 60 days) and sends the "account ready" notification when it flips.
- A UCC that is not yet active can be corrected with `POST /onboarding/ucc/modify` (same body as registration; the PAN cannot change). NSE applies it only after the investor authorises again.
- **Folio service requests (nominee, contact, bank, dividend and broker changes, folio consolidation; `NFT/NOM`, `NFT/COC` and others)** are not built. They act on an existing folio, which cannot exist on UAT until a real order is allotted, and they use code lists NSE has not supplied (nominee relationships, declaration flags). Build them once a UAT folio and the code masters are available.
- Not built: non-individual onboarding (`FATCA_COMMON`, `FATCAIMG`; also needs NSE's tax-status codes), member back-office reports, the 2FA, client authorization and AMC pause reports, and `CHANGE_API_SECRET` (an admin operation that should not be an app API).

## UAT checklist

Change a path with `NSE_PATH_OVERRIDES` (keys are in `v1/nse/endpoints.js`).

- [ ] **Authentication.** The password matches `crypto-js` 4.1.1 output. If NSE rejects it, check credentials and IP first, then try `NSE_PBKDF2_DIGEST=sha256`.
- [ ] **UCC path.** The spec uses `CLIENTCOMMON183`; NSE's May 2025 collection posts the same 178 fields to `CLIENTCOMMON`.
- [ ] **Other paths that differ in the collection:** `eLOG` (`ELOG`), `SIPUMRN` (`/v2/fileupload/SIPUMRN`), `AOF_IMAGE_UPLODA_REPORT` (`AOF_IMAGE_UPLOAD_REPORT`).
- [ ] **SWP amount key.** Sent as `installmenamount`, as in NSE's samples; the spec table says `installment_amount`.
- [ ] **Step-up key.** Sent as `step_up_amount`, as in the spec table; the collection has `step_up_amout`.
- [ ] **Scheme master headers.** The spec does not list them. Confirm the sync reads them and fills `purchase_allowed` and `redemption_allowed` (`COLUMNS` in `v1/services/schemeService.js`).
- [x] **Activation:** confirmed live: the Client Detail report (`CLIENT_DETAIL_REPORT`) returns `ucc_status` (`Inactive`) and `ucc_remediation` (`KYC Check is pending`). It took a day to return data for a client registered the previous day, and its `auth_status` filter takes `PENDING, SUCCESS, REVIEW` and `date_type` takes `AUTH_SENT_DATE, AUTH_DONE_DATE, MODIFIED_DATE`. The `Active` word itself has not been seen yet (no UAT client is active).
- [ ] **Other status words and report fields:** (the activation word is covered above) On UAT the `CLIENT_AUTHORIZATION` report shows `auth_status SUCCESS` and a bank status that stayed `PENDING` while NSE answered "Client status is inactive"; the word for a verified bank is not yet known. Also mandate `APPROVED`, modification success and failure, XSIP report registration number.
- [x] **Code masters:** all account-form and FATCA (individual) lists were copied from NSE's Member Desk dropdowns on 2026-12-19 (`v1/masters.js`). The bank account type (Savings `SB`, Current `CB`) is confirmed too, so `ready_for_launch` is true for individuals. Entity FATCA lists (FFI, GIIN, NFFE category, UBO codes) were also seen but are not built, because company accounts are not supported.
- [x] **UAT payments (NSE, 24 Dec 2026):** "there is no service provider in UAT, hence payment will not trigger. It is for testing purpose only." A UPI or net banking payment on UAT therefore cannot take real money. It also means such a payment will not complete by itself, so a full buy-to-allotment test needs a mandate or an order paid another way.
- [x] **Payments through the API need a "trusted member" (found 25 Dec 2026):** a NEFT payment sent with `POST /payments` was refused by NSE with "Payment can not be done through API for non-trusted members" (the same gate as eLOG). Until NSE enables it, an investor pays on NSE's own page: `POST /links` `{target: "ORDER", id}` returns the page where they authorise (OTP) and then pick UPI, net banking, NEFT or mandate. The app learns the result from the order status report (`refresh` / `mf:settle`). Ask NSE to enable trusted-member status for member 1002093 (payments and eLOG) if you want the app to take payments itself.
- [x] **Payment by MANDATE through the API works (28 Dec 2026):** after NSE activated the UAT mandate, `POST /payments` with `payment_mode: MANDATE` was accepted ("successfully done", status `INITIATED`, with a `payment_url`). The same API had refused NEFT as "non-trusted member", so check each payment mode separately. The order still showed `2FA PENDING`: the investor must authorise it on NSE's page (the `payment_url`, or `POST /links`) before NSE processes it.
- [ ] **UAT mandates:** NSE activates a UAT mandate by hand. Register the mandate through the API, then send NSE the activation file with a row `1002093|<client code>|MANDATE|<mandate id>` (header `MEMBER_ID| CLIENT_CODE|PURPOSE |Mandate_id`), the same format as the `UCC` and `BANK` rows.
- [x] **AMC mapping is self-service (NSE RM, 29 Dec 2026):** an order for an AMC the member has not mapped is refused with "Amc of given scheme is not mapped with member". In Member Desk go to **Admin > AMC Mapping**, tick the AMCs and save. Axis (`AXISMUTUALFUND_MF`) and Bajaj (`BAJAJ`) were refused before ticking and accepted after. In production tick only the AMCs you are empanelled with.
- [x] **UAT never allots units (NSE RM, 29 Dec 2026):** "In UAT actual money is not debited and units are not allotted. It will only show you the journey of the full transaction till payment." A paid order stays `PAYMENT CONFIRMATION PENDING`. Allotment, folio capture, redemption, SIP instalments and switch can only be run for real in production.
- [ ] **Trusted member** (API payment by NEFT/UPI, eLOG): requested from the regional RM; NSE asked for the request and response of the refused payment.
- [ ] Not yet answered by NSE: whether NEFT with a test UTR marks an order paid on UAT, and whether callback addresses must be registered.
- [ ] Run one full journey: register, activate, buy, pay by each enabled mode, allot, mandate, XSIP, cancel, redeem.
