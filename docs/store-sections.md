# Store sections API

Run `npm run migrate:store-sections` from `server` before using the new APIs.
The repeatable migration creates separate section and assignment tables and seeds
Men (`men`), Women (`women`), and Kids (`kids`). It does not classify existing products.
Products can belong to multiple sections without changing categories or rewards.

## App endpoints

- `GET /v1/product/sections`: active sections ordered by `sort_order`, then ID.
  Each item contains `section_id`, `name`, `slug`, `image` (HTTPS URL or null), and `sort_order`.
- Add `?section=men` to `/v1/product/all-products`, `/v1/product/by-brand`,
  `/v1/product/by-category/:categoryId`, `/v1/product/by-subcategory/:subcategoryId`,
  `/v1/product/search/products`, or `/v1/product/new-arrivals`.
- Existing pagination, search, sorting and filters supported by each endpoint remain available.
  For example: `/v1/product/by-category/12?section=women&page=1&limit=20&priceMax=3000`.
- Unknown or inactive section slugs return empty product results. Malformed slugs return 400.
  Omitting `section` preserves the existing listing, including unassigned products.
- New arrivals still use their 30-day window and seeded discovery order.
- Other product endpoints reject a supplied section filter with 400; section-specific
  trending, recommendations, category navigation, and banners are not implemented.

## Admin endpoints

All paths below require the existing dashboard authentication and `admin` or
`vendor_manager` role. Base: `/api/crm/store-sections`.

- `GET /`: list active and inactive sections.
- `POST /`: create a section.
- `PUT /:sectionId`: replace section metadata.
- `GET /products/:productId`: inspect assignments, including inactive sections.
- `PUT /products/:productId`: replace assignments atomically with
  `{"section_ids":[1,2]}`. Use `[]` to clear. Duplicate IDs are deduplicated;
  missing sections, newly assigned inactive sections, and missing/deleted products
  are rejected. Existing inactive assignments may be retained or removed.

Create/update metadata example:

```json
{"name":"Men","slug":"men","image":null,"sort_order":10,"is_active":true}
```

Use IDs returned by the API instead of assuming seeded IDs. Deactivate sections
with `is_active:false`; assignments remain available for later reactivation.
Section assignments are managed through these APIs; no admin UI or automatic
classification has been added. Assign existing products explicitly after migration.

## Vendor create/edit flow

The vendor create and edit forms include optional “Suitable for” checkboxes.
Both `/api/crm/product/create-product` and `/api/crm/product/update-product/:id`
accept `section_ids` as an array in JSON or a JSON-encoded array in multipart
FormData, e.g. `[1,2]`. Assignments save in the product transaction.
Omit the field to preserve existing assignments on edit; send `[]` to clear.
New products with no selections remain in the general catalogue.

`GET /api/crm/product/section-options?product_id=123` returns choices and current
selections for the authenticated vendor's product. Omit `product_id` for creation.
Inactive existing assignments are shown and can be kept or removed, but inactive
sections cannot be newly assigned. Failed option loading blocks form submission
until retry succeeds, preventing accidental loss of assignments.
Product updates check vendor ownership before writing. Normal product approval
and visibility rules still determine whether an assigned product is listed.
Bulk import forms do not yet offer section selection.

Vendor product view and vendor manager product details show the assigned sections
under “Suitable for”, including products awaiting approval. The dashboard product
details response includes `sections` with `section_id`, `name`, `slug`, and
`is_active`. Inactive assignments are labelled; empty assignments show general
catalogue only.

Vendor managers can use “Edit sections” on product details to select sections and
save directly through the protected assignment API. This does not change product
approval status or require vendor resubmission. Cancel discards unsaved choices.
