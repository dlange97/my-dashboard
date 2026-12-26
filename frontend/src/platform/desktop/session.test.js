// D1-05 / N-1 (desktop): `auth_login` is refused with `session_active` while a session is stored in Rust. The
// adapter checks the stored session first and never ends it on a connectivity problem.
import { describe, it, expect, vi } from "vitest";
import { createDesktopTransport, loginError } from "./session.js";

const API = "https://api.mydashboard.test";

const view = (email, token) => ({
  user: { id: email, email, permissions: [] },
  accessToken: token,
  refreshExpiresAt: "2027-01-23T10:00:00Z",
});

/**
 * Fake Rust side with one stored session of `storedEmail`.
 * refresh: "ok" | "rejected" | "transient" | "throws"; logoutRemoves: whether auth_logout deletes the token.
 */
function fakeRust({ stored = true, storedEmail = "a@example.com", refresh = "ok", reason = "network", logoutRemoves = true } = {}) {
  const state = { stored };
  const calls = [];
  const invoke = vi.fn(async (command, args) => {
    calls.push(command);
    if (command === "auth_login") {
      if (state.stored) throw { code: "session_active" };
      state.stored = true;
      return view(args.email, "access-login");
    }
    if (command === "auth_refresh") {
      if (refresh === "throws") throw { code: "forbidden" };
      if (refresh === "transient") return { outcome: "transient", reason, retryAfter: 30 };
      if (refresh === "rejected") {
        state.stored = false;
        return { outcome: "rejected", code: "refresh_revoked" };
      }
      return { outcome: "ok", ...view(storedEmail, "access-stored") };
    }
    if (command === "auth_logout") {
      if (logoutRemoves) state.stored = false;
      return { revoked: true };
    }
    throw { code: "forbidden" };
  });
  return { invoke, calls, state };
}

const transportFor = (rust) => createDesktopTransport({ invoke: rust.invoke, apiBase: API });

