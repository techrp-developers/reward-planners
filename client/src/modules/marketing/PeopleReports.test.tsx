import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ campaigns: vi.fn(), get: vi.fn() }));
vi.mock("../rm/notifications/notificationApi", () => ({ notificationApi: { campaigns: mocks.campaigns } }));
vi.mock("../../common/api/api", () => ({ api: { get: mocks.get } }));
import { CampaignPeopleReport, EmailPeopleReport } from "./PeopleReports";
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const push = {
  campaign_id: 1, name: "Diwali push", audience_type: "selected", recipients: "10",
  firebase_accepted: "4", inbox_only: "2", queued: "1", skipped: "1", recipients_cancelled: "1", failed: "1",
};
const email = { id: 1, name: "Diwali email", status: "cancelled", audience: "custom", total: 5, sent: "2", failed: "0", uncertain: "1" };

it("gives every selected person exactly one outcome across push and email", async () => {
  mocks.campaigns.mockResolvedValue({ total: 1, rows: [push] });
  mocks.get.mockResolvedValue({ data: { data: [email] } });
  render(<CampaignPeopleReport email />);
  expect(await screen.findByLabelText("Diwali push: 10 people. Sent 4, In-app inbox only 2, Waiting 1, Not sent 2, Failed 1")).toBeTruthy();
  // A cancelled email leaves its remaining people not sent rather than waiting.
  expect(screen.getByLabelText("Diwali email: 5 people. Sent 2, Not sent 2, Failed 1")).toBeTruthy();
  expect(screen.getByRole("img", { name: "Sent 6, In-app inbox only 2, Waiting 1, Not sent 4, Failed 2" })).toBeTruthy();
});

it("says so when one source is missing instead of presenting a partial total as complete", async () => {
  mocks.campaigns.mockResolvedValue({ total: 1, rows: [push] });
  mocks.get.mockRejectedValue(new Error("offline"));
  render(<CampaignPeopleReport email />);
  expect((await screen.findByRole("alert")).textContent).toContain("email campaign report could not be loaded");
});

it("labels a hand-picked email audience as selected employees", () => {
  render(<EmailPeopleReport promotions={[email]} />);
  expect(screen.getAllByText("Selected employees").length).toBeGreaterThan(0);
});
