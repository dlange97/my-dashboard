import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { API_PATH_PREFIXES, KILL_SWITCH_SW, MANIFEST, NAVIGATE_FALLBACK_DENYLIST, killSwitchPlugin, pwaOptions } from "../../pwa.config.js";
import { createServiceWorkerController, SW_URL } from "../pwa/serviceWorker";
import { createInstallController, INSTALL_DISMISS_KEY, INSTALL_SNOOZE_MS } from "../pwa/install";
import {
  APP_VERSION,
  compareVersions,
  isClientOutdated,
  noteMinClientVersion,
  onClientOutdated,
  resetClientVersionState,
} from "../pwa/clientVersion";
import { ToastProvider } from "../components/ui/Toast";
import PwaNotifications from "../components/pwa/PwaNotifications";
import ClientOutdatedBanner from "../components/pwa/ClientOutdatedBanner";
import PwaInstallCard from "../components/pwa/PwaInstallCard";
import { setUnsaved } from "../utils/unsavedChanges";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

describe("SW configuration (SR-C31): app shell only, never API responses", () => {
  const options = pwaOptions();

  it("has no runtime caching at all and does not take over by itself", () => {
    expect(options.workbox.runtimeCaching).toEqual([]);
    expect(options.workbox.skipWaiting).toBe(false);
    expect(options.workbox.clientsClaim).toBe(false);
    expect(options.workbox.inlineWorkboxRuntime).toBe(true); // no importScripts
    expect(options.injectRegister).toBe(false);
    expect(options.filename).toBe("sw.js");
    expect(options.devOptions.enabled).toBe(false);
  });

  it("precaches build files only (no API path can match a glob of the build output)", () => {
    options.workbox.globPatterns.forEach((pattern) => {
      API_PATH_PREFIXES.forEach((prefix) => expect(pattern.startsWith(prefix.slice(1))).toBe(false));
    });
  });

  it("navigations to API paths never get the cached shell; SPA routes do", () => {
    const denied = (path) => NAVIGATE_FALLBACK_DENYLIST.some((re) => re.test(path));
    ["/auth/me", "/auth/token/refresh", "/dashboard/checklists/sync", "/notification/inbox", "/translation/public/pl", "/api/x", "/auth", "/.well-known/mercure"].forEach((p) =>
      expect(denied(p)).toBe(true),
    );
    ["/", "/todos", "/events/calendar", "/settings/ai", "/checklists", "/login"].forEach((p) => expect(denied(p)).toBe(false));
  });

  it("kill switch: Workbox is off and our own self-destroying sw.js is emitted instead", () => {
    expect(pwaOptions({ killSwitch: true }).disable).toBe(true);
    expect(options.disable).toBe(false);
    const emitted = [];
    killSwitchPlugin().generateBundle.call({ emitFile: (file) => emitted.push(file) });
    expect(emitted).toEqual([{ type: "asset", fileName: "sw.js", source: KILL_SWITCH_SW }]);
  });

  it("I5: the kill switch worker waits (waitUntil) for: caches deleted, then unregister, then reload", async () => {
    const log = [];
    const listeners = {};
    let release;
    const slowDelete = new Promise((r) => {
      release = r;
    });
    const self = {
      addEventListener: (type, fn) => {
        listeners[type] = fn;
      },
      skipWaiting: () => log.push("skipWaiting"),
      caches: {
        keys: async () => ["workbox-precache-v2", "other"],
        delete: async (name) => {
          await slowDelete;
          log.push(`delete:${name}`);
          return true;
        },
      },
      registration: { unregister: async () => log.push("unregister") },
      clients: { matchAll: async () => [{ url: "https://app/x", navigate: (url) => log.push(`navigate:${url}`) }] },
    };
    new Function("self", KILL_SWITCH_SW)(self);
    listeners.install({ waitUntil: () => {} });
    let lifetime;
    listeners.activate({ waitUntil: (p) => (lifetime = p) });
    expect(lifetime).toBeInstanceOf(Promise);
    await Promise.resolve();
    expect(log).toEqual(["skipWaiting"]); // nothing unregistered before the caches are gone
    release();
    await lifetime;
    expect(log).toEqual(["skipWaiting", "delete:workbox-precache-v2", "delete:other", "unregister", "navigate:https://app/x"]);
  });

  it("manifest: standalone app with 192/512 and maskable icons, scope /", () => {
    expect(MANIFEST).toMatchObject({ display: "standalone", start_url: "/", scope: "/" });
    expect(MANIFEST.icons.map((i) => `${i.sizes}:${i.purpose}`)).toEqual(["192x192:any", "512x512:any", "512x512:maskable"]);
  });
});

