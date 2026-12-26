// U3 F12-F17: the "Work offline" card (mounted with the checklist screens), beforeunload without consent, the
// offline banner text, the toast after installing, and the account menu entry on the desktop app.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import OfflineWorkCard from "../components/offline/OfflineWorkCard";
import OfflineBanner from "../components/shell/OfflineBanner";
import PwaNotifications from "../components/pwa/PwaNotifications";
import { ToastProvider } from "../components/ui/Toast";
import { createOfflineData } from "../offline/offlineData";
import { OFFLINE_CARD_DISMISS_KEY, createOfflineCardSnooze } from "../offline/offlineCard";
import { useUnsentChangesGuard } from "../offline/useUnsentChangesGuard";
import { createInstallController } from "../pwa/install";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";
import { markSignedIn } from "./utils/offlineTrust";
import { axeComponent } from "./utils/axe";

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-a" } }),
  useOptionalAuth: () => ({ user: { id: "user-a" } }),
}));

const A1 = { userId: "user-a", instanceId: "i1" };
const op = (n) => ({ opId: `o${n}`, deviceId: "d", seq: n, instanceId: "i1", userId: "user-a", type: "run_item.set_state", entityId: "i", payload: {}, expected: {}, clientAt: "", attempts: 0, enqueuedAt: Date.now() });
let idb;
let offline;

beforeEach(async () => {
  idb = createFakeIndexedDB();
  localStorage.clear();
  markSignedIn("user-a");
  offline = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage });
  await offline.onSignedIn("user-a");
});
afterEach(() => vi.unstubAllEnvs());

/** Install controller whose beforeinstallprompt / appinstalled the test fires. */
function installable() {
  const handlers = {};
  const win = { addEventListener: (type, fn) => (handlers[type] = fn), matchMedia: () => ({ matches: false }), navigator: {} };
  const controller = createInstallController({ window: win, storage: localStorage });
  return {
    controller,
    prompt: () => act(() => handlers.beforeinstallprompt({ preventDefault() {}, prompt: async () => {}, userChoice: Promise.resolve({ outcome: "accepted" }) })),
    installed: () => act(() => handlers.appinstalled()),
  };
}

const storage = { persist: async () => true, persisted: async () => true };
const renderCard = (props = {}) =>
  render(
    <MemoryRouter>
      <ToastProvider>
        <OfflineWorkCard userId="user-a" eligible offline={offline} install={installable().controller} storage={storage} {...props} />
      </ToastProvider>
    </MemoryRouter>,
  );

describe("OfflineWorkCard (U3 F12)", () => {
  it("step A: consent through the shared dialog, then step B (install) when possible", async () => {
    const pwa = installable();
    const user = userEvent.setup();
    const { container } = renderCard({ install: pwa.controller });
    expect(screen.getByRole("heading", { name: "Use checklists offline" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "More about this device" })).toHaveAttribute("href", "/device");
    expect(await axeComponent(container)).toHaveNoViolations();
    pwa.prompt();
    await user.click(screen.getByRole("button", { name: "This is my device…" }));
    const dialog = await screen.findByRole("dialog", { name: "Save checklists on this device?" });
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Yes, this is my device" }));
    expect(await screen.findByRole("heading", { name: "Install MyDashboard" })).toBeInTheDocument();
    expect(screen.getByText("Turned on. Checklists will be saved on this device.")).toBeInTheDocument();
    expect(offline.isTrustedDevice("user-a")).toBe(true);
  });

  it("not shown without the engagement rule, when unsupported, or when put off", async () => {
    const { unmount } = renderCard({ eligible: false });
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    unmount();
    renderCard({ offline: createOfflineData({ localStorage }) }).unmount();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    const user = userEvent.setup();
    renderCard();
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("heading", { name: "Use checklists offline" })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(OFFLINE_CARD_DISMISS_KEY)).count).toBe(1);
  });

  it("consent on and nothing to install: the card is gone", async () => {
    await offline.enableTrustedDevice("user-a");
    renderCard();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("snooze: 30 days, the third time for good", () => {
    let now = 0;
    const snooze = createOfflineCardSnooze({ storage: localStorage, now: () => now });
    snooze.dismiss();
    expect(snooze.hidden()).toBe(true);
    now = 31 * 86400000;
    expect(snooze.hidden()).toBe(false);
    snooze.dismiss();
    snooze.dismiss();
    now = 400 * 86400000;
    expect(snooze.hidden()).toBe(true);
  });

  it("hidden on the desktop app (O-4)", () => {
    vi.stubEnv("VITE_PLATFORM", "desktop");
    renderCard();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });
});

