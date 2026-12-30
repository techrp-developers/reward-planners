import { api } from "../../../../common/api/api";

export const exploreLabels = {
  promotional_banner: "Promotional banner",
  discover_services: "Discover Services",
  offers_banner: "Offers banner",
  discover_products: "Discover Products",
  brand_promotional_banner: "Brand promotional banner",
  essentials: "Essentials",
  discover_health: "Discover Health",
  travel_play: "Travel & Play",
};
export type ExploreKey = keyof typeof exploreLabels;
export type BannerKey = Extract<ExploreKey, `${string}_banner`>;
export const defaultOrder = Object.keys(exploreLabels) as ExploreKey[];
export const isBanner = (key: ExploreKey): key is BannerKey => key.endsWith("_banner");
export const orderQuery = {
  queryKey: ["content", "explore-layout"],
  queryFn: async () => (await api.get<{ order: ExploreKey[] }>("/content/explore-layout")).data.order,
};
export const publishOrder = (order: ExploreKey[]) => api.put("/content/explore-layout", { order });
