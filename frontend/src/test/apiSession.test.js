import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import api, {
  ApiError,
  onConnectivityChange,
  onInstanceAccessLost,
  onSessionRefreshed,
  onSessionExpired,
  parseApiError,
  resetRefreshBackoffForTests,
} from "../api/api.js";

// The transient-refresh backoff (L2W-02) is module state: every test starts without it.
beforeEach(() => resetRefreshBackoffForTests());

function response(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText: "",
    json: async () => {
      if (body === undefined) throw new Error("no body");
      return body;
    },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const isRefresh = (url) => String(url).endsWith("/auth/token/refresh");

describe("api 401 handling (K1)", () => {
  let expired;
  let unsubscribe;

  beforeEach(() => {
    localStorage.clear();
    expired = vi.fn();
    unsubscribe = onSessionExpired(expired);
  });

  afterEach(() => {
    unsubscribe();
    vi.restoreAllMocks();
  });

  it("refreshes once and retries the original request after a 401", async () => {
    let todosCalls = 0;
    global.fetch = vi.fn(async (url, opts) => {
      if (isRefresh(url)) {
        expect(opts.method).toBe("POST");
        expect(opts.credentials).toBe("include");
        expect(opts.body).toBeUndefined();
        return response(200, {});
      }
      todosCalls += 1;
      return todosCalls === 1
        ? response(401, { error: "Expired JWT Token" })
        : response(200, [{ id: 1 }]);
    });

    await expect(api.getTodos()).resolves.toEqual([{ id: 1 }]);
    expect(global.fetch.mock.calls.filter(([u]) => isRefresh(u))).toHaveLength(
      1,
    );
    expect(todosCalls).toBe(2);
    expect(expired).not.toHaveBeenCalled();
  });

  it("shares a single refresh between concurrent 401 responses", async () => {
    const refresh = deferred();
    const seen = new Map();
    global.fetch = vi.fn((url) => {
      if (isRefresh(url)) return refresh.promise;
      const count = (seen.get(url) ?? 0) + 1;
      seen.set(url, count);
      return Promise.resolve(
        count === 1 ? response(401, {}) : response(200, { url }),
      );
    });

    const pending = Promise.all([
      api.getTodos(),
      api.getNotes(),
      api.getEvents(),
    ]);
    // Let all three original requests fail before the refresh resolves.
    await vi.waitFor(() =>
      expect(global.fetch.mock.calls.filter(([u]) => isRefresh(u))).toHaveLength(
        1,
      ),
    );
    await new Promise((r) => setTimeout(r, 0));
    refresh.resolve(response(200, {}));

    const results = await pending;
    expect(results).toHaveLength(3);
    expect(global.fetch.mock.calls.filter(([u]) => isRefresh(u))).toHaveLength(
      1,
    );
    expect(expired).not.toHaveBeenCalled();
  });

  it.each([401])(
    "emits session expired and throws ApiError(401) when refresh returns %i",
    async (refreshStatus) => {
      global.fetch = vi.fn(async (url) =>
        isRefresh(url)
          ? response(refreshStatus, { error: "nope" })
          : response(401, { error: "JWT Token not found" }),
      );

      const error = await api.getTodos().catch((e) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error.status).toBe(401);
      expect(expired).toHaveBeenCalledTimes(1);
      // original request is not retried when refresh fails
      expect(
        global.fetch.mock.calls.filter(([u]) => !isRefresh(u)),
      ).toHaveLength(1);
    },
  );

  it("keeps the session on a network error during refresh (offline ≠ expired)", async () => {
    const connectivity = vi.fn();
    const stop = onConnectivityChange(connectivity);
    global.fetch = vi.fn(async (url) => {
      if (isRefresh(url)) throw new TypeError("Failed to fetch");
      return response(401, {});
    });

    await expect(api.getTodos()).rejects.toMatchObject({ status: 0 });
    expect(expired).not.toHaveBeenCalled();
    expect(connectivity).toHaveBeenCalledWith(false);

    // Back online: the next successful response reports connectivity again.
    global.fetch = vi.fn(async () => response(200, []));
    await api.getTodos();
    expect(connectivity).toHaveBeenLastCalledWith(true);
    stop();
  });

  it("treats a refresh 401 as an expired session", async () => {
    global.fetch = vi.fn(async (url) =>
      isRefresh(url) ? response(401, { code: "refresh_expired" }) : response(401, {}),
    );

    await expect(api.getTodos()).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledTimes(1);
    expect(expired).toHaveBeenCalledWith({ code: "refresh_expired" });
  });

  // L2W-02: a refresh that did not get a 401 is not the server's verdict on the session.
  it.each([400, 403, 404, 408, 429, 500, 502, 503, 504])(
    "keeps the session when the refresh answers %i (transient, nothing is wiped)",
    async (status) => {
      global.fetch = vi.fn(async (url) =>
        isRefresh(url) ? response(status, { code: "rate_limited" }) : response(401, {}),
      );

      await expect(api.getTodos()).rejects.toMatchObject({ status: 0 });
      expect(expired).not.toHaveBeenCalled();
    },
  );

  it("waits for Retry-After before the next refresh after a 429", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const refreshes = () => global.fetch.mock.calls.filter(([u]) => isRefresh(u)).length;
    global.fetch = vi.fn(async (url) =>
      isRefresh(url)
        ? { ...response(429, { code: "rate_limited" }), headers: { get: (h) => (h === "Retry-After" ? "30" : null) } }
        : response(401, {}),
    );

    await expect(api.getTodos()).rejects.toMatchObject({ status: 0 });
    expect(refreshes()).toBe(1);

    now += 29_000;
    await expect(api.getTodos()).rejects.toMatchObject({ status: 0 });
    expect(refreshes()).toBe(1); // still inside Retry-After: no request to the auth server

    now += 2_000;
    await expect(api.getTodos()).rejects.toMatchObject({ status: 0 });
    expect(refreshes()).toBe(2);
    expect(expired).not.toHaveBeenCalled();
  });

  it("backs off exponentially after repeated 5xx and recovers on the next success", async () => {
    let now = 5_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.spyOn(Math, "random").mockReturnValue(0.999);
    let refreshStatus = 503;
    let todosOk = false;
    global.fetch = vi.fn(async (url) => {
      if (isRefresh(url)) return response(refreshStatus, {});
      return todosOk ? response(200, []) : response(401, {});
    });
    const refreshes = () => global.fetch.mock.calls.filter(([u]) => isRefresh(u)).length;

    await expect(api.getTodos()).rejects.toMatchObject({ status: 0 }); // 1st failure: wait < 1 s
    now += 1_000;
    await expect(api.getTodos()).rejects.toMatchObject({ status: 0 }); // 2nd failure: wait < 2 s
    expect(refreshes()).toBe(2);
    now += 1_500;
    await expect(api.getTodos()).rejects.toMatchObject({ status: 0 });
    expect(refreshes()).toBe(2); // still backing off

    now += 1_000;
    refreshStatus = 200;
    global.fetch.mockImplementation(async (url) => {
      if (isRefresh(url)) return response(200, {});
      const ok = todosOk;
      todosOk = true;
      return ok ? response(200, []) : response(401, {});
    });
    await expect(api.getTodos()).resolves.toEqual([]);
    expect(expired).not.toHaveBeenCalled();
  });

  it("passes only a known 401 code on; an unknown one stays null (strictest, F7a)", async () => {
    global.fetch = vi.fn(async (url) =>
      isRefresh(url) ? response(401, { code: "something_new" }) : response(401, {}),
    );

    await expect(api.getTodos()).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledWith({ code: null });
  });

  it("emits session expired when the retried request is still 401", async () => {
    global.fetch = vi.fn(async (url) =>
      isRefresh(url) ? response(200, {}) : response(401, {}),
    );

    await expect(api.getTodos()).rejects.toMatchObject({ status: 401 });
    expect(
      global.fetch.mock.calls.filter(([u]) => !isRefresh(u)),
    ).toHaveLength(2);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["login", () => api.login("a@b.pl", "x")],
    ["logout", () => api.logout()],
  ])("does not try to refresh for %s", async (_name, call) => {
    global.fetch = vi.fn(async () => response(401, { error: "Invalid" }));

    await expect(call()).rejects.toMatchObject({ status: 401 });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(expired).not.toHaveBeenCalled();
  });

  it("maps network failures to ApiError with status 0", async () => {
    global.fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    const error = await api.getTodos().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.code).toBe("network_error");
  });
});

