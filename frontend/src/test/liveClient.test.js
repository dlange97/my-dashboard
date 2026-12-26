import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createTokenIssuer, localExpiry, resolveHubUrl } from "../live/liveClient";
import { createLiveCoordinator, HIDDEN_CLOSE_MS } from "../live/liveCoordinator";
import { planEnvelope, createRefetchScheduler, MIN_REFETCH_INTERVAL_MS } from "../live/liveEvents";
import api from "../api/api";

const UUID = "01940000-0000-7000-8000-000000000009";
const envelope = (over = {}) => ({
  v: 1,
  eventId: UUID,
  event: "ResourceUpdated",
  resourceType: "todo",
  resourceId: "t1",
  version: 4,
  instanceId: "i1",
  actorId: "u2",
  occurredAt: "2026-12-26T10:00:00Z",
  ...over,
});

describe("hub URL and token (SR-L43, SR-L47)", () => {
  const loc = { origin: "http://localhost:3000" };
  it("accepts only the hub path under the API origin", () => {
    expect(resolveHubUrl("/.well-known/mercure", "", loc)).toBe("/.well-known/mercure");
    expect(resolveHubUrl("/.well-known/mercure", "https://api.example.com", loc)).toBe("https://api.example.com/.well-known/mercure");
    expect(resolveHubUrl("http://localhost:3000/.well-known/mercure", "", loc)).toBe("http://localhost:3000/.well-known/mercure");
    for (const bad of ["https://evil.example/.well-known/mercure", "/.well-known/mercure?authorization=x", "/other", "//evil.example/.well-known/mercure", "", null]) {
      expect(resolveHubUrl(bad, "", loc)).toBeNull();
    }
  });

  it("local expiry never exceeds a fresh token's 600 s (clock skew)", () => {
    const now = Date.UTC(2026, 11, 26, 10, 0, 0);
    expect(localExpiry(new Date(now + 300_000).toISOString(), now)).toBe(now + 300_000);
    expect(localExpiry(new Date(now + 3_600_000).toISOString(), now)).toBe(now + 600_000);
    expect(localExpiry(new Date(now - 60_000).toISOString(), now)).toBe(now + 600_000);
    expect(localExpiry("garbage", now)).toBe(now + 600_000);
  });

  it("web: cookie only; a token in the body is ignored and nothing reaches storage", async () => {
    const issue = createTokenIssuer({
      getLiveToken: async () => ({ hubUrl: "/.well-known/mercure", expiresAt: new Date(Date.now() + 600_000).toISOString(), topics: ["/u/u1"], token: "aaa.bbb.ccc" }),
      tokenClient: () => false,
      base: () => "",
    });
    const token = await issue();
    expect(token).toMatchObject({ hubUrl: "/.well-known/mercure", topics: ["/u/u1"], credentials: "include" });
    expect(token.headers).toBeUndefined();
    expect(JSON.stringify(token)).not.toContain("aaa.bbb.ccc");
    expect(JSON.stringify({ ...localStorage })).not.toContain("aaa.bbb.ccc");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("aaa.bbb.ccc");
  });

  it("desktop: bearer header from the body, credentials omitted; a missing token is a failure", async () => {
    const base = { hubUrl: "/.well-known/mercure", expiresAt: new Date(Date.now() + 600_000).toISOString(), topics: ["/u/u1"] };
    const issue = createTokenIssuer({ getLiveToken: async () => ({ ...base, token: "hdr.pay.sig" }), tokenClient: () => true, base: () => "https://api.example.com" });
    const token = await issue();
    expect(token).toMatchObject({ hubUrl: "https://api.example.com/.well-known/mercure", headers: { Authorization: "Bearer hdr.pay.sig" }, credentials: "omit" });
    const missing = createTokenIssuer({ getLiveToken: async () => base, tokenClient: () => true, base: () => "" });
    await expect(missing()).rejects.toMatchObject({ status: 0 });
  });

  it("passes the ApiError status and Retry-After, without the response body", async () => {
    const issue = createTokenIssuer({
      getLiveToken: async () => {
        throw Object.assign(new Error("x"), { status: 429, retryAfter: 12, body: { token: "leak" } });
      },
      tokenClient: () => false,
      base: () => "",
    });
    const error = await issue().catch((e) => e);
    expect(error).toMatchObject({ status: 429, retryAfter: 12 });
    expect(JSON.stringify(error)).not.toContain("leak");
  });
});