function fakeContainer({ controller = {}, waiting = null } = {}) {
  const listeners = {};
  const regListeners = {};
  const registration = {
    waiting,
    installing: null,
    update: vi.fn(async () => {}),
    unregister: vi.fn(async () => true),
    addEventListener: (type, fn) => {
      regListeners[type] = fn;
    },
  };
  const container = {
    controller,
    register: vi.fn(async () => registration),
    getRegistrations: vi.fn(async () => [registration]),
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
  };
  return { container, registration, listeners, regListeners };
}

describe("SW lifecycle on the page (SR-C32, UX 2.8)", () => {
  const base = () => ({ location: { reload: vi.fn() }, document: { addEventListener: vi.fn() }, setInterval: vi.fn(), enabled: true });

  it("registers only /sw.js, scope /, updateViaCache none", async () => {
    const { container } = fakeContainer();
    await createServiceWorkerController({ ...base(), container }).register();
    expect(container.register).toHaveBeenCalledWith(SW_URL, { scope: "/", updateViaCache: "none" });
  });

  it("does nothing in dev / desktop (enabled = false)", async () => {
    const { container } = fakeContainer();
    await createServiceWorkerController({ ...base(), container, enabled: false }).register();
    expect(container.register).not.toHaveBeenCalled();
  });

  it("a waiting worker is reported, never activated or reloaded without the user", async () => {
    const waiting = { postMessage: vi.fn() };
    const { container, listeners } = fakeContainer({ waiting });
    const deps = { ...base(), container };
    const sw = createServiceWorkerController(deps);
    const seen = vi.fn();
    sw.subscribe(seen);
    await sw.register();
    expect(seen).toHaveBeenCalledWith({ updateAvailable: true });
    listeners.controllerchange(); // e.g. another tab clicked "Refresh"
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(deps.location.reload).not.toHaveBeenCalled();
  });

  it("first install (no controller yet) is not an 'update'", async () => {
    const { container } = fakeContainer({ controller: null, waiting: { postMessage: vi.fn() } });
    const sw = createServiceWorkerController({ ...base(), container });
    await sw.register();
    expect(sw.updateAvailable).toBe(false);
  });

  it("applyUpdate: before-update hooks first, then SKIP_WAITING, reload on controllerchange", async () => {
    const order = [];
    const waiting = { postMessage: vi.fn(() => order.push("skip")) };
    const { container, listeners } = fakeContainer({ waiting });
    const deps = { ...base(), container };
    const sw = createServiceWorkerController(deps);
    sw.addBeforeUpdate(async () => order.push("flush-queue"));
    await sw.register();
    await sw.applyUpdate();
    expect(order).toEqual(["flush-queue", "skip"]);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    listeners.controllerchange();
    expect(deps.location.reload).toHaveBeenCalledTimes(1);
  });

  it("kill switch: unregisters every registration and deletes the caches instead of registering", async () => {
    const { container, registration } = fakeContainer();
    const cacheStorage = { keys: vi.fn(async () => ["workbox-precache-v2"]), delete: vi.fn(async () => true) };
    await createServiceWorkerController({ ...base(), container, cacheStorage, killSwitch: true }).register();
    expect(container.register).not.toHaveBeenCalled();
    expect(registration.unregister).toHaveBeenCalled();
    expect(cacheStorage.delete).toHaveBeenCalledWith("workbox-precache-v2");
  });
});

describe("update toast (UX 2.8)", () => {
  function controllerStub() {
    let listener = null;
    return {
      updateAvailable: false,
      subscribe: (fn) => {
        listener = fn;
        return () => {};
      },
      applyUpdate: vi.fn(),
      fire() {
        this.updateAvailable = true;
        listener?.({ updateAvailable: true });
      },
    };
  }
  const install = { onInstalled: () => () => {} };

  afterEach(() => setUnsaved("test-editor", false));

  it("shows a toast that does not time out; 'Refresh' applies the update", async () => {
    const user = userEvent.setup();
    const controller = controllerStub();
    render(
      <ToastProvider>
        <PwaNotifications controller={controller} install={install} />
      </ToastProvider>,
    );
    act(() => controller.fire());
    expect(await screen.findByText("A new version is available.")).toBeInTheDocument();
    expect(controller.applyUpdate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(controller.applyUpdate).toHaveBeenCalledTimes(1);
  });

  it("with unsaved edits asks first; 'Stay' keeps the page and the toast", async () => {
    const user = userEvent.setup();
    const controller = controllerStub();
    render(
      <ToastProvider>
        <PwaNotifications controller={controller} install={install} />
      </ToastProvider>,
    );
    act(() => controller.fire());
    setUnsaved("test-editor", true);
    await user.click(await screen.findByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stay" }));
    expect(controller.applyUpdate).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });
});

describe("minimum client version (C32)", () => {
  beforeEach(() => resetClientVersionState());

  it("compares MAJOR.MINOR.PATCH numerically and ignores malformed values", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0", "1.0.0")).toBeNull();
    const seen = vi.fn();
    onClientOutdated(seen);
    noteMinClientVersion("99999.0.0-evil");
    noteMinClientVersion("<script>");
    expect(seen).not.toHaveBeenCalled();
    expect(isClientOutdated()).toBe(false);
  });

  it("a higher X-Min-Client-Version marks the client outdated once; a lower one later does not lift it", () => {
    const seen = vi.fn();
    onClientOutdated(seen);
    noteMinClientVersion("999.0.0", "1.0.0");
    noteMinClientVersion("0.0.1", "1.0.0");
    expect(seen).toHaveBeenCalledWith("999.0.0");
    expect(isClientOutdated("1.0.0")).toBe(true);
  });

  it("the API layer reads the header of every response", async () => {
    const { default: api } = await import("../api/api");
    const seen = vi.fn();
    onClientOutdated(seen);
    global.fetch = vi.fn(async () => ({
      status: 200,
      ok: true,
      headers: { get: (name) => (name === "X-Min-Client-Version" ? "999.0.0" : null) },
      json: async () => [],
    }));
    await api.getTodos();
    expect(seen).toHaveBeenCalledWith("999.0.0");
    expect(compareVersions(APP_VERSION, "999.0.0")).toBe(-1);
  });

  it("the banner appears without a close button and offers Refresh", async () => {
    const controller = { checkForUpdate: vi.fn(async () => {}), applyUpdate: vi.fn(async () => {}) };
    render(<ClientOutdatedBanner controller={controller} />);
    expect(screen.queryByText(/out of date/)).toBeNull();
    act(() => noteMinClientVersion("999.0.0"));
    expect(await screen.findByText(/This version of the app is out of date/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /dismiss/i })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(controller.applyUpdate).toHaveBeenCalled());
  });
});

