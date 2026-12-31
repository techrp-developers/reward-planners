const CDN_BASE_URL = "https://cdn.rewardplanners.com";
function getPublicUrl(path) {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `${CDN_BASE_URL}/${path.replace(/^\/+/, "")}`;
}

module.exports = { getPublicUrl };