function Guard({ store }) {
  useUnsentChangesGuard("user-a", store);
  return null;
}

describe("beforeunload without consent (U3 F14)", () => {
  const unload = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("asks only while unsent changes live in this tab only", async () => {
    render(<Guard store={offline} />);
    expect(unload()).toBe(false);
    await offline.storageFor("user-a").putOperations(A1, [op(1)]);
    expect(unload()).toBe(true);
    await offline.enableTrustedDevice("user-a"); // the queue moves to the encrypted store
    expect(unload()).toBe(false);
  });
});

describe("OfflineBanner (U3 F13)", () => {
  it("offline with unsent changes in memory: keep this tab open", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    try {
      await offline.storageFor("user-a").putOperations(A1, [op(1)]);
      const { unmount } = render(<OfflineBanner userId="user-a" offlineStore={offline} />);
      expect(screen.getByRole("status")).toHaveTextContent("Keep this tab open until your changes are sent.");
      unmount();
      await offline.enableTrustedDevice("user-a");
      render(<OfflineBanner userId="user-a" offlineStore={offline} />);
      expect(screen.getByRole("status")).not.toHaveTextContent("Keep this tab open");
    } finally {
      Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    }
  });
});

describe("installed without consent (U3 F16)", () => {
  it("the toast offers to turn it on and opens the shared dialog", async () => {
    const pwa = installable();
    const sw = { subscribe: () => () => {}, updateAvailable: false, applyUpdate() {} };
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <PwaNotifications controller={sw} install={pwa.controller} offline={offline} />
      </ToastProvider>,
    );
    pwa.installed();
    await user.click(await screen.findByRole("button", { name: "Turn on…" }));
    const dialog = await screen.findByRole("dialog", { name: "Save checklists on this device?" });
    await user.click(within(dialog).getByRole("button", { name: "Yes, this is my device" }));
    await waitFor(() => expect(offline.isTrustedDevice("user-a")).toBe(true));
  });

  it("already trusted: the plain installed toast", async () => {
    await offline.enableTrustedDevice("user-a");
    const pwa = installable();
    render(
      <ToastProvider>
        <PwaNotifications controller={{ subscribe: () => () => {}, updateAvailable: false, applyUpdate() {} }} install={pwa.controller} offline={offline} />
      </ToastProvider>,
    );
    pwa.installed();
    expect(await screen.findByText("MyDashboard installed.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn on…" })).not.toBeInTheDocument();
  });
});

describe("account menu entry (O-4)", () => {
  async function menuItems() {
    const { default: UserMenu } = await import("../components/shell/UserMenu");
    const { ThemeProvider } = await import("../theme/ThemeContext");
    const user = userEvent.setup();
    const view = render(
      <MemoryRouter>
        <ThemeProvider>
          <UserMenu user={{ id: "user-a", email: "a@example.test" }} onChangeLocale={() => {}} onSignOut={() => {}} />
        </ThemeProvider>
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    const names = screen.getAllByRole("menuitem").map((item) => item.textContent);
    view.unmount();
    return names;
  }

  it("'This device' is in the web menu and hidden when VITE_PLATFORM=desktop", async () => {
    expect(await menuItems()).toContain("This device");
    vi.stubEnv("VITE_PLATFORM", "desktop");
    expect(await menuItems()).not.toContain("This device");
  });
});
