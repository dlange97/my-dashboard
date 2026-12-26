import type { LiveEnvelope } from "@mydashboard/sync-core";
import { planEnvelope } from "../../live/liveEvents";
import { __resetLiveBusForTests, invalidateLive, knownIn, peekLive, subscribeLive } from "../../live/liveBus";
import { createRefetchScheduler } from "../../live/liveScheduler";
import { LIVE } from "../../live/invalidate";

const envelope = (over: Partial<LiveEnvelope> = {}): LiveEnvelope => ({
  v: 1,
  eventId: "0190a000-0000-7000-8000-000000000001",
  event: "ResourceUpdated",
  resourceType: "todo",
  resourceId: "7",
  version: 3,
  instanceId: "inst-1",
  actorId: "u2",
  occurredAt: "2026-12-26T10:00:00Z",
  ...over,
});
const plan = (over: Partial<LiveEnvelope> = {}, { own = false } = {}) =>
  planEnvelope(envelope(over), { activeInstanceId: "inst-1", isOwn: () => own, peek: peekLive });

afterEach(() => __resetLiveBusForTests());

it("maps E1–E13 to refetches, session checks or nothing", () => {
  expect(plan()).toMatchObject({ kind: "invalidate", keys: [LIVE.todos], actor: { resourceId: "7", actorId: "u2" } });
  expect(plan({ event: "ResourceDeleted" })).toEqual({ kind: "invalidate", keys: [LIVE.todos] });
  expect(plan({ event: "ChecklistFeedAdvanced", resourceType: "checklist" })).toEqual({ kind: "invalidate", keys: [LIVE.checklists] });
  expect(plan({ event: "InboxChanged", resourceType: "inbox", unreadCount: 4 })).toEqual({ kind: "inbox", unreadCount: 4 });
  expect(plan({ event: "InstanceDirectoryChanged", resourceType: "access-requests" })).toMatchObject({ keys: [LIVE.users] });
  expect(plan({ event: "PermissionsChanged", instanceId: null })).toEqual({ kind: "permissions" });
  expect(plan({ event: "UserDeactivated", instanceId: null })).toEqual({ kind: "deactivated" });
  expect(plan({ instanceId: "inst-2" })).toEqual({ kind: "ignore", reason: "other_instance" });
  expect(plan({ event: "InstanceDirectoryChanged" })).toEqual({ kind: "ignore", reason: "unknown_event" });
});

it("skips only when every mounted screen already shows the version (also for our own echo)", () => {
  subscribeLive([LIVE.todos], () => {}, (id) => knownIn([{ id: 7, version: 3 }], id));
  expect(plan({}, { own: true })).toEqual({ kind: "ignore", reason: "known_version" });
  // a second screen (the dashboard) still holds the old state: the echo refreshes it, without an actor
  subscribeLive([LIVE.todos], () => {}, (id) => knownIn([{ id: 7, version: 2 }], id));
  expect(plan({}, { own: true })).toEqual({ kind: "invalidate", keys: [LIVE.todos] });
});

it("our own delete is not refetched when no screen has the item any more", () => {
  subscribeLive([LIVE.todos], () => {}, (id) => knownIn([], id));
  expect(plan({ event: "ResourceDeleted" }, { own: true })).toEqual({ kind: "ignore", reason: "own" });
  expect(plan({ event: "ResourceDeleted" })).toMatchObject({ kind: "invalidate" });
});

describe("scheduler (AC-10, AC-15)", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("ten events in a second: one refetch, then at most one more 2 s later", () => {
    const list = jest.fn();
    subscribeLive([LIVE.shoppingLists, "shopping.list:1"], list);
    const scheduler = createRefetchScheduler({ invalidate: invalidateLive });
    for (let i = 0; i < 5; i += 1) scheduler.schedule([LIVE.shoppingLists, "shopping.list:1"]);
    jest.advanceTimersByTime(500);
    expect(list).toHaveBeenCalledTimes(1); // two keys, one listener, one call
    for (let i = 0; i < 5; i += 1) {
      scheduler.schedule([LIVE.shoppingLists]);
      jest.advanceTimersByTime(100);
    }
    expect(list).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1500);
    expect(list).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(10_000);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("waits out a 429 pause of the API", () => {
    const run = jest.fn();
    const until = Date.now() + 30_000;
    createRefetchScheduler({ invalidate: run, pausedUntil: () => until }).schedule(["todos"]);
    jest.advanceTimersByTime(29_000);
    expect(run).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1_100);
    expect(run).toHaveBeenCalledWith(["todos"]);
  });
});
