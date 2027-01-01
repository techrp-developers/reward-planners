import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Markets from "./Markets";
import EmployeeOffers from "./EmployeeOffers";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../../common/api/api", () => ({ api }));
vi.mock("../../common/auth/useAuth", () => ({ useAuth: () => ({ user: { user_id: 20 } }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  window.history.replaceState(null, "", "/");
});
const event = { id: 2, company: 12, name: "Sunrise", day: "2028-01-01", venue: "Main hall" };
const page = {
  events: [event],
  title: "Weekend fair",
  theme: "#412044",
  sections: [{ kind: "products", items: [{ kind: "product", id: 42, name: "Tote" }] }],
};
it("previews a targeted schedule and publishes the same layout", async () => {
  api.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("schedules")
      ? [event]
      : url.endsWith("catalogue")
      ? []
      : { ads: [], companies: [{ company_id: 12, company_name: "Sunrise" }] },
  }));
  api.post.mockResolvedValue({ data: page });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Markets />
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByText(/Create campaign/));
  fireEvent.change(screen.getByLabelText("Page title"), { target: { value: page.title } });
  fireEvent.click(screen.getByLabelText("All assigned companies"));
  fireEvent.click(await screen.findByLabelText(/Main hall/));
  fireEvent.click(screen.getByText("Preview"));
  expect(await screen.findByText("Tote")).toBeTruthy();
  expect(api.post).toHaveBeenCalledWith(
    "/auth/marketing/mobile-ads/market/preview",
    expect.objectContaining({ company: 12 })
  );
  fireEvent.click(screen.getByText("Publish"));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "/auth/marketing/mobile-ads",
      expect.objectContaining({
        status: "active",
        companies: [12],
        creative: expect.objectContaining({ format: "banner", market: expect.objectContaining({ events: [2] }) }),
      })
    )
  );
});
it("loads the market through the employee session and opens catalogue products in the app", async () => {
  window.history.replaceState(null, "", "/?market=8&placement=shopping");
  const request = vi.fn().mockResolvedValue({ ok: true, json: async () => page });
  vi.stubGlobal("fetch", request);
  render(<EmployeeOffers />);
  expect(request).not.toHaveBeenCalled();
  act(() => {
    window.dispatchEvent(new CustomEvent("rp:employee-session", { detail: "employee-token" }));
  });
  expect((await screen.findByText("Tote")).closest("a")?.getAttribute("href")).toBe("rp://product/42");
  expect(request).toHaveBeenCalledWith(
    "/api/crm/v1/employee-offers/8/market",
    expect.objectContaining({ headers: { Authorization: "Bearer employee-token" } })
  );
});
