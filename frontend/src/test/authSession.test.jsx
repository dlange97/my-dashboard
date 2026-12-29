import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider, useAuth } from "../context/AuthContext";

const listeners = vi.hoisted(() => new Set());
const apiMock = vi.hoisted(() => ({
  me: vi.fn(),
  getMyInstances: vi.fn(),
  logout: vi.fn(),
  resolveInstanceBySubdomain: vi.fn(),
}));

const events = vi.hoisted(() => ({ refreshed: new Set(), instanceLost: new Set() }));

function subscribe(set) {
  return (listener) => {
    set.add(listener);
    return () => set.delete(listener);
  };
}

vi.mock("../api/api", () => ({
  default: apiMock,
  onSessionExpired: subscribe(listeners),
  onSessionRefreshed: subscribe(events.refreshed),
  onInstanceAccessLost: subscribe(events.instanceLost),
}));

const profile = {
  id: "u-1",
  email: "a@b.pl",
  firstName: "A",
  lastName: "B",
  roles: ["ROLE_USER"],
  status: "active",
  language: "pl",
  dashboardLayout: null,
  permissions: ["todos.view"],
};

function Probe() {
  const { isAuthenticated, isReady, sessionNotice, user, login, needsInstanceSelection } = useAuth();
  return (
    <div>
      <span data-testid="ready">{isReady ? "ready" : "loading"}</span>
      <span data-testid="auth">{isAuthenticated ? "yes" : "no"}</span>
      <span data-testid="notice">{sessionNotice ?? "none"}</span>
      <span data-testid="instance">{user?.instanceId ?? "none"}</span>
      <span data-testid="permissions">{(user?.permissions ?? []).join(",")}</span>
      <span data-testid="needs-instance">{needsInstanceSelection ? "yes" : "no"}</span>
      <button type="button" onClick={() => login({ user: profile, instances: [{ id: "inst-1" }, { id: "inst-2" }] })}>
        login-web
      </button>
      <button type="button" onClick={() => login({ token: "ignored" })}>
        login
      </button>
    </div>
  );
}

function renderProvider() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
}

describe("AuthProvider session handling", () => {
  beforeEach(() => {
    localStorage.clear();
    listeners.clear();
    events.refreshed.clear();
    events.instanceLost.clear();
    Object.values(apiMock).forEach((fn) => fn.mockReset());
    apiMock.logout.mockResolvedValue(null);
    apiMock.getMyInstances.mockResolvedValue([{ id: "inst-1" }]);
  });

  it("clears the stored user and sets the expired notice when the session expires", async () => {
    localStorage.setItem(
      "dashboard_user",
      JSON.stringify({ ...profile, instanceId: "inst-1" }),
    );
    localStorage.setItem("dashboard_instance_id", "inst-1");
    apiMock.me.mockResolvedValue({ user: profile });

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("ready")).toHaveTextContent("ready"),
    );
    expect(screen.getByTestId("auth")).toHaveTextContent("yes");

    act(() => listeners.forEach((listener) => listener()));

    expect(screen.getByTestId("auth")).toHaveTextContent("no");
    expect(screen.getByTestId("notice")).toHaveTextContent("expired");
    expect(localStorage.getItem("dashboard_user")).toBeNull();
  });

  it("ignores session expiry when nobody is signed in", async () => {
    apiMock.me.mockRejectedValue(Object.assign(new Error("x"), { status: 401 }));

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("ready")).toHaveTextContent("ready"),
    );
    act(() => listeners.forEach((listener) => listener()));

    expect(screen.getByTestId("notice")).toHaveTextContent("none");
  });

  it("loads the profile from /auth/me when the login response has no user", async () => {
    apiMock.me
      .mockRejectedValueOnce(Object.assign(new Error("x"), { status: 401 }))
      .mockResolvedValueOnce({ user: profile });

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("ready")).toHaveTextContent("ready"),
    );

    await userEvent.click(screen.getByRole("button", { name: "login" }));

    await waitFor(() =>
      expect(screen.getByTestId("auth")).toHaveTextContent("yes"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("instance")).toHaveTextContent("inst-1"),
    );
    expect(apiMock.me).toHaveBeenCalledTimes(2);
    const stored = JSON.parse(localStorage.getItem("dashboard_user"));
    expect(stored.email).toBe("a@b.pl");
    expect(JSON.stringify(stored)).not.toContain("ignored");
  });

  async function signedIn() {
    localStorage.setItem("dashboard_user", JSON.stringify({ ...profile, instanceId: "inst-1" }));
    localStorage.setItem("dashboard_instance_id", "inst-1");
    apiMock.me.mockResolvedValue({ user: profile });
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("ready")).toHaveTextContent("ready"));
  }

  it("updates the profile from the refresh response and keeps the instance (K1)", async () => {
    await signedIn();
    act(() => events.refreshed.forEach((listener) => listener({ ...profile, permissions: ["todos.view", "notes.view"] })));
    expect(screen.getByTestId("permissions")).toHaveTextContent("todos.view,notes.view");
    expect(screen.getByTestId("instance")).toHaveTextContent("inst-1");
  });

  it("uses `instances` from the web login response without another request (K4)", async () => {
    apiMock.me.mockRejectedValueOnce(Object.assign(new Error("x"), { status: 401 }));
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("ready")).toHaveTextContent("ready"));

    await userEvent.click(screen.getByRole("button", { name: "login-web" }));
    await waitFor(() => expect(screen.getByTestId("needs-instance")).toHaveTextContent("yes"));
    expect(apiMock.getMyInstances).not.toHaveBeenCalled();
  });

  it("drops the instance and asks for another one after a 403 instance-access error (K4)", async () => {
    await signedIn();
    apiMock.me.mockResolvedValue({ user: { ...profile, permissions: ["todos.view"] } });

    await act(async () => {
      events.instanceLost.forEach((listener) => listener());
    });

    await waitFor(() => expect(screen.getByTestId("needs-instance")).toHaveTextContent("yes"));
    expect(screen.getByTestId("instance")).toHaveTextContent("none");
    expect(screen.getByTestId("notice")).toHaveTextContent("instance_access");
    expect(screen.getByTestId("auth")).toHaveTextContent("yes");
    expect(localStorage.getItem("dashboard_instance_id")).toBeNull();
  });
});