describe("planEnvelope (mapping E1–E13)", () => {
  const ctx = { activeInstanceId: "i1", isOwn: () => false, cachedVersion: () => null };
  it.each([
    ["ResourceCreated", "todo", [["todos", "i1"]]],
    ["ResourceUpdated", "shopping-list", [["shopping-lists", "i1"]]],
    ["ResourceDeleted", "note", [["notes", "i1"], ["notes-trash", "i1"]]],
    ["ResourceRestored", "event", [["events", "i1"]]],
    ["ResourceAccessGranted", "map-point", [["map-points", "i1"]]],
    ["ResourceAccessRevoked", "route", [["map-routes", "i1"]]],
  ])("%s %s → refetch of its list", (event, resourceType, keys) => {
    const plan = planEnvelope(envelope({ event, resourceType, actorId: event === "ResourceAccessRevoked" ? null : "u2" }), ctx);
    expect(plan.kind).toBe("invalidate");
    expect(plan.keys).toEqual(keys);
  });

  it("E7, E8, E9–E12 and E13 (K34 only)", () => {
    const meta = { resourceId: null, version: null, actorId: null };
    expect(planEnvelope(envelope({ ...meta, event: "ChecklistFeedAdvanced", resourceType: "checklist" }), ctx)).toEqual({ kind: "checklist", instanceId: "i1" });
    expect(planEnvelope(envelope({ ...meta, event: "InboxChanged", resourceType: "inbox", unreadCount: 2 }), ctx)).toEqual({ kind: "inbox", unreadCount: 2 });
    expect(planEnvelope(envelope({ ...meta, instanceId: null, event: "ProfileChanged", resourceType: "profile" }), ctx).kind).toBe("profile");
    expect(planEnvelope(envelope({ ...meta, instanceId: null, event: "PermissionsChanged", resourceType: "permissions" }), ctx).kind).toBe("permissions");
    expect(planEnvelope(envelope({ ...meta, instanceId: null, event: "MembershipChanged", resourceType: "membership" }), ctx).kind).toBe("membership");
    expect(planEnvelope(envelope({ ...meta, instanceId: null, event: "UserDeactivated", resourceType: "account" }), ctx).kind).toBe("deactivated");
    expect(planEnvelope(envelope({ ...meta, event: "InstanceDirectoryChanged", resourceType: "users" }), ctx).keys).toEqual([["users", "i1"]]);
    expect(planEnvelope(envelope({ ...meta, event: "InstanceDirectoryChanged", resourceType: "access-requests" }), ctx).keys).toEqual([["access-requests-count", "i1"]]);
    expect(planEnvelope(envelope({ ...meta, event: "InstanceDirectoryChanged", resourceType: "note" }), ctx).kind).toBe("ignore");
    expect(planEnvelope(envelope({ event: "ResourceUpdated", resourceType: "users" }), ctx).kind).toBe("ignore");
  });

  it("remembers the actor only for content changes (K30)", () => {
    expect(planEnvelope(envelope(), ctx).actor).toEqual({ resourceType: "todo", resourceId: "t1", actorId: "u2" });
    expect(planEnvelope(envelope({ event: "ResourceDeleted" }), ctx).actor).toBeUndefined();
  });
});

