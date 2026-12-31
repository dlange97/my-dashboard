// C-mobile: AuthContext drives the offline store: other users' data goes before the first render, every
// sign-out and every forced logout wipes (token client, SR-C35 / SR-C36).
import React from "react";
import { Text } from "react-native";
import { act, render, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { AuthProvider, SESSION_NOTICE_OFFLINE_STORAGE, SignInBlockedError, useAuth } from "../../context/AuthContext";
import { __resetSessionForTests, getSession } from "../../api/session";
import { __setOfflineStoreForTests, createOfflineStore, type OfflineStore } from "../../checklists/sync/offlineStore";
import { nativeRandom } from "../../checklists/sync/ports";
import type { QueuedOperation } from "@mydashboard/sync-core";
import { buildFakeJwt } from "../helpers";
import { MemorySecretStore, MemorySqlDriver } from "./memoryDrivers";

let mockExpired: (() => void) | null = null;
jest.mock("../../api/api", () => ({
  __esModule: true,
  default: {
    me: jest.fn().mockResolvedValue(null),
    logout: jest.fn().mockResolvedValue(null),
    getMyInstances: jest.fn().mockResolvedValue([]),
  },
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue("rejected"),
  setOnSessionExpired: jest.fn((cb: (() => void) | null) => {
    mockExpired = cb;
  }),
  setOnInstanceInvalid: jest.fn(),
}));

const secureStore = SecureStore as unknown as { __reset: () => void };
let auth: ReturnType<typeof useAuth> | null = null;
function Probe() {
  auth = useAuth();
  return <Text testID="probe">{`${auth.isReady ? "ready" : "loading"}|${auth.isAuthenticated ? "in" : "out"}`}</Text>;
}

let store: OfflineStore;
let driver: MemorySqlDriver;

async function seedUser(userId: string) {
  store.storage.openSession(userId);
  await store.storage.putOperations({ userId, instanceId: "inst-1" }, [
    { opId: `op-${userId}`, deviceId: "d", seq: 1, instanceId: "inst-1", type: "item.create", entityId: "e", payload: { text: "x" }, clientAt: "", userId, attempts: 0, enqueuedAt: Date.now() },
  ]);
  store.storage.closeSession();
}

async function renderProvider() {
  const utils = await render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(utils.getByTestId("probe").props.children).toMatch(/^ready/));
  return utils;
}

beforeEach(async () => {
  secureStore.__reset();
  __resetSessionForTests();
  await AsyncStorage.clear();
  driver = new MemorySqlDriver();
  store = createOfflineStore({ driver, secrets: new MemorySecretStore(), random: nativeRandom });
  __setOfflineStoreForTests(store);
  auth = null;
});

afterEach(() => __setOfflineStoreForTests(null));

it("no session at start: everything offline is wiped", async () => {
  await seedUser("user-a");
  await renderProvider();
  expect(await store.storage.listScopes()).toEqual([]);
  expect(driver.files.size).toBe(0);
});

it("stored session of user B: user A's data goes before the app renders, B's stays", async () => {
  await seedUser("user-a");
  await seedUser("user-b");
  await SecureStore.setItemAsync("dashboard_token", buildFakeJwt({ id: "user-b" }));
  await renderProvider();
  expect((await store.storage.listScopes()).map((s) => s.userId)).toEqual(["user-b"]);
  expect(store.storage.sessionUserId).toBe("user-b");
});

it("login of another user wipes the previous user; sign-out wipes everything", async () => {
  await seedUser("user-a");
  await renderProvider();
  await seedUser("user-a"); // data appeared again (e.g. written before this provider started)
  await act(async () => {
    await auth?.login({ token: buildFakeJwt({ id: "user-b", instances: ["inst-1"] }), refresh_token: "r", user: { id: "user-b", email: "b@x" } });
  });
  expect(await store.storage.listScopes()).toEqual([]);
  expect(store.storage.sessionUserId).toBe("user-b");
  await seedUser("user-b");
  await act(async () => {
    await auth?.logout();
  });
  expect(await store.storage.listScopes()).toEqual([]);
  expect(store.storage.sessionUserId).toBeNull();
});

