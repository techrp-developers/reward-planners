import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeMeta } from "./fixtures";
import type { BulkCampaignResult } from "../notificationApi";

const api = vi.hoisted(() => ({ bulkUpload: vi.fn(), bulkSheet: vi.fn() }));
vi.mock("../notificationApi", () => ({ notificationApi: api }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

import BulkTab from "../tabs/BulkTab";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const row = (over: Partial<BulkCampaignResult["rows"][number]> = {}) => ({
  row_number: 2, name: "Weekend offer", module: "Products & E-commerce", category: "Marketing", destination: "Shop home",
  audience: "All companies", title_en: "Deals live", body_en: "Tap to shop", send_date: "2026-12-20", send_time: "10:00",
  timezone: "Asia/Kolkata", recipients: 350, status: "ready" as const, errors: [], warnings: ["Reaches 350 employees."], ...over,
});
const summary = (over: Partial<BulkCampaignResult["summary"]> = {}) => ({
  total: 2, ready: 1, invalid: 1, large: 1, large_threshold: 200, with_warnings: 1,
  first_send: "2026-12-20 10:00", last_send: "2026-12-20 10:00", scheduled: 0, drafts: 0, failed: 0, ...over,
});

describe("Bulk upload campaigns", () => {
  it("checks the file, shows errors in plain words, and creates only after confirming large sends", async () => {
    const user = userEvent.setup();
    const bad = row({ row_number: 3, name: "Broken", status: "invalid", recipients: null, warnings: [], errors: ['Category "Promo" must be Marketing, Engagement or Announcement.'] });
    api.bulkUpload
      .mockResolvedValueOnce({ committed: false, schedule: true, summary: summary(), rows: [row(), bad] })
      .mockResolvedValueOnce({ committed: true, schedule: true, summary: summary({ scheduled: 1 }), rows: [{ ...row(), result: "scheduled", campaign_id: "CMP-77" }, bad] });
    const nav = { go: vi.fn() };
    render(<BulkTab meta={makeMeta()} nav={nav} />);

    const file = new File(["x"], "campaigns.xlsx");
    await user.upload(screen.getByLabelText(/Filled sheet/), file);
    await user.click(screen.getByRole("button", { name: /Upload and check/ }));

    expect(await screen.findByText(/Category "Promo" must be Marketing/)).toBeTruthy();
    expect(screen.getByText("1 row(s) need fixing.", { exact: false })).toBeTruthy();
    expect(api.bulkUpload).toHaveBeenLastCalledWith(file, { commit: false, schedule: true, confirmLarge: false });

    const create = screen.getByRole("button", { name: /Create & schedule 1 campaign\(s\), skip 1 with errors/ });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByLabelText(/I checked the recipient counts/));
    expect((create as HTMLButtonElement).disabled).toBe(false);
    await user.click(create);

    expect(await screen.findByText("Campaign CMP-77")).toBeTruthy();
    expect(api.bulkUpload).toHaveBeenLastCalledWith(file, { commit: true, schedule: true, confirmLarge: true });
    await user.click(screen.getByRole("button", { name: /View scheduled campaigns/ }));
    expect(nav.go).toHaveBeenCalledWith("scheduled");
  });

  it("saves drafts when the account cannot send", async () => {
    render(<BulkTab meta={makeMeta({ permissions: { send: false, sendAllCompanies: false, approveTranslations: false, manageCompanyAssignments: false } })} nav={{ go: vi.fn() }} />);
    expect(screen.getByText(/cannot send notifications, so campaigns are saved as drafts/)).toBeTruthy();
    expect((screen.getByLabelText(/Save as drafts only/) as HTMLInputElement).checked).toBe(true);
  });

  it("downloads the template with dropdowns", async () => {
    const user = userEvent.setup();
    api.bulkSheet.mockResolvedValue(new Blob(["x"]));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    render(<BulkTab meta={makeMeta()} nav={{ go: vi.fn() }} />);
    await user.click(screen.getByRole("button", { name: /Template \(\.xlsx/ }));
    expect(click).toHaveBeenCalledOnce();
    click.mockRestore();
    expect(api.bulkSheet).toHaveBeenCalledWith("template", "xlsx");
  });
});

it("filters items and roles and requires a recheck before scheduling edits", async () => {
  const user = userEvent.setup();
  api.bulkUpload.mockResolvedValue({
    committed: false, summary: summary({ large: 0, invalid: 0 }),
    rows: [row({ input: { destination: "Service details", company: "Acme [#7]", department: "Sales" } })],
    options: {
      lists: { destinations: [{ label: "Service details", entity: "service", needsItem: true }], modules: [], categories: [], announcementTypes: [], audiences: [] },
      catalog: { service: [{ id: 3, name: "Licence" }], product: [{ id: 4, name: "Watch" }] },
      audienceOptions: [
        { company_id: 7, company_name: "Acme", department: "Sales", designation: "Lead" },
        { company_id: 7, company_name: "Acme", department: "HR", designation: "Recruiter" },
      ],
    },
  });
  render(<BulkTab meta={makeMeta()} nav={{ go: vi.fn() }} />);
  await user.upload(screen.getByLabelText(/Filled sheet/), new File(["x"], "test.csv"));
  await user.click(screen.getByRole("button", { name: /Upload and check/ }));
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  const item = screen.getByLabelText("Destination Item Name") as HTMLInputElement;
  expect(Array.from(item.list!.options, o => o.value)).toEqual(["Licence [#3]"]);
  expect(Array.from((screen.getByLabelText("Designation") as HTMLInputElement).list!.options, o => o.value)).toEqual(["All designations", "Lead"]);
  await user.type(item, "Licence [[#3]");
  expect((screen.getByLabelText("Destination ID") as HTMLInputElement).value).toBe("3");
  expect((screen.getByRole("button", { name: /Create & schedule/ }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: /Recheck edits and/ }));
  expect(api.bulkUpload.mock.calls.at(-1)?.[1]).toMatchObject({ commit: false, edits: { 2: { destination_id: "3" } } });
});

it("lets an RM recheck global rows against assignments without changing selected companies or scheduling", async () => {
  const user = userEvent.setup();
  const global = row({ audience: "All companies", input: { designation: "Lead" }, status: "invalid", recipients: null });
  const selected = row({ row_number: 3, audience: "Selected companies", input: { company: "Acme [#7]" } });
  api.bulkUpload.mockResolvedValueOnce({ committed: false, options: {}, rows: [global, selected], summary: summary() })
    .mockResolvedValueOnce({ committed: false, options: {}, rows: [row({ audience: "My assigned companies" }), selected], summary: summary({ ready: 2, invalid: 0 }) });
  render(<BulkTab meta={makeMeta({ scope: { global: false, companyCount: 1, assignmentsAvailable: true } })} nav={{ go: vi.fn() }} />);
  const file = new File(["x"], "plan.xlsx");
  await user.upload(screen.getByLabelText(/Filled sheet/), file);
  await user.click(screen.getByRole("button", { name: /Upload and check/ }));
  await user.click(await screen.findByRole("button", { name: /Use My assigned companies and recheck 1/ }));
  expect(api.bulkUpload).toHaveBeenLastCalledWith(file, {
    commit: false, schedule: true, confirmLarge: false, edits: { 2: { audience: "My assigned companies" } },
  });
  expect(await screen.findByText("My assigned companies")).toBeTruthy();
});
