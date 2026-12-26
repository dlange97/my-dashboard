// D1 (desktop, Tauri): session transport over IPC, the api.js extension point, external links, IPC access.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createDesktopTransport, loginError, policyCode } from "../platform/desktop/session.js";
import { externalUrl, installExternalLinks } from "../platform/desktop/links.js";
import { invoke, IpcUnavailableError } from "../platform/desktop/ipc.js";

const API = "https://api.mydashboard.test";

function response(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText: "",
    headers: { get: () => null },
    json: async () => {
      if (body === undefined) throw new Error("no body");
      return body;
    },
  };
}

function fakeIpc(handlers) {
  const calls = [];
  const fn = vi.fn(async (command, args) => {
    calls.push({ command, args });
    const handler = handlers[command];
    if (!handler) throw { code: "forbidden" };
    return handler(args);
  });
  fn.calls = calls;
  return fn;
}

const sessionView = (token = "access-1") => ({
  user: { id: "u1", email: "a@example.com", permissions: [] },
  accessToken: token,
  refreshExpiresAt: "2027-01-23T10:00:00Z",
});

describe("desktop session transport", () => {
  it("keeps the access token in memory only and sends it as a bearer", async () => {
    const ipc = fakeIpc({ auth_login: async () => sessionView() });
    const transport = createDesktopTransport({ invoke: ipc, apiBase: API });
    expect(transport.credentials).toBe("omit");
    expect(transport.authHeaders()).toEqual({});

    const result = await transport.login("a@example.com", "secret");

    expect(ipc).toHaveBeenCalledWith("auth_login", { email: "a@example.com", password: "secret" });
    expect(result).toEqual({ user: sessionView().user, refreshExpiresAt: "2027-01-23T10:00:00Z" });
    expect(JSON.stringify(result)).not.toContain("access-1");
    expect(transport.authHeaders()).toEqual({ Authorization: "Bearer access-1" });
    const storage = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(storage).not.toContain("access-1");
  });

  it("passes the instance list of the login through", async () => {
    const instances = [{ id: "i1" }];
    const ipc = fakeIpc({ auth_login: async () => ({ ...sessionView(), instances }) });
    const result = await createDesktopTransport({ invoke: ipc, apiBase: API }).login("a@example.com", "p");
    expect(result.instances).toEqual(instances);
  });

  it("maps command errors to the statuses of the login screen", async () => {
    const cases = [
      [{ code: "invalid_credentials" }, 401, null],
      [{ code: "invalid_input" }, 422, null],
      [{ code: "rate_limited", retryAfter: 30 }, 429, 30],
      [{ code: "network" }, 0, null],
      [{ code: "timeout" }, 0, null],
      [{ code: "server" }, 503, null],
      [{ code: "server_contract" }, 500, null],
      [{ code: "forbidden" }, 500, null],
      ["not an object", 500, null],
    ];
    for (const [error, status, retryAfter] of cases) {
      const ipc = vi.fn(async () => {
        throw error;
      });
      const transport = createDesktopTransport({ invoke: ipc, apiBase: API });
      await expect(transport.login("a@example.com", "p")).rejects.toMatchObject({ name: "ApiError", status, retryAfter });
      expect(transport.authHeaders()).toEqual({});
    }
    expect(loginError({ code: "server", detail: "SQLSTATE[...]" }).message).not.toContain("SQLSTATE");
  });

  it("refuses a login answer without an access token", async () => {
    const ipc = fakeIpc({ auth_login: async () => ({ user: { id: "u1" } }) });
    await expect(createDesktopTransport({ invoke: ipc, apiBase: API }).login("a@example.com", "p")).rejects.toMatchObject({ status: 500 });
  });

  it("maps refresh outcomes (ok / rejected / transient)", async () => {
    let next;
    const ipc = fakeIpc({ auth_refresh: async () => next });
    const transport = createDesktopTransport({ invoke: ipc, apiBase: API });

    next = { outcome: "ok", ...sessionView("access-2") };
    expect(await transport.refresh()).toEqual({ outcome: "ok", user: sessionView().user, refreshExpiresAt: "2027-01-23T10:00:00Z" });
    expect(transport.authHeaders()).toEqual({ Authorization: "Bearer access-2" });

    next = { outcome: "transient", reason: "server" };
    expect(await transport.refresh()).toEqual({ outcome: "transient", offline: false });
    expect(transport.hasAccessToken()).toBe(true);
    next = { outcome: "transient", reason: "network" };
    expect(await transport.refresh()).toEqual({ outcome: "transient", offline: true });

    next = { outcome: "rejected", code: "refresh_reused" };
    expect(await transport.refresh()).toEqual({ outcome: "rejected", code: "refresh_reused" });
    expect(transport.authHeaders()).toEqual({});
  });

  it("P5/D8: refresh_missing and unknown codes are reported as unknown (strictest wipe)", () => {
    expect(policyCode("refresh_missing")).toBeNull();
    expect(policyCode("store_failed")).toBeNull();
    expect(policyCode(null)).toBeNull();
    expect(policyCode("<img onerror>")).toBeNull();
    for (const code of ["refresh_invalid", "refresh_expired", "refresh_revoked", "refresh_reused", "account_inactive", "client_type_mismatch"]) {
      expect(policyCode(code)).toBe(code);
    }
  });

  it("a refused refresh command keeps the session", async () => {
    const ipc = vi.fn(async () => {
      throw { code: "forbidden" };
    });
    expect(await createDesktopTransport({ invoke: ipc, apiBase: API }).refresh()).toEqual({ outcome: "transient", offline: false });
  });

  it("logout drops the token before the command and survives a failing command", async () => {
    let headersDuringCall;
    const transport = createDesktopTransport({
      invoke: async (command) => {
        if (command === "auth_login") return sessionView();
        headersDuringCall = transport.authHeaders();
        throw { code: "network" };
      },
      apiBase: API,
    });
    await transport.login("a@example.com", "p");
    await expect(transport.logout()).resolves.toBeNull();
    expect(headersDuringCall).toEqual({});
    expect(transport.authHeaders()).toEqual({});
  });
});

