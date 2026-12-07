# Service Home — mobile integration handoff

For: the React Native developer (repo `RewardsPlanners`, not changed in this phase).
Backend status: implemented and verified on the local development API (2026-12-02). Not yet deployed.

## 1. What changes for the app

Today `HomeScreen.tsx` draws a hard-coded list of sections and each component finds its data with `data.find(s => s.section_key === …)`. That keeps working unchanged: the legacy `data` array is still returned with the same keys and item shape.

The same response now also carries `layout`: the published, ordered list of sections the Service Manager configured, each with a renderer type, title, See All settings, validated navigation and backend prices. Moving the app to `layout` gives managers control over section order, visibility, titles and content without app releases.

Recommended migration: if `layout` is present and `layout.schema_version === 1`, render `layout.sections` in order using the renderer table below; otherwise fall back to today's hard-coded screen.

## 2. Endpoints

| Purpose | Request | Auth |
|---|---|---|
| Home (legacy `data` + new `layout`) | `GET {API_BASE}/service/home` (`/v1/service/home`; production prefix `/api/crm/v1/service/home`) | None. Same as today; the response is identical for every customer. |
| See All for a section | `GET {API_BASE}/service/home/sections/:sectionKey` → `{ success, data: section }` with every eligible item (no visible-items cap). `404` when the section is switched off, outside its schedule, empty, or the layout is disabled. | None |
| CMS placements (unchanged) | `GET /content/resolved/service` | Unchanged |

Responses send `Cache-Control: public, max-age=60`; the server also caches for 60 seconds and clears the cache when a manager publishes.

## 3. Response schema (`layout`)

```ts
interface ServiceHomeLayout {
  schema_version: 1;
  version: number;            // published layout version
  published_at: string;       // ISO-8601 UTC
  sections: HomeSection[];    // already ordered, already filtered
}
interface HomeSection {
  section_key: string;        // stable key, see §4
  renderer: Renderer;         // which component to draw, see §4
  title: string; subtitle: string | null;
  columns: number | null;     // grid renderers: items per row (3)
  aspect_ratio: string | null;// artwork ratio hint, e.g. "16:7"
  see_all: { enabled: false } | { enabled: true; total_items: number; destination: Destination | { type: 'section'; section_key: string } };
  items?: HomeItem[];         // all renderers except CMS placements
  cms_zone?: string; content?: CmsEntry; // CMS placements only (same object as /content/resolved/service)
}
```

Item shapes by renderer:

```ts
// banner_carousel
{ item_type: 'banner'; banner_id; title; subtitle; cta_label: string|null; text_in_artwork: boolean; image_url; navigation: Destination;
  redirect_type; redirect_id; redirect_url }          // last three = legacy fields
// category_grid
{ item_type: 'category'|'service'; category_id?; title; icon_url; background_color: string|null; navigation: Destination }
// quick_picks_grid, service_offer_cards, service_carousel
{ item_type: 'service'|'variant'; service_id; variant_id; title; subtitle; service_name; variant_title; category_name;
  image_url; background_color: string|null; background: {type:'gradient',from,to}|null; cta_label; rating; total_orders;
  bookings_in_period?: number;  // only for automatic Most Booked ranking (real paid bookings)
  pricing: ServicePricing; navigation: Destination }
// bundle_horizontal_cards
{ item_type: 'bundle'; bundle_id; bundle_type: 'fixed'|'custom'|'enquiry'; title; subtitle; label: string|null; image_url; background_color;
  service_count; services: string[]; cta_label; navigation: Destination; pricing: BundlePricing }
```

```ts
interface ServicePricing {        // from the Service Master pricing engine; never calculate prices in the app
  pricing_mode: 'legacy'|'fixed_price'|'enquiry_only'; pricing_version: number;
  enquiry_only: boolean; cta: 'book'|'enquire';
  payable: string;                 // what the customer pays before coins (GST included)
  regular_payable: string;         // price without any live offer
  offer_payable: string|null;      // set only while an offer is live
  discount_percent: number|null;   // set only when offer and regular prices are comparable
  payable_with_max_redemption: string; max_reward_redemption: string;
  max_redemption_is_conditional: true; // label it "with coins" — depends on the customer's balance
  gst_included: true; gst_rate: string|null; gst_amount: string|null;
  has_additional_fees: boolean; additional_fee_notice: string|null; // show the notice, e.g. govt fees at actuals
  reward_gain: string|null; can_redeem: boolean; can_earn: boolean;
  offer: { campaign_id: number|null; content_id: number|null } | null;
}
// enquiry-only services: { pricing_mode:'enquiry_only', enquiry_only:true, cta:'enquire' } — no amount fields. Never show ₹0 or "Free".
interface BundlePricing { enquiry_only: boolean; from_price?: string; price_basis?: 'all_services_selected'|'fixed_bundle';
  individual_total?: string|null; discount_percent?: number|null; is_offer?: boolean; listed_bundle_price?: string }
```

