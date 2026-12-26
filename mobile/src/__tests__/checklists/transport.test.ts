// C-mobile: scoped requests (C37) and the HTTP -> TransportFailure mapping (429 sync_in_progress, 426, 403).
import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import * as SecureStore from "expo-secure-store";
import { APP_VERSION, CLIENT_VERSION_HEADER, SCOPE_CHANGED, attachSessionHeaders, toApiError } from "../../api/api";
import { __resetSessionForTests, sessionUserId, setInstanceId, setTokens } from "../../api/session";
import { createMobileTransport, lastMinClientVersion, toTransportFailure } from "../../checklists/sync/transport";
import { buildFakeJwt } from "../helpers";

const secureStore = SecureStore as unknown as { __reset: () => void };

function config(extra: Record<string, unknown> = {}): InternalAxiosRequestConfig {
  return { headers: {} as InternalAxiosRequestConfig["headers"], ...extra } as InternalAxiosRequestConfig;
}

function httpError(status: number, data: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const error = new AxiosError("HTTP");
  (error as unknown as { response: unknown }).response = { status, statusText: "", data, headers };
  return error;
}

beforeEach(async () => {
  secureStore.__reset();
  __resetSessionForTests();
  await setTokens(buildFakeJwt({ id: "user-a", sessionTtlSeconds: 3600 }), "refresh");
  await setInstanceId("inst-1");
});

describe("scoped requests (C37)", () => {
  it("sends X-Instance-Id of the scope, not of the stored session, and the client version", async () => {
    const out = await attachSessionHeaders(config({ expectScope: { userId: "user-a", instanceId: "inst-2" } }));
    expect(out.headers["X-Instance-Id"]).toBe("inst-2");
    expect(sessionUserId()).toBe("user-a");
    expect(APP_VERSION).toBe("1.0.0");
    expect(CLIENT_VERSION_HEADER).toBe("X-Client-Version");
  });

  it("refuses (nothing sent) when the token belongs to another user", async () => {
    await expect(attachSessionHeaders(config({ expectScope: { userId: "user-b", instanceId: "inst-1" } }))).rejects.toMatchObject({ code: SCOPE_CHANGED });
  });

  it("refuses a screen request when the active instance changed", async () => {
    await expect(attachSessionHeaders(config({ expectScope: { userId: "user-a", instanceId: "inst-2", requireActive: true } }))).rejects.toMatchObject({ code: SCOPE_CHANGED });
  });
});

describe("transport mapping", () => {
  it("429 sync_in_progress -> rate_limited with Retry-After from the header", () => {
    const failure = toTransportFailure(toApiError(httpError(429, { code: "sync_in_progress" }, { "retry-after": "2" })));
    expect(failure).toEqual({ ok: false, kind: "rate_limited", retryAfter: 2 });
  });

  it("426 client_outdated keeps the minimum version", () => {
    const failure = toTransportFailure(toApiError(httpError(426, { code: "client_outdated", minClientVersion: "1.2.0" })));
    expect(failure).toEqual({ ok: false, kind: "client_outdated", minVersion: "1.2.0" });
    expect(lastMinClientVersion()).toBe("1.2.0");
  });

  it("403: instance vs module", () => {
    expect(toTransportFailure(toApiError(httpError(403, { code: "instance_access_denied" }))).kind).toBe("instance_forbidden");
    expect(toTransportFailure(toApiError(httpError(403, { code: "forbidden" }))).kind).toBe("module_forbidden");
  });

  it("401, 413/422, 5xx, network and scope_changed", () => {
    expect(toTransportFailure(toApiError(httpError(401))).kind).toBe("unauthorized");
    expect(toTransportFailure(toApiError(httpError(413))).kind).toBe("too_large");
    expect(toTransportFailure(toApiError(httpError(422))).kind).toBe("too_large");
    expect(toTransportFailure(toApiError(httpError(503))).kind).toBe("transient");
    expect(toTransportFailure(toApiError(new AxiosError("Network Error"))).kind).toBe("transient");
    expect(toTransportFailure({ status: 0, code: SCOPE_CHANGED }).kind).toBe("scope_changed");
  });

  it("an invalid page is transient, a valid one passes", async () => {
    const scope = { userId: "user-a", instanceId: "inst-1" };
    const bad = createMobileTransport({ sync: async () => ({ nope: true }), changes: async () => ({ changes: "x" }) });
    expect(await bad.push(scope, { cursor: null, ops: [] })).toEqual({ ok: false, kind: "transient" });
    expect(await bad.pull(scope, null, 10)).toEqual({ ok: false, kind: "transient" });
    const good = createMobileTransport({
      sync: async () => ({ results: [], changes: [], cursor: "1", hasMore: false }),
      changes: async () => ({ changes: [], cursor: "1", hasMore: false }),
    });
    expect((await good.push(scope, { cursor: null, ops: [] })).ok).toBe(true);
    expect((await good.pull(scope, null, 10)).ok).toBe(true);
  });
});
