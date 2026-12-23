# United Shine | INSERT review

The [complete SQL batch](02_sync_catalogue_pricing.sql) contains eight dependent INSERT statements. Line links are for inspection only. Extracting individual statements skips safeguards. Production schema, backup restoration and approval remain pending.

| Target table | Source rows | SQL line |
|---|---:|---:|
| essential_clean_restoration_service_types | 2 | [423](02_sync_catalogue_pricing.sql#L423) |
| essential_clean_restoration_providers | 1 | [444](02_sync_catalogue_pricing.sql#L444) |
| essential_clean_restoration_categories | 13 | [489](02_sync_catalogue_pricing.sql#L489) |
| essential_clean_restoration_category_fields | 39 | [634](02_sync_catalogue_pricing.sql#L634) |
| essential_clean_restoration_provider_categories | 13 | [831](02_sync_catalogue_pricing.sql#L831) |
| essential_clean_restoration_service_pricing | 18 | [934](02_sync_catalogue_pricing.sql#L934) |
| essential_clean_restoration_service_pricing_categories | 32 | [1085](02_sync_catalogue_pricing.sql#L1085) |
| essential_clean_restoration_service_pricing_history | 33 | [1294](02_sync_catalogue_pricing.sql#L1294) |

## Prices by service code

Amounts are INR per unit. Employee pay assumes enough coins for the maximum redemption. Inspection prices are estimates. The backend calculates both redemption and pay. The price table stores the rules.

| # | Service code | Unit | Standard | RP | Max coins | Employee pays | Published | Type / category |
|---:|---|---|---:|---:|---:|---:|---|---|
| 1 | SHOE_CLEANING | PAIR | 399 | 300 | 36 | 264 | Yes | CLEANING/SPORTS_SHOE |
| 2 | PREMIUM_SNEAKER_LAUNDRY | PAIR | 599 | 500 | 60 | 440 | Yes | CLEANING/SPORTS_SHOE |
| 3 | SHOE_RESTORATION | PAIR | 799 | 700 | 84 | 616 | No | None |
| 4 | LEATHER_SHOE_CLEANING | PAIR | 699 | 600 | 72 | 528 | Yes | CLEANING/LEATHER_SHOE |
| 5 | LEATHER_SHOE_RESTORATION | PAIR | 1999 | 1699 | 204 | 1495 | Yes | RESTORATION/LEATHER_SHOE |
| 6 | LEATHER_BAG_CARE | PIECE | 1200 | 1020 | 122 | 898 | Yes | CLEANING/BAG_AND_BACKPACK, RESTORATION/LEATHER_BAG |
| 7 | LEATHER_HANDBAG_CARE | PIECE | 999 | 899 | 108 | 791 | Yes | CLEANING/BAG_AND_BACKPACK, RESTORATION/LEATHER_BAG |
| 8 | LEATHER_ACCESSORIES_CARE | PIECE | 599 | 569 | 68 | 501 | Yes | RESTORATION/LEATHER_ACCESSORIES |
| 9 | LEATHER_JACKET_CARE | PIECE | 1299 | 1169 | 140 | 1029 | Yes | CLEANING/JACKET, RESTORATION/LEATHER_JACKET |
| 10 | LEATHER_SOFA_POLISHING | SEAT | 550 | 500 | 60 | 440 | Yes | RESTORATION/LEATHER_SOFA |
| 11 | LEATHER_JOB_WORK | PIECE | 500-2000 | 475-1900 | 57-228 | 418-1672 | No | None |
| 12 | HELMET_CLEANING | PIECE | 699 | 449 | 54 | 395 | Yes | CLEANING/HELMET |
| 13 | TROLLEY_BAG_CLEANING | PIECE | 799 | 700 | 84 | 616 | Yes | CLEANING/TROLLEY_BAG |
| 14 | BACKPACK_CLEANING | PIECE | 499 | 400 | 48 | 352 | Yes | CLEANING/BAG_AND_BACKPACK |
| 15 | TOYS_CLEANING | PIECE | 499 | 400 | 48 | 352 | Yes | CLEANING/TOYS |
| 16 | ODOUR_REMOVAL | ITEM | 499 | 400 | 48 | 352 | Yes | CLEANING/SPORTS_SHOE, CLEANING/LEATHER_SHOE, CLEANING/BAG_AND_BACKPACK, CLEANING/JACKET, CLEANING/SOFA, CLEANING/HELMET, CLEANING/TROLLEY_BAG, CLEANING/TOYS |
| 17 | WATER_STAIN_PROTECTION | ITEM | 1499 | 1349 | 162 | 1187 | Yes | CLEANING/SPORTS_SHOE, CLEANING/LEATHER_SHOE, CLEANING/BAG_AND_BACKPACK, CLEANING/JACKET, CLEANING/SOFA, CLEANING/HELMET, CLEANING/TROLLEY_BAG, CLEANING/TOYS |
| 18 | PICKUP_DELIVERY | ORDER | 199 | - | - | - | No | None |

## Category coverage

| Type | Category | Icon key | Dynamic field keys |
|---|---|---|---|
| CLEANING | SPORTS_SHOE | sports-shoe | treatment, condition, shoe_size |
| CLEANING | LEATHER_SHOE | leather-shoe | treatment, condition, shoe_size |
| CLEANING | BAG_AND_BACKPACK | bag | treatment, condition, material |
| CLEANING | JACKET | jacket | treatment, condition, material |
| CLEANING | SOFA | sofa | treatment, condition, seat_count |
| CLEANING | HELMET | helmet | treatment, condition, helmet_type |
| CLEANING | TROLLEY_BAG | trolley | treatment, condition, material |
| CLEANING | TOYS | toy | treatment, condition, material |
| RESTORATION | LEATHER_SHOE | leather-shoe | treatment, condition, shoe_size |
| RESTORATION | LEATHER_BAG | bag | treatment, condition, material |
| RESTORATION | LEATHER_ACCESSORIES | accessory | treatment, condition, material |
| RESTORATION | LEATHER_JACKET | jacket | treatment, condition, material |
| RESTORATION | LEATHER_SOFA | sofa | treatment, condition, seat_count |

The 33 history records are source audit events. Their import requires confirmed provenance. A blank catalogue response alone does not establish that production history is empty. The fee remains pending and has no redemption. No customer or wallet data belongs in these inserts.