Amounts are decimal strings in rupees (e.g. `"1062.00"`). Format them; don't do arithmetic on them.

## 4. Section keys and renderers

| Figma section | `section_key` | `renderer` | Current component to reuse |
|---|---|---|---|
| 01 Main Banner Slider | `home_banners` | `banner_carousel` | `home/BannerSliderManual.tsx` |
| 02 Explore Services | `explore_services` | `category_grid` (3 per row, coloured rounded tile, name below) | `home/ServicesHome.tsx` (today reads `/category/all-categories`) |
| 03 Quick Picks | `quick_services` | `quick_picks_grid` (3 per row, circular icon) | `home/QuickServices.tsx` |
| 04 Most Booked Services | `popular_services` | `service_offer_cards` (stacked promotional cards) | `home/MostBookedServices.tsx` |
| Exclusive Offers | `exclusive_offers` | `service_carousel` | `home/ExclusiveOffers.tsx` |
| 05 Popular Offers | `popular_offers` | `bundle_horizontal_cards` | `home/BundleService.tsx` (today reads `/service-bundle/`) |
| 06 Promotional Banners | `promotional_banner` | `promotional_banner` | `ecommerce/components/home/PromotionalBanner` |
| 07 Brand Promotional Banners | `brand_promotional_banner` | `brand_promotional_banner` | `PromotionalBanner zone="brand_promotional_banner"` |
| 08 Offer Banners | `offers_banner` | `offers_banner` | `ecommerce/components/home/OffersBanner` |

`featured_services` (the "You may need" carousel on the service details screen) stays in the legacy `data` only; it is not a home section.

Unknown `renderer` values must be skipped silently so future section types never crash older builds. The server only publishes these renderers.

## 5. Navigation destinations

Every item's `navigation` has already been checked: it never points to a draft, archived, inactive or missing target.

| `navigation.type` | Fields | Open |
|---|---|---|
| `service` | `service_id` (`category_id` when coming from a direct category) | Service details (current `ServiceDetails` route, as the existing `prefetchService` + navigate in `ServicesHome.tsx`) |
| `variant` | `service_id`, `variant_id` | Service details with the variant preselected |
| `enquiry` | `service_id`, `variant_id` | Service details in enquiry mode (show Enquire Now, no cart) |
| `service_category` | `category_id`, `display_type` (`list` / `content` / `direct`) | Same as tapping the category in `ServicesHome.tsx` today (list screen, content screen) |
| `services` | `service_ids[]` | A filtered service list |
| `bundle` | `bundle_id` | Bundle details (`getBundleDetail`) |
| `campaign` | `campaign_id` | Existing `ServiceCampaigns` flow (`getCampaignServices`) |
| `external_url` | `url` (https, approved domain) | In-app browser |
| See All `section` | `section_key` | Call `GET /service/home/sections/:section_key` and show all items |

## 6. Rendering rules

