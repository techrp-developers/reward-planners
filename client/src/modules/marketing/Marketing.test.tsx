import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MarketingHome from "./MarketingHome";
import MarketingAccess from "./MarketingAccess";
import MarketingLayout from "./MarketingLayout";

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
const account = vi.hoisted(() => ({ role: "marketing_manager", user_id: 6, name: "Alex" }));
vi.mock("../../common/api/api", () => ({ api }));
vi.mock("../../common/auth/useAuth", () => ({ useAuth: () => ({ user: account }) }));
vi.mock("../../common/layouts/PremiumPortalShell", () => ({
  default: ({ sidebar, children }: { sidebar: React.ReactNode; children: React.ReactNode }) => <>{sidebar}{children}</>,
}));
vi.mock("../../common/components/BrandLogo", () => ({ default: () => null }));
afterEach(() => { cleanup(); vi.resetAllMocks(); account.role = "marketing_manager"; });

function mount(page: React.ReactNode) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={["/marketing/dashboard"]}>{page}</MemoryRouter>
  </QueryClientProvider>);
}
const overview = {
  ads: [{ id: 7, title: "Summer", kind: "featured", status: "active" }],
  banners: [], push: [], email: [], companies: [], unavailable: [], sponsorships: [],
};

it("links directly to campaign creation and the existing editor", async () => {
  api.get.mockResolvedValue({ data: overview });
  mount(<Routes><Route element={<MarketingLayout />}><Route path="/marketing/dashboard" element={<MarketingHome />} /></Route></Routes>);
  expect((await screen.findByText("Summer")).getAttribute("href")).toBe("/manager/featured-products/7");
  expect(screen.getByText("Create notification").getAttribute("href")).toBe("/marketing/notifications?tab=compose");
  expect(screen.getByText("Email promotions")).toBeTruthy();
  expect(screen.getByText("live", { selector: "td span" })).toBeTruthy();
});

it("opens the current sidebar section and keeps only one section open", async () => {
  api.get.mockResolvedValue({ data: overview });
  mount(<Routes><Route element={<MarketingLayout />}><Route path="*" element={null} /></Route></Routes>);
  const section = (name: string) => screen.getByRole("button", { name });
  expect(section("Workspace").getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(section("Promotions"));
  expect(section("Promotions").getAttribute("aria-expanded")).toBe("true");
  expect(section("Workspace").getAttribute("aria-expanded")).toBe("false");
  // Following a link in another section moves the open section with the page.
  fireEvent.click(screen.getByText("Email promotions"));
  expect(section("Communication").getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(section("Communication"));
  expect(section("Communication").getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(section("Promotions"));
  fireEvent.click(section("Workspace"));
  expect(screen.getByRole("link", { name: "Festival collections" }).getAttribute("href")).toBe("/marketing/festival-collections");
  expect(screen.getByRole("link", { name: "Flea Market" }).getAttribute("href")).toBe("/marketing/flea-market");
});

it("routes both campaign types from the dashboard to the correct workspace", async () => {
  api.get.mockResolvedValue({ data: { ...overview,
    festivals: [{ id: 1, title: "Festival spa", kind: "festival_collection", module: "service", status: "active" }],
    mobile: [{ id: 2, title: "Campus market", kind: "flea_market", status: "draft" }],
  } });
  mount(<MarketingHome />);
  expect((await screen.findByText("Festival spa")).getAttribute("href")).toBe("/marketing/festival-collections?module=service");
  expect(screen.getByText("Campus market").getAttribute("href")).toBe("/marketing/flea-market");
  expect(screen.getByText("1 live · 0 scheduled · 0 draft")).toBeTruthy();
});

it("keeps other roles out of the marketing workspace", async () => {
  account.role = "vendor";
  mount(<Routes><Route element={<MarketingLayout />}><Route path="/marketing/dashboard" element={<MarketingHome />} /></Route>
    <Route path="/" element={<p>Redirected</p>} /></Routes>);
  expect(await screen.findByText("Redirected")).toBeTruthy();
  expect(api.get).not.toHaveBeenCalled();
});

it("saves a fixed-price sponsorship against the selected campaign", async () => {
  api.get.mockResolvedValue({ data: overview });
  api.put.mockResolvedValue({});
  mount(<MarketingHome view="ads" />);
  fireEvent.change(await screen.findByRole("combobox", { name: /Campaign/ }), { target: { value: "7" } });
  fireEvent.change(screen.getByLabelText("Sponsor"), { target: { value: "Store" } });
  fireEvent.change(screen.getByLabelText(/Fee/), { target: { value: "100" } });
  fireEvent.click(screen.getByText("Save booking"));
  expect(await screen.findByText("Booking saved.")).toBeTruthy();
  expect(api.put).toHaveBeenCalledWith("/auth/marketing/sponsorships/7", { sponsor: "Store", fee: "100", paid: "0", invoice: "" });
});

it("lets an administrator set company access for an account", async () => {
  account.role = "admin";
  api.get.mockResolvedValue({ data: { accounts: [account], companies: [{ company_id: 9, company_name: "Store" }], access: [] } });
  api.put.mockResolvedValue({});
  mount(<MarketingAccess />);
  await screen.findByText(/Alex/);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "6" } });
  fireEvent.click(screen.getByLabelText("Store"));
  fireEvent.click(screen.getByText("Save company access"));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/auth/marketing/access/6", { companyIds: [9] }));
});

it("lets an administrator select every company at once", async () => {
  account.role = "admin";
  api.get.mockResolvedValue({ data: { accounts: [account], companies: [{ company_id: 9, company_name: "Store" }, { company_id: 10, company_name: "Shop" }], access: [] } });
  api.put.mockResolvedValue({});
  mount(<MarketingAccess />);
  await screen.findByText(/Alex/);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "6" } });
  fireEvent.click(screen.getByText("Select all 2 companies"));
  // Nothing is granted until the administrator saves.
  expect(api.put).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Save company access"));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/auth/marketing/access/6", { companyIds: [9, 10] }));
});
