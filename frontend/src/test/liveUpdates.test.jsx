import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { ACCOUNT_DEBOUNCE_MS, ACCOUNT_JITTER_MS, ACCOUNT_MIN_INTERVAL_MS, LiveUpdates } from "../live/useLiveUpdates";
import { refreshSession as refreshSessionMock } from "../api/api";
import { setLiveConnectionFactoryForTests, stopLive } from "../live/liveController";
import { clientOriginId, resetClientOriginForTests } from "../live/originId";
import { clearLiveState, isLiveConnected, onLive, rememberActor } from "../live/liveStore";
import { RemoteChangeNotice } from "../components/ui";
import { createTestQueryClient } from "./utils/queryClient";

/** L2: live envelopes → invisible refetches, inbox, session checks (AC-8, AC-11, AC-15, SR-L35…L41, K30, K33). */
const sessionListeners = vi.hoisted(() => new Set());
const apiMock = vi.hoisted(() => ({
  me: vi.fn(),
  getMyInstances: vi.fn(),
  logout: vi.fn(),
  resolveInstanceBySubdomain: vi.fn(),
  getShareableUsers: vi.fn(),
}));
vi.mock("../api/api", () => ({
  default: apiMock,
  onSessionExpired: (listener) => {
    sessionListeners.add(listener);
    return () => sessionListeners.delete(listener);
  },
  onSessionRefreshed: () => () => {},
  onInstanceAccessLost: () => () => {},
  refreshSession: vi.fn(async () => ({ outcome: "ok" })),
  apiBaseUrl: () => "",
  isTokenClient: () => false,
}));

const USER = { id: "u1", email: "u1@example.com", firstName: "Ola", roles: ["ROLE_USER"], status: "active", permissions: ["notes.view"] };
let seq = 0;
const eventId = () => `01940000-0000-7000-8000-${String(++seq).padStart(12, "0")}`;
const envelope = (over = {}) => ({
  v: 1,
  eventId: eventId(),
  event: "ResourceUpdated",
  resourceType: "note",
  resourceId: "n1",
  version: 3,
  instanceId: "i1",
  actorId: "u2",
  occurredAt: "2026-12-26T10:00:00Z",
  ...over,
});

let connections;
function installFakeConnections() {
  connections = [];
  setLiveConnectionFactoryForTests((handlers) => {
    const connection = { handlers, start: vi.fn(), stop: vi.fn(), renew: vi.fn(), nudge: vi.fn() };
    connections.push(connection);
    return connection;
  });
}
const current = () => connections.at(-1);
const send = (env) => act(() => current().handlers.onEnvelope(env));
const status = (s) => act(() => current().handlers.onStatus(s));

function Notes({ fetcher }) {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ["notes", user?.instanceId], queryFn: fetcher, enabled: Boolean(user?.instanceId) });
  return <p data-testid="notes">{query.data ? query.data.map((n) => `${n.id}@${n.version}`).join(",") : "…"}</p>;
}

function SignedInState() {
  const { user } = useAuth();
  return <p data-testid="who">{user ? user.id : "signed-out"}</p>;
}

function renderApp({ fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]), children = null } = {}) {
  const client = createTestQueryClient();
  const utils = render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <LiveUpdates />
        <Notes fetcher={fetcher} />
        <SignedInState />
        {children}
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { client, fetcher, ...utils };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  sessionListeners.clear();
  resetClientOriginForTests();
  clearLiveState();
  Object.values(apiMock).forEach((fn) => fn.mockReset());
  apiMock.me.mockResolvedValue({ user: USER });
  apiMock.logout.mockResolvedValue(null);
  localStorage.setItem("dashboard_user", JSON.stringify({ ...USER, instanceId: "i1" }));
  localStorage.setItem("dashboard_instance_id", "i1");
  installFakeConnections();
});

afterEach(() => {
  stopLive();
  setLiveConnectionFactoryForTests(null);
});

async function ready(fetcher) {
  await waitFor(() => expect(screen.getByTestId("notes")).toHaveTextContent("n1@2"));
  await waitFor(() => expect(connections.length).toBeGreaterThan(0));
  fetcher.mockClear();
}