describe("refetch scheduler (AC-10, AC-15, SR-L37)", () => {
  const harness = (over = {}) => {
    let t = 0;
    const timers = [];
    const client = { sessionEpoch: 0, invalidateQueries: vi.fn(async () => {}), isFetching: vi.fn(() => 0), ...over };
    const s = createRefetchScheduler({
      queryClient: client,
      isHidden: () => false,
      now: () => t,
      setTimer: (fn, ms) => timers.push({ fn, at: t + ms }) && timers.length,
      clearTimer: () => {},
      ...(over.options ?? {}),
    });
    const fire = (until) => {
      while (true) {
        const due = timers.filter((x) => x.at <= until && !x.done).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        t = due.at;
        due.done = true;
        due.fn();
      }
      t = until;
    };
    return { s, client, fire, at: (ms) => (t = ms) };
  };

  it("coalesces a burst into one refetch, a later change gets a trailing one within the 2 s ceiling", () => {
    const { s, client, fire, at } = harness();
    for (let i = 0; i < 10; i += 1) s.schedule(["todos", "i1"]);
    fire(500);
    expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
    expect(client.invalidateQueries.mock.calls[0][1]).toEqual({ cancelRefetch: false });
    at(600);
    s.schedule(["todos", "i1"]); // a second change right after the first refetch
    s.schedule(["todos", "i1"]);
    fire(2_400);
    expect(client.invalidateQueries).toHaveBeenCalledTimes(1); // protective ceiling: 1 per 2 s
    fire(2_500);
    expect(client.invalidateQueries).toHaveBeenCalledTimes(2); // never dropped (trailing)
    at(10_000);
    s.schedule(["todos", "i1"]); // after a quiet period: just the 500 ms window
    fire(10_500);
    expect(client.invalidateQueries).toHaveBeenCalledTimes(3);
    expect(MIN_REFETCH_INTERVAL_MS).toBe(2_000);
  });

  it("drops a refetch scheduled in an earlier session", () => {
    const { s, client, fire } = harness();
    s.schedule(["notes", "i1"]);
    client.sessionEpoch = 1; // logout / instance switch
    fire(7_000);
    expect(client.invalidateQueries).not.toHaveBeenCalled();
  });

  it("waits for a fetch still in flight instead of letting cancelRefetch:false swallow the change", () => {
    let busy = 1;
    const { s, client, fire } = harness({ isFetching: vi.fn(() => busy) });
    s.schedule(["notes", "i1"]);
    fire(1_400);
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    busy = 0;
    fire(2_000);
    expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
  });

  it("after a 429 of the API live refetches wait for its Retry-After (L2W-04)", () => {
    let pausedUntil = 30_000;
    const { s, client, fire } = harness({ options: { pausedUntil: () => pausedUntil } });
    s.schedule(["notes", "i1"]);
    fire(29_000);
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    fire(30_000);
    expect(client.invalidateQueries).toHaveBeenCalledTimes(1);
    pausedUntil = 0;
  });
});

