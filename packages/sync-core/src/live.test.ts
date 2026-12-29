// Uses vitest globals. Live updates: SSE parser, envelope validation, the hub connection loop (L2, SR-L41, L45, L47).
import { LiveConnection, fullJitterDelay, retryAfterMs } from "./live/connection";
import type { LiveFetchInit, LiveToken } from "./live/connection";
import { hubQuery, liveTopics, parseLiveEnvelope, RecentIds } from "./live/envelope";
import { readEventStream, SseLimitError, SseParser } from "./live/sse";
import type { SseEvent } from "./live/sse";
import { flush, ManualClock } from "./test/fakes";

const UUID = "01940000-0000-7000-8000-000000000001";
const envelope = (over: Record<string, unknown> = {}) => ({
  v: 1,
  eventId: UUID,
  event: "ResourceUpdated",
  resourceType: "note",
  resourceId: "n1",
  version: 2,
  instanceId: "i1",
  actorId: "u2",
  occurredAt: "2026-12-26T10:00:00Z",
  ...over,
});

describe("SseParser", () => {
  const collect = () => {
    const events: SseEvent[] = [];
    return { events, parser: new SseParser((e) => events.push(e)) };
  };

  it("parses events split at any position, with LF, CRLF and CR line ends", () => {
    const stream = "id: a\ndata: one\n\n:heartbeat\r\n\r\nevent: x\r\ndata: two\r\ndata: lines\r\n\r\ndata:three\r\r";
    for (let size = 1; size <= stream.length; size += 1) {
      const { events, parser } = collect();
      for (let i = 0; i < stream.length; i += size) parser.push(stream.slice(i, i + size));
      expect(events).toEqual([
        { type: "message", data: "one", id: "a" },
        { type: "x", data: "two\nlines", id: "a" },
        { type: "message", data: "three", id: "a" },
      ]);
    }
  });

  it("ignores comments, unknown fields, events without data; drops an unterminated event at the end", () => {
    const { events, parser } = collect();
    parser.push(": hi\nretry: 10\nfoo: bar\nevent: lonely\n\ndata: tail");
    parser.end();
    expect(events).toEqual([]);
  });

  it("stops for good when an event grows beyond the limit", () => {
    const events: SseEvent[] = [];
    const parser = new SseParser((e) => events.push(e), 100);
    parser.push(`data: ${"x".repeat(60)}\ndata: ${"y".repeat(60)}`);
    expect(parser.error).not.toBeNull();
    parser.push("\n\ndata: later\n\n");
    expect(events).toEqual([]);
  });

  it("limits a single endless line too", () => {
    const parser = new SseParser(() => {}, 100);
    for (let i = 0; i < 20; i += 1) parser.push("z".repeat(10));
    expect(parser.error).not.toBeNull();
  });

  it("L2W-05: an oversized event:, id: or comment line in ONE chunk hits the limit as well", () => {
    for (const line of [`event: ${"e".repeat(200_000)}\n`, `id: ${"i".repeat(200_000)}\n`, `:${"c".repeat(200_000)}\n`]) {
      const events: SseEvent[] = [];
      const parser = new SseParser((e) => events.push(e));
      parser.push(`${line}data: x\n\n`);
      expect(parser.error).toBeInstanceOf(SseLimitError);
      expect(events).toEqual([]);
    }
  });

  it("L2W-05: an id longer than 256 characters is ignored (the previous id stays)", () => {
    const { events, parser } = collect();
    parser.push(`id: ok\ndata: 1\n\nid: ${"x".repeat(300)}\ndata: 2\n\n`);
    expect(events.map((e) => e.id)).toEqual(["ok", "ok"]);
  });
});

function byteStream(chunks: Uint8Array[]) {
  let i = 0;
  return {
    getReader: () => ({
      read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }),
      cancel: async () => {},
      releaseLock: () => {},
    }),
  };
}

