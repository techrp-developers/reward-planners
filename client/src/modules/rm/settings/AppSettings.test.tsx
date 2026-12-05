import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("../../../common/api/api", () => ({ api }));
import AppSettings, { changedSettings, toForm } from "./AppSettings";

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: { data: { maintenance_mode: 0, drain_mode: 0, company_name: "Reward Planners" }, effective_status: { maintenance_mode: 1 } } });
  api.patch.mockResolvedValue({ data: { success: true } });
});
afterEach(cleanup);

it("saves only changed company details without persisting effective maintenance", async () => {
  render(<AppSettings />);
  const input = await screen.findByLabelText("Company name");
  expect((screen.getByLabelText("Maintenance now") as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText("Current status: Under maintenance")).toBeTruthy();
  fireEvent.change(input, { target: { value: "Updated company" } });
  fireEvent.click(screen.getByText("Save settings"));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/manager/app-settings", { company_name: "Updated company" }));
  await screen.findByText("Settings saved.");
});

it("stops maintenance by clearing both flags and schedule dates", async () => {
  render(<AppSettings />);
  fireEvent.click(await screen.findByText("Stop maintenance and clear schedule"));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/manager/app-settings", {
    maintenance_mode: 0, drain_mode: 0, maintenance_start_at: null, maintenance_end_at: null,
  }));
  await screen.findByText("Settings saved.");
});

it("rejects reversed schedule dates before saving", async () => {
  render(<AppSettings />);
  fireEvent.change(await screen.findByLabelText("Scheduled start"), { target: { value: "2099-01-02T12:00" } });
  fireEvent.change(screen.getByLabelText("Scheduled end"), { target: { value: "2099-01-01T12:00" } });
  fireEvent.click(screen.getByText("Save settings"));
  expect(screen.getByRole("alert").textContent).toContain("later than scheduled start");
  expect(api.patch).not.toHaveBeenCalled();
});

it("keeps edited values and shows the server error on failure", async () => {
  api.patch.mockRejectedValue({ response: { data: { message: "Access denied" } } });
  render(<AppSettings />);
  fireEvent.click(await screen.findByLabelText("Drain mode"));
  fireEvent.click(screen.getByText("Save settings"));
  expect((await screen.findByRole("alert")).textContent).toContain("Access denied");
  expect((screen.getByLabelText("Drain mode") as HTMLInputElement).checked).toBe(true);
});

it("preserves untouched timestamps and sends changed local times as ISO instants", () => {
  const saved = toForm({ maintenance_start_at: "2099-01-01T12:00:45Z" });
  expect(changedSettings(saved, saved)).toEqual({});
  expect(changedSettings({ ...saved, maintenance_start_at: "2099-01-02T14:30" }, saved)).toEqual({ maintenance_start_at: new Date("2099-01-02T14:30").toISOString() });
});
