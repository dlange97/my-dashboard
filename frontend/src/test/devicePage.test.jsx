// S05 + U3 (F19): "this is my device" only through the UI, default off, risk before the switch, consent
// dialog with focus on Cancel, opt-out without a dialog when nothing is unsent, status announcements.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryStorage } from "@mydashboard/sync-core";
import DevicePage from "../pages/DevicePage";
import { KEYS_DB } from "../offline/encryptedStorage";
import { TRUSTED_DEVICE_PREFIX, WIPE_EPOCH_KEY, createOfflineData } from "../offline/offlineData";
import { createInstallController } from "../pwa/install";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";
import { markSignedIn, trustDevice } from "./utils/offlineTrust";
import { axeComponent } from "./utils/axe";

vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-a", email: "a@example.test" } }) }));

const A1 = { userId: "user-a", instanceId: "i1" };
let idb;
let offline;
const install = () => createInstallController({ window: undefined, storage: undefined });
const storage = (persisted = true) => ({ persist: vi.fn(async () => persisted), persisted: vi.fn(async () => persisted) });

beforeEach(async () => {
  idb = createFakeIndexedDB();
  localStorage.clear();
  markSignedIn("user-a");
  offline = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage });
  await offline.onSignedIn("user-a");
});

const op = (n) => ({ opId: `o${n}`, deviceId: "d", seq: n, instanceId: "i1", userId: "user-a", type: "run_item.set_state", entityId: "i", payload: {}, expected: {}, clientAt: "", attempts: 0, enqueuedAt: Date.now() });
const renderPage = (props = {}) => render(<DevicePage offline={offline} install={install()} storage={storage()} {...props} />);
const toggle = () => screen.getByRole("switch", { name: /this is my device/i });

