// L3: the token client of the phone. The hub token stays in memory and in the Authorization header only.
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));
jest.mock("../../api/api", () => ({
  __esModule: true,
  default: { getLiveToken: jest.fn() },
  apiBaseUrl: () => "https://api.example.com",
}));
jest.mock("../../api/session", () => ({ getSession: jest.fn(() => ({ refreshToken: "r" })) }));

import { fetch as expoFetch } from "expo/fetch";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import api from "../../api/api";
import { getSession } from "../../api/session";
import { createLiveConnection, issueLiveToken, localExpiry, resolveHubUrl } from "../../live/liveClient";

const TOKEN = "aaa.bbb.ccc";
const getLiveToken = api.getLiveToken as jest.Mock;
const answer = () => ({ hubUrl: "/.well-known/mercure", expiresAt: new Date(Date.now() + 600_000).toISOString(), topics: ["/u/u1"], token: TOKEN });

beforeEach(() => {
  jest.clearAllMocks();
  getLiveToken.mockResolvedValue(answer());
});

it("accepts only the hub under the API origin", () => {
  expect(resolveHubUrl("/.well-known/mercure", "https://api.example.com/api")).toBe("https://api.example.com/api/.well-known/mercure");
  expect(resolveHubUrl("https://api.example.com/.well-known/mercure", "https://api.example.com")).toBe("https://api.example.com/.well-known/mercure");
  for (const bad of ["https://evil.example/.well-known/mercure", "https://api.example.com.evil.com/.well-known/mercure", "//evil/.well-known/mercure", "/.well-known/mercure?authorization=x", "", 7]) {
    expect(resolveHubUrl(bad, "https://api.example.com")).toBeNull();
  }
});

it("never trusts an expiry longer than a fresh token", () => {
  expect(localExpiry(new Date(3_600_000).toISOString(), 0)).toBe(600_000);
  expect(localExpiry("garbage", 0)).toBe(600_000);
});

it("opens the stream with the token in the header only, redirects refused, nothing stored", async () => {
  (expoFetch as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const set = jest.spyOn(SecureStore, "setItemAsync");
  const connection = createLiveConnection({ onEnvelope: jest.fn() });
  connection.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const [url, init] = (expoFetch as jest.Mock).mock.calls[0];
  expect(url).toBe("https://api.example.com/.well-known/mercure?match=%2Fu%2Fu1");
  expect(url).not.toContain(TOKEN);
  expect(init).toMatchObject({ redirect: "error", credentials: "omit", method: "GET" });
  expect(init.headers).toEqual({ Accept: "text/event-stream", Authorization: `Bearer ${TOKEN}` });
  expect(set).not.toHaveBeenCalled();
  expect(await AsyncStorage.getAllKeys()).toEqual([]);
  connection.stop();
  expect(init.signal.aborted).toBe(true);
});

it("a pause keeps the token for the return; a sign-out forgets it", async () => {
  (expoFetch as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const connection = createLiveConnection({ onEnvelope: jest.fn() });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  connection.start();
  await tick();
  connection.stop({ keepToken: true });
  connection.start();
  await tick();
  expect(getLiveToken).toHaveBeenCalledTimes(1);
  connection.stop();
  connection.start();
  await tick();
  expect(getLiveToken).toHaveBeenCalledTimes(2);
  connection.stop();
});

it("rejects a malformed answer and carries nothing of it in the error", async () => {
  getLiveToken.mockResolvedValue({ ...answer(), token: "a\r\nX-Evil: 1" });
  await expect(issueLiveToken()).rejects.toMatchObject({ status: 0, message: "live token unavailable" });
});

it("a 401 ends the connection only when the session is really gone", async () => {
  getLiveToken.mockRejectedValue({ status: 401 });
  await expect(issueLiveToken()).rejects.toMatchObject({ status: 0 }); // refresh could not run: retry later
  (getSession as jest.Mock).mockReturnValueOnce({ refreshToken: null });
  await expect(issueLiveToken()).rejects.toMatchObject({ status: 401 });
  getLiveToken.mockRejectedValue({ status: 429, retryAfter: 30 });
  await expect(issueLiveToken()).rejects.toMatchObject({ status: 429, retryAfter: 30 });
});
