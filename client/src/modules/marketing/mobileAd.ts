export const formats = {
  banner: "Promo banner", offer: "Offer card", brand: "Featured brand", deal: "Deal of the day",
  story: "Story", video: "Video", product: "Sponsored product", service: "Sponsored service",
  popup: "Popup", challenge: "Reward challenge", referral: "Referral",
};
export const placements = {
  home: "Home", offers: "Offers", shopping: "Shopping", services: "Services", travel: "Travel",
  recharge: "Recharge", payment_success: "After payment", rewards: "Rewards", quiz: "Quiz",
  fitness: "Fitness", flea_market: "Flea market",
};
export type Creative = {
  market?:import("./MarketPage").Market;
  marketId?:number;
  campaignType?: "IN_HOUSE" | "EXTERNAL_ADVERTISER"; festival?: string;
  cardEnabled?: boolean; cardStarts?: number; cardEnds?: number;
  format: keyof typeof formats; brand: string; title: string; category: string; description: string;
  terms: string; url: string; button: string; media: string; src: string; city: string;
  placements: string[]; sponsored: boolean; birthday: boolean; coupon: boolean; cap: number;
};
export type Channel = {
  kind:string; source_id:number; enabled:boolean; placement:string; starts:number; ends:number; ad_id?:number;
};
export type Linked = Pick<Channel,"kind"|"source_id"|"placement"|"ends"> & {
  ad_id:number; src:string; title:string; brand:string; sponsored:boolean; url:string; color?:string;
  destination?:{deep_link:string}; festival?:string;
};
export type Ad = {
  channels?:Channel[];
  id?: number; revision?: number; creative: Creative; status: "active" | "draft" | "paused" | "archived";
  starts: number; ends: number; priority: number; companies: number[]; claim_limit: number;
  fee: number; paid: number; invoice: string;
};
export type Report = Ad & {
  id: number; views: number; clicks: number; viewers: number; claims: number; redemptions: number;
};
export type Item = {
  id: number; creative: Creative; ends: number; claimed?: number; redeemed?: number; code?: string;
  saved?: boolean; soldOut?: boolean;
};
export function newAd(): Ad {
  const starts = Math.floor(Date.now()/60000)*60000;
  return {
    starts, ends: starts + 7*86400000, status: "draft", priority: 50, companies: [], claim_limit: 0,
    fee: 0, paid: 0, invoice: "",
    creative: { campaignType:"IN_HOUSE",format: "offer", brand: "", title: "", category: "", description: "", terms: "",
      button: "", url: "", city: "", media: "", src: "", placements: ["home","offers"],
      sponsored: false, birthday: false, coupon: true, cap: 0 },
  };
}
export const phase = (ad: Ad) => ad.status !== "active" ? ad.status :
  ad.ends <= Date.now() ? "expired" : ad.starts > Date.now() ? "scheduled" : "live";
export const sponsored = (c: Creative) => c.sponsored || c.campaignType==="EXTERNAL_ADVERTISER";