describe("install prompt (UX 2.7)", () => {
  function fakeWindow({ standalone = false, userAgent = "Mozilla/5.0 Chrome" } = {}) {
    const listeners = {};
    return {
      listeners,
      addEventListener: (type, fn) => {
        listeners[type] = fn;
      },
      matchMedia: () => ({ matches: standalone }),
      navigator: { userAgent, maxTouchPoints: 0 },
    };
  }
  const promptEvent = () => ({ preventDefault: vi.fn(), prompt: vi.fn(async () => {}), userChoice: Promise.resolve({ outcome: "accepted" }) });

  beforeEach(() => localStorage.clear());

  it("captures beforeinstallprompt (no mini-infobar) and installs on request", async () => {
    const win = fakeWindow();
    const ctl = createInstallController({ window: win, storage: localStorage });
    expect(ctl.canInstall()).toBe(false);
    const event = promptEvent();
    win.listeners.beforeinstallprompt(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(ctl.canInstall()).toBe(true);
    await expect(ctl.install()).resolves.toBe("accepted");
    expect(ctl.canInstall()).toBe(false);
  });

  it("'Not now' hides the card for 30 days, the third time for good", () => {
    let now = Date.UTC(2026, 0, 1);
    const win = fakeWindow();
    const ctl = createInstallController({ window: win, storage: localStorage, now: () => now });
    win.listeners.beforeinstallprompt(promptEvent());
    expect(ctl.shouldShowCard()).toBe(true);
    ctl.dismiss();
    expect(ctl.shouldShowCard()).toBe(false);
    now += INSTALL_SNOOZE_MS;
    expect(ctl.shouldShowCard()).toBe(true);
    ctl.dismiss();
    now += INSTALL_SNOOZE_MS;
    ctl.dismiss();
    now += 10 * INSTALL_SNOOZE_MS;
    expect(ctl.shouldShowCard()).toBe(false);
    expect(JSON.parse(localStorage.getItem(INSTALL_DISMISS_KEY)).count).toBe(3);
    expect(ctl.canInstall()).toBe(true); // the account menu entry stays
  });

  it("never offered when already installed (standalone) or in the desktop app", () => {
    const standalone = fakeWindow({ standalone: true });
    const a = createInstallController({ window: standalone, storage: localStorage });
    standalone.listeners.beforeinstallprompt(promptEvent());
    expect(a.shouldShowCard()).toBe(false);
    const desktop = createInstallController({ window: fakeWindow(), storage: localStorage, desktop: true });
    expect(desktop.mode()).toBeNull();
  });

  it("card: Install / Not now; iOS Safari gets the manual hint without an Install button", async () => {
    const user = userEvent.setup();
    const win = fakeWindow();
    const ctl = createInstallController({ window: win, storage: localStorage });
    const { unmount } = render(<PwaInstallCard controller={ctl} />);
    expect(screen.queryByRole("region")).toBeNull();
    act(() => win.listeners.beforeinstallprompt(promptEvent()));
    expect(await screen.findByRole("region", { name: "Install MyDashboard" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("region")).toBeNull();
    unmount();

    localStorage.clear();
    const ios = fakeWindow({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1" });
    render(<PwaInstallCard controller={createInstallController({ window: ios, storage: localStorage })} />);
    expect(screen.getByText(/Tap Share/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
  });
});