// ── tab coordination (SR-L44) ────────────────────────────────────────────────────────────────────────────────
function fakeLocks() {
  const queue = [];
  let held = false;
  const grant = () => {
    if (held) return;
    const next = queue.shift();
    if (!next) return;
    held = true;
    Promise.resolve(next.cb({ name: next.name }))
      .then(next.resolve, next.reject)
      .finally(() => {
        held = false;
        grant();
      });
  };
  return {
    request(name, options, cb) {
      return new Promise((resolve, reject) => {
        const entry = { name, cb, resolve, reject };
        options?.signal?.addEventListener("abort", () => {
          const i = queue.indexOf(entry);
          if (i >= 0) {
            queue.splice(i, 1);
            reject(new DOMException("aborted", "AbortError"));
          }
        });
        queue.push(entry);
        grant();
      });
    },
  };
}
function fakeChannels() {
  const members = new Set();
  return (name) => {
    const ch = {
      name,
      onmessage: null,
      postMessage(data) {
        const copy = structuredClone(data);
        members.forEach((m) => m !== ch && m.name === name && queueMicrotask(() => m.onmessage?.({ data: copy })));
      },
      close() {
        members.delete(ch);
      },
    };
    members.add(ch);
    return ch;
  };
}
function fakeDoc(state = "visible") {
  const listeners = new Set();
  return {
    visibilityState: state,
    addEventListener: (_t, fn) => listeners.add(fn),
    removeEventListener: (_t, fn) => listeners.delete(fn),
    set(next) {
      this.visibilityState = next;
      listeners.forEach((fn) => fn());
    },
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("one stream per browser (SR-L44)", () => {
  let made;
  const tab = ({ locks, channels, doc, onEnvelope = vi.fn(), timers }) =>
    createLiveCoordinator({
      locks,
      channelFactory: channels,
      doc,
      win: { addEventListener() {}, removeEventListener() {} },
      onEnvelope,
      onStatus: vi.fn(),
      createConnection: (handlers) => {
        const c = { handlers, start: vi.fn(), stop: vi.fn(), renew: vi.fn(), nudge: vi.fn() };
        made.push(c);
        return c;
      },
      ...(timers ?? {}),
    });
  beforeEach(() => {
    made = [];
  });

  it("only the leader connects; followers get its envelopes (re-validated); another user's are ignored", async () => {
    const locks = fakeLocks();
    const channels = fakeChannels();
    const a = tab({ locks, channels, doc: fakeDoc() });
    const bEnvelopes = vi.fn();
    const b = tab({ locks, channels, doc: fakeDoc(), onEnvelope: bEnvelopes });
    const cEnvelopes = vi.fn();
    // another user (in a browser only possible as another profile/session: its own lock manager)
    const c = tab({ locks: fakeLocks(), channels, doc: fakeDoc(), onEnvelope: cEnvelopes });
    a.start("u1");
    b.start("u1");
    c.start("u9");
    await tick();
    expect(made).toHaveLength(2); // u1's leader and u9's own
    expect(a.isLeader).toBe(true);
    expect(b.isLeader).toBe(false);
    made[0].handlers.onEnvelope(envelope());
    await tick();
    expect(bEnvelopes).toHaveBeenCalledWith(envelope());
    expect(cEnvelopes).not.toHaveBeenCalled();
    a.stop();
    b.stop();
    c.stop();
  });

  it("forwarded data that fails validation is dropped", async () => {
    const channels = fakeChannels();
    const followerEnvelopes = vi.fn();
    const follower = tab({ locks: fakeLocks(), channels, doc: fakeDoc("hidden"), onEnvelope: followerEnvelopes });
    follower.start("u1");
    const spoof = channels("mydashboard-live");
    spoof.postMessage({ type: "envelope", userId: "u1", envelope: { ...envelope(), title: "injected" } });
    await tick();
    expect(followerEnvelopes).not.toHaveBeenCalled();
    follower.stop();
  });

  it("leader closing → a waiting visible tab takes over; a hidden leader resigns after 5 minutes", async () => {
    const locks = fakeLocks();
    const channels = fakeChannels();
    let pending = null;
    const timers = { setTimer: (fn) => (pending = fn), clearTimer: () => (pending = null) };
    const docA = fakeDoc();
    const a = tab({ locks, channels, doc: docA, timers });
    const b = tab({ locks, channels, doc: fakeDoc() });
    a.start("u1");
    b.start("u1");
    await tick();
    expect(made).toHaveLength(1);
    docA.set("hidden");
    expect(a.isLeader).toBe(true); // not at once
    expect(typeof pending).toBe("function");
    pending(); // HIDDEN_CLOSE_MS later
    await tick();
    await tick();
    expect(made[0].stop).toHaveBeenCalled();
    expect(b.isLeader).toBe(true);
    expect(made).toHaveLength(2);
    expect(HIDDEN_CLOSE_MS).toBe(300_000);
    a.stop();
    b.stop();
  });

  it("desktop keeps its stream while minimised (K29)", async () => {
    const doc = fakeDoc();
    const pending = [];
    const d = createLiveCoordinator({
      locks: null,
      channelFactory: null,
      doc,
      keepWhenHidden: true,
      onEnvelope: vi.fn(),
      onStatus: vi.fn(),
      setTimer: (fn) => pending.push(fn),
      createConnection: (handlers) => {
        const c = { handlers, start: vi.fn(), stop: vi.fn(), renew: vi.fn(), nudge: vi.fn() };
        made.push(c);
        return c;
      },
    });
    d.start("u1");
    doc.set("hidden");
    expect(pending).toHaveLength(0);
    expect(made[0].stop).not.toHaveBeenCalled();
    d.stop();
    expect(made[0].stop).toHaveBeenCalled();
  });
});

// ── API client (D-L11, SR-L16) ───────────────────────────────────────────────────────────────────────────────
describe("X-Client-Origin and the token request", () => {
  let calls;
  const original = global.fetch;
  beforeEach(() => {
    calls = [];
    global.fetch = vi.fn(async (url, options = {}) => {
      calls.push({ url: String(url), options });
      return { status: 200, ok: true, statusText: "", headers: { get: () => null }, json: async () => ({}) };
    });
  });
  afterEach(() => {
    global.fetch = original;
  });

  it("writes to live services carry one random origin id; reads and translation writes do not", async () => {
    await api.createTodo({ title: "x" });
    await api.updateNote("n1", { title: "y" });
    await api.getTodos();
    await api.updateTranslation("k", { value: "v" });
    const header = (i) => calls[i].options.headers["X-Client-Origin"];
    expect(header(0)).toMatch(/^[A-Za-z0-9-]{8,36}$/);
    expect(header(1)).toBe(header(0));
    expect(header(2)).toBeUndefined();
    expect(header(3)).toBeUndefined();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(header(0));
  });

  it("web: POST /auth/live/token without X-Instance-Id and without X-Client-Type, cookies included", async () => {
    localStorage.setItem("dashboard_instance_id", "i1");
    await api.getLiveToken();
    const { url, options } = calls[0];
    expect(url).toBe("/auth/live/token");
    expect(options.method).toBe("POST");
    expect(options.credentials).toBe("include");
    expect(options.headers["X-Instance-Id"]).toBeUndefined();
    expect(options.headers["X-Client-Type"]).toBeUndefined();
    localStorage.removeItem("dashboard_instance_id");
  });
});

// ── CSP guard (SR-L43) ──────────────────────────────────────────────────────────────────────────────────────
describe("CSP stays as it was (SR-L43)", () => {
  const frontend = path.join(__dirname, "..", "..");
  it("web connect-src is 'self' only", () => {
    const csp = fs.readFileSync(path.join(frontend, "docker", "csp-hash.mjs"), "utf8");
    const line = csp.split("\n").find((l) => l.includes("connect-src"));
    expect(line).toMatch(/"connect-src 'self'"/);
    expect(line).not.toMatch(/wss?:|\*|https?:/);
  });

  const tauriConf = path.join(frontend, "..", "desktop", "src-tauri", "tauri.conf.json");
  it.skipIf(!fs.existsSync(tauriConf))("desktop connect-src has no wss:, wildcard or extra host (the API origin is added in Rust)", () => {
    const conf = JSON.parse(fs.readFileSync(tauriConf, "utf8"));
    expect(conf.app.security.csp["connect-src"]).toBe("'self' ipc: http://ipc.localhost");
  });
});

// ── L2W-01: account changes are handled by the stream owner, the other tabs follow ──────────────────────────
describe("account announcements between tabs (L2W-01)", () => {
  const coordinator = (locks, channels, onAccount) =>
    createLiveCoordinator({
      locks,
      channelFactory: channels,
      doc: fakeDoc(),
      win: { addEventListener() {}, removeEventListener() {} },
      onEnvelope: vi.fn(),
      onStatus: vi.fn(),
      onAccount,
      createConnection: (handlers) => ({ handlers, start: vi.fn(), stop: vi.fn(), renew: vi.fn(), nudge: vi.fn() }),
    });

  it("the leader announces, followers get only known kinds; a follower cannot announce", async () => {
    const locks = fakeLocks();
    const channels = fakeChannels();
    const leaderSeen = vi.fn();
    const followerSeen = vi.fn();
    const a = coordinator(locks, channels, leaderSeen);
    const b = coordinator(locks, channels, followerSeen);
    a.start("u1");
    b.start("u1");
    await tick();
    expect(a.isLeader).toBe(true);
    a.announceAccount(["permissions", "membership"]);
    await tick();
    expect(followerSeen).toHaveBeenCalledWith(["permissions", "membership"]);
    b.announceAccount(["profile"]); // not the leader: nothing is sent
    await tick();
    expect(leaderSeen).not.toHaveBeenCalled();
    const spoof = channels("mydashboard-live");
    spoof.postMessage({ type: "account", userId: "u1", kinds: ["__proto__", "wipe"] });
    await tick();
    expect(followerSeen).toHaveBeenCalledTimes(1);
    a.stop();
    b.stop();
  });
});

// ── L2W-07: a new origin id per session of the tab ─────────────────────────────────────────────────────────────
describe("X-Client-Origin per session (L2W-07)", () => {
  it("stopLive (logout, account switch) starts a new origin id", async () => {
    const { clientOriginId } = await import("../live/originId");
    const { stopLive } = await import("../live/liveController");
    const before = clientOriginId();
    expect(clientOriginId()).toBe(before);
    stopLive();
    expect(clientOriginId()).not.toBe(before);
  });
});

// ── L2W-06: the token request never follows a redirect ─────────────────────────────────────────────────────────
describe("no redirects for the live token (L2W-06)", () => {
  const original = global.fetch;
  afterEach(() => {
    global.fetch = original;
  });
  it("POST /auth/live/token is sent with redirect: error", async () => {
    let seen;
    global.fetch = vi.fn(async (_url, options) => {
      seen = options;
      return { status: 200, ok: true, statusText: "", headers: { get: () => null }, json: async () => ({}) };
    });
    await api.getLiveToken();
    expect(seen.redirect).toBe("error");
  });
});
