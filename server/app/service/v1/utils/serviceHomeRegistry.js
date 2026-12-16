// Supported Service Home sections. Managers can only configure these keys, each of which
// maps to a renderer the mobile app can draw. Keys marked `legacy` are read today by
// installed app versions via `data.find(s => s.section_key === key)` and must never be renamed.
//
// placement 'home'  -> part of the ordered home layout (`layout.sections`)
// placement 'other' -> still served in legacy `data`, used outside the home screen
const SECTIONS = {
  home_banners: {
    label: 'Main Banners', renderer: 'banner_carousel', placement: 'home', legacy: true,
    section_type: 'banners', layout_type: 'carousel', item_types: ['banner'], sources: ['manual'], max_items: 10,
    aspect_ratio: '16:7', image_hint: 'Banner artwork 1080 × 472 px (16:7). Keep text inside the central 80%.',
  },
  explore_services: {
    label: 'Explore Services', renderer: 'category_grid', placement: 'home',
    section_type: 'categories', layout_type: 'grid', item_types: ['category', 'service'], sources: ['manual'], max_items: 12,
    columns: 3, column_options: [3], aspect_ratio: '1:1', image_hint: 'Square icon 192 × 192 px, transparent PNG on a coloured tile.',
  },
  quick_services: {
    label: 'Quick Picks', renderer: 'quick_picks_grid', placement: 'home', legacy: true,
    section_type: 'services', layout_type: 'grid', item_types: ['service', 'variant'], sources: ['manual'], max_items: 12, default_max: 6,
    columns: 3, column_options: [3], aspect_ratio: '1:1', image_hint: 'Circular icon 160 × 160 px, transparent PNG.',
  },
  popular_services: {
    label: 'Most Booked Services', renderer: 'service_offer_cards', placement: 'home', legacy: true,
    section_type: 'services', layout_type: 'horizontal', item_types: ['service', 'variant'], sources: ['manual', 'auto_ranked'], max_items: 10,
    aspect_ratio: '343:140', image_hint: 'Card artwork 686 × 280 px; the price is drawn by the app from the pricing engine.',
  },
  exclusive_offers: {
    label: 'Exclusive Offers', renderer: 'service_carousel', placement: 'home', legacy: true,
    section_type: 'services', layout_type: 'carousel', item_types: ['service', 'variant'], sources: ['manual'], max_items: 12,
  },
  popular_offers: {
    label: 'Popular Offers', renderer: 'bundle_horizontal_cards', placement: 'home',
    section_type: 'bundles', layout_type: 'horizontal', item_types: ['bundle'], sources: ['manual', 'all_active'], max_items: 10,
    aspect_ratio: '280:150', image_hint: 'Optional card artwork 560 × 300 px.',
  },
  promotional_banner: {
    label: 'Promotional Banners', renderer: 'promotional_banner', placement: 'home',
    section_type: 'cms', layout_type: 'banner', item_types: [], sources: ['cms'], cms_zone: 'promotional_banner', max_items: 10,
  },
  brand_promotional_banner: {
    label: 'Brand Promotional Banners', renderer: 'brand_promotional_banner', placement: 'home',
    section_type: 'cms', layout_type: 'banner', item_types: [], sources: ['cms'], cms_zone: 'brand_promotional_banner', max_items: 10,
  },
  offers_banner: {
    label: 'Offer Banners', renderer: 'offers_banner', placement: 'home',
    section_type: 'cms', layout_type: 'banner', item_types: [], sources: ['cms'], cms_zone: 'offers_banner', max_items: 10,
  },
  featured_services: {
    label: 'Featured Services (You may need)', renderer: 'service_carousel', placement: 'other', legacy: true,
    section_type: 'services', layout_type: 'carousel', item_types: ['service', 'variant'], sources: ['manual'], max_items: 12,
  },
};

/**
 * Order matching what the current app draws (HomeScreen.tsx, hard-coded): promotional
 * header, Explore Services, offers banner, banner slider, Most Booked, Quick Picks,
 * Exclusive Offers, bundles. Used only when seeding the first layout version.
 */
const CURRENT_APP_ORDER = ['promotional_banner', 'brand_promotional_banner', 'explore_services', 'offers_banner', 'home_banners',
  'popular_services', 'quick_services', 'exclusive_offers', 'popular_offers', 'featured_services'];

/** Navigation destinations a home item, banner or See All link may use. */
const DESTINATIONS = ['service', 'variant', 'service_category', 'services', 'bundle', 'campaign', 'external_url', 'enquiry'];
const ORDER_STATUSES = ['payment_done', 'documents_pending', 'documents_uploaded', 'in_progress', 'completed'];

module.exports = { SECTIONS, CURRENT_APP_ORDER, DESTINATIONS, ORDER_STATUSES };
