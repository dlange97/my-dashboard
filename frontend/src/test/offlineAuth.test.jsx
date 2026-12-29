import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// AuthContext wiring (the API side of the refresh code is tested in apiSession.test.js).
const offline = vi.hoisted(() => ({
  onSignedIn: vi.fn(async () => ({})),
  onSessionEnded: vi.fn(async () => ({})),
  onLogout: vi.fn(async () => ({})),
  dropMemory: vi.fn(async () => ({})),
  onInstanceForbidden: vi.fn(async () => ({})),
  completePendingWipe: vi.fn(async () => ({})),
  noteSession: vi.fn(),
}));
const hooks = vi.hoisted(() => ({ expired: null, instance: null, refreshed: null }));
const apiMock = vi.hoisted(() => ({
  me: vi.fn(),
  logout: vi.fn(async () => null),
  getMyInstances: vi.fn(async () => [{ id: "inst-1" }]),
  resolveInstanceBySubdomain: vi.fn(),
}));

vi.mock("../offline/offlineData", async (importOriginal) => ({ ...(await importOriginal()), offlineData: () => offline }));
vi.mock("../api/api", async (importOriginal) => ({
  ...(await importOriginal()),
  default: apiMock,
  onSessionExpired: (fn) => {
    hooks.expired = fn;
    return () => {};
  },
  onSessionRefreshed: (fn) => {
    hooks.refreshed = fn;
    return () => {};
  },
  onInstanceAccessLost: (fn) => {
    hooks.instance = fn;
    return () => {};
  },
}));

const { AuthProvider, useAuth } = await import("../context/AuthContext");

const profile = { id: "user-b", email: "b@x.pl", firstName: "B", lastName: "X", roles: ["ROLE_USER"], permissions: [] };

function Probe() {
  const { user, login, logout } = useAuth();
  return (
    <div>
      <span data-testid="user">{user?.id ?? "none"}</span>
      <button type="button" onClick={() => login({ user: profile, instanceId: "inst-1" })}>
        sign-in
      </button>
      <button type="button" onClick={logout}>
        sign-out
      </button>
    </div>
  );
}

describe("AuthContext -> offline data (SR-C35, C36)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("sign-in: other users' data is wiped BEFORE the new user is rendered", async () => {
    apiMock.me.mockRejectedValue(new Error("no session"));
    let renderedWhenWiped = null;
    offline.onSignedIn.mockImplementation(async () => {
      renderedWhenWiped = screen.getByTestId("user").textContent;
      return {};
    });
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "sign-in" }));
    await waitFor(() => expect(screen.getByTestId("user")).toHaveTextContent("user-b"));
    expect(offline.onSignedIn).toHaveBeenCalledWith("user-b");
    expect(renderedWhenWiped).toBe("none");
  });

  it("explicit sign-out wipes all offline data", async () => {
    localStorage.setItem("dashboard_user", JSON.stringify({ ...profile, instanceId: "inst-1" }));
    localStorage.setItem("dashboard_instance_id", "inst-1");
    apiMock.me.mockResolvedValue({ user: profile });
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(offline.onSignedIn).toHaveBeenCalled());
    await userEvent.setup().click(screen.getByRole("button", { name: "sign-out" }));
    await waitFor(() => expect(offline.onLogout).toHaveBeenCalled());
  });

  it("forced logout passes the user and the refresh code to the policy", async () => {
    localStorage.setItem("dashboard_user", JSON.stringify({ ...profile, instanceId: "inst-1" }));
    localStorage.setItem("dashboard_instance_id", "inst-1");
    apiMock.me.mockResolvedValue({ user: profile });
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(hooks.expired).toBeTypeOf("function"));
    hooks.expired({ code: "refresh_revoked" });
    await waitFor(() => expect(offline.onSessionEnded).toHaveBeenCalledWith("user-b", "refresh_revoked"));
  });

  it("403 instance_access_denied wipes that instance; instance_required does not", async () => {
    localStorage.setItem("dashboard_user", JSON.stringify({ ...profile, instanceId: "inst-1" }));
    localStorage.setItem("dashboard_instance_id", "inst-1");
    apiMock.me.mockResolvedValue({ user: profile });
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(hooks.instance).toBeTypeOf("function"));
    await hooks.instance({ status: 400, code: "instance_required" });
    expect(offline.onInstanceForbidden).not.toHaveBeenCalled();
    localStorage.setItem("dashboard_instance_id", "inst-1");
    await hooks.instance({ status: 403, code: "instance_access_denied" });
    await waitFor(() => expect(offline.onInstanceForbidden).toHaveBeenCalledWith("user-b", "inst-1"));
  });
});

