import { afterAll, describe, expect, it, vi } from "vitest";
import api, { installSessionTransport } from "../api/api";
import { createLiveConnection } from "../live/liveClient";

/**
 * Desktop (Tauri, token client, SR-L47): the hub token is requested with the existing bearer transport and
 * `X-Client-Type: desktop`, kept in memory and sent only as `Authorization` to the hub under the API origin.
 * Own file: installing a session transport is global and one-way.
 */
const original = global.fetch;
afterAll(() => {
  global.fetch = original;
});

describe("desktop live token and stream", () => {
  it("token over the bearer transport, hub with Authorization, nothing secret in a URL or storage", async () => {
    installSessionTransport({
      apiBase: "https://api.test",
      credentials: "omit",
      authHeaders: () => ({ Authorization: "Bearer access-jwt" }),
      refresh: async () => ({ outcome: "transient" }),
      login: async () => ({}),
      logout: async () => null,
    });
    const calls = [];
    let streamSignal = null;
    global.fetch = vi.fn(async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (String(url).endsWith("/auth/live/token")) {
        return {
          status: 200,
          ok: true,
          statusText: "",
          headers: { get: () => null },
          json: async () => ({ hubUrl: "/.well-known/mercure", expiresAt: new Date(Date.now() + 600_000).toISOString(), topics: ["/u/u1", "/i/i1/u/u1"], token: "hub.jwt.sig" }),
        };
      }
      streamSignal = options.signal;
      return {
        status: 200,
        ok: true,
        headers: { get: (n) => (n.toLowerCase() === "content-type" ? "text/event-stream" : null) },
        body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {}, releaseLock() {} }) },
      };
    });

    const statuses = [];
    const connection = createLiveConnection({ onEnvelope: () => {}, onStatus: (s) => statuses.push(s.state) });
    connection.start();
    await vi.waitFor(() => expect(statuses).toContain("open"));

    const [tokenCall, streamCall] = calls;
    expect(tokenCall.url).toBe("https://api.test/auth/live/token");
    expect(tokenCall.options.headers).toMatchObject({ Authorization: "Bearer access-jwt", "X-Client-Type": "desktop" });
    expect(tokenCall.options.credentials).toBe("omit");
    expect(streamCall.url).toBe("https://api.test/.well-known/mercure?match=%2Fu%2Fu1&match=%2Fi%2Fi1%2Fu%2Fu1");
    expect(streamCall.options.headers.Authorization).toBe("Bearer hub.jwt.sig");
    expect(streamCall.options.credentials).toBe("omit");
    for (const call of calls) expect(call.url).not.toMatch(/jwt|authorization|token=/i);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/hub\.jwt\.sig|access-jwt/);

    connection.stop();
    expect(streamSignal.aborted).toBe(true);
    expect(api.getLiveToken).toBeTypeOf("function");
  });
});