describe("DevicePage (S05, U3)", () => {
  it("is off by default; the risk comes before the switch; the switch is described by its state only", async () => {
    const { container } = renderPage();
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toHaveAccessibleDescription(/^Off\. Checklists are kept in this tab only/);
    const risk = screen.getByText(/Don't use this on a shared, public or borrowed computer/);
    expect(risk.compareDocumentPosition(toggle()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Only on a computer nobody else uses")).toBeInTheDocument();
    expect(screen.getByText("Signing out always removes this data and turns this setting off.")).toBeInTheDocument();
    expect(screen.getByText("Sharing a computer safely")).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.getByRole("heading", { level: 2, name: "App" })).toBeInTheDocument();
    expect(offline.storageFor("user-a")).toBeInstanceOf(MemoryStorage);
    expect(idb.databaseNames()).toEqual([]);
    expect(await axeComponent(container)).toHaveNoViolations();
  });

  it("turning it on asks first with focus on Cancel; Cancel changes nothing and returns focus", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(toggle());
    const dialog = await screen.findByRole("dialog", { name: "Save checklists on this device?" });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    expect(dialog).toHaveTextContent("private (incognito) window");
    expect(await axeComponent(dialog)).toHaveNoViolations(); // no second banner landmark from the dialog header
    await user.keyboard("{Enter}"); // a reflex Enter cancels
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(toggle()).not.toBeChecked();
    expect(localStorage.getItem(`${TRUSTED_DEVICE_PREFIX}user-a`)).toBeNull();
    expect(idb.databaseNames()).toEqual([]);
  });

  it("confirming turns encrypted storage on, asks the browser to persist it and announces the result", async () => {
    const user = userEvent.setup();
    const persistence = storage(true);
    renderPage({ storage: persistence });
    await user.click(toggle());
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Yes, this is my device" }));
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(screen.getByRole("status")).toHaveTextContent("Turned on. Checklists will be saved on this device.");
    expect(persistence.persist).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/may remove this data/)).not.toBeInTheDocument();
    expect(offline.isTrustedDevice("user-a")).toBe(true);
    expect(idb.rows(KEYS_DB, "keys").some((row) => row.kind === "trust")).toBe(true);
  });

  it("storage.persist() refused: a lasting warning while the setting is on", async () => {
    const user = userEvent.setup();
    renderPage({ storage: storage(false) });
    await user.click(toggle());
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Yes, this is my device" }));
    expect(await screen.findByText(/Your browser may remove this data when the disk is low on space/)).toBeInTheDocument();
  });

  it("a stale tab (wiped elsewhere since sign-in): the dialog stays open with the error and offers Try again", async () => {
    const user = userEvent.setup();
    renderPage();
    localStorage.setItem(WIPE_EPOCH_KEY, JSON.stringify({ c: Date.now() + 1000, all: Date.now() + 1000, scopes: {} }));
    await user.click(toggle());
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Yes, this is my device" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("This tab is no longer signed in");
    expect(within(dialog).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(localStorage.getItem(`${TRUSTED_DEVICE_PREFIX}user-a`)).toBeNull();
  });

  it("turning it off with nothing unsent: no dialog, data removed at once, status announced, focus kept", async () => {
    await offline.enableTrustedDevice("user-a");
    await offline.storageFor("user-a").putRecords(A1, [{ id: "r", entityType: "template", data: { title: "t" } }]);
    const user = userEvent.setup();
    renderPage();
    expect(toggle()).toBeChecked();
    await user.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Turned off. Checklists were removed from this device.");
    expect(toggle()).toHaveFocus();
    expect(idb.rows(KEYS_DB, "keys")).toHaveLength(0);
  });

  it("turning it off with unsent changes, offline: Cancel has focus; discard shreds and reports the lost changes", async () => {
    await offline.enableTrustedDevice("user-a");
    await offline.storageFor("user-a").putOperations(A1, [op(1), op(2)]);
    const user = userEvent.setup();
    renderPage();
    await user.click(toggle());
    const dialog = await screen.findByRole("dialog", { name: "You have 2 unsent changes" });
    expect(dialog).toHaveTextContent("Connect to the internet to send them."); // no sync layer = like offline
    expect(within(dialog).queryByRole("button", { name: "Send and turn off" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Turn off and discard changes" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 unsent changes were lost."));
    expect(toggle()).not.toBeChecked();
    expect(idb.rows(KEYS_DB, "keys")).toHaveLength(0);
  });

  it("online with a sync layer: Send and turn off has focus, shows progress, turns off when all was sent", async () => {
    await offline.enableTrustedDevice("user-a");
    await offline.storageFor("user-a").putOperations(A1, [op(1), op(2), op(3)]);
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    offline.attachSync({
      stopAll: async () => {},
      stopScope: async () => {},
      flush: async (onProgress) => {
        onProgress({ sent: 1, total: 3 });
        await gate;
        const store = offline.storageFor("user-a");
        await store.deleteOperations(A1, ["o1", "o2", "o3"]);
        onProgress({ sent: 3, total: 3 });
        return { sent: 3, total: 3, failed: 0 };
      },
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(toggle());
    const dialog = await screen.findByRole("dialog", { name: "You have 3 unsent changes" });
    const send = within(dialog).getByRole("button", { name: "Send and turn off" });
    expect(send).toHaveFocus();
    await user.click(send);
    expect(await within(dialog).findByRole("status")).toHaveTextContent("Sending… 1 of 3");
    await act(async () => release());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Turned off. Checklists were removed from this device."));
    expect(toggle()).not.toBeChecked();
  });

  it("send fails partly: the error names the count and the setting stays on", async () => {
    await offline.enableTrustedDevice("user-a");
    await offline.storageFor("user-a").putOperations(A1, [op(1), op(2)]);
    offline.attachSync({ stopAll: async () => {}, stopScope: async () => {}, flush: async () => ({ sent: 0, total: 2, failed: 2 }) });
    const user = userEvent.setup();
    renderPage();
    await user.click(toggle());
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Send and turn off" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Couldn't send 2 changes.");
    expect(within(dialog).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(offline.isTrustedDevice("user-a")).toBe(true);
  });

  it("aria-disabled (not disabled) while working: the switch keeps focus and ignores clicks", async () => {
    await offline.enableTrustedDevice("user-a");
    let resolveCount;
    const slow = { ...offline, pendingChanges: () => new Promise((resolve) => (resolveCount = resolve)) };
    const user = userEvent.setup();
    renderPage({ offline: slow });
    await user.click(toggle());
    expect(toggle()).toHaveAttribute("aria-disabled", "true");
    expect(toggle()).not.toBeDisabled();
    expect(toggle()).toHaveFocus();
    await user.click(toggle()); // ignored
    await act(async () => resolveCount(0));
    await waitFor(() => expect(toggle()).not.toHaveAttribute("aria-disabled"));
  });

  it("turned on in another tab: off here, with a Refresh tab action (flag waits for verification)", async () => {
    const other = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage });
    await trustDevice(other, "user-a");
    renderPage();
    expect(toggle()).not.toBeChecked();
    expect(screen.getByText(/This setting was turned on in another tab/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh tab" })).toBeInTheDocument();
  });

  it("turned off in another tab: the status says so", async () => {
    await offline.enableTrustedDevice("user-a");
    renderPage();
    expect(toggle()).toBeChecked();
    await act(async () => {
      await offline.disableTrustedDevice("user-a"); // what the storage event of the other tab triggers here
      window.dispatchEvent(new StorageEvent("storage", { key: `${TRUSTED_DEVICE_PREFIX}user-a`, newValue: null }));
    });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("This setting was turned off in another tab."));
  });

  it("without IndexedDB / WebCrypto: no switch, an explanation with advice", () => {
    render(<DevicePage offline={createOfflineData({ localStorage })} install={install()} storage={storage()} />);
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByText("This browser can't save checklists securely")).toBeInTheDocument();
    expect(screen.getByText(/regular, non-private window/)).toBeInTheDocument();
  });

  it("App section: installable shows Install; without consent it points to the switch", async () => {
    let fire;
    const win = { addEventListener: (type, fn) => type === "beforeinstallprompt" && (fire = fn), matchMedia: () => ({ matches: false }), navigator: {} };
    const controller = createInstallController({ window: win, storage: undefined });
    const user = userEvent.setup();
    renderPage({ install: controller });
    expect(screen.getByText(/This browser can't install the app/)).toBeInTheDocument();
    act(() => fire({ preventDefault() {}, prompt: async () => {}, userChoice: Promise.resolve({ outcome: "accepted" }) }));
    expect(screen.getByRole("button", { name: "Install" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    expect(toggle()).toHaveFocus();
  });
});

describe("DevicePage texts (G6) and the desktop app (G7, D1-07)", () => {
  it("states when data is removed (next start, after 30 days without sync) and that removal is logical", async () => {
    await trustDevice(offline, "user-a");
    renderPage();
    expect(toggle()).toHaveAccessibleDescription(/If your changes aren't synced for 30 days, they're removed the next time you open the app\./);
    expect(screen.getByText(/unsent changes stay on this device for up to 30 days/)).toBeInTheDocument();
    expect(screen.getByText(/Removed data may stay on the disk for a while; disk encryption protects it\./)).toBeInTheDocument();
  });

  it("a direct visit of /device in the desktop app goes to the dashboard: no switch, no IndexedDB", async () => {
    const { MemoryRouter, Route, Routes } = await import("react-router-dom");
    vi.stubEnv("VITE_PLATFORM", "desktop");
    try {
      render(
        <MemoryRouter initialEntries={["/device"]}>
          <Routes>
            <Route path="/" element={<h1>Dashboard</h1>} />
            <Route path="/device" element={<DevicePage offline={offline} install={install()} storage={storage()} />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
      expect(screen.queryByRole("switch")).not.toBeInTheDocument();
      expect(idb.databaseNames()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("offlineData singleton on the desktop app (G7, D1-07)", () => {
  it("uses the token client: durableSupported false, enableTrustedDevice false, refresh_missing wipes", async () => {
    vi.stubEnv("VITE_PLATFORM", "desktop");
    vi.resetModules();
    try {
      const { offlineData: singleton } = await import("../offline/offlineData");
      const desktop = singleton();
      expect(desktop.durableSupported).toBe(false);
      await desktop.onSignedIn("user-a");
      expect(await desktop.enableTrustedDevice("user-a")).toBe(false);
      desktop.noteSession({ refreshExpiresAt: new Date(Date.now() + 60_000).toISOString() });
      expect((await desktop.onSessionEnded("user-a", "refresh_missing")).action).toBe("wipe_all");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