describe("parseApiError (K2)", () => {
  it("reads RFC 7807 problem+json with violations", () => {
    const error = parseApiError(422, {
      type: "about:blank",
      title: "Validation failed",
      status: 422,
      detail: "name: This value should not be blank.",
      violations: [
        { propertyPath: "name", message: "This value should not be blank." },
      ],
      error: "name: This value should not be blank.",
    });

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(422);
    expect(error.message).toBe("name: This value should not be blank.");
    expect(error.code).toBeNull();
    expect(error.violations).toEqual([
      { propertyPath: "name", message: "This value should not be blank." },
    ]);
    expect(error.body.title).toBe("Validation failed");
  });

  it("falls back to title when detail is missing and uses a non-blank type as code", () => {
    const error = parseApiError(403, {
      type: "https://example.test/forbidden",
      title: "Forbidden",
    });
    expect(error.message).toBe("Forbidden");
    expect(error.code).toBe("https://example.test/forbidden");
  });

  it("supports the legacy { error } shape", () => {
    expect(parseApiError(404, { error: "Note not found." }).message).toBe(
      "Note not found.",
    );
  });

  it("supports the legacy { errors: [...] } shape", () => {
    const error = parseApiError(422, {
      errors: ["name: Too short.", "General failure"],
    });
    expect(error.message).toBe("name: Too short.; General failure");
    expect(error.violations).toEqual([
      { propertyPath: "name", message: "Too short." },
      { propertyPath: "", message: "General failure" },
    ]);
  });

  it("falls back to the HTTP status when the body is empty", () => {
    const error = parseApiError(500, null, "Internal Server Error");
    expect(error.message).toBe("HTTP 500: Internal Server Error");
    expect(error.violations).toEqual([]);
    expect(error.body).toBeNull();
  });
});