describe("api.js with the desktop transport", () => {
  let api;
  let mod;
  let ipc;
  let refreshResult;

  beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    mod = await import("../api/api.js");
    api = mod.default;
    refreshResult = { outcome: "ok", ...sessionView("access-2") };
    ipc = fakeIpc({
      auth_login: async () => sessionView("access-1"),
      auth_refresh: async () => refreshResult,
      auth_logout: async () => ({ revoked: true }),
    });
    mod.installSessionTransport(createDesktopTransport({ invoke: ipc, apiBase: `${API}/` }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("can be installed only once", () => {
    expect(() => mod.installSessionTransport(createDesktopTransport({ invoke: ipc, apiBase: API }))).toThrow();
  });

  it("login and logout go through IPC, never fetch", async () => {
    global.fetch = vi.fn();
    const data = await api.login("a@example.com", "secret");
    expect(data.user.id).toBe("u1");
    await api.logout();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(ipc.calls.map((c) => c.command)).toEqual(["auth_login", "auth_logout"]);
  });

  it("requests use the absolute API origin, a bearer and no cookies", async () => {
    localStorage.setItem("dashboard_instance_id", "inst-1");
    await api.login("a@example.com", "secret");
    global.fetch = vi.fn(async () => response(200, []));
    await api.getTodos();
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe(`${API}/dashboard/todos`);
    expect(options.credentials).toBe("omit");
    expect(options.headers.Authorization).toBe("Bearer access-1");
    expect(options.headers["X-Instance-Id"]).toBe("inst-1");
    expect(options.headers["X-Client-Type"]).toBeUndefined();
  });

  it("401 refreshes through Rust (never POST /auth/token/refresh from JS) and retries with the new token", async () => {
    await api.login("a@example.com", "secret");
    const refreshed = vi.fn();
    mod.onSessionRefreshed(refreshed);
    let calls = 0;
    global.fetch = vi.fn(async (url, options) => {
      expect(String(url)).not.toContain("/auth/token/refresh");
      calls += 1;
      return calls === 1 ? response(401, { code: "jwt_expired" }) : response(200, [{ id: 1, auth: options.headers.Authorization }]);
    });
    const todos = await api.getTodos();
    expect(todos).toEqual([{ id: 1, auth: "Bearer access-2" }]);
    expect(ipc.calls.filter((c) => c.command === "auth_refresh")).toHaveLength(1);
    expect(refreshed).toHaveBeenCalledWith(sessionView().user, { refreshExpiresAt: "2027-01-23T10:00:00Z" });
  });

  it("parallel 401s share one refresh command", async () => {
    await api.login("a@example.com", "secret");
    global.fetch = vi.fn(async (url, options) =>
      options.headers.Authorization === "Bearer access-2" ? response(200, []) : response(401, {}),
    );
    await Promise.all([api.getTodos(), api.getNotes(), api.getEvents()]);
    expect(ipc.calls.filter((c) => c.command === "auth_refresh")).toHaveLength(1);
  });

  it("a rejected refresh ends the session with the policy code", async () => {
    await api.login("a@example.com", "secret");
    const expired = vi.fn();
    mod.onSessionExpired(expired);
    global.fetch = vi.fn(async () => response(401, {}));

    refreshResult = { outcome: "rejected", code: "refresh_revoked" };
    await expect(api.getTodos()).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenLastCalledWith({ code: "refresh_revoked" });

    refreshResult = { outcome: "rejected", code: "refresh_missing" };
    await expect(api.getTodos()).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenLastCalledWith({ code: null });
  });

  it("a transient refresh keeps the session (network error, no session-expired event)", async () => {
    await api.login("a@example.com", "secret");
    const expired = vi.fn();
    const connectivity = vi.fn();
    mod.onSessionExpired(expired);
    mod.onConnectivityChange(connectivity);
    global.fetch = vi.fn(async () => response(401, {}));
    refreshResult = { outcome: "transient", reason: "network" };
    await expect(api.getTodos()).rejects.toMatchObject({ status: 0, code: "network_error" });
    expect(expired).not.toHaveBeenCalled();
    expect(connectivity).toHaveBeenLastCalledWith(false);
  });
});

describe("web build keeps the cookie transport", () => {
  it("no transport: credentials include, no Authorization, refresh by fetch", async () => {
    vi.resetModules();
    const { default: api } = await import("../api/api.js");
    global.fetch = vi.fn(async () => response(200, []));
    await api.getTodos();
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe("/dashboard/todos");
    expect(options.credentials).toBe("include");
    expect(options.headers.Authorization).toBeUndefined();
  });

  it("the platform flag is off in tests (no Tauri)", async () => {
    const { IS_DESKTOP } = await import("../platform/index.js");
    expect(IS_DESKTOP).toBe(false);
  });
});

describe("external links on the desktop", () => {
  let ipc;
  let uninstall;

  beforeEach(() => {
    ipc = vi.fn(async () => null);
    uninstall = installExternalLinks({ invoke: ipc, document, window });
  });

  afterEach(() => {
    uninstall();
    document.body.innerHTML = "";
  });

  function click(html, init = {}) {
    document.body.innerHTML = html;
    const anchor = document.querySelector("a");
    const event = new MouseEvent(init.type ?? "click", { bubbles: true, cancelable: true, button: init.button ?? 0 });
    anchor.dispatchEvent(event);
    return event;
  }

  it("routes a foreign target=_blank link to open_external", () => {
    const event = click('<a href="https://github.com/dlange97/my-dashboard" target="_blank" rel="noopener">x</a>');
    expect(event.defaultPrevented).toBe(true);
    expect(ipc).toHaveBeenCalledWith("open_external", { url: "https://github.com/dlange97/my-dashboard" });
  });

  it("also a foreign link without target and a middle click", () => {
    click('<a href="https://example.com/a?b=1">x</a>');
    click('<a href="https://example.com/c">x</a>', { type: "auxclick", button: 1 });
    expect(ipc.mock.calls.map((c) => c[1].url)).toEqual(["https://example.com/a?b=1", "https://example.com/c"]);
  });

  it("leaves links inside the app to the router", () => {
    const event = click('<a href="/notes/1">x</a>');
    expect(event.defaultPrevented).toBe(false);
    expect(ipc).not.toHaveBeenCalled();
  });

  it("javascript: and mailto: never navigate; Rust decides (and refuses)", () => {
    // jsdom: javascript: URLs have an opaque origin, so they count as foreign.
    const event = click('<a href="javascript:alert(1)">x</a>');
    expect(event.defaultPrevented).toBe(true);
    expect(ipc).toHaveBeenCalledWith("open_external", { url: "javascript:alert(1)" });
  });

  it("window.open never returns a window", () => {
    expect(window.open("https://example.com/x", "_blank")).toBeNull();
    expect(ipc).toHaveBeenCalledWith("open_external", { url: "https://example.com/x" });
    expect(window.open("/settings")).toBeNull();
    expect(ipc).toHaveBeenCalledTimes(1);
  });

  it("externalUrl", () => {
    const location = new URL("https://tauri.localhost/notes");
    expect(externalUrl("/x", location)).toBeNull();
    expect(externalUrl("https://tauri.localhost/x", location)).toBeNull();
    expect(externalUrl("http://tauri.localhost/x", location)).toBe("http://tauri.localhost/x");
    expect(externalUrl("", location)).toBeNull();
    expect(externalUrl(null, location)).toBeNull();
    expect(externalUrl("https://a.example", location)).toBe("https://a.example/");
  });
});

describe("IPC access", () => {
  afterEach(() => {
    delete window.__TAURI_INTERNALS__;
  });

  it("rejects outside Tauri", async () => {
    await expect(invoke("app_info")).rejects.toBeInstanceOf(IpcUnavailableError);
  });

  it("forwards to the Tauri internals", async () => {
    window.__TAURI_INTERNALS__ = { invoke: vi.fn(async () => ({ ok: true })) };
    await expect(invoke("auth_refresh")).resolves.toEqual({ ok: true });
    expect(window.__TAURI_INTERNALS__.invoke).toHaveBeenCalledWith("auth_refresh", {});
  });
});

describe("installDesktop", () => {
  it("takes the API origin from Rust, installs the transport and warms up a stored session", async () => {
    vi.resetModules();
    const apiModule = await import("../api/api.js");
    const { installDesktop } = await import("../platform/desktop/index.js");
    const ipc = fakeIpc({
      app_info: async () => ({ version: "0.1.0", platform: "windows", apiOrigin: API }),
      auth_session: async () => ({ stored: true }),
      auth_refresh: async () => ({ outcome: "ok", ...sessionView("warm") }),
    });
    const doc = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const win = { location: new URL("https://tauri.localhost/"), open: () => null };
    await installDesktop({ ipc, doc, win });
    expect(ipc.calls.map((c) => c.command)).toEqual(["app_info", "auth_session", "auth_refresh"]);
    global.fetch = vi.fn(async () => response(200, { user: { id: "u1" } }));
    await apiModule.default.me();
    expect(global.fetch.mock.calls[0][0]).toBe(`${API}/auth/me`);
    expect(global.fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer warm");
  });

  it("refuses an invalid app info", async () => {
    vi.resetModules();
    const { installDesktop } = await import("../platform/desktop/index.js");
    const ipc = fakeIpc({ app_info: async () => ({ apiOrigin: "javascript:alert(1)" }) });
    await expect(installDesktop({ ipc, doc: document, win: window })).rejects.toThrow();
  });
});