describe("live updates: envelope → silent refetch", () => {
  it("one connection for the signed-in user; a burst of 10 changes ends in one refetch (AC-15)", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    renderApp({ fetcher });
    await ready(fetcher);
    expect(current().start).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValue([{ id: "n1", version: 3 }]);
    for (let i = 0; i < 10; i += 1) send(envelope());
    await waitFor(() => expect(screen.getByTestId("notes")).toHaveTextContent("n1@3"));
    await new Promise((r) => setTimeout(r, 700));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("ignores the echo of this tab's own write (originId, AC-8)", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    renderApp({ fetcher });
    await ready(fetcher);
    send(envelope({ originId: clientOriginId() }));
    await new Promise((r) => setTimeout(r, 700));
    expect(fetcher).not.toHaveBeenCalled();
    // another tab or device of the same user: refetch
    send(envelope({ originId: "other-tab-1234" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  });

  it("skips a version the cache already has; a delete is always followed (AC-8, SR-L41)", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    renderApp({ fetcher });
    await ready(fetcher);
    send(envelope({ version: 2 }));
    await new Promise((r) => setTimeout(r, 700));
    expect(fetcher).not.toHaveBeenCalled();
    send(envelope({ event: "ResourceDeleted", version: 2 }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  });

  it("drops the same eventId delivered twice (hub replay, D-L4)", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    renderApp({ fetcher });
    await ready(fetcher);
    const once = envelope({ event: "ResourceDeleted" });
    send(once);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 5_200)); // past the 5 s per-key limit
    send(once);
    await new Promise((r) => setTimeout(r, 700));
    expect(fetcher).toHaveBeenCalledTimes(1);
  }, 15_000);

  it("an event of another instance never refetches this view (SR-L38)", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    renderApp({ fetcher });
    await ready(fetcher);
    send(envelope({ instanceId: "i2" }));
    await new Promise((r) => setTimeout(r, 700));
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("a hidden tab only marks the view stale (AC-11)", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    const { client } = renderApp({ fetcher });
    await ready(fetcher);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      send(envelope());
      await new Promise((r) => setTimeout(r, 700));
      expect(fetcher).not.toHaveBeenCalled();
      expect(client.getQueryState(["notes", "i1"]).isInvalidated).toBe(true);
    } finally {
      visibility.mockRestore();
    }
  });

  it("E8 hands the unread counter to the inbox; E13 is mapped only for the K34 views", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    renderApp({ fetcher });
    await ready(fetcher);
    const inbox = vi.fn();
    const off = onLive("inbox", inbox);
    send(envelope({ event: "InboxChanged", resourceType: "inbox", resourceId: null, version: null, actorId: null, unreadCount: 7 }));
    off();
    expect(inbox).toHaveBeenCalledWith({ unreadCount: 7 });
  });

  it("catch-up through the API after a reconnect, not after the first connect (AC-13, SR-L45)", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    renderApp({ fetcher });
    await ready(fetcher);
    status({ state: "open" });
    expect(isLiveConnected()).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(fetcher).not.toHaveBeenCalled();
    status({ state: "waiting", reason: "planned" });
    status({ state: "connecting", reason: "planned" });
    status({ state: "open" });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(isLiveConnected()).toBe(true); // a planned reconnect does not flap the fallbacks
  });

  it("L2W-01: a burst of E10/E9/E11 ends in one refresh, one /auth/me, one new token and one catch-up, spread 0–10 s", async () => {
    const fetcher = vi.fn(async () => [{ id: "n1", version: 2 }]);
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5); // jitter: 5 s (read at render)
    renderApp({ fetcher });
    await ready(fetcher);
    status({ state: "open" });
    apiMock.me.mockClear();
    refreshSessionMock.mockClear();
    vi.useFakeTimers();
    try {
      const account = { resourceId: null, version: null, instanceId: null, actorId: null };
      for (let i = 0; i < 5; i += 1) send(envelope({ event: "PermissionsChanged", resourceType: "permissions", ...account }));
      send(envelope({ event: "ProfileChanged", resourceType: "profile", ...account }));
      send(envelope({ event: "MembershipChanged", resourceType: "membership", ...account }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS + 4_900);
      });
      expect(refreshSessionMock).not.toHaveBeenCalled(); // still inside the random spread
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(refreshSessionMock).toHaveBeenCalledTimes(1);
      expect(apiMock.me).toHaveBeenCalledTimes(1);
      expect(current().renew).toHaveBeenCalledTimes(1);
      expect(fetcher).not.toHaveBeenCalled(); // no catch-up of its own: the new stream brings it

      // the renewed stream opens: exactly one catch-up
      status({ state: "waiting", reason: "renew" });
      status({ state: "connecting", reason: "renew" });
      status({ state: "open" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });

      // another E10 within 30 s waits for the floor
      send(envelope({ event: "PermissionsChanged", resourceType: "permissions", ...account }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS + ACCOUNT_JITTER_MS);
      });
      expect(refreshSessionMock).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ACCOUNT_MIN_INTERVAL_MS);
      });
      expect(refreshSessionMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      random.mockRestore();
    }
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  });
});

