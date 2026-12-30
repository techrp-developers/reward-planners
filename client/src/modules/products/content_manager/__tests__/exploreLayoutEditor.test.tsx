import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { defaultOrder } from "../api/exploreLayout";
import ExploreLayoutEditor from "../component/ExploreLayoutEditor";

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("../../../../common/api/api", () => ({ api }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("publishes the selected campaign mode and the reordered Explore slots", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  api.get.mockImplementation(async (path: string) => path.endsWith("explore-layout")
    ? { data: { order: defaultOrder } }
    : { data: { data: { offers_banner: {
      module: "mobile_dashboard", content_id: 40, zone: "offers_banner", content_type: "image",
      display_mode: "carousel", images: [1, 2, 3, 4].map(id => ({
        image_id: id, image_url: id + ".png", is_active: 1, sort_order: id,
      })),
    } } } });
  api.put.mockResolvedValue({ data: { success: true } });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(<QueryClientProvider client={cache}><ExploreLayoutEditor /></QueryClientProvider>);
  const mode = await screen.findByLabelText("Offers banner display mode");
  fireEvent.change(mode, { target: { value: "grid_3" } });
  expect(container.querySelector(".grid-cols-3")).toBeTruthy();
  const toggle = screen.getByLabelText("Offers banner carousel");
  fireEvent.click(toggle);
  expect(screen.getAllByLabelText(/Go to slide/)).toHaveLength(2);
  fireEvent.change(mode, { target: { value: "grid_2" } });
  expect(screen.getAllByLabelText(/Go to slide/)).toHaveLength(3);
  fireEvent.click(toggle);
  expect(screen.queryAllByLabelText(/Go to slide/)).toHaveLength(0);
  expect(container.querySelector(".grid-cols-2")).toBeTruthy();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByLabelText("Move Offers banner up"));
  fireEvent.click(screen.getByText("Publish layout"));
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
  expect(api.put.mock.calls[0][0]).toBe("/content/entries/40");
  expect(api.put.mock.calls[0][1].get("display_mode")).toBe("carousel_2");
  expect(api.put.mock.calls[1]).toEqual(["/content/explore-layout", {
    order: ["promotional_banner", "offers_banner", "discover_services", ...defaultOrder.slice(3)],
  }]);
});
