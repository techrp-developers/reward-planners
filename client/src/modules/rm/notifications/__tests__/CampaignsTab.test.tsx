import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeMeta } from "./fixtures";
import type { Campaign, CampaignDiagnostics } from "../notificationTypes";

const api = vi.hoisted(() => ({ campaigns: vi.fn(), campaign: vi.fn(), diagnostics: vi.fn(), testDevices: vi.fn(), testCampaign: vi.fn(), sendCampaign: vi.fn(), cancelCampaign: vi.fn(), confirm: vi.fn() }));
vi.mock("../../../../common/utils/confirmDialog", () => ({ confirmDialog: api.confirm }));
vi.mock("../notificationApi", () => ({ notificationApi: api, assignmentApi: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

import CampaignsTab, { DeliveryCheck } from "../tabs/CampaignsTab";
import { STATUS_META, campaignActions, campaignExpired, displayStatus, waitingNote } from "../notificationUtils";
import SettingsTab from "../tabs/SettingsTab";

afterEach(cleanup);

// The local "Diwali Ussav" row: Send Now at 16:14:14 IST, expiry 16:15 IST.
const diwali = {
  campaign_id: 3, name: "Diwali Ussav", module: "common", category: "marketing", status: "scheduled",
  created_by_name: "Riya RM", scheduled_at: "2026-10-30 10:44:14", next_run_at: "2026-10-30 10:44:14",
  expires_at: "2026-10-30 10:45:00", timezone: "Asia/Kolkata", occurrences_started: 0, estimated_recipients: 1,
  recipients: 0, queued: 0, firebase_accepted: 0, failed: 0, pending_retry: 0,
} as unknown as Campaign;

describe("scheduled campaign status is truthful", () => {
  it("confirms only manageable selections and keeps failed cancellations selected", async () => {
    const user = userEvent.setup();
    api.campaigns.mockResolvedValue({ total: 3, rows: [
      { ...diwali, can_manage: true },
      { ...diwali, campaign_id: 4, can_manage: true },
      { ...diwali, campaign_id: 5, can_manage: false },
    ] });
    api.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const batch = vi.fn().mockResolvedValue({ cancelled: [3] });
    Object.assign(api, { cancelCampaigns: batch });
    render(<CampaignsTab meta={makeMeta()} nav={{ go: vi.fn() }} mode="scheduled" />);
    await user.click(await screen.findByLabelText("Select all on this page"));
    await user.click(screen.getByText("Delete selected (2)"));
    expect(batch).not.toHaveBeenCalled();
    expect(api.cancelCampaign).not.toHaveBeenCalled();
    await user.click(screen.getByText("Delete selected (2)"));
    await screen.findByText("Delete selected (1)");
    expect(batch.mock.calls).toEqual([[[3, 4]]]);
    expect((screen.getByLabelText("Select Diwali Ussav #4") as HTMLInputElement).checked).toBe(true);
  });

  it("edits by ID and collects all pages before deleting schedules", async () => {
    const user = userEvent.setup();
    const nav = { go: vi.fn() };
    const batch = vi.fn().mockResolvedValue({ cancelled: [3, 4] });
    Object.assign(api, { cancelCampaigns: batch });
    api.confirm.mockResolvedValueOnce(true);
    api.campaigns.mockImplementation(async ({ page }) => ({
      total: 2, rows: [{ ...diwali, campaign_id: page === 1 ? 3 : 4, can_manage: true, expires_at: null }],
    }));
    render(<CampaignsTab meta={makeMeta()} nav={nav} mode="scheduled" />);
    await user.click(await screen.findByText("Edit"));
    expect(nav.go).toHaveBeenCalledWith("compose", { campaign: "3" });
    await user.click(screen.getByText("Delete all schedules (2)"));
    await waitFor(() => expect(batch).toHaveBeenCalledWith([3, 4]));
  });

  it("explains why a queued campaign has not started, and never invents progress", () => {
    expect(waitingNote(diwali, false)).toBe("Scheduler not running here");
    expect(waitingNote(diwali, true, new Date("2026-10-30T10:44:30Z"))).toBe("Due · waiting for the worker");
    expect(waitingNote(diwali, true, new Date("2026-10-30T11:00:00Z"))).toBe("Expired before it started");
    expect(waitingNote(diwali, true, new Date("2026-10-30T10:00:00Z"))).toBeNull(); // not due yet
    expect(waitingNote({ ...diwali, occurrences_started: 1 }, false)).toBeNull();
    expect(waitingNote({ ...diwali, status: "draft" }, false)).toBeNull();
  });

  it("never labels an unstarted campaign as queued when nothing can pick it up", () => {
    expect(displayStatus(diwali, false)).toBe("scheduled_unavailable");
    expect(displayStatus(diwali, true, new Date("2026-10-30T10:44:30Z"))).toBe("scheduled_due");
    expect(displayStatus(diwali, true, new Date("2026-10-30T11:00:00Z"))).toBe("scheduled_expired");
    expect(displayStatus(diwali, true, new Date("2026-10-30T10:00:00Z"))).toBe("scheduled");
    expect(displayStatus({ ...diwali, status: "completed", firebase_accepted: 1 }, false)).toBe("completed");
    expect(Object.values(STATUS_META).some((entry) => /queued/i.test(entry.label))).toBe(false);
  });

  it("Campaign History flags a scheduled row when this server runs no worker", async () => {
    api.campaigns.mockResolvedValue({ total: 1, rows: [diwali] });
    render(<CampaignsTab meta={makeMeta({ scheduler: { running: false } })} nav={{ go: vi.fn() }} mode="history" />);
    expect(await screen.findByText("Diwali Ussav")).toBeTruthy();
    expect(screen.getByText("Scheduled · worker unavailable")).toBeTruthy();
    expect(screen.getByText("Scheduler not running here")).toBeTruthy();
    expect(screen.queryByText("Scheduled / queued")).toBeNull();
  });

  it("shows the real history figures and never calls acceptance delivery", async () => {
    api.campaigns.mockResolvedValue({ total: 1, rows: [{ ...diwali, status: "partially_failed", occurrences_started: 1, audience_type: "selected", recipients: 10, consent_excluded: 4, queued: 1, firebase_accepted: 2, failed: 1, pending_retry: 1, recipients_expired: 2, recipients_cancelled: 1 }] });
    render(<CampaignsTab meta={makeMeta({ scheduler: { running: true } })} nav={{ go: vi.fn() }} mode="history" />);
    expect(await screen.findByText("Selected employees")).toBeTruthy();
    const headers = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
    const cells = screen.getAllByRole("cell").map((cell) => cell.textContent);
    for (const [label, value] of [["Candidates", "10"], ["Eligible", "6"], ["Queued", "1"], ["FCM accepted", "2"], ["Failed", "1"], ["Retrying", "1"], ["Expired", "2"], ["Cancelled", "1"]]) {
      expect(cells[headers.indexOf(label)]).toBe(value);
    }
    expect(screen.queryByText(/delivered/i)).toBeNull();
  });

  it("re-reads campaigns and the worker state while a campaign is waiting", async () => {
    const spy = vi.spyOn(window, "setInterval");
    const onRefreshMeta = vi.fn();
    api.campaigns.mockResolvedValue({ total: 1, rows: [diwali] });
    render(<CampaignsTab meta={makeMeta({ scheduler: { running: false } })} nav={{ go: vi.fn() }} mode="scheduled" onRefreshMeta={onRefreshMeta} />);
    await screen.findByText("Diwali Ussav");
    const pollCall = () => spy.mock.calls.find(([, delay]) => delay === 15000);
    await waitFor(() => expect(pollCall()).toBeTruthy());
    const tick = pollCall()?.[0] as () => void;
    const before = api.campaigns.mock.calls.length;
    tick();
    expect(onRefreshMeta).toHaveBeenCalledTimes(1);
    expect(api.campaigns.mock.calls.length).toBe(before + 1);
    spy.mockRestore();
  });

  it("shows an error, not a spinner, when a campaign cannot be opened", async () => {
    const user = userEvent.setup();
    api.campaigns.mockResolvedValue({ total: 1, rows: [diwali] });
    api.campaign.mockRejectedValue({ response: { data: { message: "Campaign not found" } } });
    render(<CampaignsTab meta={makeMeta({ scheduler: { running: true } })} nav={{ go: vi.fn() }} mode="history" />);
    await user.click(await screen.findByText("Diwali Ussav"));
    expect(await screen.findByText(/Campaign not found/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("an expired draft offers no action but cancel, and is labelled as not sent", () => {
    const draft = { ...diwali, status: "draft", can_manage: true, can_send: true, audience_type: "selected" };
    expect(campaignExpired(draft)).toBe(true);
    expect(displayStatus(draft, true)).toBe("draft_expired");
    expect(campaignActions(draft)).toMatchObject({ edit: false, test: false, sendNow: false, schedule: false, retry: false, cancel: true });
    expect(campaignActions({ ...draft, expires_at: "2099-01-01 00:00:00" })).toMatchObject({ edit: true, test: true, sendNow: true });
  });

  it("a completed campaign that reached nobody is not shown as Completed", () => {
    const done = { ...diwali, status: "completed", occurrences_started: 1 };
    expect(displayStatus(done, true)).toBe("completed_empty");
    expect(displayStatus({ ...done, firebase_accepted: 1 }, true)).toBe("completed");
    expect(displayStatus({ ...done, inbox_only: 1 }, true)).toBe("completed");
    expect(displayStatus({ ...done, summary: { firebaseAccepted: 0, inboxOnly: 0, failed: 0 } }, true)).toBe("completed_empty");
  });

  it("Settings shows the worker's real state, not the environment flag", () => {
    const { rerender } = render(<SettingsTab meta={makeMeta({ scheduler: { running: false, configured: true, state: "off", reason: "The worker is enabled in the environment but was not started by this server process. Restart the server." } })} onRefresh={vi.fn()} />);
    expect(screen.getByText(/not started by this server process/)).toBeTruthy();
    rerender(<SettingsTab meta={makeMeta({ scheduler: { running: true, campaignWorkerEnabled: true, state: "running", mode: "campaign_worker_only", lastRunAt: "2026-10-30T11:59:40Z" } })} onRefresh={vi.fn()} />);
    expect(screen.getByText("Running on this server (campaign worker only)")).toBeTruthy();
  });
});

describe("Delivery check", () => {
  const diagnostics: CampaignDiagnostics = {
    stage: "blocked", due: true, expired: true,
    blockers: [
      { code: "scheduler_disabled", message: "Scheduled delivery is unavailable in this environment: the campaign worker is not running on this server." },
      { code: "no_consent", message: "No employee in the audience has opted in to this category." },
    ],
    checks: [
      { key: "scheduler", label: "Is the scheduler running?", state: "fail", detail: "ENABLE_LOCAL_SCHEDULED_JOBS is not true" },
      { key: "firebase", label: "Are Firebase credentials ready?", state: "pass", detail: "reward-planners-2324d" },
      { key: "submitted", label: "Was a request submitted to FCM?", state: "pending", detail: null },
    ],
    lastWorkerActivityAt: null,
    audience: { candidates: 1, withDevice: 1, consented: 0, noPreferenceRecord: 1, optedOut: 0, reachable: 0, unknownProjectDevices: 0 },
    scopeAllowed: true, scopeReason: null,
  };

  it("lists every blocker and the state of each step", async () => {
    api.diagnostics.mockResolvedValue(diagnostics);
    render(<DeliveryCheck campaignId={3} timezone="Asia/Kolkata" />);
    expect(await screen.findByText("Delivery is blocked")).toBeTruthy();
    expect(screen.getByText(/worker is not running on this server/)).toBeTruthy();
    expect(screen.getByText(/opted in to this category/)).toBeTruthy();
    expect(screen.getByText("No")).toBeTruthy();
    expect(screen.getByText("Yes")).toBeTruthy();
    expect(screen.getByText("Not yet")).toBeTruthy();
    expect(screen.getByText(/none recorded/)).toBeTruthy();
    expect(api.diagnostics).toHaveBeenCalledWith(3);
  });

  it("a failed check offers a retry", async () => {
    const user = userEvent.setup();
    api.diagnostics.mockRejectedValueOnce(Object.assign(new Error("HTTP 500"), { response: { status: 500, data: {} } }));
    api.diagnostics.mockResolvedValueOnce({ ...diagnostics, blockers: [], stage: "scheduled" });
    render(<DeliveryCheck campaignId={3} timezone="Asia/Kolkata" />);
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/No blocking problem found/)).toBeTruthy();
  });
});
