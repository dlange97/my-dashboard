// L3-01 / L3-02 end to end: the real api.ts, AuthContext and offline store (only axios and native modules are fake).
import React from "react";
import { Text } from "react-native";
import { act, render, waitFor } from "@testing-library/react-native";
import axios, { AxiosError } from "axios";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { handleResponseError } from "../../api/api";
import { __resetSessionForTests } from "../../api/session";
import { AuthProvider, useAuth } from "../../context/AuthContext";
import { __setOfflineStoreForTests, createOfflineStore, type OfflineStore } from "../../checklists/sync/offlineStore";
import { nativeRandom } from "../../checklists/sync/ports";
import { buildFakeJwt } from "../helpers";
import { MemorySecretStore, MemorySqlDriver } from "./memoryDrivers";

const client = (axios.create as jest.Mock).mock.results[0].value as { get: jest.Mock; post: jest.Mock };
const secureStore = SecureStore as unknown as { __reset: () => void };
let auth: ReturnType<typeof useAuth> | null = null;
function Probe() {
  auth = useAuth();
  return <Text testID="probe">{`${auth.isReady ? "ready" : "loading"}|${auth.isAuthenticated ? "in" : "out"}|${auth.sessionNotice ?? "none"}`}</Text>;
}

let store: OfflineStore;

async function seed(exp?: number) {
  store.storage.openSession("user-a");
  await store.storage.putOperations({ userId: "user-a", instanceId: "inst-1" }, [
    { opId: "op-1", deviceId: "d", seq: 1, instanceId: "inst-1", type: "item.create", entityId: "e", payload: { text: "x" }, clientAt: "", userId: "user-a", attempts: 0, enqueuedAt: Date.now() },
  ]);
  store.storage.closeSession();
  await SecureStore.setItemAsync("dashboard_token", buildFakeJwt(exp ? { id: "user-a", exp } : { id: "user-a" }));
  await SecureStore.setItemAsync("dashboard_refresh_token", "refresh-1");
}

function httpError(status: number, url: string) {
  const error = new AxiosError("fail");
  Object.assign(error, { response: { status, data: {}, headers: {} }, config: { url, headers: {} } });
  return error;
}

function refreshAnswers(status: number) {
  client.post.mockImplementation((url: string) =>
    url === "/auth/token/refresh" ? Promise.reject(httpError(status, url)) : Promise.resolve({ data: null }),
  );
}

async function renderApp() {
  const utils = await render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(utils.getByTestId("probe").props.children).toMatch(/^ready/));
  return utils;
}

const flush = () => act(async () => new Promise<void>((r) => setTimeout(r, 0)));
const queued = async () => (await store.storage.listScopes()).map((s) => s.userId);

beforeEach(async () => {
  secureStore.__reset();
  __resetSessionForTests();
  await AsyncStorage.clear();
  client.get.mockReset().mockResolvedValue({ data: null });
  client.post.mockReset();
  store = createOfflineStore({ driver: new MemorySqlDriver(), secrets: new MemorySecretStore(), random: nativeRandom });
  __setOfflineStoreForTests(store);
  auth = null;
});

afterEach(() => __setOfflineStoreForTests(null));

it.each([400, 403, 404])("cold start, refresh answers %i: the queue and the tokens stay", async (status) => {
  await seed(1);
  refreshAnswers(status);
  const { getByTestId } = await renderApp();

  expect(getByTestId("probe").props.children).toBe("ready|in|none");
  expect(await queued()).toEqual(["user-a"]);
  expect(await SecureStore.getItemAsync("dashboard_refresh_token")).toBe("refresh-1");
});

it.each([400, 403, 404])("running app, refresh answers %i: no sign-out, the queue stays", async (status) => {
  await seed();
  refreshAnswers(status);
  const { getByTestId } = await renderApp();

  await act(async () => {
    await handleResponseError(httpError(401, "/dashboard/todos")).catch(() => {});
  });
  await flush();

  expect(getByTestId("probe").props.children).toBe("ready|in|none");
  expect(await queued()).toEqual(["user-a"]);
  expect(await SecureStore.getItemAsync("dashboard_refresh_token")).toBe("refresh-1");
});

it("running app, refresh answers 401: signed out and wiped", async () => {
  await seed();
  refreshAnswers(401);
  const { getByTestId } = await renderApp();

  await act(async () => {
    await handleResponseError(httpError(401, "/dashboard/todos")).catch(() => {});
  });

  await waitFor(() => expect(getByTestId("probe").props.children).toBe("ready|out|expired"));
  await waitFor(async () => expect(await queued()).toEqual([]));
  expect(await SecureStore.getItemAsync("dashboard_refresh_token")).toBeNull();
});

it("sign-out while a refresh is in flight: nothing comes back to SecureStore", async () => {
  await seed();
  let answer!: (value: unknown) => void;
  client.post.mockImplementation((url: string) =>
    url === "/auth/token/refresh" ? new Promise((r) => (answer = r)) : Promise.resolve({ data: null }),
  );
  const { getByTestId } = await renderApp();

  let pending!: Promise<unknown>;
  await act(async () => {
    pending = handleResponseError(httpError(401, "/dashboard/todos")).catch(() => {});
  });
  await flush();
  await act(async () => {
    await auth!.logout();
  });
  await act(async () => {
    answer({ data: { token: buildFakeJwt({ id: "user-a" }), refresh_token: "refresh-2" } });
    await pending;
  });

  expect(getByTestId("probe").props.children).toBe("ready|out|none");
  expect(await SecureStore.getItemAsync("dashboard_token")).toBeNull();
  expect(await SecureStore.getItemAsync("dashboard_refresh_token")).toBeNull();
});