it("forced logout (refresh refused) wipes everything", async () => {
  await SecureStore.setItemAsync("dashboard_token", buildFakeJwt({ id: "user-a" }));
  await renderProvider();
  await seedUser("user-a");
  await act(async () => {
    mockExpired?.();
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(await store.storage.listScopes()).toEqual([]);
  expect(driver.files.size).toBe(0);
});

const opOf = (userId: string): QueuedOperation => ({ opId: `op2-${userId}`, deviceId: "d", seq: 2, instanceId: "inst-1", type: "item.create", entityId: "e", payload: { text: "x" }, clientAt: "", userId, attempts: 0, enqueuedAt: Date.now() }) as QueuedOperation;

describe("security review fixes (C-mobile-fix)", () => {
  it("CM-02: a sign-in right after a forced logout keeps its session and its data (store epochs)", async () => {
    await seedUser("user-a");
    store.storage.openSession("user-a");
    const ended = store.onSessionEnded(); // the forced logout's wipe is still running
    const signedIn = store.onSignedIn("user-b", null);
    await Promise.all([ended, signedIn]);
    expect(store.storage.sessionUserId).toBe("user-b");
    await store.storage.putOperations({ userId: "user-b", instanceId: "inst-1" }, [opOf("user-b")]);
    expect((await store.storage.listScopes()).map((s) => s.userId)).toEqual(["user-b"]);
    expect(await store.storage.loadOperations({ userId: "user-b", instanceId: "inst-1" })).toHaveLength(1);
  });

  it("CM-02: a late step of the forced logout does not delete the tokens of the next sign-in", async () => {
    await SecureStore.setItemAsync("dashboard_token", buildFakeJwt({ id: "user-a" }));
    await renderProvider();
    await seedUser("user-a");
    const tokenB = buildFakeJwt({ id: "user-b", instances: ["inst-1"] });
    await act(async () => {
      mockExpired?.();
      // no wait: the user signs in again at once
      await auth?.login({ token: tokenB, refresh_token: "r", user: { id: "user-b", email: "b@x" } });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(auth?.isAuthenticated).toBe(true);
    expect(getSession().accessToken).toBe(tokenB);
    expect(await SecureStore.getItemAsync("dashboard_token")).toBe(tokenB);
    expect(store.storage.sessionUserId).toBe("user-b");
    expect((await store.storage.listScopes()).filter((s) => s.userId === "user-a")).toEqual([]);
  });

  it("CM-03: login fails closed when the previous user's data cannot be wiped", async () => {
    await renderProvider();
    jest.spyOn(store.storage, "wipeOtherUsers").mockRejectedValueOnce(new Error("keystore"));
    let error: unknown = null;
    await act(async () => {
      try {
        await auth?.login({ token: buildFakeJwt({ id: "user-b", instances: ["inst-1"] }), refresh_token: "r", user: { id: "user-b", email: "b@x" } });
      } catch (e) {
        error = e;
      }
    });
    expect(error).toBeInstanceOf(SignInBlockedError);
    expect(auth?.isAuthenticated).toBe(false);
    expect(getSession().accessToken).toBeNull();
    expect(store.storage.sessionUserId).toBeNull();
  });

  it("CM-03: at start a failed wipe of other users opens no session and says why", async () => {
    await SecureStore.setItemAsync("dashboard_token", buildFakeJwt({ id: "user-b" }));
    const wipe = jest.spyOn(store.storage, "wipeOtherUsers").mockRejectedValueOnce(new Error("keystore"));
    await renderProvider();
    expect(wipe).toHaveBeenCalled();
    expect(auth?.isAuthenticated).toBe(false);
    expect(auth?.sessionNotice).toBe(SESSION_NOTICE_OFFLINE_STORAGE);
    expect(store.storage.sessionUserId).toBeNull();
  });

  it("CM-03: at start the token decides the user; a cached profile of someone else is dropped", async () => {
    await SecureStore.setItemAsync("dashboard_token", buildFakeJwt({ id: "user-b" }));
    await AsyncStorage.setItem("dashboard_user", JSON.stringify({ id: "user-a", email: "a@x", permissions: [] }));
    await renderProvider();
    expect(auth?.isAuthenticated).toBe(true);
    expect(auth?.user).toBeNull();
    expect(await AsyncStorage.getItem("dashboard_user")).toBeNull();
    expect(store.storage.sessionUserId).toBe("user-b");
  });
});
