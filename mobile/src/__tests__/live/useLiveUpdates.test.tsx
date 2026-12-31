// L3 end to end on the phone, with a fake hub stream: foreground only, catch-up, coalesced account events,
// sign-out. The real connection, parser, envelope check, controller and scheduler run.
import React from "react";
import { AppState, type AppStateStatus } from "react-native";
import { act, render } from "@testing-library/react-native";
import { TextEncoder } from "util";

jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));
jest.mock("../../api/api", () => ({
  __esModule: true,
  default: { getLiveToken: jest.fn(), me: jest.fn().mockResolvedValue(null), getShareableUsers: jest.fn() },
  apiBaseUrl: () => "https://api.example.com",
  refreshSessionOutcome: jest.fn().mockResolvedValue("ok"),
  setOnRateLimited: jest.fn(),
}));
jest.mock("../../api/session", () => ({ sessionUserId: () => "u1", getSession: () => ({ refreshToken: "r" }) }));
let mockAuth: Record<string, unknown>;
jest.mock("../../context/AuthContext", () => ({ useAuth: () => mockAuth }));

import { fetch as expoFetch } from "expo/fetch";
import api, { refreshSessionOutcome } from "../../api/api";
import { __resetLiveBusForTests, subscribeLive } from "../../live/liveBus";
import { stopLive } from "../../live/liveController";
import { isLiveConnected } from "../../live/liveStore";
import { useLiveUpdates } from "../../live/useLiveUpdates";

interface Hub {
  signal: AbortSignal;
  push: (data: Record<string, unknown>) => void;
}
let hubs: Hub[] = [];
function openHub(_url: string, init: { signal: AbortSignal }) {
  const queue: Uint8Array[] = [];
  let wake: (() => void) | null = null;
  init.signal.addEventListener("abort", () => wake?.());
  hubs.push({
    signal: init.signal,
    push: (data) => {
      queue.push(new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`));
      wake?.();
    },
  });
  const read = async (): Promise<{ done: boolean; value?: Uint8Array }> => {
    for (;;) {
      if (init.signal.aborted) throw new Error("Fetch request has been canceled");
      const value = queue.shift();
      if (value) return { done: false, value };
      await new Promise<void>((resolve) => (wake = resolve));
    }
  };
  return Promise.resolve({
    status: 200,
    ok: true,
    headers: { get: () => "text/event-stream" },
    body: { getReader: () => ({ read, releaseLock() {}, cancel: async () => {} }) },
  });
}

let appState: (state: AppStateStatus) => void;
let seq = 0;
const event = (over: Record<string, unknown>) => ({
  v: 1,
  eventId: `0190a000-0000-7000-8000-${String(++seq).padStart(12, "0")}`,
  event: "ResourceUpdated",
  resourceType: "todo",
  resourceId: "7",
  version: 2,
  instanceId: "inst-1",
  actorId: null,
  occurredAt: "2026-12-26T10:00:00Z",
  ...over,
});
const tick = (ms = 0) => act(async () => {
  await jest.advanceTimersByTimeAsync(ms);
});

function Host() {
  useLiveUpdates({ random: () => 0 });
  return null;
}

const todos = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  hubs = [];
  Object.defineProperty(AppState, "currentState", { configurable: true, value: "active" });
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, handler) => {
    appState = handler as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as never;
  });
  (expoFetch as jest.Mock).mockImplementation(openHub);
  (api.getLiveToken as jest.Mock).mockImplementation(async () => ({
    hubUrl: "/.well-known/mercure",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    topics: ["/u/u1", "/i/inst-1/u/u1"],
    token: "a.b.c",
  }));
  mockAuth = { user: { id: "u1", instanceId: "inst-1" }, isAuthenticated: true, refreshProfile: jest.fn().mockResolvedValue(undefined) };
  subscribeLive(["todos"], todos);
});

afterEach(() => {
  stopLive();
  __resetLiveBusForTests();
  jest.useRealTimers();
});

it("refetches once per event, ignoring replays", async () => {
  await render(<Host />);
  await tick();
  expect(isLiveConnected()).toBe(true);
  const once = event({});
  await act(async () => {
    hubs[0].push(once);
    hubs[0].push(once);
  });
  await tick(500);
  expect(todos).toHaveBeenCalledTimes(1);
});

it("closes at once when leaving the foreground, reconnects with the same token and catches up once", async () => {
  await render(<Host />);
  await tick();
  await act(async () => appState("background"));
  expect(hubs[0].signal.aborted).toBe(true);
  expect(isLiveConnected()).toBe(false);
  await tick(20 * 60_000 - 19 * 60_000);
  expect(hubs).toHaveLength(1); // nothing reconnects or polls in the background
  expect(todos).not.toHaveBeenCalled();

  await act(async () => appState("active"));
  await tick(10_000);
  expect(hubs).toHaveLength(2);
  expect(api.getLiveToken).toHaveBeenCalledTimes(1);
  expect(todos).toHaveBeenCalledTimes(1);
});

it("does not connect when started in the background", async () => {
  Object.defineProperty(AppState, "currentState", { configurable: true, value: "background" });
  await render(<Host />);
  await tick(1000);
  expect(expoFetch).not.toHaveBeenCalled();
});

it("a burst of permission changes: one refresh, one profile read, one new token", async () => {
  await render(<Host />);
  await tick();
  await act(async () => {
    for (let i = 0; i < 5; i += 1) hubs[0].push(event({ event: "PermissionsChanged", resourceType: "permissions", resourceId: null, version: null, instanceId: null }));
  });
  await tick(1_999);
  expect(refreshSessionOutcome).not.toHaveBeenCalled();
  await tick(100);
  expect(refreshSessionOutcome).toHaveBeenCalledTimes(1);
  expect(mockAuth.refreshProfile).toHaveBeenCalledTimes(1);
  expect(api.getLiveToken).toHaveBeenCalledTimes(2);

  await act(async () => {
    hubs[1].push(event({ event: "PermissionsChanged", resourceType: "permissions", resourceId: null, version: null, instanceId: null }));
  });
  await tick(5_000);
  expect(refreshSessionOutcome).toHaveBeenCalledTimes(1); // at most one per 30 s
  await tick(30_000);
  expect(refreshSessionOutcome).toHaveBeenCalledTimes(2);
});

it("E12 only asks the API", async () => {
  await render(<Host />);
  await tick();
  await act(async () => hubs[0].push(event({ event: "UserDeactivated", resourceType: "account", resourceId: null, version: null, instanceId: null })));
  expect(api.me).toHaveBeenCalledTimes(1);
});

it("sign-out closes the stream; without a stream the safety poll runs every 5 minutes", async () => {
  const view = await render(<Host />);
  await tick();
  mockAuth = { ...mockAuth, user: null, isAuthenticated: false };
  await view.rerender(<Host />);
  await tick();
  expect(hubs[0].signal.aborted).toBe(true);
  await tick(10 * 60_000);
  expect(todos).not.toHaveBeenCalled();

  (expoFetch as jest.Mock).mockRejectedValue(new Error("down"));
  mockAuth = { ...mockAuth, user: { id: "u1", instanceId: "inst-1" }, isAuthenticated: true };
  await view.rerender(<Host />);
  await tick(5 * 60_000 + 1_000);
  expect(todos).toHaveBeenCalledTimes(1);
});
