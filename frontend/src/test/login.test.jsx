import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Login from "../components/auth/Login";
import RequestAccess from "../components/auth/RequestAccess";
import { ApiError } from "../api/api";
import { safeReturnTo } from "../utils/returnTo";

const authState = vi.hoisted(() => ({ sessionNotice: null }));
const loginMock = vi.fn();
const apiLoginMock = vi.fn();
const requestAccessMock = vi.fn();

vi.mock("../context/AuthContext", () => ({
  SESSION_NOTICE_EXPIRED: "expired",
  LAST_EMAIL_KEY: "dashboard_last_email",
  useAuth: () => ({
    login: loginMock,
    sessionNotice: authState.sessionNotice,
    clearSessionNotice: vi.fn(),
  }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../api/api", async (importOriginal) => ({
  ...(await importOriginal()),
  default: {
    login: (...args) => apiLoginMock(...args),
    requestAccess: (...args) => requestAccessMock(...args),
  },
}));

function Where() {
  const location = useLocation();
  return <p>At {location.pathname}</p>;
}

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/login/request-access" element={<RequestAccess />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Login", () => {
  beforeEach(() => {
    localStorage.clear();
    authState.sessionNotice = null;
    loginMock.mockReset().mockResolvedValue({});
    apiLoginMock.mockReset().mockResolvedValue({ user: { id: 1 } });
    requestAccessMock.mockReset().mockResolvedValue({ message: "ok" });
  });

  it("explains an expired session, pre-fills the e-mail and focuses the password", () => {
    localStorage.setItem("dashboard_last_email", "anna@example.com");
    renderAt("/login?reason=session_expired&returnTo=%2Fnotes%2F5");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Your session has expired. Sign in again to continue.",
    );
    expect(screen.getByLabelText("Email")).toHaveValue("anna@example.com");
    expect(screen.getByLabelText("Password")).toHaveFocus();
  });

  it("returns to an internal returnTo path after signing in", async () => {
    const user = userEvent.setup();
    renderAt("/login?returnTo=%2Fnotes%2F5");
    await user.type(screen.getByLabelText("Email"), "anna@example.com");
    await user.type(screen.getByLabelText("Password"), "secret");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("At /notes/5")).toBeInTheDocument();
  });

  it("ignores external returnTo values", () => {
    expect(safeReturnTo("//evil.example")).toBeNull();
    expect(safeReturnTo("https://evil.example")).toBeNull();
    expect(safeReturnTo("/\\evil")).toBeNull();
    expect(safeReturnTo("/todos?x=1")).toBe("/todos?x=1");
  });

  it.each([400, 403, 422])("shows the same credentials text for %i", async (status) => {
    const user = userEvent.setup();
    apiLoginMock.mockRejectedValue(new ApiError({ status, message: "No such user: anna.com" }));
    renderAt("/login");
    await user.type(screen.getByLabelText("Email"), "anna@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password.");
    expect(screen.queryByText(/No such user/)).toBeNull();
  });

  it("announces bad credentials, clears the password and focuses it", async () => {
    const user = userEvent.setup();
    apiLoginMock.mockRejectedValue(new ApiError({ status: 401, message: "Invalid credentials." }));
    renderAt("/login");
    await user.type(screen.getByLabelText("Email"), "anna@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password.");
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(screen.getByLabelText("Password")).toHaveFocus();
  });

  it("sends an access request from its own page and confirms it", async () => {
    const user = userEvent.setup();
    renderAt("/login");
    await user.click(screen.getByRole("link", { name: "No account? Request access" }));
    // jsdom host is "localhost": no subdomain, so the workspace field is shown (K9).
    await user.type(screen.getByLabelText("Workspace name (subdomain)"), "acme");
    await user.type(screen.getByLabelText("Email"), "user@example.com");
    await user.type(screen.getByLabelText("First name (optional)"), "Jan");
    await user.click(screen.getByRole("button", { name: "Send request" }));

    await waitFor(() => expect(requestAccessMock).toHaveBeenCalledTimes(1));
    expect(requestAccessMock).toHaveBeenCalledWith(expect.objectContaining({ email: "user@example.com", subdomain: "acme" }));
    expect(screen.getByRole("status")).toHaveTextContent("user@example.com");
    expect(screen.getByRole("link", { name: /Back to sign in/ })).toHaveAttribute("href", "/login");
  });
});
