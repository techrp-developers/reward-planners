# Go-live runbook

What is left between "works on NSE's test system" and "investors can use it". Do the sections in order. `npm run mf:doctor` (read-only) shows what is still wrong at any point.

## 0. What UAT could not prove

NSE's test system never debits money or allots units. So these have **never run against NSE**, only against our unit tests: payment confirmation, allotment (units, NAV, **folio capture**), redemption, SIP/XSIP instalments, STP/SWP and switch. Step 4 tests them with real money in small amounts.

## 1. Before anything: what only you can provide

| Item | Owner | Notes |
|---|---|---|
| NSE production credentials (member code, login user, API secret, licence key) | Your firm | NSE says they were already sent to the member. Put them in the server's `.env` only. Never in chat or email. |
| Trusted-member status for API payment (NEFT/UPI) and eLOG | NSE (via the regional RM) | Without it investors pay on NSE's page. That works, so it does not block launch. |
| AMC mapping | You, Member Desk > Admin > AMC Mapping | Production: tick only the AMCs you are empanelled with. |
| Terms and risk disclosure text, hosted at a URL | You and your compliance contact | Then set `MF_TERMS_VERSION` and `MF_TERMS_URL`. Investors cannot invest until they accept it. |
| Server's outbound IP whitelisted by NSE | You send, NSE does | The address the server calls out from, not the website address. |

## 2. Staging (NSE UAT from a real server)

1. Whitelist the staging server's outbound IP with NSE.
2. `.env` on staging: the UAT NSE settings, **its own** `MF_DATA_ENCRYPTION_KEY` (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`), **its own** `NSE_CLIENT_CODE_PREFIX` (for example `RS`; the `RP` codes exist on NSE already), `TRUST_PROXY_HOPS`, and `MF_TERMS_*`.
3. `npm run migrate:mf`, then `npm run mf:daily`, then `npm run mf:sync-funds -- --backfill 2000`.
4. `MF_SCHEDULER=on` on **one** server, and remove any Windows or cron jobs for `mf:*`.
5. `npm run mf:doctor`. Expect no FAIL. A WARN for `MF_CALLBACK_BASE_URL` is fine until NSE enables API UPI/net banking.
6. Register a new test investor. NSE activates UAT clients by hand: send them a file with rows `<member id>|<client code>|UCC` and `...|BANK` (header `MEMBER_ID| CLIENT_CODE|PURPOSE |Mandate_id`).

## 3. Production switch

1. A **separate** `.env` for production: production `NSE_BASE_URL` (`https://www.nseinvest.com`), production credentials, a **new** encryption key, **back it up in two places** (without it every stored PAN, bank and KYC value is unreadable), `NSE_CLIENT_CODE_PREFIX` of your choice (it can never change once investors exist), `NODE_ENV=production`, `TRUST_PROXY_HOPS`.
2. Rotate the UAT secret and licence key that were pasted in chat or email.
3. `npm run migrate:mf`, `npm run mf:daily`, `npm run mf:sync-funds -- --backfill 2000`, `MF_SCHEDULER=on`.
4. Send one real push notification to a phone and look at it.
5. `npm run mf:doctor` with no FAIL.
6. First launch to **a handful of staff**, not all customers (feature-flag the Invest tab in the app).

## 4. Day-one checks with real money (staff only, smallest amounts)

Use a liquid fund from an AMC you have mapped. Do them in this order, one at a time, and note what you see.

| # | Do | Expect | If not |
|---|---|---|---|
| 1 | Register a staff investor (own PAN, own bank) | Account ACTIVE after NSE's checks | Check `ucc_remediation` shown in the app |
| 2 | Buy about ₹100: authorise, pay on NSE's page | Payment SUCCESS, then allotment next trading day | `POST /orders/:id/refresh`; ask NSE if still pending after 2 days |
| 3 | **Folio captured** | Order shows `folio_no`, holdings show units | Report the raw allotment row: the folio field name may differ |
| 4 | Units and NAV in Portfolio, "units allotted" notification | Match NSE's statement | Compare `allotments` report with our `orders` row |
| 5 | Sell part of the units | REDEMPTION order accepted; money to the bank in 1-3 working days | Check minimum units and cut-off message |
| 6 | Register a mandate, wait for approval | `APPROVED` (real e-mandate takes about a day) | Mandate report |
| 7 | Start a SIP of the minimum amount | Registered, then first instalment on its date | SIP report; XSIP vs SIP by mandate |
| 8 | Switch a little between two funds | Both legs accepted | Switch rules |
| 9 | Cancel the SIP | Status CANCELLED | |

Stop at the first step that surprises you. Everything the app does is idempotent, so retrying a step is safe, but never place the same purchase twice by hand.

## 5. Rollback and safety

- The routes that place orders, payments and plans honour `drainMode`: turn it on to stop new money movement while existing items keep settling.
- Never delete `mf_*` rows by hand; a lost NSE answer is settled by `refresh` / `mf:settle`, not by re-sending.
