import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render } from "@testing-library/react";
import {
  InboxProvider,
  INBOX_LIVE_MIN_INTERVAL_MS,
  INBOX_POLL_INTERVAL_MS,
} from "../context/InboxContext";
import { clearLiveState, emitLive, setLiveConnected } from "../live/liveStore";

const getInbox = vi.hoisted(() => vi.fn());
const authState = vi.hoisted(() => ({
  isAuthenticated: true,
  user: { instanceId: "inst-1" },
}));

vi.mock("../api/api", () => ({
  default: { getInboxNotifications: getInbox },
}));

vi.mock("../context/AuthContext", () => ({
  useAuth: () => authState,
}));

function setHidden(hidden) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

async function advance(ms) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("InboxProvider polling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getInbox.mockReset();
    getInbox.mockResolvedValue({ items: [], unreadCount: 0 });
    authState.isAuthenticated = true;
    authState.user = { instanceId: "inst-1" };
    setHidden(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    setHidden(false);
  });

  it("polls while the tab is visible and pauses while it is hidden", async () => {
    render(<InboxProvider>{null}</InboxProvider>);
    await advance(0);
    expect(getInbox).toHaveBeenCalledTimes(1);

    await advance(INBOX_POLL_INTERVAL_MS);
    expect(getInbox).toHaveBeenCalledTimes(2);

    act(() => setHidden(true));
    await advance(INBOX_POLL_INTERVAL_MS * 3);
    expect(getInbox).toHaveBeenCalledTimes(2);

    // Becoming visible fetches immediately and resumes the interval.
    act(() => setHidden(false));
    await advance(0);
    expect(getInbox).toHaveBeenCalledTimes(3);
    await advance(INBOX_POLL_INTERVAL_MS);
    expect(getInbox).toHaveBeenCalledTimes(4);
  });

  it("stops polling after a 401", async () => {
    getInbox.mockRejectedValue(
      Object.assign(new Error("Unauthorized"), { status: 401 }),
    );
    render(<InboxProvider>{null}</InboxProvider>);
    await advance(0);
    expect(getInbox).toHaveBeenCalledTimes(1);

    await advance(INBOX_POLL_INTERVAL_MS * 3);
    expect(getInbox).toHaveBeenCalledTimes(1);
  });

  it("does not poll when signed out", async () => {
    authState.isAuthenticated = false;
    authState.user = null;
    render(<InboxProvider>{null}</InboxProvider>);
    await advance(INBOX_POLL_INTERVAL_MS * 2);
    expect(getInbox).not.toHaveBeenCalled();
  });
});

describe("InboxProvider with a live stream (L2W-03, SR-L45)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getInbox.mockReset();
    getInbox.mockResolvedValue({ items: [], unreadCount: 0 });
    authState.isAuthenticated = true;
    authState.user = { instanceId: "inst-1" };
    setHidden(false);
    setLiveConnected(true);
  });

  afterEach(() => {
    setLiveConnected(false);
    clearLiveState();
    vi.useRealTimers();
    setHidden(false);
  });

  it("10 E8 in 3 s end in one reload; the last change still comes in a trailing reload", async () => {
    render(<InboxProvider>{null}</InboxProvider>);
    await advance(0);
    expect(getInbox).toHaveBeenCalledTimes(1); // the stream took over: one reload
    await advance(INBOX_LIVE_MIN_INTERVAL_MS);
    getInbox.mockClear();

    for (let i = 0; i < 10; i += 1) {
      act(() => emitLive("inbox", { unreadCount: i }));
      await advance(300);
    }
    expect(getInbox).toHaveBeenCalledTimes(1);

    // the changes after that reload wait for the 5 s floor (reload at +0.5 s, trailing one at +5.5 s)
    await advance(2_000);
    expect(getInbox).toHaveBeenCalledTimes(1);
    await advance(600);
    expect(getInbox).toHaveBeenCalledTimes(2); // trailing: the last change is not lost
  });
});
