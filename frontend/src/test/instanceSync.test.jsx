import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "../context/AuthContext";
import AiIntegrationsSettings from "../components/settings/AiIntegrationsSettings";
import { ToastProvider } from "../components/ui";
import { queryClient } from "../api/queryClient";
import { serializeConsoleCalls, spyOnConsole } from "./utils/consoleCapture";

// Fictitious key (never a real one).
const KEY = "sk-test-FICTITIOUS-0123456789ABCD";

const apiMock = vi.hoisted(() => ({
  me: vi.fn(),
  getMyInstances: vi.fn(),
  logout: vi.fn(),
  resolveInstanceBySubdomain: vi.fn(),
  getAiIntegrations: vi.fn(),
  saveAiIntegration: vi.fn(),
  deleteAiIntegration: vi.fn(),
  getAiIntegrationAudit: vi.fn(),
}));
const noop = vi.hoisted(() => () => () => {});

vi.mock("../api/api", async (importOriginal) => ({
  ...(await importOriginal()),
  default: apiMock,
  onSessionExpired: noop,
  onSessionRefreshed: noop,
  onInstanceAccessLost: noop,
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const profile = {
  id: "u-1",
  email: "a@b.pl",
  firstName: "A",
  lastName: "B",
  roles: ["ROLE_ADMIN"],
  status: "active",
  language: "pl",
  dashboardLayout: null,
  permissions: ["settings.view", "integrations.manage"],
};

const ITEMS = {
  encryptionAvailable: true,
  items: ["gemini", "openai", "anthropic"].map((provider) => ({
    provider,
    label: provider,
    configured: false,
    enabled: false,
    keyLast4: null,
    model: null,
    updatedAt: null,
  })),
};

function Probe() {
  const { isAuthenticated, user, needsInstanceSelection, logout, selectInstance } = useAuth();
  return (
    <div>
      <span data-testid="auth">{isAuthenticated ? "yes" : "no"}</span>
      <span data-testid="instance">{user?.instanceId ?? "none"}</span>
      <span data-testid="needs-instance">{needsInstanceSelection ? "yes" : "no"}</span>
      <button type="button" onClick={() => selectInstance("inst-2")}>
        pick-2
      </button>
      <button type="button" onClick={logout}>
        sign-out
      </button>
      {isAuthenticated && user?.instanceId && <AiIntegrationsSettings />}
    </div>
  );
}

function fireStorage(key, newValue) {
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
  });
}

async function signedIn() {
  localStorage.setItem("dashboard_user", JSON.stringify({ ...profile, instanceId: "inst-1" }));
  localStorage.setItem("dashboard_instance_id", "inst-1");
  apiMock.me.mockResolvedValue({ user: profile });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("article", { name: "Gemini (Google)" });
  return view;
}

let logSpies;
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  apiMock.logout.mockResolvedValue(null);
  apiMock.getMyInstances.mockResolvedValue([{ id: "inst-1" }, { id: "inst-2" }]);
  apiMock.getAiIntegrations.mockImplementation(async () => ITEMS);
  apiMock.getAiIntegrationAudit.mockResolvedValue({ items: [], pagination: { page: 1, perPage: 20, total: 0, totalPages: 0 } });
  logSpies = spyOnConsole();
});
afterEach(() => {
  expect(serializeConsoleCalls(logSpies)).not.toContain(KEY);
  logSpies.forEach((spy) => spy.mockRestore());
});

