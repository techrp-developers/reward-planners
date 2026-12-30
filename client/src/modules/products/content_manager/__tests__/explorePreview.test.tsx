import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import MobileHomePreview from "../component/MobileHomePreview";
import { blankEntry, type ContentEntry, type Zone } from "../types";

vi.mock("../../../../common/api/api", () => ({ api: {} }));
afterEach(cleanup);

const props = { dashboard: true, previewModule: "mobile_dashboard", moduleIcons: [], onSelectModule: vi.fn() };
function resolve(zone: Zone): ContentEntry {
  return { ...blankEntry(zone), contentType: "image", imageUrl: zone + ".png", displayMode: "single" };
}

it("keeps the three banner groups on Explore and returns to the dashboard", () => {
  const { container } = render(<MobileHomePreview {...props} startOnExplore={false} resolve={resolve} />);
  const images = () => Array.from(container.querySelectorAll("img"), image => image.getAttribute("src"));
  expect(images()).toEqual(["navbar_background.png", "bottom_slider.png"]);
  fireEvent.click(screen.getByRole("button", { name: /Slide to Explore/ }));
  expect(images()).toEqual(["promotional_banner.png", "offers_banner.png", "brand_promotional_banner.png"]);
  fireEvent.click(screen.getByLabelText("Back to dashboard"));
  expect(images()).toEqual(["navbar_background.png", "bottom_slider.png"]);
});

it("opens Explore for banner drafts and skips inactive artwork", () => {
  render(<MobileHomePreview {...props} startOnExplore resolve={zone => zone === "offers_banner" ? {
    ...resolve(zone), images: [{ imageId: 1, imageUrl: "inactive.png", sortOrder: 0, isActive: false }],
  } : undefined} />);
  expect(screen.getByText("No banners to preview on Explore.")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Back to dashboard"));
  fireEvent.click(screen.getByText("Slide to Explore"));
  expect(screen.getByText("Explore")).toBeTruthy();
});

it.each(["single", "carousel", "grid_2", "grid_3"] as const)("previews %s at the selected Explore position", mode => {
  const { container } = render(<MobileHomePreview {...props} startOnExplore
    order={["discover_services", "offers_banner", "promotional_banner", "brand_promotional_banner", "discover_products", "essentials", "discover_health", "travel_play"]}
    resolve={zone => zone === "offers_banner" ? {
      ...resolve(zone), displayMode: mode,
      images: [1, 2].map(id => ({ imageId: id, sortOrder: id, imageUrl: id + ".png" })),
    } : resolve(zone)} />);
  const images = Array.from(container.querySelectorAll("img"), image => image.getAttribute("src"));
  expect(images[0]).toBe("1.png");
  expect(images.length).toBe(mode === "single" ? 3 : 4);
  expect(screen.queryAllByLabelText(/Go to slide/)).toHaveLength(mode === "carousel" ? 2 : 0);
  if (mode.startsWith("grid")) expect(container.querySelector(".grid-cols-" + mode.slice(-1))).toBeTruthy();
});
