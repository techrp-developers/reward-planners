# Ekart production configuration

Required environment variables:

```env
EKART_CLIENT_ID=client-id-from-ekart-onboarding
EKART_USERNAME=your-api-username
EKART_PASSWORD=your-api-password
```

Optional settings:

```env
EKART_BASE_URL=https://app.elite.ekartlogistics.in
EKART_TIMEOUT_MS=15000
EKART_SERVICE_TYPES=SURFACE,EXPRESS
```

`EKART_SERVICE_TYPES` accepts `SURFACE`, `EXPRESS` or both, comma separated.

## How a courier is chosen

Checkout quotes every enabled provider and uses the cheapest serviceable rate.
Ekart is enabled once its credentials are set; XpressBees is enabled unless
`XPRESS_ENABLED=false`. A provider that errors while quoting is skipped.

XpressBees keeps quoting even when the account cannot be used, so a failing
quote is not a reliable signal. Turn it off with the flag, not by waiting for
errors.

Booking starts with the courier quoted to the customer. After a failure the
next attempt uses the other provider, so a bad provider cannot use up all five
attempts. The customer's shipping charge stays as quoted.

If a booking times out, the courier may have created the shipment anyway. Retries
stop and ops is alerted, because booking elsewhere could ship the order twice.
Check the courier panel before rebooking.

## Customer delivery choice

Customers choose a speed, not a courier brand. Both checkout GET endpoints accept
`delivery_preference` (`cheapest` by default, or `fastest`) and return
`deliveryChoices`:

```json
[
  { "preference": "cheapest", "label": "Standard delivery", "shipping_total": 45,
    "payable_amount": 545, "delivery_days": 7, "estimated_delivery_date": "..." },
  { "preference": "fastest", "label": "Fastest delivery", "shipping_total": 90,
    "payable_amount": 590, "delivery_days": 3, "estimated_delivery_date": "..." }
]
```

Show the entries as options. Send the chosen `delivery_preference` with `POST
cart` or `buy-now`, with `expected_total` set to that entry's `payable_amount`.
Apps that send nothing keep today's cheapest behaviour. Fastest appears only when
it really arrives sooner.

Vendor pickup addresses are registered with Ekart automatically on first
booking, and again if the address changes.

## Live test orders without Razorpay

```env
ECOMMERCE_PAYMENT_BYPASS=true
ECOMMERCE_PAYMENT_BYPASS_USER_IDS=24
```

For these user IDs, `POST create-order` marks the order paid without calling
Razorpay and returns `bypassed: true` and `paymentStatus: "paid"`. The app should
then open the success screen instead of Razorpay. Everything after payment is
real: stock, invoices, messages and courier booking. Refunds complete locally.

Turn this off after testing. These orders are marked by `payment_method =
'test_bypass'` and IDs starting with `bypass_`.

## Deploying returns, exchanges and webhooks

1. `npm run migrate:ecommerce-returns` (additive, safe to re-run). Run it
   **before** starting the new code.
2. Set `EKART_WEBHOOK_SECRET`, then deploy and restart.
3. `node scripts/register-ekart-webhooks.js https://your-api-host`
4. Keep `RUN_SCHEDULED_JOBS=true` on exactly the process that books and tracks.

The Ekart document does not name the webhook signature header or encoding. Any
header holding the SHA-256 HMAC of the body (hex or base64) is accepted. If real
deliveries are rejected, the log lists the header names received. The 15 and 30
minute crons keep parcels up to date either way.

## Return and exchange journey

| Stage | Meaning | Who moves it on |
| --- | --- | --- |
| `pickup_pending` > `pickup_booked` > `picked_up` > `in_transit` | reverse pickup | courier tracking |
| `received` | seller has the item | vendor or manager inspects |
| `refund_pending` > `completed` | return refunded | automatic, retried by cron |
| `replacement_pending` > `replacement_booked` > `replacement_in_transit` > `completed` | exchange | automatic after a passed inspection |
| `pickup_failed`, `replacement_failed` | courier could not do it | rebook, mark received, or convert to refund |
| `qc_failed` | inspection failed | only a manager can still pass it |

Rules: the money for the returned line and the coins used on it are refunded;
shipping is not. The refund or replacement starts only after inspection. If a
booking times out it is not repeated until someone confirms in the courier panel
that nothing was created.

Customer APIs (`/v1`): `POST orders/items/:orderItemId/return-request`,
`POST orders/return-requests/:requestId/cancel`,
`POST orders/return-requests/:requestId/retry`,
`POST logistics/ndr/:shipmentId`, `GET logistics/pincode/:pincode`.

Dashboard APIs: under `order/return-requests/:id` (vendor) and
`order/manager/return-requests/:id`: `received`, `inspect`, `rebook`, `refund`,
`label`. Under `logistics`: `shipments/labels`, `shipments/manifest`,
`shipments/dispatch-date`, `shipments/:id/ewbn`,
`shipments/:id/courier-tracking`, `ekart/estimate`, `ekart/serviceability`,
`ekart/addresses`, `ekart/webhooks`.

Not implemented: multi-package (MPS) and open box delivery shipments.
