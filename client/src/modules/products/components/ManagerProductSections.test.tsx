import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("../../../common/api/api", () => ({ api }));
import ManagerProductSections from "./ManagerProductSections";
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const men = { section_id: 1, name: "Men", is_active: 1 };
const women = { section_id: 2, name: "Women", is_active: 1 };
function setup() {
  api.get.mockImplementation((url: string) => Promise.resolve({ data: { success: true, data: url === "/store-sections" ? [men, women] : [men] } }));
  const onSaved = vi.fn();
  render(<ManagerProductSections productId="12" sections={[men]} onSaved={onSaved} />);
  return onSaved;
}
it("saves multiple sections directly and updates the displayed assignment", async () => {
  const onSaved = setup();
  api.put.mockResolvedValue({ data: { success: true, section_ids: [1, 2] } });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Edit sections" }));
  await user.click(await screen.findByRole("checkbox", { name: "Women" }));
  await user.click(screen.getByRole("button", { name: "Save sections" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith([men, women]));
  expect(api.put).toHaveBeenCalledWith("/store-sections/products/12", { section_ids: [1, 2] });
  expect(screen.getByRole("status").textContent).toBe("Sections saved.");
});
it("cancel does not write and failed saves keep the editor open", async () => {
  const onSaved = setup();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Edit sections" }));
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(api.put).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Edit sections" }));
  api.put.mockRejectedValue(new Error("failed"));
  await user.click(await screen.findByRole("button", { name: "Save sections" }));
  await screen.findByRole("alert");
  expect(onSaved).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Save sections" })).toBeTruthy();
});