describe("live updates: session (SR-L35, SR-L39, K33)", () => {
  it("E12 is only a hint: the API answer decides, a forged E12 signs nobody out", async () => {
    renderApp();
    await waitFor(() => expect(connections.length).toBe(1));
    apiMock.me.mockClear();
    send(envelope({ event: "UserDeactivated", resourceType: "account", resourceId: null, version: null, instanceId: null, actorId: null }));
    await waitFor(() => expect(apiMock.me).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("who")).toHaveTextContent("u1");
    expect(current().stop).not.toHaveBeenCalled();
  });

  it("E12 + 401 account_inactive from the API: the stream closes first, then the session ends and drafts go", async () => {
    renderApp();
    await waitFor(() => expect(connections.length).toBe(1));
    sessionStorage.setItem("mydashboard_draft:u1:i1|note:n1", JSON.stringify({ title: "x" }));
    const connection = current();
    let stoppedBeforeSignOut = null;
    connection.stop.mockImplementation(() => {
      stoppedBeforeSignOut = localStorage.getItem("dashboard_user") !== null;
    });
    apiMock.me.mockImplementation(async () => {
      // what api.js does for a 401 whose refresh is refused with account_inactive (K1)
      sessionListeners.forEach((listener) => listener({ code: "account_inactive" }));
      throw Object.assign(new Error("unauthorized"), { status: 401 });
    });
    send(envelope({ event: "UserDeactivated", resourceType: "account", resourceId: null, version: null, instanceId: null, actorId: null }));
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("signed-out"));
    expect(connection.stop).toHaveBeenCalled();
    expect(stoppedBeforeSignOut).toBe(true);
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith("mydashboard_draft:"))).toEqual([]);
  });

  it("an explicit logout closes the stream before the server call (SR-L35)", async () => {
    let logoutFn;
    function Grab() {
      logoutFn = useAuth().logout;
      return null;
    }
    renderApp({ children: <Grab /> });
    await waitFor(() => expect(connections.length).toBe(1));
    const connection = current();
    const order = [];
    connection.stop.mockImplementation(() => order.push("stream closed"));
    apiMock.logout.mockImplementation(async () => {
      order.push("logout sent");
      return null;
    });
    act(() => logoutFn());
    expect(order).toEqual(["stream closed", "logout sent"]);
  });
});

describe("K30: 'Changed by X: load their version'", () => {
  it("names the actor of the last change from /auth/users/options (plain text) and offers their version", async () => {
    apiMock.getShareableUsers.mockResolvedValue({ items: [{ id: "u2", email: "anna@example.com", firstName: "Anna", lastName: "<b>Nowak</b>" }] });
    const onReload = vi.fn();
    renderApp({ children: <RemoteChangeNotice stale onReload={onReload} resourceType="note" resourceId="n1" /> });
    await waitFor(() => expect(connections.length).toBe(1));
    expect(screen.getByText(/Changed elsewhere/)).toBeInTheDocument();
    act(() => rememberActor("note", "n1", "u2"));
    expect(await screen.findByText(/Changed by Anna <b>Nowak<\/b>\./)).toBeInTheDocument();
    expect(document.querySelector(".remote-change b")).toBeNull(); // never HTML
    expect(apiMock.getShareableUsers).toHaveBeenCalledWith({ page: 1, perPage: 100 });
    screen.getByRole("button", { name: "Load their version" }).click();
    expect(onReload).toHaveBeenCalled();
  });

  it("a change by the same user on another device has no name", async () => {
    renderApp({ children: <RemoteChangeNotice stale onReload={() => {}} resourceType="note" resourceId="n1" /> });
    await waitFor(() => expect(connections.length).toBe(1));
    act(() => rememberActor("note", "n1", "u1"));
    expect(screen.getByText(/Changed elsewhere/)).toBeInTheDocument();
    expect(apiMock.getShareableUsers).not.toHaveBeenCalled();
  });
});
