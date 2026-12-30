import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import App from "../../App";
import { AuthProvider } from "../../common/auth/AuthProvider";
import { NotificationProvider } from "../../common/notifications/NotificationProvider";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../../common/api/api", () => ({ api }));

const user = { user_id: 6, name: "Alex", email: "alex@example.test", role: "marketing_manager" };
const overview = {
  ads: [], banners: [], push: [], email: [], companies: [], unavailable: [], sponsorships: [],
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

function Path() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

function mount(path: string, restored: boolean) {
  vi.stubEnv("VITE_DEV_FAKE_MANAGER", "false");
  api.get.mockImplementation(async (url: string) => {
    if (url === "/auth/me") return { data: { success: restored, data: restored ? user : null } };
    if (url === "/auth/marketing/overview") return { data: overview };
    throw new Error(`Unexpected request to ${url}`);
  });
  render(<MemoryRouter initialEntries={[path]}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthProvider><NotificationProvider><Path /><App /></NotificationProvider></AuthProvider>
    </QueryClientProvider>
  </MemoryRouter>);
}

async function checkDashboard() {
  await screen.findByRole("navigation", { name: "Marketing navigation" }, { timeout: 10000 });
  expect(screen.getByTestId("path").textContent).toBe("/marketing/dashboard");
  expect(api.get.mock.calls.some(([url]) => url === "/auth/marketing/overview")).toBe(true);
}

it("opens the marketing dashboard after signing in through the shared form", async () => {
  api.post.mockResolvedValue({ data: { success: true, data: { user } } });
  mount("/login", false);
  const email = await screen.findByPlaceholderText("you@company.com", {}, { timeout: 10000 });
  fireEvent.change(email, { target: { value: user.email } });
  fireEvent.change(screen.getByPlaceholderText("Enter your password"), { target: { value: "test-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(api.post).toHaveBeenCalledWith("/auth/login", { email: user.email, password: "test-password" });
  await checkDashboard();
}, 25000);

it("opens the marketing dashboard from the root with a restored session", async () => {
  mount("/", true);
  await checkDashboard();
  expect(api.post).not.toHaveBeenCalled();
}, 15000);
