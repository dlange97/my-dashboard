/**
 * Tests for src/api/api.ts — the real module, wired to the axios mock
 * (moduleNameMapper). The axios instance created by api.ts is taken from
 * `axios.create.mock.results`, so interceptors and client methods are the
 * ones the app actually registers.
 */
import axios, { AxiosError } from "axios";
import * as SecureStore from "expo-secure-store";
import api, {
  ApiError,
  attachSessionHeaders,
  handleResponseError,
  refreshSession,
  refreshSessionOutcome,
  setOnInstanceInvalid,
  setOnRateLimited,
  setOnSessionExpired,
} from "../api/api";
import { parseApiError, NETWORK_ERROR_MESSAGE } from "../api/errors";
import {
  __resetSessionForTests,
  clearSession,
  getSession,
  isTokenExpired,
  setTokens,
  startSession,
} from "../api/session";

const secureStore = SecureStore as unknown as typeof SecureStore & {
  __reset: () => void;
};

type MockClient = {
  defaults: { headers: Record<string, unknown> };
  request: jest.Mock;
  get: jest.Mock;
  post: jest.Mock;
  patch: jest.Mock;
  interceptors: { request: { use: jest.Mock }; response: { use: jest.Mock } };
};

const client = (axios.create as jest.Mock).mock.results[0].value as MockClient;

function axios401(url = "/dashboard/todos") {
  const error = new AxiosError("Unauthorized");
  (error as any).response = { status: 401, statusText: "Unauthorized", data: {} };
  (error as any).config = { url, headers: {} };
  return error;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  secureStore.__reset();
  __resetSessionForTests();
  client.request.mockReset();
  client.post.mockReset();
  client.get.mockReset();
  client.patch.mockReset();
  setOnSessionExpired(null);
  setOnInstanceInvalid(null);
});

describe("client setup", () => {
  it("sends X-Client-Type: mobile by default", () => {
    expect(client.defaults.headers["X-Client-Type"]).toBe("mobile");
  });

  it("registers the request and response interceptors", () => {
    expect(client.interceptors.request.use).toHaveBeenCalledWith(
      attachSessionHeaders,
    );
    expect(client.interceptors.response.use).toHaveBeenCalledWith(
      expect.any(Function),
      handleResponseError,
    );
  });

  it("attaches bearer token, instance and client type from memory", async () => {
    await SecureStore.setItemAsync("dashboard_token", "stored-access");
    await SecureStore.setItemAsync("dashboard_instance_id", "inst-1");

    const config = await attachSessionHeaders({ headers: {} } as any);
    expect(config.headers.Authorization).toBe("Bearer stored-access");
    expect(config.headers["X-Instance-Id"]).toBe("inst-1");
    expect(config.headers["X-Client-Type"]).toBe("mobile");

    // SecureStore is hydrated once, later requests read memory only.
    (SecureStore.getItemAsync as jest.Mock).mockClear();
    await attachSessionHeaders({ headers: {} } as any);
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  });
});

