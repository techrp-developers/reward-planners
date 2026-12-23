# Essential modules

Each service has its own folder under `server/app/Essential`. Register its customer and admin routers in `index.js` under the same URL segment. Keep authentication and role checks in each module's routes.

## Clean and Restoration

The dashboard opens at `/service/essential/clean-and-restoration/enquiries`. It uses the manager/admin API below. The previous dashboard URL redirects to the new screen and keeps the enquiry ID and filters.

| Audience | API prefix |
| --- | --- |
| Customer | `/v1/essential/clean-and-restoration` |
| Service manager or admin | `/api/crm/admin/essential/clean-and-restoration` |

### Paid Cleaning & Restoration invoices

Append `/enquiries/:enquiryId/invoice` to either base URL and send an authenticated GET.
The customer bill includes `invoiceAvailable`. When true, the mobile app can download
the PDF as binary data using the customer's access token. The attachment name is
`CR-<paymentId>.pdf`. Staff can also use **Download invoice** in Final bill & payment.

The endpoint returns 404 for a missing enquiry or a different customer's enquiry.
A 409 response means the current bill has no settled payment or the recorded amounts
do not reconcile. The PDF uses final line totals, pickup and delivery charges, and
coins actually redeemed. Only provider code `UNITED_SHINE` uses the United Shine logo.

Catalogue and read endpoints return `{ "success": true, "data": ... }`. Status/activity writes return `{ "success": true, "message": ... }`. Customer endpoints that create enquiries or upload photos require a signed-in customer. Manager endpoints require a signed-in `service_manager` or `admin`.

### Customer APIs

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/providers` | Active providers and whether they currently accept enquiries |
| GET | `/providers/:providerId/types` | Active service types offered by a provider |
| GET | `/providers/:providerId/types/:typeId/categories` | Active categories offered by a provider for a type |
| GET | `/types` | Active service types |
| GET | `/types/:typeId/categories` | Active categories for a service type |
| GET | `/categories/:categoryId/form` | Active form fields/options for a category |
| POST | `/photos` | Upload one photo; multipart form field is `photo` |
| POST | `/enquiries` | Create an enquiry |
| GET | `/enquiries` | List the signed-in customer's enquiries |
| GET | `/enquiries/:enquiryId` | Read the signed-in customer's enquiry |

`POST /photos` accepts PNG, JPEG, or WebP up to 5 MB. Its `data` contains a `reference` and public `url`. Pass the returned reference in an enquiry item's `photos` array; references are customer-owned and can only be claimed once.

`POST /enquiries` accepts JSON:

```json
{
  "providerId": "12",
  "serviceTypeId": "3",
  "customerName": "Customer Name",
  "customerMobile": "9876543210",
  "cityArea": "Area",
  "pincode": "560001",
  "pickupRequired": true,
  "partnerShareConsent": false,
  "addressId": "45",
  "customerNotes": "Please call before pickup",
  "items": [
    {
      "categoryId": "8",
      "itemName": "Sofa",
      "quantity": 1,
      "answers": {},
      "itemNotes": "Two-seater",
      "photos": []
    }
  ]
}
```

`providerId`, `partnerShareConsent`, `addressId`, `customerNotes`, `itemNotes`, and `photos` are optional. If more than one provider offers all selected categories, `providerId` must be supplied. `items` must contain 1–10 entries; each quantity must be 1–99 and each item's `photos` can contain at most 5 uploaded references. `answers` must use the active field keys returned by the category form endpoint, and required form fields must be supplied. A successful create returns HTTP 201 and an enquiry ID/number, initial status, provider and type names, and item count.

Customer enquiry lists accept `page` (default `1`) and `limit` (default `20`, maximum `100`). Customer list/detail responses only include that customer's own records.

### Manager/admin APIs

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/enquiries` | Search and paginate enquiries |
| GET | `/enquiries/:enquiryId` | Read enquiry details, items, photos, and activity history |
| PATCH | `/enquiries/:enquiryId/status` | Change status and/or schedule a follow-up |
| POST | `/enquiries/:enquiryId/activities` | Add a call log or note |

`GET /enquiries` accepts `page` (default `1`), `limit` (default `20`, maximum `100`), `search` (exact enquiry number or customer mobile), `status`, `overdueFollowUp` (`true` or `false`), `followUpFrom`, `followUpTo` (date or ISO timestamp), and `assignedStaffId`. Status values are `NEW`, `CONTACTED`, `FOLLOW_UP`, `CLOSED`, and `CANCELLED`. The response `data` is `{ "total": 0, "enquiries": [] }`.

`PATCH /enquiries/:enquiryId/status` accepts `{ "status": "FOLLOW_UP", "nextFollowUpAt": "2030-01-01T10:00:00Z", "note": "Call customer" }`. `nextFollowUpAt` is required and must be in the future when status is `FOLLOW_UP`; `note` is optional. Allowed transitions are `NEW` to `CONTACTED`, `FOLLOW_UP`, `CLOSED`, or `CANCELLED`; `CONTACTED` to `FOLLOW_UP`, `CLOSED`, or `CANCELLED`; and `FOLLOW_UP` to `CONTACTED`, `FOLLOW_UP`, `CLOSED`, or `CANCELLED`. `CLOSED` and `CANCELLED` are terminal.

`POST /enquiries/:enquiryId/activities` accepts `{ "activityType": "CALL", "note": "Customer requested a callback" }`. `activityType` must be `CALL` or `NOTE`, and `note` is required.

Validation errors return HTTP 400; missing enquiries return 404; invalid status transitions or reused photo references return 409; and an unconfigured provider catalogue returns 503.

### Database

The migration renames legacy tables in place under Essential / Clean and Restoration. See [pricing and upgrade instructions](CleanAndRestoration/PRICING.md). The model reads and writes `essential_clean_restoration_service_types`, `essential_clean_restoration_categories`, `essential_clean_restoration_category_fields`, `essential_clean_restoration_providers`, `essential_clean_restoration_provider_categories`, `essential_clean_restoration_enquiries`, `essential_clean_restoration_enquiry_items`, `essential_clean_restoration_enquiry_photos`, `essential_clean_restoration_enquiry_activities`, and `essential_clean_restoration_enquiry_photo_uploads`. Apply the existing schema with `npm run migrate:clean-and-restoration` from `server/`.

## Adding a service

1. Create a module folder alongside `CleanAndRestoration`.
2. Define request validation in `validators/`, data access in `models/`, and business logic in `services/`.
3. Put HTTP handlers in `controllers/` and map them in `routes/`. Export the routers from the module's `index.js`.
4. Mount the routers in the Essential entry point and add tests under the module's `tests/` folder.

The old customer and admin API prefixes remain available for existing clients. This rename preserves database tables, migration history and stored photo references.
