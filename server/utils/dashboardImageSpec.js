const sizes = {
  navbar_background: [1125, 270, 500],
  bottom_slider: [771, 168, 500],
  promotional_banner: [1513, 1039, 800],
};

module.exports = function dashboardImageSpec(entry) {
  if (entry?.module !== "mobile_dashboard" || !Object.hasOwn(sizes, entry.zone)) return null;
  const [recommendedWidth, recommendedHeight, kb] = sizes[entry.zone];
  const recommendedRatio = recommendedWidth / recommendedHeight;
  return {
    recommendedWidth,
    recommendedHeight,
    recommendedRatio,
    recommendedRatioLabel: recommendedRatio.toFixed(2) + ":1",
    formats: ["JPG", "PNG", "WebP", "GIF"],
    maxFileSize: kb * 1024,
  };
};