describe("desktop login with a stored session (D1-05, N-1)", () => {
  it("maps session_active to 409", () => {
    expect(loginError({ code: "session_active" })).toMatchObject({ name: "ApiError", status: 409, code: "session_active" });
  });

  it("offline: refresh is transient, the stored session stays and the error is a network error", async () => {
    const rust = fakeRust({ refresh: "transient", reason: "network" });
    const transport = transportFor(rust);

    await expect(transport.login("a@example.com", "secret")).rejects.toMatchObject({ status: 0, code: "network" });

    expect(rust.calls).toEqual(["auth_login", "auth_refresh"]);
    expect(rust.calls).not.toContain("auth_logout");
    expect(rust.state.stored).toBe(true);
  });

  it.each([
    ["timeout", 0, null],
    ["rate_limited", 429, 30],
    ["server", 503, null],
    ["store", 500, null],
  ])("transient %s: no sign-out, status %i", async (reason, status, retryAfter) => {
    const rust = fakeRust({ refresh: "transient", reason });
    await expect(transportFor(rust).login("a@example.com", "secret")).rejects.toMatchObject({ status, retryAfter });
    expect(rust.calls).not.toContain("auth_logout");
    expect(rust.state.stored).toBe(true);
  });

  it("a failed refresh command is not a reason to sign out", async () => {
    const rust = fakeRust({ refresh: "throws" });
    await expect(transportFor(rust).login("a@example.com", "secret")).rejects.toMatchObject({ status: 0 });
    expect(rust.calls).not.toContain("auth_logout");
  });

  it("same account (e-mail compared without case): the stored session is adopted, nothing is revoked", async () => {
    const rust = fakeRust({ storedEmail: "a@example.com" });
    const transport = transportFor(rust);

    const result = await transport.login("  A@Example.COM ", "secret");

    expect(rust.calls).toEqual(["auth_login", "auth_refresh"]);
    expect(result.user.email).toBe("a@example.com");
    expect(result.refreshExpiresAt).toBe("2027-01-23T10:00:00Z");
    expect(transport.authHeaders()).toEqual({ Authorization: "Bearer access-stored" });
  });

  it("another account: explicit sign-out of the stored one, then the login", async () => {
    const rust = fakeRust({ storedEmail: "a@example.com" });
    const transport = transportFor(rust);

    const result = await transport.login("b@example.com", "secret");

    expect(rust.calls).toEqual(["auth_login", "auth_refresh", "auth_logout", "auth_login"]);
    expect(result.user.email).toBe("b@example.com");
    expect(transport.authHeaders()).toEqual({ Authorization: "Bearer access-login" });
  });

  it("rejected stored session: sign-out, then the login", async () => {
    const rust = fakeRust({ refresh: "rejected" });
    const transport = transportFor(rust);

    await transport.login("a@example.com", "secret");

    expect(rust.calls).toEqual(["auth_login", "auth_refresh", "auth_logout", "auth_login"]);
    expect(transport.hasAccessToken()).toBe(true);
  });

  it("does not loop: a session that cannot be signed out ends in 409", async () => {
    const rust = fakeRust({ storedEmail: "a@example.com", logoutRemoves: false });
    const transport = transportFor(rust);

    await expect(transport.login("b@example.com", "secret")).rejects.toMatchObject({ status: 409, code: "session_active" });
    expect(rust.calls).toEqual(["auth_login", "auth_refresh", "auth_logout", "auth_login"]);
    expect(transport.hasAccessToken()).toBe(false);
  });

  it("other login errors do not touch the session", async () => {
    const invoke = vi.fn(async (command) => {
      if (command === "auth_login") throw { code: "invalid_credentials" };
      throw new Error(`unexpected ${command}`);
    });
    await expect(createDesktopTransport({ invoke, apiBase: API }).login("b@example.com", "wrong")).rejects.toMatchObject({
      status: 401,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("without a stored session the login is a single command", async () => {
    const rust = fakeRust({ stored: false });
    await transportFor(rust).login("b@example.com", "secret");
    expect(rust.calls).toEqual(["auth_login"]);
  });
});

describe("desktop refresh in flight across logout and login (L3-02)", () => {
  /** `auth_refresh` stays pending until `answer(value)`; the other commands answer at once. */
  function pendingRefresh() {
    const answers = [];
    const invoke = vi.fn((command, args) => {
      if (command === "auth_refresh") return new Promise((resolve) => answers.push(resolve));
      if (command === "auth_login") return Promise.resolve(view(args.email, "access-b"));
      return Promise.resolve({ revoked: true });
    });
    return { invoke, answer: (value) => answers.shift()(value) };
  }

  const okA = { outcome: "ok", ...view("a@example.com", "access-a") };

  it("a late ok after logout does not bring the access token back", async () => {
    const rust = pendingRefresh();
    const transport = transportFor(rust);

    const refresh = transport.refresh();
    await transport.logout();
    rust.answer(okA);

    await expect(refresh).resolves.toEqual({ outcome: "transient", offline: false });
    expect(transport.hasAccessToken()).toBe(false);
  });

  it("a refresh started while logout is running is dropped too", async () => {
    const rust = pendingRefresh();
    const transport = transportFor(rust);

    const logout = transport.logout();
    const refresh = transport.refresh();
    await logout;
    rust.answer(okA);

    await expect(refresh).resolves.toMatchObject({ outcome: "transient" });
    expect(transport.hasAccessToken()).toBe(false);
  });

  it.each([okA, { outcome: "rejected", code: "refresh_revoked" }])(
    "a late $outcome of the previous account leaves the new session alone",
    async (late) => {
      const rust = pendingRefresh();
      const transport = transportFor(rust);

      const refresh = transport.refresh();
      await transport.logout();
      await transport.login("b@example.com", "secret");
      rust.answer(late);

      await expect(refresh).resolves.toMatchObject({ outcome: "transient" });
      expect(transport.authHeaders()).toEqual({ Authorization: "Bearer access-b" });
    },
  );
});