describe("readEventStream", () => {
  it("decodes UTF-8 characters split between chunks (TextDecoder stream mode)", async () => {
    const bytes = new TextEncoder().encode("data: zażółć 🙂\n\n");
    const chunks = Array.from(bytes, (b) => new Uint8Array([b]));
    const events: SseEvent[] = [];
    await readEventStream(byteStream(chunks), { onEvent: (e) => events.push(e) });
    expect(events.map((e) => e.data)).toEqual(["zażółć 🙂"]);
  });

  it("rejects with SseLimitError and cancels the stream for an oversized event", async () => {
    const cancel = vi.fn(async () => {});
    const body = { getReader: () => ({ read: async () => ({ done: false, value: new TextEncoder().encode("x".repeat(1000)) }), cancel }) };
    await expect(readEventStream(body, { onEvent: () => {}, maxEventChars: 2000 })).rejects.toThrow(/size limit/);
    expect(cancel).toHaveBeenCalled();
  });
});

describe("parseLiveEnvelope (SR-L41)", () => {
  it("accepts a valid envelope and returns only the allowlisted fields, frozen", () => {
    const check = parseLiveEnvelope(JSON.stringify(envelope({ originId: "tab-12345678" })));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.envelope).toEqual(envelope({ originId: "tab-12345678" }));
    expect(Object.isFrozen(check.envelope)).toBe(true);
  });

  it.each([
    ["not JSON", "{oops"],
    ["array", "[]"],
    ["over 1 KiB", JSON.stringify({ ...envelope(), pad: "x".repeat(1100) })],
    ["unknown field", JSON.stringify(envelope({ title: "secret" }))],
    ["__proto__ field", '{"__proto__":{"x":1},"v":1}'],
    ["unknown event", JSON.stringify(envelope({ event: "InstanceSettingsChanged" }))],
    ["unknown resource type", JSON.stringify(envelope({ resourceType: "roles" }))],
    ["id with a slash", JSON.stringify(envelope({ resourceId: "a/b" }))],
    ["id with a brace", JSON.stringify(envelope({ resourceId: "{id}" }))],
    ["version 0", JSON.stringify(envelope({ version: 0 }))],
    ["version as text", JSON.stringify(envelope({ version: "3" }))],
    ["actorId on E10", JSON.stringify(envelope({ event: "PermissionsChanged", resourceType: "permissions", resourceId: null, version: null }))],
    ["unreadCount outside E8", JSON.stringify(envelope({ unreadCount: 3 }))],
    ["milliseconds in occurredAt", JSON.stringify(envelope({ occurredAt: "2026-12-26T10:00:00.123Z" }))],
    ["bad originId", JSON.stringify(envelope({ originId: "x" }))],
    ["missing instanceId", JSON.stringify((({ instanceId, ...rest }) => rest)(envelope()))],
  ])("drops %s without throwing", (_label, data) => {
    expect(parseLiveEnvelope(data).ok).toBe(false);
  });

  it("E8 carries unreadCount", () => {
    const check = parseLiveEnvelope(
      JSON.stringify(envelope({ event: "InboxChanged", resourceType: "inbox", resourceId: null, version: null, actorId: null, unreadCount: 4 })),
    );
    expect(check.ok && check.envelope.unreadCount).toBe(4);
  });
});

describe("topics and query", () => {
  it("keeps only the three exact topic forms, at most 16, and encodes them as match= only", () => {
    const topics = liveTopics(["/u/a", "/i/x/u/a", "/i/x/perm/users.view", "/i/x/perm/settings", "*", "/i/{id}/u/a", "/u/a", 5]);
    expect(topics).toEqual(["/u/a", "/i/x/u/a", "/i/x/perm/users.view"]);
    expect(hubQuery(topics)).toBe("match=%2Fu%2Fa&match=%2Fi%2Fx%2Fu%2Fa&match=%2Fi%2Fx%2Fperm%2Fusers.view");
    expect(liveTopics(Array.from({ length: 20 }, (_, i) => `/u/u${i}`))).toHaveLength(16);
  });

  it("RecentIds remembers a bounded window", () => {
    const ids = new RecentIds(2);
    expect(ids.add("a")).toBe(true);
    expect(ids.add("a")).toBe(false);
    ids.add("b");
    ids.add("c");
    expect(ids.add("a")).toBe(true);
  });
});

