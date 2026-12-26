import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStorage, SyncEngine } from "@mydashboard/sync-core";
import api, { ApiError } from "../api/api";
import { createWebTransport, toTransportFailure } from "../offline/syncTransport";
import { isClientOutdated, resetClientVersionState } from "../pwa/clientVersion";

const json = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  statusText: "",
  headers: { get: (name) => headers[name] ?? null },
  json: async () => body,
});

beforeEach(() => {
  localStorage.clear();
  resetClientVersionState();
});
afterEach(() => vi.restoreAllMocks());

describe("web transport (C0 4.5 mapping)", () => {
  it.each([
    [new ApiError({ status: 0, code: "network_error", message: "" }), "transient"],
    [new ApiError({ status: 0, code: "instance_changed", message: "" }), "scope_changed"],
    [new ApiError({ status: 401, message: "" }), "unauthorized"],
    [new ApiError({ status: 403, code: "instance_access_denied", message: "" }), "instance_forbidden"],
    [new ApiError({ status: 403, code: "forbidden", message: "" }), "module_forbidden"],
    [new ApiError({ status: 413, message: "" }), "too_large"],
    [new ApiError({ status: 422, message: "" }), "too_large"],
    [new ApiError({ status: 429, message: "", retryAfter: 30 }), "rate_limited"],
    [new ApiError({ status: 426, code: "client_outdated", message: "", body: { minClientVersion: "999.0.0" } }), "client_outdated"],
    [new ApiError({ status: 503, message: "" }), "transient"],
    [new ApiError({ status: 404, message: "" }), "transient"],
  ])("%#: %s -> %s", (error, kind) => {
    expect(toTransportFailure(error).kind).toBe(kind);
  });

  it("426 client_outdated also raises the client-version requirement (banner + SW update)", () => {
    toTransportFailure(new ApiError({ status: 426, code: "client_outdated", message: "", body: { minClientVersion: "999.0.0" } }));
    expect(isClientOutdated("1.0.0")).toBe(true);
  });

  it("C37: sends the QUEUE's instance header (not the active one), the client version, cookies; no Authorization", async () => {
    localStorage.setItem("dashboard_instance_id", "inst-active");
    global.fetch = vi.fn(async () => json(200, { results: [], changes: [], cursor: "1", hasMore: false }));
    const transport = createWebTransport();
    const result = await transport.push({ userId: "u", instanceId: "inst-queue" }, { cursor: null, ops: [] });
    expect(result.ok).toBe(true);
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe("/dashboard/checklists/sync");
    expect(options.method).toBe("POST");
    expect(options.credentials).toBe("include");
    expect(options.headers["X-Instance-Id"]).toBe("inst-queue");
    expect(options.headers["X-Client-Version"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(options.headers).not.toHaveProperty("Authorization");
  });

  it("pull uses GET /dashboard/checklists/changes with cursor and limit", async () => {
    global.fetch = vi.fn(async () => json(200, { changes: [], cursor: "9", hasMore: false }));
    await createWebTransport().pull({ userId: "u", instanceId: "i-1" }, "42", 500);
    expect(global.fetch.mock.calls[0][0]).toBe("/dashboard/checklists/changes?limit=500&cursor=42");
  });

  it("a malformed body is transient, never applied", async () => {
    global.fetch = vi.fn(async () => json(200, { results: "nope" }));
    expect(await createWebTransport().push({ userId: "u", instanceId: "i" }, { cursor: null, ops: [] })).toEqual({ ok: false, kind: "transient" });
  });

  it("a 403 about a NON-active instance does not send the active session to the instance picker", async () => {
    localStorage.setItem("dashboard_instance_id", "inst-active");
    const { onInstanceAccessLost } = await import("../api/api");
    const lost = vi.fn();
    const off = onInstanceAccessLost(lost);
    global.fetch = vi.fn(async () => json(403, { code: "instance_access_denied" }));
    const result = await createWebTransport().push({ userId: "u", instanceId: "inst-other" }, { cursor: null, ops: [] });
    expect(result.kind).toBe("instance_forbidden");
    expect(lost).not.toHaveBeenCalled();
    off();
  });

  it("end to end with SyncEngine: an outage keeps the queue, the same opIds are resent later", async () => {
    let call = 0;
    global.fetch = vi.fn(async (_url, options) => {
      call += 1;
      if (call === 1) throw new TypeError("Failed to fetch");
      const body = JSON.parse(options.body ?? "{}");
      return json(200, { results: (body.ops ?? []).map((o) => ({ opId: o.opId, status: "applied" })), changes: [], cursor: "1", hasMore: false });
    });
    const engine = new SyncEngine({ scope: { userId: "u", instanceId: "i-1" }, storage: new MemoryStorage(), transport: createWebTransport({ client: api }), session: { currentUserId: () => "u" } });
    await engine.init();
    await engine.enqueue({ type: "item.create", entityId: "i-1", payload: { text: "x" } });
    expect(await engine.sync()).toBe("retry_scheduled");
    engine.resume();
    expect(await engine.sync()).toBe("synced");
    const sent = global.fetch.mock.calls.filter(([url]) => String(url).endsWith("/sync")).map(([, o]) => JSON.parse(o.body).ops[0].opId);
    expect(new Set(sent).size).toBe(1);
    engine.dispose();
  });
});