- **Empty states:** empty sections are not returned. Draw nothing for a missing section; don't reserve whitespace.
- **Banners:** artwork is 16:7 (1080 × 472). If `text_in_artwork` is true, don't overlay `title`/`cta_label`.
- **Explore Services:** use `background_color` when present; otherwise keep today's palette. `icon_url` is a square icon.
- **Quick Picks:** show the first `items.length` items (the server applies the manager's limit, default 6). Show "See All" only when `see_all.enabled`.
- **Most Booked:** card background is `background` (gradient) or `background_color`. Price line: `pricing.payable`; if `discount_percent` is set, show `regular_payable` struck through and the percentage. Don't show a discount otherwise. For `enquiry_only`, show `cta_label` ("Enquire Now") and no price.
- **Coins line (optional):** "₹{payable_with_max_redemption} with coins" must be marked conditional.
- **Additional fees:** if `has_additional_fees`, show `additional_fee_notice` near the price.
- **Popular Offers:** show "From ₹{from_price}". `price_basis: 'all_services_selected'` means the price applies when every service in a custom pack is chosen. Ignore `listed_bundle_price` (legacy display column; see the report).
- **CMS placements:** pass `content` to the existing promotional components; it is the same object `/content/resolved/service` returns.

## 7. Loading, errors and refresh

- **Loading:** keep the current skeletons (`useServiceHome`, React Query key `['service-home']`).
- **Errors:** on a network error or `success: false`, keep the last cached response. If there's none, fall back to the hard-coded layout fed by `data`.
- **Refresh:** current `staleTime` is 5 minutes. Manager changes appear on next refetch (server cache ≤ 60 s). Use pull-to-refresh to call `refetch()`.
- **Prices:** never cache prices across sessions longer than the query cache; checkout recalculates authoritatively anyway.

## 8. Compatibility

- **Old app versions:** keep working with no change. `data` has the same keys, item fields and values, including the existing duplicate-item behaviour of the legacy query (see the report).
- **iOS and Android:** both consume the same JSON. No platform-specific fields.
- **Reading `layout`:** check `schema_version`; new optional fields may be added without a version bump.

## 9. Final layout (2026-12-02) and changes since the first handoff

| Section (Figma) | `section_key` | Title | Settings |
|---|---|---|---|
| Main Banner Slider | `home_banners` | Home Banners (not displayed by the carousel) | 5 banners |
| Explore Services | `explore_services` | Explore Services | `columns: 3`, rectangular tiles, Loans category not placed (launch not approved) |
| Quick Picks | `quick_services` | **Quick Picks** | `columns: 3`, circular icons, max 6, See All → `{type:'section', section_key:'quick_services'}` |
| Most Booked Services | `popular_services` | **Most Booked Services** | manual selection, coupon cards, See All → `{type:'section', section_key:'popular_services'}` |
| Popular Offers | `popular_offers` | Popular Offers | horizontal bundle cards (all active bundles) |
| — | `exclusive_offers`, CMS placements | — | present in the layout but switched off; managers can enable and position them |

- **Columns:** `section.columns` comes from the manager's setting (only 3 is allowed today). Use it for grid width instead of hard-coding.
- **Titles:** the installed app already shows `section.title` for Quick Picks, so "Quick Picks" now appears in current builds. Most Booked's heading is hard-coded in the app.
- **See All:** `GET /v1/service/home/sections/:section_key` returns `{ success, data: section }` with the same item schema and no visible-items cap. `see_all.enabled` is `false` if the destination isn't currently valid.
- **Legacy `data` changes:**
  - each placed service now appears exactly once (the earlier response repeated a service per tied lowest-price variant);
  - an item whose variant the manager chose keeps that variant;
  - field names and types are unchanged;
  - sections a manager switches off (Exclusive Offers in this layout) are absent from `data`, so the current `ExclusiveOffers` component renders nothing, which it already handles.
- **Promotions:** CMS content isn't audience-specific, so the public response is shared and cached. If personalised CMS targeting is added later, it'll come from a separate authenticated endpoint.

## 10. Real responses (local development API)

The full responses were refreshed on 2026-12-02 at 17:47, from local layout version 27:
- [get-service-home.json](service-home-examples/get-service-home.json) is the current response. Most Booked isn't in it because a manager scheduled that section for 16:28–17:28 in version 25 and the window has closed.
- [See All: quick_services](service-home-examples/get-see-all-quick_services.json).
- [See All: popular_services](service-home-examples/get-see-all-popular_services.json) and [uat-temporary-promotions-v26.json](service-home-examples/uat-temporary-promotions-v26.json) come from the temporary local UAT layout. That layout had every promotional placement switched on, including CMS `promotional_banner` and `offers_banner` content.

Changes since the second handoff:
- **Kill switch:** `SERVICE_HOME_DYNAMIC_LAYOUT=false` on the server returns `{ success, data }` with no `layout` key, and See All returns `404`. The app must already fall back to the hard-coded screen when `layout` is missing (§1).
- **See All:** returns `404` for a section that's off, outside its schedule or empty. Hide the See All link if that happens.
- **Enquiry-only services** always have `cta_label: "Enquire Now"`, whatever CTA a manager typed.
- **Draft or archived services** now return `404` from `/service/details/:id` and `/service/find/:id`. They're also left out of `/service/all-services`, `/service/by-category/:id`, `/service/search/suggestions`, top picks, related and value-added results, service campaign lists and CMS service lists. The cart and checkout refuse them. Handle a `404` on details as "service unavailable", for example from an old deep link.

`layout` trimmed to one item per section (version 24; the item shapes haven't changed):

```json
{
  "schema_version": 1,
  "version": 24,
  "published_at": "2026-12-02T08:12:55.000Z",
  "sections": [
    {
      "section_key": "home_banners",
      "renderer": "banner_carousel",
      "title": "Home Banners",
      "subtitle": null,
      "columns": null,
      "aspect_ratio": "16:7",
      "see_all": {
        "enabled": false
      },
      "items": [
        {
          "item_type": "banner",
          "banner_id": 1,
          "title": "Pancard ",
          "subtitle": "Pancard",
          "cta_label": null,
          "text_in_artwork": true,
          "image_url": "https://cdn.rewardplanners.com/public/service-banners/1/1780252974375-ssmltz.png?v=1796199175000",
          "navigation": {
            "type": "service",
            "service_id": 1
          },
          "redirect_type": "service",
          "redirect_id": 1,
          "redirect_url": null
        }
      ]
    },
    {
      "section_key": "explore_services",
      "renderer": "category_grid",
      "title": "Explore Services",
      "subtitle": null,
      "columns": 3,
      "aspect_ratio": "1:1",
      "see_all": {
        "enabled": false
      },
      "items": [
        {
          "item_type": "category",
          "category_id": 5,
          "title": "MSEB Name Change",
          "icon_url": "https://cdn.rewardplanners.com/public/service-category/5/icon-1778761455567-lvrlcd.png",
          "background_color": null,
          "navigation": {
            "type": "service",
            "service_id": 16,
            "category_id": 5
          }
        }
      ]
    },
    {
      "section_key": "quick_services",
      "renderer": "quick_picks_grid",
      "title": "Quick Picks",
      "subtitle": null,
      "columns": 3,
      "aspect_ratio": "1:1",
      "see_all": {
        "enabled": true,
        "destination": {
          "type": "section",
          "section_key": "quick_services"
        },
        "total_items": 6
      },
      "items": [
        {
          "item_type": "service",
          "service_id": 2,
          "variant_id": 11,
          "title": "Aadhaar Update & Correction",
          "subtitle": null,
          "service_name": "Aadhaar Update & Correction",
          "variant_title": "New Aadhaar Card",
          "category_name": "Government Documents",
          "image_url": "https://cdn.rewardplanners.com/public/services/2/service-1778823765061-udpp11.png?v=1796189641000",
          "background_color": null,
          "background": null,
          "cta_label": "Book Now",
          "rating": 0,
          "total_orders": 0,
          "pricing": {
            "pricing_mode": "legacy",
            "pricing_version": 1,
            "enquiry_only": false,
            "cta": "book",
            "payable": "300.00",
            "regular_payable": "300.00",
            "offer_payable": null,
            "discount_percent": null,
            "payable_with_max_redemption": "250.00",
            "max_reward_redemption": "50.00",
            "max_redemption_is_conditional": true,
            "gst_included": true,
            "gst_rate": null,
            "gst_amount": null,
            "has_additional_fees": false,
            "additional_fee_notice": null,
            "reward_gain": "50.00",
            "can_redeem": true,
            "can_earn": true,
            "offer": null
          },
          "navigation": {
            "type": "service",
            "service_id": 2
          }
        }
      ]
    },
    {
      "section_key": "popular_services",
      "renderer": "service_offer_cards",
      "title": "Most Booked Services",
      "subtitle": null,
      "columns": null,
      "aspect_ratio": "343:140",
      "see_all": {
        "enabled": true,
        "destination": {
          "type": "section",
          "section_key": "popular_services"
        },
        "total_items": 3
      },
      "items": [
        {
          "item_type": "service",
          "service_id": 9,
          "variant_id": 23,
          "title": "Rent Agreement",
          "subtitle": null,
          "service_name": "Rent Agreement",
          "variant_title": "Rent Agreement Services",
          "category_name": "Government Documents",
          "image_url": "https://cdn.rewardplanners.com/public/services/9/service-1778821646585-dcr5uq.png?v=1796189641000",
          "background_color": null,
          "background": null,
          "cta_label": "Book Now",
          "rating": 0,
          "total_orders": 0,
          "pricing": {
            "pricing_mode": "legacy",
            "pricing_version": 1,
            "enquiry_only": false,
            "cta": "book",
            "payable": "1000.00",
            "regular_payable": "1000.00",
            "offer_payable": null,
            "discount_percent": null,
            "payable_with_max_redemption": "850.00",
            "max_reward_redemption": "150.00",
            "max_redemption_is_conditional": true,
            "gst_included": true,
            "gst_rate": null,
            "gst_amount": null,
            "has_additional_fees": false,
            "additional_fee_notice": null,
            "reward_gain": "150.00",
            "can_redeem": true,
            "can_earn": true,
            "offer": null
          },
          "navigation": {
            "type": "service",
            "service_id": 9
          }
        }
      ]
    },
    {
      "section_key": "popular_offers",
      "renderer": "bundle_horizontal_cards",
      "title": "Popular Offers",
      "subtitle": null,
      "columns": null,
      "aspect_ratio": "280:150",
      "see_all": {
        "enabled": false
      },
      "items": [
        {
          "item_type": "bundle",
          "bundle_id": 1,
          "bundle_type": "custom",
          "title": "New Home Set Up Pack",
          "subtitle": "Rent Agreement | MSEB Name Change | Property tax Name Change | Aadhar Card | PAN Card",
          "label": "BUNDLE SERVICES",
          "image_url": "https://cdn.rewardplanners.com/public/service-bundles/1/1780257565656-u895p1.png?v=1791180529000",
          "background_color": null,
          "service_count": 5,
          "services": [
            "Rent Agreement",
            "MSEB Name Change",
            "Property Tax Name Change",
            "Aadhaar Update & Correction",
            "PAN Card Services"
          ],
          "navigation": {
            "type": "bundle",
            "bundle_id": 1
          },
          "cta_label": "View Pack",
          "pricing": {
            "enquiry_only": false,
            "from_price": "3800.00",
            "price_basis": "all_services_selected",
            "individual_total": "3800.00",
            "discount_percent": null,
            "is_offer": false,
            "listed_bundle_price": "2999.00"
          }
        }
      ]
    }
  ]
}
```

## 11. Pricing and rewards alignment (2026-12-04)

Audience: mobile developers. Full contract: [service-module-api-integration.md](service-module-api-integration.md).

- **`layout` items — `pricing`:** now produced by the shared `customer_pricing.v1` builder (the same engine checkout uses). Existing keys keep their meaning; added keys: `contract`, `purchasable`, `cta`, `has_offer`, `compare_at_price`, `offer`, `gst_included`, `can_redeem`, `can_earn`, `max_redemption_is_conditional`, and `rewards.configured_*`. `discount_percent` is non-null **only with a live offer** (CHANGED: legacy `original_price` gaps no longer produce a discount).
- **Coins (CHANGED):** while service wallet settlement is disabled (current state), `payable_with_max_redemption` equals `payable`, `max_reward_redemption`/`reward_gain` are `"0.00"` and `can_redeem`/`can_earn` are false. Don't draw the coins line in that case. The capability is in each item's `pricing.rewards.earning_enabled` / `redemption_enabled` (and in `GET /service/support-config` → `wallet_capabilities`).
- **Legacy `data` items (CHANGED values, same keys and types):** `price` = engine payable; `mrp` equals `price` unless a live offer exists; `discount_percent` = 0 without an offer; `coins` = coins the customer can actually earn now (0 while disabled). Example, Quick Picks before → after: Aadhaar `price 300, mrp 350, discount_percent 14, coins 30` → `price 300, mrp 300, discount_percent 0, coins 0`; ITR `price 850, mrp 1250, discount_percent 32` → `price 850, mrp 850, discount_percent 0`. Each legacy item also carries `customer_pricing` (NEW).
- **MRP / Service Price / RP Price (NEW):** every `layout` item `pricing` and legacy item `customer_pricing` carries `price_display` with the Product-module fields `mrp`, `service_price`, `discount_percent`, `has_strike_through`, `rp_available`, `rp_price`, `rp_redeem_coins`, `rp_benefit`, `earn_coins` — see [service-module-api-integration.md §1.5](service-module-api-integration.md#15-mrp-service-price-and-rp-price--same-display-as-the-product-module-new). Show the RP price only when `rp_available` is true (false while settlement is disabled).
- **Enquiry / zero price:** a variant with no price is `enquiry_only` with `payable: null`; show "Enquire Now".
- **Identical amounts:** the Service Master → *Pricing Consistency Audit* page compares Home, category, details, cart, checkout and buy-now for any variant; on 2026-12-04 all 48 local variants matched.