describe("backoff helpers (SR-L45)", () => {
  it("full jitter stays within 0..min(60 s, 1 s·2^n)", () => {
    expect(fullJitterDelay(0, () => 0.999)).toBeLessThan(1000);
    expect(fullJitterDelay(3, () => 0.5)).toBe(4000);
    expect(fullJitterDelay(30, () => 0.999)).toBeLessThan(60_000);
    expect(fullJitterDelay(5, () => 0)).toBe(0);
  });
  it("Retry-After: seconds only, capped", () => {
    expect(retryAfterMs("7")).toBe(7000);
    expect(retryAfterMs(3)).toBe(3000);
    expect(retryAfterMs("Wed, 21 Oct 2026 07:28:00 GMT")).toBeNull();
    expect(retryAfterMs("999999")).toBe(15 * 60_000);
  });
});

// ── LiveConnection ──────────────────────────────────────────────────────────────────────────────────────────

/** A stream the test feeds; read() rejects when the request is aborted (like fetch). */
function controlledStream(signal: AbortSignal) {
  const queue: (string | null)[] = [];
  let pending: { resolve: (v: { done: boolean; value?: Uint8Array }) => void; reject: (e: unknown) => void } | null = null;
  const encoder = new TextEncoder();
  const deliver = () => {
    if (!pending) return;
    if (signal.aborted) {
      const p = pending;
      pending = null;
      p.reject(new Error("Fetch request has been canceled"));
      return;
    }
    if (queue.length === 0) return;
    const next = queue.shift() as string | null;
    const p = pending;
    pending = null;
    if (next === null) p.resolve({ done: true });
    else p.resolve({ done: false, value: encoder.encode(next) });
  };
  (signal as unknown as { addEventListener?: (t: string, f: () => void) => void }).addEventListener?.("abort", deliver);
  return {
    body: {
      getReader: () => ({
        read: () =>
          new Promise<{ done: boolean; value?: Uint8Array }>((resolve, reject) => {
            pending = { resolve, reject };
            deliver();
          }),
        cancel: async () => {},
        releaseLock: () => {},
      }),
    },
    send(text: string) {
      queue.push(text);
      deliver();
    },
    end() {
      queue.push(null);
      deliver();
    },
  };
}

function harness({ ttlMs = 600_000, idleTimeoutMs = 3_600_000 } = {}) {
  const clock = new ManualClock(Date.UTC(2026, 11, 26, 10, 0, 0));
  const requests: { url: string; init: LiveFetchInit; stream: ReturnType<typeof controlledStream> }[] = [];
  const responses: Array<{ status: number; headers?: Record<string, string> } | "stream" | "network"> = [];
  const issued: LiveToken[] = [];
  const tokenErrors: unknown[] = [];
  const envelopes: unknown[] = [];
  const statuses: string[] = [];
  const issueToken = vi.fn(async () => {
    const error = tokenErrors.shift();
    if (error) throw error;
    const token: LiveToken = {
      hubUrl: "https://api.test/.well-known/mercure",
      topics: ["/u/u1", "/i/i1/u/u1"],
      expiresAtMs: clock.now() + ttlMs,
      headers: { Authorization: `Bearer secret-${issued.length + 1}` },
      credentials: "omit",
    };
    issued.push(token);
    return token;
  });
  const fetch = vi.fn(async (url: string, init: LiveFetchInit) => {
    const next = responses.shift() ?? "stream";
    if (next === "network") throw new Error("offline");
    const stream = controlledStream(init.signal);
    requests.push({ url, init, stream });
    if (next === "stream") {
      return { status: 200, ok: true, headers: { get: (n: string) => (n.toLowerCase() === "content-type" ? "text/event-stream" : null) }, body: stream.body };
    }
    const headers = next.headers ?? {};
    return { status: next.status, ok: false, headers: { get: (n: string) => headers[n] ?? null }, body: null };
  });
  const connection = new LiveConnection({
    fetch,
    issueToken,
    onEnvelope: (e) => envelopes.push(e),
    onStatus: (s) => statuses.push(s.reason ? `${s.state}:${s.reason}` : s.state),
    clock,
    random: () => 0.5,
    idleTimeoutMs,
  });
  return { clock, connection, requests, responses, issued, issueToken, tokenErrors, fetch, envelopes, statuses };
}

