const collectionTypes = ['product', 'service'];

function contentTargetIds(entry) {
  let values = entry.target_ids;
  if (typeof values === 'string') {
    try { values = JSON.parse(values); } catch { values = []; }
  }
  const ids = Array.isArray(values) ? values.map(Number).filter(id => Number.isInteger(id) && id > 0) : [];
  if (!ids.length && Number.isInteger(Number(entry.target_id)) && Number(entry.target_id) > 0) ids.push(Number(entry.target_id));
  return [...new Set(ids)];
}

function collectionNavigation(url, module) {
  const match = /^rewardplanners:\/\/festival\/([1-9]\d*)$/.exec(url || '');
  if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
  return { destination: 'collection_page', targetId: Number(match[1]), module: module === 'service' ? 'service' : 'product' };
}

function contentNavigation(entry) {
  const type = entry.target_type;
  const ids = contentTargetIds(entry);
  if (!type || !ids.length) return collectionNavigation(entry.redirect_link, entry.module);
  if (collectionTypes.includes(type)) {
    return ids.length === 1
      ? { destination: `${type}_details`, targetId: ids[0], contentId: Number(entry.content_id) }
      : { destination: `${type}_offer`, targetIds: ids, contentId: Number(entry.content_id) };
  }
  return { destination: type === 'service_bundle' ? 'service_bundle_details' : type, targetId: Number(entry.target_id),
    ...(['category', 'subcategory', 'service_category', 'service_bundle'].includes(type) ? { contentId: Number(entry.content_id) } : {}) };
}

function campaignNavigation(campaign) {
  if (campaign.redirect_screen) return { destination: campaign.redirect_screen, campaignId: Number(campaign.campaign_id) };
  const type = campaign.redirect_type;
  const campaignId = Number(campaign.campaign_id);
  if (!type) return null;
  if (type === 'external_url' && campaign.redirect_url) {
    const page = collectionNavigation(campaign.redirect_url, campaign.module);
    if (page) return page;
  }
  if (type === 'external_url') return campaign.redirect_url ? { destination: 'external_url', url: campaign.redirect_url } : null;
  if (type === 'campaign' || type === 'brand') return { destination: type, targetId: Number(campaign.redirect_id), campaignId };
  const navigation = contentNavigation({
    target_type: type,
    target_id: campaign.redirect_id,
    target_ids: campaign.redirect_ids,
    content_id: campaignId,
  });
  if (!navigation) return null;
  const { contentId, ...rest } = navigation;
  return { ...rest, campaignId };
}

module.exports = { contentTargetIds, contentNavigation, campaignNavigation };