describe("401 interceptor (K1)", () => {
  it("refreshes with the stored refresh token and retries once", async () => {
    await setTokens("old-access", "refresh-1");
    client.post.mockResolvedValue({
      data: { token: "new-access", refresh_token: "refresh-2" },
    });
    client.request.mockResolvedValue({ data: ["ok"] });

    const result = await handleResponseError(axios401());

    expect(client.post).toHaveBeenCalledWith("/auth/token/refresh", {
      refresh_token: "refresh-1",
    });
    expect(client.request).toHaveBeenCalledTimes(1);
    const retried = client.request.mock.calls[0][0];
    expect(retried._retried).toBe(true);
    expect(retried.headers.Authorization).toBe("Bearer new-access");
    expect(result).toEqual({ data: ["ok"] });
    expect(getSession()).toMatchObject({
      accessToken: "new-access",
      refreshToken: "refresh-2",
    });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      "dashboard_refresh_token",
      "refresh-2",
    );
  });

  it("shares one refresh between concurrent 401s", async () => {
    await setTokens("old-access", "refresh-1");
    const refresh = deferred<{ data: { token: string } }>();
    client.post.mockReturnValue(refresh.promise);
    client.request.mockResolvedValue({ data: "ok" });

    const pending = Promise.all([
      handleResponseError(axios401("/a")),
      handleResponseError(axios401("/b")),
      handleResponseError(axios401("/c")),
    ]);
    await new Promise((r) => setTimeout(r, 0));
    refresh.resolve({ data: { token: "new-access" } });
    await pending;

    expect(client.post).toHaveBeenCalledTimes(1);
    expect(client.request).toHaveBeenCalledTimes(3);
  });

  it("logs out when refresh fails with 401", async () => {
    await setTokens("old-access", "refresh-1");
    client.post.mockRejectedValue(axios401("/auth/token/refresh"));
    const expired = jest.fn();
    setOnSessionExpired(expired);

    const original = axios401();
    await expect(handleResponseError(original)).rejects.toBe(original);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(client.request).not.toHaveBeenCalled();
  });

  it("logs out without calling refresh when there is no refresh token", async () => {
    await setTokens("old-access", null);
    const expired = jest.fn();
    setOnSessionExpired(expired);

    await expect(handleResponseError(axios401())).rejects.toBeTruthy();
    expect(client.post).not.toHaveBeenCalled();
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it("does not loop: a retried request that is still 401 expires the session", async () => {
    const expired = jest.fn();
    setOnSessionExpired(expired);
    const error = axios401();
    (error.config as any)._retried = true;

    await expect(handleResponseError(error)).rejects.toBe(error);
    expect(client.post).not.toHaveBeenCalled();
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it.each(["/auth/login", "/auth/token/refresh", "/auth/logout"])(
    "does not refresh for %s",
    async (url) => {
      const expired = jest.fn();
      setOnSessionExpired(expired);
      await expect(handleResponseError(axios401(url))).rejects.toBeTruthy();
      expect(client.post).not.toHaveBeenCalled();
      expect(expired).not.toHaveBeenCalled();
    },
  );

  it("passes through non-401 errors untouched", async () => {
    const error = Object.assign(new AxiosError("boom"), {
      response: { status: 500 },
      config: { url: "/x", headers: {} },
    });
    await expect(handleResponseError(error)).rejects.toBe(error);
    expect(client.post).not.toHaveBeenCalled();
  });

  it("refreshSession returns false without a refresh token", async () => {
    await expect(refreshSession()).resolves.toBe(false);
  });
});

describe("error mapping", () => {
  it("maps a network failure to ApiError without exposing the API URL", async () => {
    process.env.EXPO_PUBLIC_API_URL = "http://10.0.2.2";
    client.get.mockRejectedValue(new AxiosError("Network Error"));

    const error = await api.getTodos().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.message).toBe(NETWORK_ERROR_MESSAGE);
    expect(error.message).not.toContain("10.0.2.2");
  });

  it("maps problem+json responses", async () => {
    client.get.mockRejectedValue(
      Object.assign(new AxiosError("422"), {
        response: {
          status: 422,
          statusText: "Unprocessable Content",
          data: {
            title: "Validation failed",
            detail: "name: blank",
            violations: [{ propertyPath: "name", message: "blank" }],
          },
        },
      }),
    );

    const error = await api.getTodos().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(422);
    expect(error.message).toBe("name: blank");
    expect(error.violations).toEqual([{ propertyPath: "name", message: "blank" }]);
  });

  it("falls back to legacy error / errors / HTTP status", () => {
    expect(parseApiError(401, { error: "Bad credentials" }).message).toBe(
      "Bad credentials",
    );
    expect(parseApiError(404, { message: "Resource not found" }).message).toBe(
      "Resource not found",
    );
    expect(parseApiError(422, { errors: ["a: b", "c"] }).message).toBe("a: b; c");
    expect(parseApiError(500, {}, "Internal Server Error").message).toBe(
      "HTTP 500: Internal Server Error",
    );
  });
});

describe("isTokenExpired", () => {
  const jwt = (payload: object) =>
    `${btoa("{}")}.${btoa(JSON.stringify(payload))}.sig`;

  it("detects expired, valid and malformed tokens", () => {
    const now = 1_700_000_000_000;
    expect(isTokenExpired(jwt({ exp: now / 1000 - 10 }), 30, now)).toBe(true);
    expect(isTokenExpired(jwt({ exp: now / 1000 + 20 }), 30, now)).toBe(true);
    expect(isTokenExpired(jwt({ exp: now / 1000 + 3600 }), 30, now)).toBe(false);
    expect(isTokenExpired("garbage", 30, now)).toBe(true);
    expect(isTokenExpired(null)).toBe(true);
  });
});

describe("single-flight refresh without grace period (K1)", () => {
  function axios401With(token: string, url = "/dashboard/notes") {
    const error = axios401(url);
    (error as any).config.headers = { Authorization: `Bearer ${token}` };
    return error;
  }

  it("retries a late 401 with the already refreshed token instead of refreshing twice", async () => {
    await setTokens("old-access", "refresh-1");
    client.post.mockResolvedValue({
      data: { token: "new-access", refresh_token: "refresh-2" },
    });
    client.request.mockResolvedValue({ data: "ok" });

    await handleResponseError(axios401With("old-access", "/a"));
    // Sent before the refresh finished, answered after it.
    await handleResponseError(axios401With("old-access", "/b"));

    expect(client.post).toHaveBeenCalledTimes(1);
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(client.request.mock.calls[1][0].headers.Authorization).toBe(
      "Bearer new-access",
    );
    expect(getSession().refreshToken).toBe("refresh-2");
  });

  it("refreshes again when the rejected token is the current one", async () => {
    await setTokens("old-access", "refresh-1");
    client.post
      .mockResolvedValueOnce({ data: { token: "access-2", refresh_token: "refresh-2" } })
      .mockResolvedValueOnce({ data: { token: "access-3", refresh_token: "refresh-3" } });
    client.request.mockResolvedValue({ data: "ok" });

    await handleResponseError(axios401With("old-access"));
    await handleResponseError(axios401With("access-2"));

    expect(client.post).toHaveBeenCalledTimes(2);
    expect(client.post.mock.calls[1][1]).toEqual({ refresh_token: "refresh-2" });
  });
});

describe("instance errors (K4)", () => {
  function problem(status: number, detail: string) {
    return Object.assign(new AxiosError(String(status)), {
      response: {
        status,
        data: { type: "about:blank", title: "x", status, detail, error: detail },
      },
      config: { url: "/dashboard/notes", headers: {} },
    });
  }

  it("403 'no access to this instance' notifies AuthContext and rethrows", async () => {
    const lost = jest.fn();
    setOnInstanceInvalid(lost);
    const error = problem(403, "You do not have access to this instance.");

    await expect(handleResponseError(error)).rejects.toBe(error);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(client.post).not.toHaveBeenCalled();
  });

  it("400 'missing X-Instance-Id' (several instances) notifies AuthContext", async () => {
    const lost = jest.fn();
    setOnInstanceInvalid(lost);
    const error = problem(400, "Missing required X-Instance-Id header");

    await expect(handleResponseError(error)).rejects.toBe(error);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it("an ordinary 403 (missing permission) is not an instance error", async () => {
    const lost = jest.fn();
    setOnInstanceInvalid(lost);
    const error = problem(403, "Access Denied.");

    await expect(handleResponseError(error)).rejects.toBe(error);
    expect(lost).not.toHaveBeenCalled();
  });

  it("maps the 403 to ApiError with the problem+json detail", async () => {
    client.get.mockRejectedValue(problem(403, "You do not have access to this instance."));
    const error = await api.getNotes().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(403);
    expect(error.message).toBe("You do not have access to this instance.");
  });
});

describe("K6 trash and K8 bought endpoints", () => {
  it("PATCHes bought with a boolean body", async () => {
    client.patch.mockResolvedValue({ data: { id: 2, bought: true } });
    await expect(api.setProductBought("3", "2", true)).resolves.toEqual({
      id: 2,
      bought: true,
    });
    expect(client.patch).toHaveBeenCalledWith(
      "/dashboard/shopping-lists/3/products/2/bought",
      { bought: true },
    );
  });

  it("maps a 422 from the bought endpoint to its violation", async () => {
    client.patch.mockRejectedValue(
      Object.assign(new AxiosError("422"), {
        response: {
          status: 422,
          data: {
            title: "Validation failed",
            status: 422,
            detail: "bought: This value should be of type bool.",
            violations: [{ propertyPath: "bought", message: "This value should be of type bool." }],
          },
        },
      }),
    );
    const error = await api.setProductBought("3", "2", true).catch((e) => e);
    expect(error.status).toBe(422);
    expect(error.violations[0].propertyPath).toBe("bought");
  });

  it.each([
    ["notes", "/dashboard/notes/5/restore"],
    ["todos", "/dashboard/todos/5/restore"],
    ["shoppingLists", "/dashboard/shopping-lists/5/restore"],
    ["events", "/events/5/restore"],
  ] as const)("restores %s via %s", async (resource, path) => {
    client.post.mockResolvedValue({ data: { id: 5 } });
    await api.restoreItem(resource, 5);
    expect(client.post).toHaveBeenCalledWith(path, undefined);
  });

  it("lists the notes trash with ?trash=1", async () => {
    client.get.mockResolvedValue({
      data: { items: [], pagination: { page: 1, perPage: 50, total: 0, totalPages: 0 } },
    });
    await api.getTrash("notes");
    expect(client.get).toHaveBeenCalledWith(
      "/dashboard/notes?trash=1&page=1&perPage=50",
    );
  });

  it("logout sends the refresh token in the body", async () => {
    await setTokens("access", "refresh-9");
    client.post.mockResolvedValue({ data: null, status: 204 });
    await api.logout();
    expect(client.post).toHaveBeenCalledWith("/auth/logout", {
      refresh_token: "refresh-9",
    });
  });
});

describe("instance errors by code (F3b)", () => {
  function coded(status: number, code: string) {
    return Object.assign(new AxiosError(String(status)), {
      response: { status, data: { type: "about:blank", title: "x", status, detail: "texts may change", code } },
      config: { url: "/dashboard/notes", headers: {} },
    });
  }

  it.each([
    [403, "instance_access_denied"],
    [400, "instance_required"],
    [401, "instance_membership_missing"],
  ])("%s %s notifies AuthContext without refreshing", async (status, code) => {
    const lost = jest.fn();
    setOnInstanceInvalid(lost);
    const error = coded(status, code);

    await expect(handleResponseError(error)).rejects.toBe(error);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(client.post).not.toHaveBeenCalled();
  });

  it("a 403 with another code is not an instance error", async () => {
    const lost = jest.fn();
    setOnInstanceInvalid(lost);
    await expect(handleResponseError(coded(403, "something_else"))).rejects.toBeDefined();
    expect(lost).not.toHaveBeenCalled();
  });
});

describe("W4 endpoints (F3b)", () => {
  beforeEach(() => {
    client.get.mockResolvedValue({ data: {} });
    client.post.mockResolvedValue({ data: {} });
    client.patch.mockResolvedValue({ data: {} });
  });

  it("sends role and status filters to /auth/users", async () => {
    await api.getUsers({ role: "ROLE_ADMIN", status: "invited" });
    const url = client.get.mock.calls[0][0] as string;
    expect(url).toContain("role=ROLE_ADMIN");
    expect(url).toContain("status=invited");
  });

  it("resends an invitation", async () => {
    await api.resendInvite("u1");
    expect(client.post).toHaveBeenCalledWith("/auth/users/u1/invite/resend", undefined);
  });

  it("PATCHes a product", async () => {
    await api.updateProduct("l1", "p1", { name: "Milk" });
    expect(client.patch).toHaveBeenCalledWith("/dashboard/shopping-lists/l1/products/p1", { name: "Milk" });
  });

  it("maps 429 with Retry-After to ApiError.retryAfter", async () => {
    client.post.mockRejectedValue(
      Object.assign(new AxiosError("429"), {
        response: {
          status: 429,
          statusText: "Too Many",
          headers: { "retry-after": "120" },
          data: { code: "rate_limited", detail: "Too many requests" },
        },
      }),
    );
    const error = await api.resendInvite("u1").catch((e) => e);
    expect(error.status).toBe(429);
    expect(error.code).toBe("rate_limited");
    expect(error.retryAfter).toBe(120);
  });
});

describe("public translations (F3b)", () => {
  const get = axios.get as jest.Mock;

  it("sends If-None-Match and returns data with the ETag", async () => {
    get.mockResolvedValue({ status: 200, data: { "login.email": "E-mail" }, headers: { etag: '"abc"' } });
    const result = await api.getPublicTranslations("pl", '"old"');
    expect(get.mock.calls[0][0]).toContain("/translation/public/pl");
    expect(get.mock.calls[0][1].headers).toEqual({ "If-None-Match": '"old"' });
    expect(result).toEqual({ data: { "login.email": "E-mail" }, etag: '"abc"' });
  });

  it("reports 304 as notModified and failures as null", async () => {
    get.mockResolvedValue({ status: 304, data: "", headers: {} });
    expect(await api.getPublicTranslations("pl", '"abc"')).toEqual({ notModified: true });
    get.mockRejectedValue(new Error("offline"));
    expect(await api.getPublicTranslations("pl")).toBeNull();
  });
});

describe("refresh failure classification (REV-D1)", () => {
  function httpError(status: number) {
    const error = new AxiosError("fail");
    (error as any).response = { status, statusText: "x", data: {} };
    return error;
  }

  it.each([401])("a %i from the refresh endpoint is a rejection", async (status) => {
    await setTokens("old-access", "refresh-1");
    client.post.mockRejectedValue(httpError(status));

    await expect(refreshSessionOutcome()).resolves.toBe("rejected");
  });

  // L3-01: only 401 ends the session; a proxy 403 or a bad deployment's 404 must not wipe offline data.
  it.each([400, 403, 404, 405, 408, 413, 426, 429, 500, 502, 503])(
    "a %i from the refresh endpoint is transient: no expiry, tokens kept",
    async (status) => {
      await setTokens("old-access", "refresh-1");
      client.post.mockRejectedValue(httpError(status));
      const expired = jest.fn();
      setOnSessionExpired(expired);

      await expect(handleResponseError(axios401())).rejects.toBeTruthy();
      await expect(refreshSessionOutcome()).resolves.toBe("transient");
      expect(expired).not.toHaveBeenCalled();
      expect(getSession()).toMatchObject({ accessToken: "old-access", refreshToken: "refresh-1" });
      expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    },
  );

  it("a network error (no response) is transient and keeps the tokens", async () => {
    await setTokens("old-access", "refresh-1");
    client.post.mockRejectedValue(new AxiosError("Network Error"));

    await expect(refreshSessionOutcome()).resolves.toBe("transient");
    expect(getSession()).toMatchObject({ accessToken: "old-access", refreshToken: "refresh-1" });
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it("an empty success body is transient, not a logout", async () => {
    await setTokens("old-access", "refresh-1");
    client.post.mockResolvedValue({ data: {} });

    await expect(refreshSessionOutcome()).resolves.toBe("transient");
  });

  it("a 401 followed by a transient refresh failure does NOT expire the session", async () => {
    await setTokens("old-access", "refresh-1");
    client.post.mockRejectedValue(new AxiosError("Network Error"));
    const expired = jest.fn();
    setOnSessionExpired(expired);

    await expect(handleResponseError(axios401())).rejects.toBeTruthy();
    expect(expired).not.toHaveBeenCalled();
    expect(getSession().refreshToken).toBe("refresh-1");
  });

  it("a 401 followed by a rejected refresh expires the session", async () => {
    await setTokens("old-access", "refresh-1");
    client.post.mockRejectedValue(httpError(401));
    const expired = jest.fn();
    setOnSessionExpired(expired);

    await expect(handleResponseError(axios401())).rejects.toBeTruthy();
    expect(expired).toHaveBeenCalledTimes(1);
  });
});

describe("refresh in flight across a session change (L3-02)", () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const answerA = { data: { token: "access-a2", refresh_token: "refresh-a2" } };

  async function startRefresh() {
    await startSession("access-a", "refresh-a");
    const gate = deferred<typeof answerA>();
    client.post.mockReturnValueOnce(gate.promise);
    const expired = jest.fn();
    setOnSessionExpired(expired);
    const original = axios401();
    const pending = handleResponseError(original).catch((e) => e);
    await tick();
    return { gate, expired, original, pending };
  }

  it("does not write tokens back after sign-out", async () => {
    const { gate, expired, original, pending } = await startRefresh();
    await clearSession();
    gate.resolve(answerA);

    expect(await pending).toBe(original);
    expect(getSession()).toMatchObject({ accessToken: null, refreshToken: null });
    expect(await SecureStore.getItemAsync("dashboard_token")).toBeNull();
    expect(await SecureStore.getItemAsync("dashboard_refresh_token")).toBeNull();
    expect(client.request).not.toHaveBeenCalled();
    expect(expired).not.toHaveBeenCalled();
  });

  it("does not overwrite the next user's tokens", async () => {
    const { gate, expired, pending } = await startRefresh();
    await clearSession();
    await startSession("access-b", "refresh-b");
    gate.resolve(answerA);
    await pending;

    expect(getSession()).toMatchObject({ accessToken: "access-b", refreshToken: "refresh-b" });
    expect(await SecureStore.getItemAsync("dashboard_refresh_token")).toBe("refresh-b");
    expect(client.request).not.toHaveBeenCalled();
    expect(expired).not.toHaveBeenCalled();
  });

  it("a 401 refusal of the old session does not end the new one", async () => {
    await startSession("access-a", "refresh-a");
    let reject!: (e: unknown) => void;
    client.post.mockReturnValueOnce(new Promise((_, r) => (reject = r)));
    const expired = jest.fn();
    setOnSessionExpired(expired);
    const pending = handleResponseError(axios401()).catch((e) => e);
    await tick();
    await startSession("access-b", "refresh-b");
    reject(axios401("/auth/token/refresh"));
    await pending;

    expect(expired).not.toHaveBeenCalled();
  });

  it("the new session does not share the old session's refresh", async () => {
    const { gate, pending } = await startRefresh();
    await startSession("access-b", "refresh-b");
    client.post.mockResolvedValueOnce({ data: { token: "access-b2", refresh_token: "refresh-b2" } });

    await expect(refreshSessionOutcome()).resolves.toBe("ok");
    expect(client.post).toHaveBeenLastCalledWith("/auth/token/refresh", { refresh_token: "refresh-b" });
    gate.resolve(answerA);
    await pending;
    expect(getSession()).toMatchObject({ accessToken: "access-b2", refreshToken: "refresh-b2" });
  });

  it("a late 401 of an ended session is neither retried with the new token nor treated as expiry", async () => {
    await startSession("access-a", "refresh-a");
    const late = axios401();
    (late as any).config = await attachSessionHeaders({ url: "/dashboard/todos", headers: {} } as any);
    await clearSession();
    await startSession("access-b", "refresh-b");
    const expired = jest.fn();
    setOnSessionExpired(expired);

    await expect(handleResponseError(late)).rejects.toBe(late);
    expect(client.post).not.toHaveBeenCalled();
    expect(client.request).not.toHaveBeenCalled();
    expect(expired).not.toHaveBeenCalled();
  });
});

describe("rate limited reads (L2W-04)", () => {
  afterEach(() => setOnRateLimited(null));

  const tooMany = (url: string, extra: object = {}) =>
    Object.assign(new Error("429"), {
      isAxiosError: true,
      config: { url, method: "get", ...extra },
      response: { status: 429, data: {}, headers: { "retry-after": "60" } },
    });

  it("pauses live refetches, but not for a checklist sync request (it backs off by itself)", async () => {
    const paused = jest.fn();
    setOnRateLimited(paused);
    const sync = tooMany("/dashboard/checklists/changes", { expectScope: { userId: "u1", instanceId: "i1" } });
    await expect(handleResponseError(sync)).rejects.toBe(sync);
    expect(paused).not.toHaveBeenCalled();
    await expect(handleResponseError(tooMany("/dashboard/todos"))).rejects.toBeTruthy();
    expect(paused).toHaveBeenCalledWith("60");
  });
});