describe("LiveConnection", () => {
  it("subscribes with match= only, the bearer in a header and never in the URL; delivers valid envelopes once", async () => {
    const h = harness();
    h.connection.start();
    await flush();
    expect(h.requests).toHaveLength(1);
    const { url, init } = h.requests[0];
    expect(url).toBe("https://api.test/.well-known/mercure?match=%2Fu%2Fu1&match=%2Fi%2Fi1%2Fu%2Fu1");
    expect(url).not.toMatch(/secret|authorization|token/i);
    expect(init.headers).toMatchObject({ Accept: "text/event-stream", Authorization: "Bearer secret-1" });
    expect(init.credentials).toBe("omit");
    expect(init.redirect).toBe("error"); // L2W-06
    // contract (L2 review): no Last-Event-ID, catch-up goes through the API
    expect(Object.keys(init.headers).map((k) => k.toLowerCase())).not.toContain("last-event-id");
    const data = JSON.stringify(envelope());
    h.requests[0].stream.send(`id: urn:uuid:${UUID}\ndata: ${data}\n\n`);
    h.requests[0].stream.send(`data: {broken\n\n`); // dropped, the stream goes on
    h.requests[0].stream.send(`data: ${data}\n\n`); // replay of the same eventId
    await flush();
    expect(h.envelopes).toHaveLength(1);
    expect(h.statuses).toContain("open");
    h.connection.stop();
  });

  it("reuses a token with ≥ 120 s left and issues a new one below that (SR-L45)", async () => {
    const h = harness();
    h.connection.start();
    await flush();
    // a planned close after 200 s: reconnect at once with the same token (400 s left)
    await h.clock.advance(200_000);
    h.requests[0].stream.end();
    await flush();
    expect(h.requests).toHaveLength(2);
    expect(h.issueToken).toHaveBeenCalledTimes(1);
    // the next planned close at 500 s: 100 s left, so a new token
    await h.clock.advance(300_000);
    h.requests[1].stream.end();
    await flush();
    expect(h.issueToken).toHaveBeenCalledTimes(2);
    expect(h.requests[2].init.headers.Authorization).toBe("Bearer secret-2");
    h.connection.stop();
  });

  it("closes a stream still open past the token's expiry and reconnects with a new token", async () => {
    const h = harness({ ttlMs: 130_000 });
    h.connection.start();
    await flush();
    await h.clock.advance(136_000);
    await flush();
    expect(h.statuses).toContain("connecting:expired");
    expect(h.issueToken).toHaveBeenCalledTimes(2);
    h.connection.stop();
  });

  it("401 from the hub: one immediate retry with a new token, then backoff", async () => {
    const h = harness();
    h.responses.push({ status: 401 }, { status: 401 });
    h.connection.start();
    await flush();
    expect(h.issueToken).toHaveBeenCalledTimes(2); // retried at once
    expect(h.statuses.at(-1)).toBe("waiting:unauthorized");
    await h.clock.advance(1_000);
    await flush();
    expect(h.issueToken).toHaveBeenCalledTimes(3);
    h.connection.stop();
  });

  it("429 from the hub honours Retry-After as a floor of the backoff", async () => {
    const h = harness();
    h.responses.push({ status: 429, headers: { "Retry-After": "20" } });
    h.connection.start();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await h.clock.advance(19_000);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await h.clock.advance(1_000);
    expect(h.fetch).toHaveBeenCalledTimes(2);
    h.connection.stop();
  });

  it("429 from the token endpoint honours retryAfter; 401 there stops (the session path decides)", async () => {
    const h = harness();
    h.tokenErrors.push({ status: 429, retryAfter: 30 });
    h.connection.start();
    await flush();
    await h.clock.advance(29_000);
    expect(h.issueToken).toHaveBeenCalledTimes(1);
    await h.clock.advance(1_000);
    expect(h.issueToken).toHaveBeenCalledTimes(2);
    h.connection.stop();

    const g = harness();
    g.tokenErrors.push({ status: 401 });
    g.connection.start();
    await flush();
    expect(g.statuses.at(-1)).toBe("unauthorized:token_failed");
    await g.clock.advance(120_000);
    expect(g.issueToken).toHaveBeenCalledTimes(1);
    expect(g.connection.started).toBe(false);
  });

  it("network errors back off exponentially with full jitter (1, 2, 4 … s × random)", async () => {
    const h = harness();
    h.responses.push("network", "network", "network");
    h.connection.start();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await h.clock.advance(500); // 0.5 × 1 s
    expect(h.fetch).toHaveBeenCalledTimes(2);
    await h.clock.advance(999);
    expect(h.fetch).toHaveBeenCalledTimes(2);
    await h.clock.advance(1); // 0.5 × 2 s
    expect(h.fetch).toHaveBeenCalledTimes(3);
    await h.clock.advance(2_000); // 0.5 × 4 s
    expect(h.fetch).toHaveBeenCalledTimes(4);
    h.connection.stop();
  });

  it("a stream that ends quickly is not a planned close (no tight reconnect loop)", async () => {
    const h = harness();
    h.connection.start();
    await flush();
    h.requests[0].stream.end();
    await flush();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await h.clock.advance(500);
    expect(h.fetch).toHaveBeenCalledTimes(2);
    h.connection.stop();
  });

  it("aborts a silent connection after the idle timeout (no heartbeat) and reconnects", async () => {
    const h = harness({ idleTimeoutMs: 75_000 });
    h.connection.start();
    await flush();
    await h.clock.advance(60_000);
    h.requests[0].stream.send(":\n"); // heartbeat keeps it alive
    await flush();
    await h.clock.advance(60_000);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    await h.clock.advance(16_000);
    await flush();
    expect(h.statuses).toContain("waiting:idle");
    h.connection.stop();
  });

  it("an oversized event closes the stream (SR-L47)", async () => {
    const h = harness();
    h.connection.start();
    await flush();
    h.requests[0].stream.send(`data: ${"x".repeat(70_000)}`);
    await flush();
    expect(h.statuses).toContain("waiting:too_large");
    h.connection.stop();
  });

  it("stop() aborts the stream, forgets the token and never reconnects", async () => {
    const h = harness();
    h.connection.start();
    await flush();
    h.connection.stop();
    await flush();
    expect(h.requests[0].init.signal.aborted).toBe(true);
    await h.clock.advance(120_000);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.statuses.at(-1)).toBe("stopped");
  });

  it("renew() drops the token and reconnects at once (E10/E11)", async () => {
    const h = harness();
    h.connection.start();
    await flush();
    h.connection.renew();
    await flush();
    expect(h.issueToken).toHaveBeenCalledTimes(2);
    expect(h.requests).toHaveLength(2);
    h.connection.stop();
  });

  it("a token without valid topics or with a query in the hub URL is not used", async () => {
    const h = harness();
    h.issueToken.mockImplementationOnce(async () => ({ hubUrl: "/hub", topics: ["*"], expiresAtMs: h.clock.now() + 600_000 }));
    h.connection.start();
    await flush();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.statuses.at(-1)).toBe("waiting:no_topics");
    h.connection.stop();
  });

  it("a token without a usable expiry is not used (no tight re-issue loop against live_token_limit)", async () => {
    const h = harness();
    h.issueToken.mockImplementationOnce(async () => ({ hubUrl: "/hub", topics: ["/u/u1"], expiresAtMs: Number.NaN }));
    h.connection.start();
    await flush();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.issueToken).toHaveBeenCalledTimes(1);
    expect(h.statuses.at(-1)).toBe("waiting:token_failed");
    h.connection.stop();
  });
});
