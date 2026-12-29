import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import MobileAds from "./MobileAds";
import EmployeeOffers from "./EmployeeOffers";
import { newAd } from "./mobileAd";

const api = vi.hoisted(() => ({ get:vi.fn(), post:vi.fn() }));
vi.mock("../../common/api/api", () => ({api}));
vi.mock("../../common/auth/useAuth", () => ({useAuth:() => ({user:{user_id:20}})}));

afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("publishes directly from the editor with assigned companies and placements", async () => {
  api.get.mockImplementation(async (path:string)=>({data:path.endsWith("/sources/navbar")
    ? [{id:4,label:"Festival sky",live:1,color_value:"#123456"}] : {companies:[{company_id:12,company_name:"Sunrise"}],ads:[]}}));
  api.post.mockResolvedValue({data:{id:8}});
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><MobileAds /></QueryClientProvider></MemoryRouter>);
  fireEvent.click(await screen.findByText("Create campaign"));
  fireEvent.change(screen.getByLabelText("Brand or advertiser"),{target:{value:"Example"}});
  fireEvent.change(screen.getByLabelText("Headline"),{target:{value:"Lunch benefit"}});
  fireEvent.click(screen.getByLabelText("Sunrise"));
  fireEvent.change(screen.getByLabelText(/Festival · optional/),{target:{value:"Spring"}});
  fireEvent.change(screen.getByLabelText(/Campaign type/),{target:{value:"EXTERNAL_ADVERTISER"}});
  fireEvent.change(screen.getByLabelText(/Add a channel/),{target:{value:"navbar"}});
  await screen.findByText(/Festival sky/);
  fireEvent.change(screen.getByLabelText(/Linked source/),{target:{value:"4"}});
  await screen.findByText("Reward Planners");
  fireEvent.click(screen.getByText("Publish"));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("/auth/marketing/mobile-ads",expect.objectContaining({
    status:"active",companies:[12],creative:expect.objectContaining({brand:"Example",placements:["home","offers"],
      festival:"Spring",campaignType:"EXTERNAL_ADVERTISER",sponsored:true}),
    channels:[expect.objectContaining({kind:"navbar",source_id:4,placement:"home",enabled:true})],
  })));
  expect(await screen.findByText(/Campaign saved/)).toBeTruthy();
});

it("renders a linked product without reporting a feed fetch as a view", async()=>{
  const row={ad_id:42,kind:"product",source_id:9,placement:"offers",title:"Trail shoes",ends:Date.now()+60000,
    destination:{deep_link:"rp://product/9"}};
  const fetcher=vi.fn(async()=>({ok:true,json:async()=>({ads:[],wallet:[],channels:[row]})}));
  vi.stubGlobal("fetch",fetcher);
  render(<EmployeeOffers/>);
  act(()=>{window.dispatchEvent(new CustomEvent("rp:employee-session",{detail:"session"}));});
  await screen.findByText("Trail shoes");
  expect(screen.getByRole("link",{name:"Explore"}).getAttribute("href")).toBe("rp://product/9");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("keeps employee sessions out of the CRM and shows a claimed coupon in the wallet", async () => {
  const ad = newAd();
  const item = {id:1,ends:ad.ends,creative:{...ad.creative,title:"Lunch benefit",brand:"Example"}};
  const coupon = {...item,claimed:Date.now(),code:"ABCDEF0123456789"};
  let claimed = false;
  const fetcher = vi.fn(async (path:string) => {
    if (path.endsWith("/claim")) claimed = true;
    return {ok:true,json:async () => path.endsWith("/claim") ? coupon : {ads:[item],wallet:claimed?[coupon]:[]}};
  });
  vi.stubGlobal("fetch",fetcher);
  Object.defineProperty(HTMLDialogElement.prototype,"showModal",{configurable:true,value:function(this: HTMLDialogElement){this.open=true;}});
  Object.defineProperty(HTMLDialogElement.prototype,"close",{configurable:true,value:function(this: HTMLDialogElement){this.open=false;}});
  render(<EmployeeOffers />);
  expect(fetcher).not.toHaveBeenCalled();
  act(() => { window.dispatchEvent(new CustomEvent("rp:employee-session",{detail:"test-session"})); });
  fireEvent.click(await screen.findByText("Lunch benefit"));
  fireEvent.click(screen.getByRole("button",{name:"Claim offer"}));
  expect(await screen.findByText(/ABCDEF0123456789/)).toBeTruthy();
  expect(fetcher).toHaveBeenCalledWith("/api/crm/v1/employee-offers/1/claim",expect.objectContaining({
    method:"POST",headers:{Authorization:"Bearer test-session"},credentials:"omit",
  }));
  fireEvent.click(screen.getByLabelText("Close"));
  expect(await screen.findByText("Ready to use")).toBeTruthy();
  act(() => { window.dispatchEvent(new CustomEvent("rp:employee-session",{detail:""})); });
  expect(screen.queryByText("Lunch benefit")).toBeNull();
});