describe("cross-tab refresh (K1, no grace period for a reused refresh token)", () => {
  let expired;
  let unsubscribe;

  beforeEach(() => {
    localStorage.clear();
    expired = vi.fn();
    unsubscribe = onSessionExpired(expired);
  });

  afterEach(() => {
    unsubscribe();
    delete navigator.locks;
    vi.restoreAllMocks();
  });

  it("with Web Locks: when another tab holds the lock, re-sends the request before refreshing", async () => {
    let releaseOther;
    const otherTabDone = new Promise((r) => {
      releaseOther = r;
    });
    navigator.locks = {
      request: vi.fn(async (name, optionsOrCb, maybeCb) => {
        expect(name).toBe("auth-refresh");
        if (typeof optionsOrCb === "object" && optionsOrCb.ifAvailable) return maybeCb(null); // held elsewhere
        await otherTabDone;
        return optionsOrCb({ name });
      }),
    };
    let todosCalls = 0;
    global.fetch = vi.fn(async (url) => {
      if (isRefresh(url)) return response(200, {});
      todosCalls += 1;
      return todosCalls === 1 ? response(401, {}) : response(200, [{ id: 1 }]);
    });

    const pending = api.getTodos();
    releaseOther(); // the other tab finishes its refresh and sets new cookies
    await expect(pending).resolves.toEqual([{ id: 1 }]);
    expect(global.fetch.mock.calls.filter(([url]) => isRefresh(url))).toHaveLength(0);
    // F6c-R01: the successful probe IS the retry; the resource is requested exactly twice (401 + probe).
    expect(todosCalls).toBe(2);
    expect(expired).not.toHaveBeenCalled();
  });

  it("with Web Locks: refreshes itself when the probe is still unauthorized", async () => {
    navigator.locks = {
      request: vi.fn(async (_name, optionsOrCb, maybeCb) =>
        typeof optionsOrCb === "object" ? maybeCb(null) : optionsOrCb({})),
    };
    let todosCalls = 0;
    global.fetch = vi.fn(async (url) => {
      if (isRefresh(url)) return response(200, { user: { id: "u1" } });
      todosCalls += 1;
      return todosCalls <= 2 ? response(401, {}) : response(200, []);
    });

    await expect(api.getTodos()).resolves.toEqual([]);
    expect(global.fetch.mock.calls.filter(([url]) => isRefresh(url))).toHaveLength(1);
  });

  it("without Web Locks: waits for a peer tab announced on BroadcastChannel instead of refreshing", async () => {
    const peer = new BroadcastChannel("mydashboard-auth-refresh");
    peer.postMessage({ type: "refresh-start" });
    await new Promise((r) => setTimeout(r, 20));

    let todosCalls = 0;
    global.fetch = vi.fn(async (url) => {
      if (isRefresh(url)) return response(200, {});
      todosCalls += 1;
      return todosCalls === 1 ? response(401, {}) : response(200, ["ok"]);
    });

    const pending = api.getTodos();
    await new Promise((r) => setTimeout(r, 20));
    peer.postMessage({ type: "refresh-done", outcome: "ok" });

    await expect(pending).resolves.toEqual(["ok"]);
    expect(global.fetch.mock.calls.filter(([url]) => isRefresh(url))).toHaveLength(0);
    // F6c-R01: a successful probe must not be sent a second time (a POST would create a duplicate).
    expect(todosCalls).toBe(2);
    peer.close();
  });

  it("without Web Locks: a successful probe of a POST is not repeated (no duplicate record)", async () => {
    const peer = new BroadcastChannel("mydashboard-auth-refresh");
    peer.postMessage({ type: "refresh-start" });
    await new Promise((r) => setTimeout(r, 20));

    let creates = 0;
    global.fetch = vi.fn(async (url) => {
      if (isRefresh(url)) return response(200, {});
      creates += 1;
      return creates === 1 ? response(401, {}) : response(201, { id: creates });
    });

    const pending = api.createTodo({ title: "x" });
    await new Promise((r) => setTimeout(r, 20));
    peer.postMessage({ type: "refresh-done", outcome: "ok" });

    await expect(pending).resolves.toEqual({ id: 2 });
    expect(creates).toBe(2);
    peer.close();
  });

  it("passes the user from the refresh response to listeners", async () => {
    const refreshed = vi.fn();
    const off = onSessionRefreshed(refreshed);
    let todosCalls = 0;
    global.fetch = vi.fn(async (url) => {
      if (isRefresh(url)) return response(200, { user: { id: "u1", permissions: ["todos.view"] }, refreshExpiresAt: "2027-01-20T10:00:00Z" });
      todosCalls += 1;
      return todosCalls === 1 ? response(401, {}) : response(200, []);
    });

    await api.getTodos();
    // F7a-fix S02/C38: the absolute refresh expiry travels with the profile.
    expect(refreshed).toHaveBeenCalledWith({ id: "u1", permissions: ["todos.view"] }, { refreshExpiresAt: "2027-01-20T10:00:00Z" });
    off();
  });
});

