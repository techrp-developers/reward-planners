# Festival Collections

## Release

Apply `migrations/20261231_festival_collections.sql` to the intended MySQL database before deploying the content routes. The migration creates an empty table and is safe to reapply. Deploy the dashboard and the mobile changes in RewardsPlanners. Check the mobile version before linking an existing promotional banner to a festival. Older builds lack the festival route.

## Create a campaign

1. Open the Product or Service home screen content manager. Choose **Festival Collections → Create collection**. The modules have independent collections.
2. Set the title and offer message. Choose a theme and upload optional artwork. Use a 1440 × 576 headline image and wide section images, or square artwork for category shortcuts. Supported formats are JPEG, PNG and WebP up to 6 MB. Artwork is stored on the public CDN when uploaded, including draft artwork.
3. Set start and end times in the time zone shown in the editor. Leave **Feature on home** enabled for a standalone home card. Higher priority appears first. The first three visible sections get their own shortcuts on the card.
4. Add category shortcuts, horizontal carousels and two-column grids. Category shortcuts open the normal category listing. Curated sections use the selected catalogue IDs. A category shortcut does not add every item in that category to the festival grid.
5. Check the layout preview. Publish now or schedule. To pause a collection, move it back to drafts. Duplicate a previous campaign to reuse its layout and update its dates.
6. For a banner, choose the collection in the banner editor. Clear individual image destinations when all images should open the festival. Match the banner schedule to the collection schedule. Disable **Feature on home** if the banner is the only intended entry point.

## Before launch

- Verify the artwork and links on a phone. The dashboard preview shows placement and IDs. The app resolves actual items and prices.
- Configure any discounts or reward rules separately in the existing pricing tools. Campaign copy does not change a checkout price.
- Verify launch time, countdown, product or service details, cart and expiry. The public API excludes drafts and expired entries. The home feed polls every 30 seconds while focused.
- A collection supports 12 sections and 100 distinct curated items. Select at most 30 services per section. Grid previews show four items and carousels show eight. **View all** opens the full selection.
