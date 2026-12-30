import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildEntryFormData } from "../api/ContentApi";
import ContentTargetSelector from "../component/ContentTargetSelector";
import ContentForm from "../component/ContentForm";
import { blankEntry } from "../types";

const get = vi.hoisted(() => vi.fn());
vi.mock("../../../../common/api/api", () => ({ api: { get } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Editor({ save, module = "product" }: { save: (form: FormData) => void; module?: "mobile_dashboard" | "product" }) {
  const [draft, setDraft] = useState(() => ({ ...blankEntry("navbar_background"), title: "Sale" }));
  return <ContentForm entries={[]} now={new Date()} module={module} saving={false} draft={draft}
    onChange={patch => setDraft(current => ({ ...current, ...patch }))}
    onPreview={vi.fn()} onSaveDraft={() => save(buildEntryFormData(draft, { module, imageFile: draft.imageFile, isPublished: false }))}
    onPublish={() => save(buildEntryFormData(draft, { module, imageFile: draft.imageFile, isPublished: true }))} />;
}

it("uses dashboard promotional dimensions only on the mobile dashboard", () => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  const save = vi.fn();
  const { container, rerender } = render(<Editor module="mobile_dashboard" save={save} />);
  fireEvent.change(screen.getByLabelText(/^Zone/), { target: { value: "promotional_banner" } });
  const ratio = () => container.querySelector<HTMLElement>(".cms-motion-preview")?.style.aspectRatio;
  expect(screen.getByText("Recommended: 1513 × 1039 px")).toBeTruthy();
  expect(screen.getByText("1513 × 1039 px")).toBeTruthy();
  expect(ratio()).toBe(String(1513 / 1039));
  rerender(<Editor module="product" save={save} />);
  expect(screen.queryByText(/1513/)).toBeNull();
  expect(screen.getByText("2048 × 1008 px")).toBeTruthy();
  expect(ratio()).toBe(String(2048 / 1008));
});

it("replaces the default dashboard header without resubmitting its locked placement", () => {
  const file = new File(["image"], "header.png", { type: "image/png" });
  const data = buildEntryFormData({
    ...blankEntry("navbar_background"), id: 1, isDefault: true, contentType: "image",
  }, { module: "mobile_dashboard", imageFile: file, isPublished: true });
  expect(data.get("image")).toBe(file);
  expect(data.has("module")).toBe(false);
  expect(data.has("zone")).toBe(false);
});

it("uploads the dashboard slider separately from the header", async () => {
  const save = vi.fn();
  const { container } = render(<Editor module="mobile_dashboard" save={save} />);
  fireEvent.change(screen.getByLabelText(/^Zone/), { target: { value: "bottom_slider" } });
  expect(screen.getByText("1125 \u00d7 270 px")).toBeTruthy();
  expect(screen.getByText("771 \u00d7 168 px")).toBeTruthy();
  const file = new File(["image"], "slider.webp", { type: "image/webp" });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await screen.findByText("Choose another image");
  fireEvent.click(screen.getByText("Publish"));
  const data: FormData = save.mock.calls[0][0];
  expect(data.get("zone")).toBe("bottom_slider");
  expect(data.get("module")).toBe("mobile_dashboard");
  expect(data.get("image")).toBe(file);
  expect(data.has("images[]")).toBe(false);
  cleanup();
  render(<Editor save={save} />);
  expect(screen.queryByText("Bottom Slider Image")).toBeNull();
});

it.each(["offers_banner", "promotional_banner", "brand_promotional_banner"])("uploads %s images on first publish", async zone => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  const save = vi.fn();
  render(<Editor save={save} />);
  fireEvent.change(screen.getByLabelText(/^Zone/), { target: { value: zone } });
  const input = screen.getByLabelText(/Banner images/);
  for (const name of ["a.png", "b.png"]) {
    fireEvent.change(input, { target: { files: [new File(["image"], name, { type: "image/png" })] } });
    await screen.findByText(name === "a.png" ? "Remove image 1" : "Remove image 2");
  }
  fireEvent.click(screen.getByText("Remove image 1"));
  fireEvent.click(screen.getByText("Publish"));
  expect(save).toHaveBeenCalledTimes(1);
  const data: FormData = save.mock.calls[0][0];
  expect(data.get("zone")).toBe(zone);
  expect(data.get("content_type")).toBe("image");
  expect(data.getAll("images[]").map(file => (file as File).name)).toEqual(["b.png"]);
});

it("adds a featured list to existing products without repeating shared products", async () => {
  get.mockImplementation((url: string) => Promise.resolve({ data: { data: url.endsWith("product-selections") ? {
    more: false, selections: [{ zone: "featured", contentId: 5, title: "Staff picks", imageId: null,
      products: [{ id: 2, label: "Bag" }, { id: 3, label: "Hat" }] }],
  } : [] } }));
  const change = vi.fn();
  render(<ContentTargetSelector multiple targetType="product" targetId={1} targetIds={[1, 2]} onChange={change} />);
  fireEvent.click(screen.getByText("Reuse products"));
  fireEvent.click(await screen.findByText(/Staff picks.*Featured products/));
  fireEvent.click(screen.getByText("Use 2 selected products"));
  expect(change).toHaveBeenCalledWith("product", 1, [1, 2, 3]);
});
