import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("../../../../common/api/api", () => ({ api }));
import StoreSectionsCms from "./StoreSectionsCms";
afterEach(() => { cleanup(); vi.resetAllMocks(); });
it("saves section visibility and publishes ordered content separately", async () => {
  api.get.mockImplementation((url: string) => Promise.resolve({ data: { success: true, data: url === "/store-sections"
    ? [{ section_id: 1, name: "Men", slug: "men", image: null, sort_order: 10, is_active: 1 }]
    : { blocks: [{ id: "products", type: "products", title: "Shop", visible: true, layout: "grid", limit: 20 }] } } }));
  api.put.mockResolvedValue({ data: { success: true } });
  const user = userEvent.setup();
  render(<StoreSectionsCms />);
  await user.click(await screen.findByRole("button", { name: "Men · Visible" }));
  await screen.findByDisplayValue("Shop");
  await user.click(screen.getByLabelText("Visible in the app"));
  await user.click(screen.getByRole("button", { name: "Save section settings" }));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/store-sections/1", expect.objectContaining({ is_active: false })));
  await screen.findByText("Section settings saved.");
  await user.click(screen.getByRole("button", { name: "Add new arrivals" }));
  await user.click(screen.getByRole("button", { name: "Move block 2 up" }));
  await user.click(screen.getByRole("button", { name: "Save section content" }));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith("/store-sections/1/content", { blocks: [expect.objectContaining({ type: "new_arrivals" }), expect.objectContaining({ id: "products" })] }));
});
