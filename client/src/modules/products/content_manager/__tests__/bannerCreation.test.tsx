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

function Editor({ save }: { save: (form: FormData) => void }) {
  const [draft, setDraft] = useState(() => ({ ...blankEntry("navbar_background"), title: "Sale" }));
  return <ContentForm entries={[]} now={new Date()} module="product" saving={false} draft={draft}
    onChange={patch => setDraft(current => ({ ...current, ...patch }))}
    onPreview={vi.fn()} onSaveDraft={() => save(buildEntryFormData(draft, { isPublished: false }))}
    onPublish={() => save(buildEntryFormData(draft, { isPublished: true }))} />;
}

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