describe("instance access (K4)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("announces a 403 'no access to this instance' and still rejects the request", async () => {
    const lost = vi.fn();
    const off = onInstanceAccessLost(lost);
    global.fetch = vi.fn(async () =>
      response(403, { type: "about:blank", title: "Forbidden", status: 403, code: "instance_access_denied", detail: "You do not have access to this instance." }),
    );

    await expect(api.getTodos()).rejects.toMatchObject({ status: 403 });
    expect(lost).toHaveBeenCalledTimes(1);
    off();
  });

  it("does not rely on the text of detail, only on code", async () => {
    const lost = vi.fn();
    const off = onInstanceAccessLost(lost);
    global.fetch = vi.fn(async () => response(403, { detail: "You do not have access to this instance." }));
    await expect(api.getTodos()).rejects.toMatchObject({ status: 403 });
    expect(lost).not.toHaveBeenCalled();
    off();
  });

  it("treats 400 instance_required like a lost instance", async () => {
    const lost = vi.fn();
    const off = onInstanceAccessLost(lost);
    global.fetch = vi.fn(async () => response(400, { code: "instance_required", detail: "Instance required." }));
    await expect(api.getTodos()).rejects.toMatchObject({ status: 400, code: "instance_required" });
    expect(lost).toHaveBeenCalledTimes(1);
    off();
  });

  it("sends a 401 instance_membership_missing to the instance picker without refreshing", async () => {
    const lost = vi.fn();
    const expired = vi.fn();
    const offLost = onInstanceAccessLost(lost);
    const offExpired = onSessionExpired(expired);
    global.fetch = vi.fn(async () => response(401, { code: "instance_membership_missing", detail: "Token has no instance." }));
    await expect(api.getTodos()).rejects.toMatchObject({ status: 401, code: "instance_membership_missing" });
    expect(lost).toHaveBeenCalledTimes(1);
    expect(expired).not.toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledTimes(1); // no /auth/token/refresh
    offLost();
    offExpired();
  });

  it("exposes retryAfter of a 429 rate_limited response", async () => {
    global.fetch = vi.fn(async () => response(429, { code: "rate_limited", error: "Too many requests", retryAfter: 42 }));
    await expect(api.getTodos()).rejects.toMatchObject({ status: 429, code: "rate_limited", retryAfter: 42 });
  });

  it("ignores other 403 responses", async () => {
    const lost = vi.fn();
    const off = onInstanceAccessLost(lost);
    global.fetch = vi.fn(async () => response(403, { detail: "Access Denied." }));
    await expect(api.getTodos()).rejects.toMatchObject({ status: 403 });
    expect(lost).not.toHaveBeenCalled();
    off();
  });
});

describe("F7a: forced logout carries the refresh code (W10 / SR-C27f, SR-C36)", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["refresh_expired", "refresh_expired"],
    ["refresh_reused", "refresh_reused"],
    [undefined, null], // backend without code yet -> null = strictest policy
  ])("refresh 401 { code: %s } -> listener gets { code: %s }", async (code, expected) => {
    const seen = vi.fn();
    const off = onSessionExpired(seen);
    global.fetch = vi.fn(async (url) => (isRefresh(url) ? response(401, code ? { code } : {}) : response(401, {})));
    await expect(api.getTodos()).rejects.toMatchObject({ status: 401 });
    expect(seen).toHaveBeenCalledWith({ code: expected });
    off();
  });

  it("instance listeners get the error, so only instance_access_denied wipes offline data", async () => {
    const seen = vi.fn();
    const off = onInstanceAccessLost(seen);
    global.fetch = vi.fn(async () => response(403, { code: "instance_access_denied" }));
    await expect(api.getTodos()).rejects.toMatchObject({ status: 403 });
    expect(seen.mock.calls[0][0]).toMatchObject({ code: "instance_access_denied" });
    off();
  });
});