// F7a-fix (security review 2026-12-24).
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function Probe2() {
  const { user, login, logout, refreshProfile } = useAuth();
  return (
    <div>
      <span data-testid="user">{user?.id ?? "none"}</span>
      <button type="button" onClick={() => login({ user: profile, instanceId: "inst-1", refreshExpiresAt: "2027-01-20T10:00:00Z" })}>
        sign-in
      </button>
      <button type="button" onClick={logout}>
        sign-out
      </button>
      <button type="button" onClick={() => refreshProfile()}>
        refresh-profile
      </button>
    </div>
  );
}

describe("F7a-fix: AuthContext and the offline layer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  async function signedInWithStoredProfile() {
    localStorage.setItem("dashboard_user", JSON.stringify({ ...profile, instanceId: "inst-1" }));
    localStorage.setItem("dashboard_instance_id", "inst-1");
    apiMock.me.mockResolvedValue({ user: profile });
    render(
      <AuthProvider>
        <Probe2 />
      </AuthProvider>,
    );
    await waitFor(() => expect(offline.onSignedIn).toHaveBeenCalled());
  }

  it("S04: refreshProfile answered after sign-out does not write the profile back", async () => {
    await signedInWithStoredProfile();
    const me = deferred();
    apiMock.me.mockReturnValueOnce(me.promise);
    fireEvent.click(screen.getByRole("button", { name: "refresh-profile" }));
    fireEvent.click(screen.getByRole("button", { name: "sign-out" }));
    await act(async () => {
      me.resolve({ user: profile });
      await me.promise;
    });
    expect(screen.getByTestId("user")).toHaveTextContent("none");
    expect(localStorage.getItem("dashboard_user")).toBeNull();
  });

  it("S04: instance recovery answered after sign-out does not write the profile back", async () => {
    await signedInWithStoredProfile();
    const me = deferred();
    apiMock.me.mockReturnValueOnce(me.promise);
    let recovery;
    act(() => {
      recovery = hooks.instance({ status: 403, code: "instance_access_denied" });
    });
    fireEvent.click(screen.getByRole("button", { name: "sign-out" }));
    await act(async () => {
      me.resolve({ user: profile });
      await recovery;
    });
    expect(screen.getByTestId("user")).toHaveTextContent("none");
    expect(localStorage.getItem("dashboard_user")).toBeNull();
  });

  it("S04: the start-up /auth/me answered after a sign-out in another tab does not sign this tab in again", async () => {
    localStorage.setItem("dashboard_user", JSON.stringify({ ...profile, instanceId: "inst-1" }));
    localStorage.setItem("dashboard_instance_id", "inst-1");
    const me = deferred();
    apiMock.me.mockReturnValueOnce(me.promise);
    render(
      <AuthProvider>
        <Probe2 />
      </AuthProvider>,
    );
    await waitFor(() => expect(apiMock.me).toHaveBeenCalled());
    const peer = new BroadcastChannel("mydashboard-auth");
    await act(async () => {
      localStorage.removeItem("dashboard_user");
      peer.postMessage({ type: "logout", reason: null });
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      me.resolve({ user: profile });
      await me.promise;
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByTestId("user")).toHaveTextContent("none");
    expect(localStorage.getItem("dashboard_user")).toBeNull();
    peer.close();
  });

  it("S02: an unfinished wipe is completed at start-up BEFORE /auth/me", async () => {
    const order = [];
    offline.completePendingWipe.mockImplementation(async () => {
      order.push("wipe");
      return {};
    });
    apiMock.me.mockImplementation(async () => {
      order.push("me");
      throw new Error("no session");
    });
    render(
      <AuthProvider>
        <Probe2 />
      </AuthProvider>,
    );
    await waitFor(() => expect(order).toEqual(["wipe", "me"]));
  });

  it("S02: sign-out starts the offline wipe synchronously (the marker is written before the click returns)", async () => {
    await signedInWithStoredProfile();
    fireEvent.click(screen.getByRole("button", { name: "sign-out" }));
    expect(offline.onLogout).toHaveBeenCalledTimes(1); // no await between the click and the wipe
  });

  it("C38/S02: refreshExpiresAt of the login and of every refresh reaches the offline layer", async () => {
    apiMock.me.mockRejectedValue(new Error("no session"));
    render(
      <AuthProvider>
        <Probe2 />
      </AuthProvider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "sign-in" }));
    await waitFor(() => expect(offline.noteSession).toHaveBeenCalledWith({ refreshExpiresAt: "2027-01-20T10:00:00Z" }));
    act(() => hooks.refreshed(profile, { refreshExpiresAt: "2027-01-21T10:00:00Z" }));
    expect(offline.noteSession).toHaveBeenLastCalledWith({ refreshExpiresAt: "2027-01-21T10:00:00Z" });
  });
});
