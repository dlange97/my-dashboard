// N-1: a desktop start offline with a session kept by the platform (refresh token in the OS credential store)
// keeps the stored profile instead of showing the login screen. Web behaviour is unchanged.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "../api/api";

const offline = vi.hoisted(() => ({
  onSignedIn: vi.fn(async () => ({})),
  onSessionEnded: vi.fn(async () => ({})),
  onLogout: vi.fn(async () => ({})),
  dropMemory: vi.fn(async () => ({})),
  onInstanceForbidden: vi.fn(async () => ({})),
  completePendingWipe: vi.fn(async () => ({})),
  noteSession: vi.fn(),
}));
const apiMock = vi.hoisted(() => ({
  me: vi.fn(),
  logout: vi.fn(async () => null),
  getMyInstances: vi.fn(async () => [{ id: "inst-1" }]),
  resolveInstanceBySubdomain: vi.fn(async () => null),
}));
const platform = vi.hoisted(() => ({ hasStoredSession: vi.fn(async () => false) }));

vi.mock("../offline/offlineData", () => ({ offlineData: () => offline }));
vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("./index.js", async (importOriginal) => ({ ...(await importOriginal()), hasStoredSession: platform.hasStoredSession }));

const { AuthProvider, useAuth } = await import("../context/AuthContext");

const profile = { id: "user-a", email: "a@x.pl", firstName: "A", lastName: "X", roles: ["ROLE_USER"], permissions: [] };
const networkError = () => new ApiError({ status: 0, code: "network_error", message: "Network error." });

function Probe() {
  const { user, isReady } = useAuth();
  return <span data-testid="state">{isReady ? (user?.id ?? "none") : "loading"}</span>;
}

const start = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );

describe("cold start offline (N-1)", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    localStorage.setItem("dashboard_user", JSON.stringify(profile));
    localStorage.setItem("dashboard_instance_id", "inst-1");
  });

  it("desktop with a stored session: the profile stays, no login screen", async () => {
    platform.hasStoredSession.mockResolvedValue(true);
    apiMock.me.mockRejectedValue(networkError());

    start();

    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("user-a"));
    expect(localStorage.getItem("dashboard_user")).not.toBeNull();
    expect(offline.onSignedIn).toHaveBeenCalledWith("user-a");
    // I-5: the check is bound to the stored profile (Rust compares the user id kept with the token).
    expect(platform.hasStoredSession).toHaveBeenCalledWith("user-a");
  });

  it("no stored session (web, or desktop without a token): signed out as before", async () => {
    platform.hasStoredSession.mockResolvedValue(false);
    apiMock.me.mockRejectedValue(networkError());

    start();

    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("none"));
    expect(localStorage.getItem("dashboard_user")).toBeNull();
  });

  it("a session error (not a network error) signs out even with a stored session", async () => {
    platform.hasStoredSession.mockResolvedValue(true);
    apiMock.me.mockRejectedValue(new ApiError({ status: 401, code: null, message: "Unauthorized" }));

    start();

    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("none"));
    expect(localStorage.getItem("dashboard_user")).toBeNull();
    expect(platform.hasStoredSession).not.toHaveBeenCalled();
  });

  it("web: hasStoredSession() is false outside the desktop build", async () => {
    const actual = await vi.importActual("./index.js");
    expect(actual.IS_DESKTOP).toBe(false);
    await expect(actual.hasStoredSession()).resolves.toBe(false);
  });
});