describe("K4/F6b: instance sync between tabs (SEC-01b)", () => {
  it("follows an instance switch made in another tab: cache cleared, forms remounted and emptied, no write back", async () => {
    const user = userEvent.setup();
    await signedIn();
    const card = within(screen.getByRole("article", { name: "Gemini (Google)" }));
    await user.type(card.getByLabelText(/api key/i), KEY);
    expect(queryClient.getQueryData(["ai-integrations", "inst-1"])).toBeTruthy();
    const clear = vi.spyOn(queryClient, "clear");
    const write = vi.spyOn(Storage.prototype, "setItem");

    fireStorage("dashboard_instance_id", "inst-2");

    await waitFor(() => expect(screen.getByTestId("instance")).toHaveTextContent("inst-2"));
    expect(clear).toHaveBeenCalledTimes(1);
    expect(write.mock.calls.filter(([key]) => key === "dashboard_instance_id")).toHaveLength(0); // no loop: the instance key is never written back
    expect(JSON.parse(localStorage.getItem("dashboard_user")).instanceId).toBe("inst-2");
    expect(queryClient.getQueryData(["ai-integrations", "inst-1"])).toBeUndefined();
    await waitFor(() => expect(queryClient.getQueryData(["ai-integrations", "inst-2"])).toBeTruthy());
    const fresh = within(screen.getByRole("article", { name: "Gemini (Google)" }));
    expect(fresh.getByLabelText(/api key/i)).toHaveValue("");
    expect(document.body.innerHTML).not.toContain(KEY);
    write.mockRestore();
  });

  it("ignores the same value, unrelated keys, and does nothing when signed out", async () => {
    await signedIn();
    const clear = vi.spyOn(queryClient, "clear");
    clear.mockClear(); // the spy may outlive the previous test: count from here, after the sign-in
    fireStorage("dashboard_instance_id", "inst-1");
    fireStorage("something_else", "x");
    expect(clear).not.toHaveBeenCalled();
    expect(screen.getByTestId("instance")).toHaveTextContent("inst-1");
  });

  it("asks for an instance when another tab dropped it", async () => {
    await signedIn();
    fireStorage("dashboard_instance_id", null);
    await waitFor(() => expect(screen.getByTestId("needs-instance")).toHaveTextContent("yes"));
    expect(screen.getByTestId("instance")).toHaveTextContent("none");
  });

  // F6c-R02: sign-out in tab A removes dashboard_instance_id + dashboard_user and broadcasts "logout".
  // Tab B gets the BroadcastChannel message and the `storage` event in either order; the profile must not
  // come back to localStorage in either case.
  const signOutElsewhere = () => {
    localStorage.removeItem("dashboard_instance_id");
    localStorage.removeItem("dashboard_user");
  };
  const tick = () => new Promise((r) => setTimeout(r, 20));

  it("F6c-R02: logout message before the storage event does not write the profile back", async () => {
    await signedIn();
    const peer = new BroadcastChannel("mydashboard-auth");
    await act(async () => {
      signOutElsewhere();
      peer.postMessage({ type: "logout", reason: null });
      await tick(); // message handled, React has not committed yet
      window.dispatchEvent(new StorageEvent("storage", { key: "dashboard_instance_id", newValue: null }));
    });
    await waitFor(() => expect(screen.getByTestId("auth")).toHaveTextContent("no"));
    expect(localStorage.getItem("dashboard_user")).toBeNull();
    peer.close();
  });

  it("F6c-R02: storage event before the logout message does not write the profile back", async () => {
    await signedIn();
    const peer = new BroadcastChannel("mydashboard-auth");
    signOutElsewhere();
    fireStorage("dashboard_instance_id", null);
    expect(localStorage.getItem("dashboard_user")).toBeNull();
    await act(async () => {
      peer.postMessage({ type: "logout", reason: null });
      await tick();
    });
    await waitFor(() => expect(screen.getByTestId("auth")).toHaveTextContent("no"));
    expect(localStorage.getItem("dashboard_user")).toBeNull();
    peer.close();
  });

  it("drops the typed key on the real sign-out path (SEC-04)", async () => {
    const user = userEvent.setup();
    await signedIn();
    const card = within(screen.getByRole("article", { name: "Gemini (Google)" }));
    await user.type(card.getByLabelText(/api key/i), KEY);

    await user.click(screen.getByRole("button", { name: "sign-out" }));

    await waitFor(() => expect(screen.getByTestId("auth")).toHaveTextContent("no"));
    expect(document.querySelector("input")).toBeNull();
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(KEY);
    expect(apiMock.logout).toHaveBeenCalled();
  });
});

describe("F6c: one source of truth for the active instance (F6b-R01)", () => {
  function mount() {
    return render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthProvider>
            <Probe />
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );
  }

  it("switch, then reload: the context equals the header and the AI section works without the 'instance changed' message", async () => {
    const realApi = (await vi.importActual("../api/api")).default;
    const originalFetch = global.fetch;
    const headers = [];
    global.fetch = vi.fn(async (_url, options) => {
      headers.push(options.headers["X-Instance-Id"]);
      return { status: 200, ok: true, statusText: "", headers: { get: () => null }, json: async () => ({ provider: "gemini", label: "Gemini", configured: true, enabled: true, keyLast4: "ABCD", model: null, updatedAt: null }) };
    });
    apiMock.saveAiIntegration.mockImplementation((...args) => realApi.saveAiIntegration(...args));
    const user = userEvent.setup();
    try {
      const first = await signedIn();
      await user.click(screen.getByRole("button", { name: "pick-2" }));
      await waitFor(() => expect(screen.getByTestId("instance")).toHaveTextContent("inst-2"));
      expect(JSON.parse(localStorage.getItem("dashboard_user")).instanceId).toBe("inst-2");
      first.unmount();

      // reload: a new provider over the existing storage
      queryClient.clear();
      const second = mount();
      expect(screen.getByTestId("instance")).toHaveTextContent("inst-2"); // from the first render, before /auth/me
      await screen.findByRole("article", { name: "Gemini (Google)" });
      expect(screen.getByTestId("instance")).toHaveTextContent("inst-2");
      expect(localStorage.getItem("dashboard_instance_id")).toBe("inst-2");

      const card = within(screen.getByRole("article", { name: "Gemini (Google)" }));
      await user.type(card.getByLabelText(/api key/i), KEY);
      await user.click(card.getByRole("button", { name: /save key/i }));
      await waitFor(() => expect(card.getByText("…ABCD")).toBeInTheDocument());
      expect(screen.queryByText(/instance was changed in another tab/i)).not.toBeInTheDocument();
      expect(headers).toEqual(["inst-2"]);
      second.unmount();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("hydration prefers the instance key over a stale profile (stored A, header B -> B)", async () => {
    localStorage.setItem("dashboard_user", JSON.stringify({ ...profile, instanceId: "inst-1" }));
    localStorage.setItem("dashboard_instance_id", "inst-2");
    apiMock.me.mockResolvedValue({ user: profile });
    mount();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    expect(screen.getByTestId("instance")).toHaveTextContent("inst-2");
    expect(JSON.parse(localStorage.getItem("dashboard_user")).instanceId).toBe("inst-2");
  });
});
