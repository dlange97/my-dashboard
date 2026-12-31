// L0M-01 (regression of the security review's PoC-I1): the inbox provider lives above the navigator; an
// answer asked by user A must never show up after sign-out, in B's session or in another instance.
import React from "react";
import { act, render } from "@testing-library/react-native";
import { AppState, Text } from "react-native";

Object.defineProperty(AppState, "currentState", { configurable: true, value: "active" });

let mockAuth: { isAuthenticated: boolean; user: { id: string; instanceId: string | null } | null } = {
  isAuthenticated: true,
  user: { id: "user-a", instanceId: "inst-1" },
};
jest.mock("../context/AuthContext", () => ({ useAuth: () => mockAuth }));
const mockPending: Array<(v: unknown) => void> = [];
jest.mock("../api/api", () => ({
  __esModule: true,
  default: { getInboxNotifications: jest.fn(() => new Promise((resolve) => mockPending.push(resolve))) },
}));

import { InboxProvider, useInbox } from "../context/InboxContext";

function Probe() {
  const { items, unreadCount } = useInbox();
  return <Text testID="probe">{`${items.map((i) => i.title).join(",")}|${unreadCount}`}</Text>;
}

const answer = (title: string) => ({ items: [{ id: `n-${title}`, title }], unreadCount: 1 });

async function mount() {
  const view = await render(
    <InboxProvider>
      <Probe />
    </InboxProvider>,
  );
  const rerender = () =>
    view.rerender(
      <InboxProvider>
        <Probe />
      </InboxProvider>,
    );
  const shown = () => view.getByTestId("probe").props.children as string;
  return { rerender, shown };
}

beforeEach(() => {
  mockPending.length = 0;
  mockAuth = { isAuthenticated: true, user: { id: "user-a", instanceId: "inst-1" } };
});

it("PoC-I1: A's late answer after sign-out is dropped, also once B is signed in", async () => {
  const { rerender, shown } = await mount();
  await act(async () => {});
  expect(mockPending).toHaveLength(1); // A's poll in flight

  mockAuth = { isAuthenticated: false, user: null };
  await rerender();
  await act(async () => {
    mockPending[0](answer("A-private-title"));
  });
  expect(shown()).toBe("|0");

  mockAuth = { isAuthenticated: true, user: { id: "user-b", instanceId: "inst-1" } };
  await rerender();
  await act(async () => {});
  expect(shown()).toBe("|0"); // B's poll still in flight: nothing of A
});

it("A's slow answer arriving after B's answer does not replace B's inbox", async () => {
  const { rerender, shown } = await mount();
  await act(async () => {});
  mockAuth = { isAuthenticated: true, user: { id: "user-b", instanceId: "inst-1" } };
  await rerender();
  await act(async () => {});
  expect(mockPending).toHaveLength(2);
  await act(async () => {
    mockPending[1](answer("B-title"));
  });
  await act(async () => {
    mockPending[0](answer("A-private-title"));
  });
  expect(shown()).toBe("B-title|1");
});

it("an instance change starts empty and drops the old instance's answer in flight", async () => {
  const { rerender, shown } = await mount();
  await act(async () => {});
  mockAuth = { isAuthenticated: true, user: { id: "user-a", instanceId: "inst-2" } };
  await rerender();
  await act(async () => {});
  await act(async () => {
    mockPending[0](answer("inst-1-title"));
  });
  expect(shown()).toBe("|0");
  await act(async () => {
    mockPending[1](answer("inst-2-title"));
  });
  expect(shown()).toBe("inst-2-title|1");
});
